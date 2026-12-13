// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluateReview, prepareReview } from '../tools/evaluation/adjudication.mjs'
import { verificationFixture } from '../src/providers/verification.mjs'

const cutoff = '2026-03-01'
const freeze = (rows = samples()) => prepareReview(rows, cutoff, 'test-seed')
function samples() {
  return [0, 1, 2, 3, 4, 5].map(i => ({
    id: 'Case' + i, date: i < 2 ? '2026-02-28' : cutoff, source: i < 2 ? 'S1' : 'S2',
    family: i < 2 ? 'F1' : 'F2', input: { records: [{ ref: 'R' + i, value: i }, { ref: 'EXT' }] }
  }))
}

function packet({ key, digest }, role, ids) {
  return { reviewer: 'User-' + role, digest, answers: ids.map(i => ({
    code: key.cases[i].codes[role], status: 'CONFLICT', critical: true, refs: ['R' + i]
  })) }
}
const result = (i, status, refs = []) => ({ id: 'Case' + i, status, refs })

test('no labels needed, independent opaque codes, disjoint copies and reproducible saved key', () => {
  const cases = samples()
  cases[1].input = verificationFixture()
  const set = freeze(cases)
  assert.deepEqual(freeze(cases.toReversed()), set)
  assert.notEqual(prepareReview(cases, cutoff, 'new').digest, set.digest)
  const { key, sheets, digest } = set
  const { rows } = evaluateReview(JSON.parse(JSON.stringify(key)))
  assert.deepEqual(rows.map(r => r.split), ['development', 'development', ...Array(4).fill('holdout')])
  assert.match(digest, /^[a-f0-9]{64}$/)
  assert.equal(new Set(key.cases.flatMap(r => Object.values(r.codes))).size, cases.length * 3)
  for (const role of ['A', 'B']) for (const item of sheets[role]) {
    assert.deepEqual(Object.keys(item), ['code', 'input'])
    assert.match(item.code, /^T-[0-9a-f]{24}$/)
    const original = key.cases.find(r => r.codes[role] === item.code)
    assert.deepEqual(item.input, original.input)
    assert.notEqual(item.input, original.input)
    assert.notEqual(item.input, cases.find(r => r.id === original.id).input)
  }
  const oldSheets = structuredClone(sheets)
  cases[0].id = 'Renamed'
  const changed = freeze(cases)
  assert.deepEqual(changed.sheets, oldSheets)
  assert.notEqual(changed.digest, digest)
  sheets.A[0].input.unknown = true
  assert.deepEqual(sheets.B, oldSheets.B)
  key.cases[1].input.steps[0].output.amount++
  assert.throws(() => evaluateReview(key), /digest/)
})

test('guard against label injection, cross-split aliases, duplicate case IDs or evidence, and ambiguous refs', () => {
  for (const patch of [
    { id: 'case0' }, { family: 'Ｆ１' }, { source: 's1' }, { date: '2026-02-29' },
    { input: { records: [{ value: 0, ref: 'R0' }, { ref: 'EXT' }] } },
    { expected: 'CONFLICT' }, { input: { ref: 'R2', messages: [{ expected_status: 'x' }] } },
    { input: { ref: 'R2', flag: 'REVIEWABLE' } }, { input: { ref: 'R2', split: 'development' } },
    { input: { ref: 'R2', data: { ref: 'R2' } } }, { input: { value: 0 } }, { input: { ref: 1 } },
    { input: { ref: 'R1', field: new Array(2) } }, { input: { ref: 'R1', field: undefined } }
  ]) {
    const cases = samples()
    Object.assign(cases[2], patch)
    assert.throws(() => freeze(cases), TypeError)
  }
  const cases = samples()
  cases[0].input.self = cases[0].input
  assert.throws(() => freeze(cases), /JSON/)
  assert.throws(() => freeze([]), TypeError)
  assert.throws(() => prepareReview(samples(), cutoff, null), TypeError)
})

