export const DEFAULT_WATERLINE = 50
export const MIN_WATERLINE = 20
export const MAX_WATERLINE = 80

export function pressureBudget(window, output, percent) {
  if (!Number.isSafeInteger(window) || window <= 0 || !Number.isSafeInteger(output) || output < 0 ||
      !Number.isInteger(percent) || percent < MIN_WATERLINE || percent > MAX_WATERLINE) return null
  const available = window - output
  const headroom = Math.min(16_384, Math.max(512, Math.floor(window / 20)), Math.floor(available / 4))
  const safeInput = available - headroom
  const trigger = Math.floor(Math.min(window * percent / 100, safeInput))
  // Smaller envelopes cannot safely reserve enough room for useful checkpoints.
  if (trigger < 1024) return null
  return { trigger, target: Math.floor(trigger * 0.75), safeInput, headroom }
}

// Nodes are in surface order, not necessarily numerical order after a replacement.
// Keep both a verbatim token reserve and at least two nodes at the end. The
// caller supplies DSH's real balance check at the last boundary.
export function selectPrefix(nodes, { startIndex, retain, minGain, desiredGain = Infinity, maxInput = Infinity, canEnd }) {
  let tail = 0
  let keep = nodes.length
  while (keep > startIndex && (tail < retain || nodes.length - keep < 2)) {
    keep--
    tail += nodes[keep].tokens
  }
  let tokens = 0
  let picked = null
  for (let i = startIndex; i < keep; i++) {
    const node = nodes[i]
    tokens += node.tokens
    if (tokens > maxInput) break
    if (tokens < minGain || !canEnd(node)) continue
    picked = { start: nodes[startIndex].seq, end: node.seq, tokens }
    if (tokens >= desiredGain) break
  }
  return picked
}
