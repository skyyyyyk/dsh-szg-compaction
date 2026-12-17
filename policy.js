import { toolPairingBalancedBefore, toolPairingBalancedAfter } from '@deepseek-ai/dsh-compaction'
import { pressureBudget, selectPrefix } from './pressure.js'

const COOLDOWN_MS = 90_000
const sameRoute = (a, b) => a?.provider === b?.provider && a?.model === b?.model

function startedSince(session, from) {
  for (let seq = from; seq < session.seq; seq++) {
    if (session.eventAt(seq)?.type === 'compaction/start') return true
  }
  return false
}

// The native pruner does not acquire a lock. Do not prune inside an existing
// transaction. A start older than the current lifecycle is stale (native rule).
function compactionOpen(session) {
  for (let seq = session.seq - 1; seq >= 0; seq--) {
    switch (session.eventAt(seq)?.type) {
      case 'compaction/start': return true
      case 'compaction/end':
      case 'session/end-seed': return false
    }
  }
  return false
}

function scopedService(ctx, agent, key) {
  return ctx.get('agentPresets')?.serviceFor(agent, key) ?? agent.ctx.get(key)
}

export function registerPressure(ctx, readPolicy) {
  const failures = new WeakMap()
  const lifetime = new AbortController()
  const running = new Set()
  ctx.effect(() => async () => {
    lifetime.abort(new Error('SZG watermark policy was unloaded'))
    await Promise.allSettled([...running])
  }, 'szg-compaction.pressure')

  ctx.on('agent/pre-step', async (input, next) => {
    const { agent, signal, modelSelection, turn } = input
    const { session } = agent
    const before = session.seq
    // Native veto and pressure safety have priority. A native summary attempt
    // (including one that fails) is never duplicated by our softer policy.
    const decision = await next()
    if (lifetime.signal.aborted || signal.aborted || decision.kind !== 'enter') return decision
    const policy = readPolicy()
    if (policy.mode !== 'managed' ||
        (input.step === 1 && decision.messages.length === 0) || startedSince(session, before)) return decision
    const header = session.requestHeader()
    const context = session.requestContext()
    // During a route switch the core owns pricing/admission for the destination.
    if (!header || !context || !sameRoute(header.config, modelSelection) || !sameRoute(header.config, context)) return decision
    const budget = pressureBudget(context.contextWindow, header.config.maxTokens ?? 0, policy.waterlinePercent)
    if (budget === null) return decision
    const { trigger, target, safeInput, headroom } = budget
    const failed = failures.get(session)
    if (failed && sameRoute(failed, header.config) && (failed.turn === turn || failed.until > Date.now())) return decision

    let attempting = false
    try {
      const engine = scopedService(ctx, agent, 'compaction')
      if (!engine || typeof engine.compactRegion !== 'function' || engine.config?.auto === false) return decision
      const meter = ctx.tokenMeter
      let measure = meter.measure(session)
      const pending = decision.messages.reduce((sum, message) => sum + meter.estimateMessage(message), 0)
      if (measure.totalTokens + pending < trigger) return decision
      // A single oversized pending input or non-compactable fixed envelope
      // must not cause pointless summary calls. Never change the main request.
      const systemHead = () => measure.nodes[0] !== undefined && session.eventAt(measure.nodes[0].seq)?.type === 'system/message'
      const fixed = () => Math.max(0, measure.totalTokens - measure.surfaceTokens) + (systemHead() ? measure.nodes[0].tokens : 0)
      if (pending + fixed() >= safeInput || compactionOpen(session)) return decision
      const pruner = scopedService(ctx, agent, 'toolResultPruner')
      if (pruner) {
        const generation = session.surface.replaceGeneration
        pruner.pruneSession(session)
        if (session.surface.replaceGeneration !== generation) measure = meter.measure(session)
      }
      if (lifetime.signal.aborted || signal.aborted) return decision
      const pressure = measure.totalTokens + pending
      if (pressure < trigger) return decision
      const startIndex = systemHead() ? 1 : 0
      const first = measure.nodes[startIndex]
      if (!first || !toolPairingBalancedBefore(session, first.seq)) return decision
      const minGain = Math.max(256, Math.min(4096, Math.floor(trigger * 0.06)))
      const range = selectPrefix(measure.nodes, {
        startIndex,
        retain: Math.max(128, Math.floor(trigger * 0.18)),
        minGain,
        desiredGain: Math.max(minGain, pressure - target + Math.max(256, Math.floor(trigger * 0.03))),
        maxInput: Math.floor(context.contextWindow * 0.65) - fixed() - headroom,
        canEnd: node => toolPairingBalancedAfter(session, node.seq),
      })
      if (!range) return decision
      const operationSignal = AbortSignal.any([signal, lifetime.signal])
      // Keep the owned promise observable by disposal before native writes the
      // start marker. An unload cancels only our summary, not the chat's turn.
      const operation = Promise.resolve().then(() => {
        operationSignal.throwIfAborted()
        attempting = true
        return engine.compactRegion(range.start, range.end, agent, operationSignal)
      })
      running.add(operation)
      try {
        const result = await operation
        failures.delete(session)
        if (!lifetime.signal.aborted) ctx.logger.info(`[szg-compaction] watermark ${policy.waterlinePercent}%: pressure ${pressure} / trigger ${trigger}, replaced ${result.shadowedSeqs.length} history items (pre-step)`)
      } finally {
        running.delete(operation)
      }
    } catch {
      if (!signal.aborted && !lifetime.signal.aborted) {
        if (attempting) failures.set(session, { ...header.config, turn, until: Date.now() + COOLDOWN_MS })
        // Do not echo adapter messages or model-visible history into Host logs.
        ctx.logger.warn(`[szg-compaction] ${attempting ? 'watermark summary failed; cooling down' : 'watermark check failed'}; native chat continues`)
      }
    }
    return decision
  }, { prepend: true })
}
