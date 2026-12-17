import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync } from 'node:fs'

// The pre-upgrade bundle has no pressure controller. Run the original
// no-op decisions for the RED control before the new file exists.
const path = new URL('../pressure.js', import.meta.url)
const { pressureBudget, selectPrefix } = existsSync(path) && !process.argv.includes('--native-baseline')
  ? await import(path) : { pressureBudget: () => null, selectPrefix: () => null }

test('50% and 70% are different waterlines with the same declared window', () => {
  const half = pressureBudget(100_000, 8_000, 50)
  const later = pressureBudget(100_000, 8_000, 70)
  assert.equal(half.trigger, 50_000)
  assert.equal(later.trigger, 70_000)
  assert.ok(half.target < half.trigger)
})

test('output reservation and headroom override the requested percentage', () => {
  const b = pressureBudget(8_192, 4_096, 80)
  assert.ok(b.trigger >= 1_024 && b.trigger < 4_096)
  assert.ok(b.trigger <= b.safeInput)
  assert.ok(b.target > 0 && b.target < b.trigger)
})

test('unknown, fractional, impossible or tiny capacity and invalid settings do not invent a trigger', () => {
  for (const args of [[undefined,0,50], [12.5,0,50], [NaN,0,50], [8192,8192,50], [8192,7500,50], [8192,-1,50], [8192,50,NaN], [8192,50,19], [8192,50,81], [8192,50,55.1]]) {
    assert.equal(pressureBudget(...args), null, JSON.stringify(args))
  }
})

function fixture(rows) {
  return rows.map(([seq, tokens, closed = true]) => ({ seq, tokens, closed }))
}

test('selects by surface position, skips the system head and retains two recent items', () => {
  const items = fixture([[7,200], [36,1400], [11,500], [47,450], [28,410]])
  assert.deepEqual(selectPrefix(items, { startIndex: 1, retain: 800, minGain: 512, canEnd: n => n.closed }),
    { start: 36, end: 11, tokens: 1900 })
})

test('never cuts between a call and its result, even when the requested minimum tail falls there', () => {
  const items = fixture([[71,1300], [13,350,false], [50,500], [25,450], [91,450]])
  assert.deepEqual(selectPrefix(items, { startIndex: 0, retain: 1340, minGain: 512, canEnd: n => n.closed }),
    { start: 71, end: 71, tokens: 1300 })
})

test('does not summarize a tiny old prefix or a singleton huge pending/retained unit', () => {
  for (const rows of [[[1,100],[2,2100],[3,5]],[[1,5000]],[[1,5500],[2,5900]]]) {
    assert.equal(selectPrefix(fixture(rows), { startIndex: 0, retain: 750, minGain: 512, canEnd: n => n.closed }), null)
  }
})

test('excludes prefixes that cannot fit the bounded summary input', () => {
  const items = fixture([[10,800], [20,1500], [30,10000], [40,500], [50,500]])
  const plan = { startIndex: 0, retain: 900, minGain: 512, maxInput: 2400, canEnd: n => n.closed }
  assert.deepEqual(selectPrefix(items, plan), { start: 10, end: 20, tokens: 2300 })
  assert.equal(selectPrefix(items, { ...plan, maxInput: 600 }), null)
})
