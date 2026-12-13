// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { Script } from 'node:vm'
import { verificationFixture } from '../src/providers/verification.mjs'
import { prepareReview, evaluateReview } from '../tools/evaluation/adjudication.mjs'
import { buildSheet, checkAnswers } from '../tools/evaluation/sheet.mjs'

function exercise() {
  const cases = [1, 2].map(i => {
    const input = verificationFixture()
    input.source.amount += i
    return { id: 'private-' + i, input, family: 'private-family', source: 'private-source', date: '2026-04-02' }
  })
  return prepareReview(cases, '2026-03-01', 'private-seed')
}

const embedded = page => JSON.parse(page.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/)[1])

test('offline review pages contain only their assigned evidence and the expected script hash', () => {
  const { digest, sheets, key } = exercise()
  for (const role of ['A', 'B']) {
    const html = buildSheet(role, digest, sheets[role], true)
    assert.deepEqual(embedded(html), { role, digest, synthetic: true, sheets: sheets[role] })
    assert.match(html, /虚构演练/)
    assert.match(html, /data-act="export"/)
    assert.doesNotMatch(html, /private-|holdout|development|prediction|votes|criticalMisses|localStorage|sessionStorage|indexedDB|fetch\(|https?:|<script[^>]+src=/)
    assert.equal(html.match(/<script/g).length, 2)
    assert.match(html, /default-src 'none'/)
    const script = html.match(/<script>([\s\S]+?)<\/script>/)[1]
    const hash = createHash('sha256').update(script).digest('base64')
    assert.ok(html.includes("script-src 'sha256-" + hash + "'"))
    assert.doesNotThrow(() => new Script(script))
    for (const { codes } of key.cases) {
      for (const [k, code] of Object.entries(codes)) assert.equal(html.includes(code), role === k)
    }
  }
  assert.match(buildSheet('C', digest, [], false), /受控资料/)
})

test('only anonymous verified facts and the closed review header can enter the exported document', () => {
  const { digest, sheets } = exercise()
  const [a] = sheets.A
  const build = rows => buildSheet('A', digest, rows, true)
  for (const row of [
    { ...a, caseId: 'private' }, { ...a, code: '<script>' }, { ...a, input: { ...a.input, expected: true } },
    { ...a, input: { ...a.input, scope: { ...a.input.scope, reviewer: 'operator name' } } }
  ]) assert.throws(() => build([row]), TypeError)
  assert.throws(() => build([a, a]), TypeError)
  assert.throws(() => buildSheet('admin', digest, sheets.A, true), TypeError)
  assert.throws(() => buildSheet('A', 'invalid', sheets.A, true), TypeError)
  assert.throws(() => buildSheet('A', digest, sheets.A), TypeError)
  let accessed = false
  assert.throws(() => build([{ code: a.code, get input() { accessed = true; return a.input } }]), TypeError)
  assert.equal(accessed, false)
})

test('partial submissions round-trip into a separate arbitration page and the coordinator can resolve them', () => {
  const { digest, key, sheets } = exercise()
  const row = key.cases[0]
  const packet = (role, status, critical) => ({
    reviewer: 'User-' + role, digest, answers: [{ code: row.codes[role], status, critical, refs: ['R1', 'C1'] }]
  })
  const A = packet('A', 'CONFLICT', true)
  const B = packet('B', 'NEEDS_REVIEW', false)
  checkAnswers(A, digest, sheets.A)
  checkAnswers(B, digest, sheets.B)
  const { disputes } = evaluateReview(key, { A, B })
  const html = buildSheet('C', digest, disputes, true)
  assert.equal(disputes.length, 1)
  assert.deepEqual(embedded(html).sheets, disputes)
  assert.ok(!html.includes(row.codes.A) && !html.includes(row.codes.B) && !html.includes(key.cases[1].codes.C))
  const C = packet('C', 'CONFLICT', false)
  checkAnswers(C, digest, disputes)
  const review = evaluateReview(key, { A, B, C })
  assert.equal(review.scores.holdout.pending, 1)
  assert.equal(review.scores.holdout.adjudicated, 1)
  assert.throws(() => checkAnswers(A, digest, sheets.B))
  assert.throws(() => checkAnswers(B, digest, disputes))
})

test('reject stale or malformed saved answers including invalid references and hidden free text', () => {
  const { sheets, digest } = exercise()
  const answer = { code: sheets.A[0].code, status: 'CONFLICT', critical: true, refs: ['F1'] }
  const packet = { digest, reviewer: 'QA-1', answers: [answer] }
  const reject = patch => assert.throws(() => checkAnswers({ ...packet, ...patch }, digest, sheets.A))
  for (const patch of [{ status: 'REVIEWABLE' }, { critical: null }, { refs: [] }, { refs: ['F1', 'F1'] },
    { refs: ['bad'] }, { status: 'PASS' }, { comment: 'notes' }]) reject({ answers: [{ ...answer, ...patch }] })
  for (const patch of [{ reviewer: '' }, { reviewer: 'unknown' }, { reviewer: 'name@example.com' },
    { digest: 'wrong' }, { answers: [answer, answer] }, { answers: null }, { extra: 'text' }]) reject(patch)
})
