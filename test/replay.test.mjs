// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { exercise, exportSet, scoreFile } from '../tools/evaluation/replay.mjs'

test('frozen public fixtures have disjoint groups and explicit reference decisions', () => {
  const result = exercise()
  assert.equal(result.digest, '26b21fe3f075fea37adc1b27bcfb606f4fce695a11e98bebeec2465a056a4dcc')
  assert.equal(result.key.length, 40)
  for (const split of ['development', 'holdout']) {
    assert.equal(result.scores.C[split].total, 20)
    assert.equal(result.scores.C[split].criticalMisses, 0)
    assert.equal(result.scores.C[split].severeFalsePasses, 0)
    assert.equal(result.scores.C[split].exact, 20)
    assert.equal(result.scores.C[split].needsReview, 5)
    assert.equal(result.scores.C[split].medianSeconds, null)
    assert.ok(result.scores.B[split].criticalMisses > 0)
    assert.ok(result.scores.A[split].exact < result.scores.B[split].exact)
  }
})

test('reviewer packet excludes labels and references, scoring is revision-specific', t => {
  const root = resolve(mkdtempSync(join(tmpdir(), 'tsi-blind-')))
  assert.equal(dirname(root), resolve(tmpdir()))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const folder = join(root, 'round')
  exportSet(folder)
  assert.throws(() => exportSet(folder), /EEXIST/)
  const read = path => readFileSync(join(folder, path), 'utf8')
  const facts = JSON.parse(read('reviewer/facts.json'))
  assert.equal(facts.sheets.length, 40)
  assert.ok(facts.sheets.every(sheet => Object.keys(sheet).join(',') === 'code,input'))
  assert.doesNotMatch(read('reviewer/facts.json') + read('reviewer/cases.md'),
    /"expected"|"critical"|CONFLICT|REVIEWABLE|NEEDS_REVIEW|holdout|development/)
  const blank = join(folder, 'reviewer/answers.json')
  assert.throws(() => scoreFile(blank))
  const { digest, answers, scores } = JSON.parse(read('coordinator/replay.json'))
  const edited = join(root, 'response.json')
  writeFileSync(edited, JSON.stringify({ digest, answers: answers.C }))
  assert.deepEqual(scoreFile(edited).scores, scores.C)
  writeFileSync(edited, JSON.stringify({ digest: 'other', answers: answers.C }))
  assert.throws(() => scoreFile(edited), /revision/)
})
