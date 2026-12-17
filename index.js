import { isAgentLoopRequest } from '@deepseek-ai/dsh-llm'
import z from '@deepseek-ai/schemastery'
import { DEFAULT_WATERLINE, MIN_WATERLINE, MAX_WATERLINE } from './pressure.js'
import { registerPressure } from './policy.js'

export const Config = z.object({
  mode: z.union([z.const('managed'), z.const('native')]).default('managed').volatile(),
  waterlinePercent: z.number().min(MIN_WATERLINE).max(MAX_WATERLINE).step(1).default(DEFAULT_WATERLINE).volatile(),
})

const CODEX = 'openai-codex'
const POSITIVE_EFFORTS = new Set(['minimal', 'low', 'medium', 'high', 'xhigh', 'max'])

function chooseEffort(reasoning) {
  // A non-off adapter default is already an explicit routing policy.
  const defaultId = reasoning?.defaultEffort
  if (defaultId !== undefined && defaultId !== 'off' && defaultId !== 'none') return undefined
  // The public model contract orders efforts lightest-first. Never infer wire
  // values or invent level ids missing from this exact provider/model.
  return reasoning?.efforts.find(({ id }) => POSITIVE_EFFORTS.has(id))?.id
}

async function* repairSummary(runtime, request, next) {
  const { provider, model, signal, maxTokens, temperature, stop } = request
  signal?.throwIfAborted()
  let selected
  let prepared
  try {
    prepared = await runtime.prepareCall(
      { provider, model, maxTokens, temperature, stop },
      signal,
      (controls, metadata) => {
        selected = chooseEffort(metadata.reasoning)
        return selected === undefined ? controls : { ...controls, reasoningEffort: selected }
      },
    )
  } catch {
    // No provider generation has started. Keep the host's normal error path
    // if the capability cannot be prepared; never catch a dispatched failure.
    signal?.throwIfAborted()
    yield* next()
    return
  }
  signal?.throwIfAborted()
  const config = prepared.config
  if (selected === undefined || config.reasoningEffort !== selected ||
      config.provider !== provider || config.model !== model) {
    yield* next()
    return
  }

  // next() closes over the old envelope and takes no replacement argument.
  // Short-circuit that envelope and enter the public prepared stream with a
  // detached shell. It carries an explicit effort, so the hook delegates on
  // re-entry. All messages, tool history, purpose and signal remain intact.
  yield* prepared.stream({ ...request, ...config })
}

export const inject = ['llm']

export function installCodexCompat(ctx) {
  ctx.on('llm/stream', function (request, next) {
    if (request.purpose !== 'compaction' || request.provider !== CODEX ||
        request.reasoningEffort !== undefined || isAgentLoopRequest(request)) return next()
    return repairSummary(this, request, next)
  }, { prepend: true })
}

export function apply(ctx, config) {
  installCodexCompat(ctx)
  ctx.inject(['tokenMeter'], child => registerPressure(child, () => ({
    mode: config.mode.get(),
    waterlinePercent: config.waterlinePercent.get(),
  })))
  const owner = ctx.fiber
  ctx.inject(['settings'], child => {
    child.effect(() => child.settings.configure({ auto: false }, owner))
  })
  ctx.logger.info('[szg-compaction:0.2] shared watermark and Codex compatibility active')
}
