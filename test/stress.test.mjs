// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { rankPair } from '../src/core/ranking.mjs'
import { fingerprint } from '../src/core/transfer.mjs'
import { runStress } from '../tools/evaluation/stress.mjs'

const script = fileURLToPath(new URL('../tools/evaluation/stress.mjs', import.meta.url))
function cli(...args) {
  const run = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', windowsHide: true })
  assert.equal(run.stderr, '')
  assert.equal(run.stdout.trim().split('\n').length, 1)
  const summary = JSON.parse(run.stdout)
  assert.equal(summary.authorized, false)
  assert.equal(summary.synthetic, true)
  assert.equal(summary.humanEvaluation, null)
  assert.equal(summary.simulatedReview, null)
  return { code: run.status, summary }
}

test('stress traverses distinct E1 amendments, all domains, multi-block cases and timing measurements', t => {
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network'))
  const summary = runStress(40)
  assert.equal(summary.passed, true)
  assert.equal(summary.cases, 40)
  assert.equal(summary.unique, 40)
  assert.equal(summary.rankCalls, 120)
  assert.deepEqual(summary.statuses, { REVIEWABLE: 5, NEEDS_REVIEW: 21, CONFLICT: 14 })
  assert.deepEqual(summary.issues, { process: 6, equipment: 17, material: 10, quality: 10, compliance: 17 })
  assert.equal(summary.multiDomain, 11)
  assert.equal(summary.multiBlock, 5)
  assert.equal(summary.blockers, 20)
  assert.equal(summary.candidates, 964)
  for (const tag of ['unitConversion', 'splitDraw', 'lineChange', 'lotChange', 'boundary', 'missing',
    'expired', 'withdrawn', 'duplicateProof']) assert.ok(summary.features[tag] > 0, tag)
  for (const ms of [summary.firstRankMs, summary.caseMs]) {
    assert.ok(ms.p50 > 0 && ms.p50 <= ms.p95 && ms.p95 <= ms.p99 && ms.p99 <= ms.max)
  }
  assert.ok(summary.elapsedMs > 0 && summary.casesPerSecond > 0 && summary.maxRSSKiB > 0)
  assert.match(summary.replayDigest, /^[a-f0-9]{64}$/)
  assert.equal(network.mock.callCount(), 0)
})

test('the stress CLI emits one JSON summary with a reproducible replay digest and rejects invalid sizes', () => {
  const { code, summary } = cli('8')
  assert.equal(code, 0)
  assert.equal(summary.contract, 'tsi.stress/1')
  assert.equal(summary.passed, true)
  assert.equal(summary.replayDigest, runStress(8).replayDigest)
  for (const args of [['0'], ['32769'], ['2', 'extra'], ['../secret']]) {
    const { code, summary } = cli(...args)
    assert.equal(code, 1)
    assert.equal(summary.passed, false)
    assert.equal(summary.error, 'invalid_count')
    assert.doesNotMatch(JSON.stringify(summary), /secret/)
  }
  for (const count of [null, -1, 0, 1.5, 32769, '10', Infinity]) assert.throws(() => runStress(count), RangeError)
})

test('stress rejects rehashed omissions, false clearance and loss of direct blocking evidence', () => {
  const faulty = mutate => (before, after) => {
    const { digest, ...body } = rankPair(before, after)
    if (body.blocks.length) mutate(body)
    return { ...body, digest: fingerprint(body) }
  }
  for (const [mutate, failure] of [
    [r => { r.status = 'REVIEWABLE' }, /status mismatch/],
    [r => { r.blocks = [] }, /block mismatch/],
    [r => { r.unresolved = [] }, /unresolved mismatch/],
    [r => { r.ranked.pop() }, /candidate/],
    [r => { r.ranked[0] = r.ranked[1] }, /candidate/],
    [r => { for (const row of r.ranked) row.direct = [] }, /direct blocker lost/],
    [r => { for (const row of r.ranked) row.checks = [] }, /citation lost/]
  ]) assert.throws(() => runStress(2, faulty(mutate)), failure)
})

test('stress distinguishes repeat instability from input row-order dependence', () => {
  for (const [at, expected] of [[2, /repeat mismatch/], [3, /row order mismatch/]]) {
    let calls = 0
    assert.throws(() => runStress(1, (before, after) => {
      const result = rankPair(before, after)
      if (++calls === at) result.ranked.reverse()
      return result
    }), expected)
  }
})
