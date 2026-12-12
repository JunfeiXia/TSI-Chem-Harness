// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { makeBlindSet, scoreBlindSet } from '../tools/evaluation/blind.mjs'

function examples() {
  return ['REVIEWABLE', 'NEEDS_REVIEW', 'CONFLICT', 'CONFLICT', 'REVIEWABLE', 'NEEDS_REVIEW']
    .map((expected, i) => ({
      id: 'ref-' + i, expected, critical: expected === 'CONFLICT',
      date: i < 2 ? '2026-01-31' : '2026-02-01',
      source: i < 2 ? 'Source-A' : 'Source-B', family: i < 2 ? 'F1' : 'F2',
      input: { records: [{ quantity: i, present: i > 0 }], active: true }
    }))
}

const freeze = (cases = examples()) => makeBlindSet(cases, '2026-02-01', 'sample')
const answer = key => key.map(({ code, expected }) => ({ code, status: expected }))

test('blind sheets omit answers and grouping, preserve evidence and use opaque stable codes', () => {
  const cases = examples()
  const frozen = freeze(cases)
  assert.match(frozen.digest, /^[0-9a-f]{64}$/)
  assert.deepEqual(frozen, freeze([...cases].reverse()))
  assert.notDeepEqual(frozen.sheets, makeBlindSet(cases, '2026-02-01', 27).sheets)
  for (const sheet of frozen.sheets) {
    assert.deepEqual(Object.keys(sheet), ['code', 'input'])
    assert.match(sheet.code, /^T-[0-9a-f]{20}$/)
    const index = sheet.input.records[0].quantity
    const ref = frozen.key.find(r => r.code === sheet.code)
    assert.equal(ref.id, cases[index].id)
    assert.equal(ref.split, index < 2 ? 'development' : 'holdout')
    assert.equal(JSON.stringify(sheet.input), JSON.stringify(cases[index].input))
    assert.notEqual(sheet.input.records, cases[index].input.records)
  }
  cases[0].expected = 'NEEDS_REVIEW'
  assert.deepEqual(freeze(cases).sheets, frozen.sheets)
  assert.notEqual(freeze(cases).digest, frozen.digest)
  cases[0].input.active = false
  assert.notEqual(freeze(cases).digest, frozen.digest)
})

test('source and family overlap, duplicate IDs and equivalent JSON facts cannot leak across splits', () => {
  for (const change of [
    { source: 'source-a' }, { family: 'Ｆ１' }, { id: 'ref-0' },
    { input: { active: true, records: [{ present: false, quantity: 0 }] } }
  ]) {
    const cases = examples()
    Object.assign(cases[2], change)
    assert.throws(() => freeze(cases), TypeError)
  }
})

test('reject malformed reference data, unsupported JSON and concealed labels', () => {
  const cycle = {}
  cycle.child = cycle
  for (const patch of [
    { id: '' }, { date: '2026-02-29' }, { family: ' ' }, { source: null },
    { critical: true }, { expected: 'PASS' }, { input: null }, { input: {} },
    { input: { value: NaN } }, { input: { value: undefined } }, { input: { date: new Date(0) } },
    { input: { values: new Array(2) } }, { input: cycle },
    { input: { items: [{ expected_status: 'x' }] } }, { input: { note: 'CONFLICT' } }
  ]) {
    const cases = examples()
    Object.assign(cases[0], patch)
    assert.throws(() => freeze(cases), TypeError)
  }
  assert.throws(() => freeze([]), TypeError)
  assert.throws(() => makeBlindSet(examples(), 'broken', 1), TypeError)
  assert.throws(() => makeBlindSet(examples(), '2026-01-01', null), TypeError)
})

test('one missed conflict deferred and one marked reviewable count differently', () => {
  const { key } = freeze()
  const answers = key.map(({ code, id, expected }) => ({
    code, status: ({ 'ref-2': 'NEEDS_REVIEW', 'ref-3': 'REVIEWABLE', 'ref-4': 'CONFLICT' })[id] ?? expected
  }))
  const { holdout, development } = scoreBlindSet(key, answers.reverse())
  assert.equal(development.total, 2)
  assert.equal(development.exact, 2)
  assert.equal(development.needsReview, 1)
  assert.equal(holdout.total, 4)
  assert.equal(holdout.exact, 1)
  assert.equal(holdout.needsReview, 2)
  assert.equal(holdout.criticalMisses, 2)
  assert.equal(holdout.severeFalsePasses, 1)
  assert.equal(holdout.falseRejections, 1)
  assert.deepEqual(holdout.confusion.CONFLICT, { REVIEWABLE: 1, NEEDS_REVIEW: 1, CONFLICT: 0 })
  assert.equal(holdout.confusion.NEEDS_REVIEW.NEEDS_REVIEW, 1)
  assert.equal(holdout.medianSeconds, null)
})

test('report split medians only for fully timed answers, retaining zero seconds', () => {
  const { key } = freeze()
  const times = [0, 8, 10, 30, 25, 20]
  const answers = answer(key).map((a, i) => ({ ...a, seconds: times[Number(key[i].id.slice(-1))] }))
  const scored = scoreBlindSet(key, answers)
  assert.equal(scored.development.medianSeconds, 4)
  assert.equal(scored.holdout.medianSeconds, 22.5)
  delete answers[key.findIndex(k => k.id === 'ref-2')].seconds
  const { holdout } = scoreBlindSet(key, answers)
  assert.equal(holdout.timed, 3)
  assert.equal(holdout.medianSeconds, null)
})

test('scoring refuses incomplete, repeated, unknown or invalid references and responses', () => {
  const { key } = freeze()
  const answers = answer(key)
  assert.throws(() => scoreBlindSet(key, answers.slice(1)), TypeError)
  assert.throws(() => scoreBlindSet(key, [...answers, answers[0]]), TypeError)
  assert.throws(() => scoreBlindSet([...key, key[0]], answers), TypeError)
  for (const patch of [{ code: 'absent' }, { status: 'PASS' }, { seconds: -1 },
    { seconds: null }, { seconds: Infinity }]) {
    assert.throws(() => scoreBlindSet(key, [{ ...answers[0], ...patch }, ...answers.slice(1)]), TypeError)
  }
})