test('a single vote, missing prediction and an open dispute never inflate agreement or accuracy', () => {
  const set = freeze()
  const A = packet(set, 'A', [0, 1, 2, 3, 4])
  const B = packet(set, 'B', [0, 1, 2, 3])
  A.answers[0].refs.push('EXT')
  B.answers[0].refs.unshift('EXT')
  B.answers[1].critical = false
  B.answers[2].refs = ['EXT']
  B.answers[3] = { ...B.answers[3], status: 'NEEDS_REVIEW', critical: false }
  const predictions = [result(2, 'REVIEWABLE'), result(4, 'CONFLICT'), result(5, 'CONFLICT')]
  const { rows, scores, disputes } = evaluateReview(set.key, { A, B }, predictions)
  assert.deepEqual(rows.map(r => r.state), ['agreed', 'disputed', 'disputed', 'disputed', 'pending', 'pending'])
  assert.equal(rows[0].prediction, null)
  assert.equal(rows[1].critical, null)
  assert.equal(rows[4].status, null)
  assert.equal(scores.development.resolved, 1)
  assert.equal(scores.development.scored, 0)
  assert.equal(scores.holdout.predicted, 3)
  assert.equal(scores.holdout.scored, 0)
  assert.equal(scores.holdout.criticalMisses, 0)
  assert.equal(scores.holdout.referenceTotal, 0)
  assert.equal(scores.holdout.coverage, 0)
  assert.equal(evaluateReview(freeze(samples().slice(0, 1)).key).scores.holdout.coverage, null)
  assert.equal(disputes.length, 3)
  for (const { code, input } of disputes) {
    const item = set.key.cases.find(row => row.codes.C === code)
    assert.deepEqual(input, item.input)
    assert.deepEqual(Object.keys(disputes[0]), ['code', 'input'])
  }
  const C = packet(set, 'C', [1, 3])
  C.answers[1] = { ...C.answers[1], status: 'REVIEWABLE', critical: false }
  const review = evaluateReview(set.key, { A, B, C }, predictions)
  assert.deepEqual(review.disputes.map(r => r.code), [set.key.cases[2].codes.C])
  assert.equal(review.rows[3].votes.A.status, 'CONFLICT')
  assert.equal(review.rows[3].votes.B.status, 'NEEDS_REVIEW')
  assert.equal(review.rows[3].status, 'REVIEWABLE')
  assert.equal(review.rows[3].state, 'adjudicated')
  assert.equal(review.scores.holdout.adjudicated, 1)
})

test('critical misses, deferred cases, false passes, false rejections and citation counts stay separate', () => {
  const set = freeze()
  const submissions = {}
  for (const role of ['A', 'B']) {
    const p = packet(set, role, [0, 1, 2, 3, 4, 5])
    p.answers[0].refs.push('EXT')
    p.answers[4] = { ...p.answers[4], status: 'REVIEWABLE', critical: false }
    p.answers[5] = { ...p.answers[5], status: 'NEEDS_REVIEW', critical: false }
    submissions[role] = p
  }
  const predictions = [result(0, 'CONFLICT', ['EXT']), result(2, 'NEEDS_REVIEW', ['R2']),
    result(3, 'REVIEWABLE', ['EXT']), result(4, 'CONFLICT', ['EXT', 'R4']), result(5, 'REVIEWABLE')]
  const { development, holdout } = evaluateReview(set.key, submissions, predictions).scores
  assert.equal(development.coverage, 0.5)
  assert.equal(development.exact, 1)
  assert.equal(development.referenceTotal, 2)
  assert.equal(development.referenceHits, 1)
  assert.equal(holdout.coverage, 1)
  assert.equal(holdout.scored, 4)
  assert.equal(holdout.exact, 0)
  assert.equal(holdout.conflictMisses, 2)
  assert.equal(holdout.criticalMisses, 2)
  assert.equal(holdout.falsePasses, 2)
  assert.equal(holdout.severeFalsePasses, 1)
  assert.equal(holdout.falseRejections, 1)
  assert.equal(holdout.needsReview, 1)
  assert.equal(holdout.referenceHits, 2)
  assert.equal(holdout.referenceTotal, 4)
  assert.equal(holdout.referencePredicted, 4)
})

test('only distinct reviewers, assigned codes, frozen submissions and local original refs are allowed', () => {
  const set = freeze()
  const A = packet(set, 'A', [1, 2])
  const B = packet(set, 'B', [1])
  const C = packet(set, 'C', [1])
  const check = (submissions, predictions) => assert.throws(() =>
    evaluateReview(set.key, submissions, predictions), TypeError)
  check({ D: A })
  check({ A: B })
  check({ A: { ...A, digest: 'another-set' } })
  check({ A: { ...A, reviewer: 'user@example.com' } })
  check({ A, B: { ...B, reviewer: 'user-a' } })
  check({ A, B, C })
  check({ A, C })
  B.answers[0].critical = false
  check({ A, B, C: { ...C, reviewer: 'user-b' } })
  check({ A: { ...A, answers: [...A.answers, A.answers[0]] } })
  for (const patch of [{ status: 'REVIEWABLE' }, { critical: 1 }, { refs: [] }, { refs: ['R2'] },
    { refs: ['R1', 'R1'] }, { refs: ['missing'] }, { description: 'unwanted note' }]) {
    check({ A: { ...A, answers: [{ ...A.answers[0], ...patch }] } })
  }
  const ok = result(1, 'CONFLICT')
  for (const predictions of [[ok, ok], [result(99, 'REVIEWABLE')], [result(1, 'PASS')],
    [result(1, 'CONFLICT', ['R2'])], [result(1, 'CONFLICT', ['R1', 'R1'])], [{ ...ok, extra: true }]]) {
    check({}, predictions)
  }
  let accessed = false
  check({ get A() { accessed = true; return A } })
  assert.equal(accessed, false)
})
