// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { caseReview, challengeIds } from '../src/batch.mjs'
import { batchPredictions, evaluateBatch, initialScorecard, scoreBatch } from '../src/core/scorecard.mjs'
import { fingerprint } from '../src/core/transfer.mjs'

const predictions = batchPredictions()
const current = scoreBatch(predictions)
const measure = (count, total) => ({ count, total, rate: total === 0 ? null : count / total })
const row = (list, id) => list.find(r => r.id === id)

test('public replay exposes isolated synthetic records, no answer key or scripted votes', () => {
  const ids = challengeIds()
  assert.equal(ids.length, 72)
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual(predictions.map(p => p.id), ids)
  assert.equal(new Set(predictions.map(p => p.digest)).size, ids.length)
  assert.notEqual(current.rows[0].actual, predictions[0])
  assert.notEqual(current.rows[0].actual.recheck, predictions[0].recheck)
  for (const id of ids) {
    const view = caseReview(id)
    assert.deepEqual(Object.keys(view).sort(), ['after', 'before', 'change', 'group', 'id', 'split', 'title'])
    assert.doesNotMatch(JSON.stringify(view), /"(expected|dual|votes|secret|answer|decisions|errors)":/)
    assert.equal(view.id, id)
    assert.equal(view.change.authorized, false)
    assert.equal(view.change.synthetic, true)
    assert.equal(view.change.before.digest, view.before.digest)
    assert.equal(view.change.after.digest, view.after.digest)
    assert.equal(view.change.after.version, 4)
    assert.equal(view.change.round, 2)
    assert.deepEqual(view.change.submitted, [])
    const continued = view.change.tasks.filter(t => t.opinion)
    assert.deepEqual(continued.map(t => t.id).sort(), row(predictions, id).retained)
    assert.ok(continued.every(t => t.disposition === 'RETAINED' && t.opinion.version === 3 &&
      t.opinion.digest === t.digest && t.opinion.binding !== view.change.binding && !t.unresolved.length))
  }
  ids.pop()
  const copy = caseReview('K001')
  copy.after.tables.scope[0].line = 'L99'
  copy.change.tasks.length = 0
  assert.equal(challengeIds().length, 72)
  assert.equal(caseReview('K001').after.tables.scope[0].line, 'L1')
  assert.equal(caseReview('K001').change.tasks.length, 14)
  for (const invalid of ['K000', 'K073', 'k001', '../secret', ['K001'], null]) {
    assert.throws(() => caseReview(invalid), RangeError)
  }
})

test('first-pass disagreement is confined to the K013 label and leaves all predictions unchanged', () => {
  const input = structuredClone(predictions)
  const first = initialScorecard(input)
  assert.deepEqual(input, predictions)
  assert.equal(first.status, 'FAIL')
  assert.deepEqual(first.total.exact, measure(71, 72))
  assert.deepEqual(first.total.status, measure(71, 72))
  assert.equal(first.total.matrix.NEEDS_REVIEW.CONFLICT, 1)
  assert.deepEqual(first.rows.filter(r => !r.exact).map(r => r.id), ['K013'])
  const issue = row(first.rows, 'K013')
  assert.equal(issue.expected.status, 'NEEDS_REVIEW')
  assert.equal(issue.actual.status, 'CONFLICT')
  assert.deepEqual(issue.errors, { missedBlocks: [], extraBlocks: ['impurity.N4'],
    missing: [], extra: [], wrongCarry: [], extraReview: [] })
  assert.deepEqual(first.rows.map(r => r.actual), current.rows.map(r => r.actual))
  assert.equal(first.predictionDigest, fingerprint(predictions))
  assert.equal(first.predictionDigest, current.predictionDigest)
  assert.notEqual(first.suiteDigest, current.suiteDigest)
  assert.equal(current.status, 'PASS')
  assert.equal(current.contract, 'tsi.scorecard/1')
  assert.equal(current.synthetic, true)
  assert.equal(current.authorized, false)
  assert.deepEqual(current.total.exact, measure(72, 72))
  assert.deepEqual(scoreBatch(predictions.toReversed()), current)
  assert.deepEqual(evaluateBatch(), current)
  for (const { digest, ...body } of [first, current]) assert.equal(digest, fingerprint(body))
})

test('groups, splits and the scripted pair exercise use their own denominators', () => {
  const { total, groups, splits, rows } = current
  for (const [m, clean, gaps, conflicts, blocks, recheck] of [
    [total, 24, 23, 25, 33, 668], [groups.supplier, 6, 5, 7, 8, 161],
    [groups.equipment, 6, 6, 6, 6, 60], [groups.line, 6, 6, 6, 9, 252],
    [groups.compound, 6, 6, 6, 10, 195], [splits.dev, 16, 16, 16, 20, 441], [splits.holdout, 8, 7, 9, 13, 227],
  ]) {
    assert.equal(m.cases, clean + gaps + conflicts)
    assert.equal(m.tasks, m.cases * 14)
    assert.deepEqual(m.status, measure(m.cases, m.cases))
    assert.equal(m.matrix.REVIEWABLE.REVIEWABLE, clean)
    assert.equal(m.matrix.NEEDS_REVIEW.NEEDS_REVIEW, gaps)
    assert.equal(m.matrix.CONFLICT.CONFLICT, conflicts)
    assert.deepEqual(m.missedConflicts, measure(0, conflicts))
    assert.deepEqual(m.missedBlocks, measure(0, blocks))
    assert.deepEqual(m.extraBlocks, measure(0, blocks))
    assert.deepEqual(m.falseClear, measure(0, conflicts + gaps))
    assert.deepEqual(m.falseAlarm, measure(0, clean))
    assert.deepEqual(m.wrongCarry, measure(0, recheck))
    assert.deepEqual(m.extraReview, measure(0, m.tasks - recheck))
    assert.equal(m.missingPairs, m.cases / 6)
    assert.equal(m.citationOnly, m.cases / 6)
    assert.deepEqual(m.scriptedDisputes, measure(m.cases / 3, m.cases - m.missingPairs))
  }
  assert.deepEqual(groups.line.extraReview, { count: 0, total: 0, rate: null })
  assert.ok(rows.every(r => r.dual.mode === 'scripted'))
  assert.equal(rows.filter(r => r.dual.cause === 'verdict').length, 12)
  assert.equal(rows.filter(r => r.dual.cause === 'citation').length, 12)
})

test('incomplete, duplicated, mismatched or inconsistent predictions cannot be scored', () => {
  for (const edit of [
    p => p.pop(), p => { delete p[0] }, p => { p[0] = p[1] }, p => { p[0].id = 'K999' },
    p => { p[0].digest = p[1].digest }, p => { delete p[0].digest },
    p => { p[0].status = 'APPROVED' }, p => { p[0].status = 'CONFLICT' },
    p => { p[1].status = 'REVIEWABLE' }, p => { p[2].unresolved = [] },
    p => { p[1].unresolved.push('not-a-finding') }, p => { p[0].recheck[0] = 'unknown.all' },
    p => { p[0].retained[0] = p[0].recheck[0] }, p => { p[0].retained.pop() },
  ]) {
    const input = structuredClone(predictions)
    edit(input)
    assert.throws(() => scoreBatch(input))
  }
  for (const key of ['blocks', 'unresolved', 'recheck', 'retained']) {
    for (const edit of [r => { delete r[key] }, r => { delete r[key][0] }, r => r[key].push(r[key][0])]) {
      const input = structuredClone(predictions)
      edit(input.find(r => r[key].length))
      assert.throws(() => scoreBatch(input), key)
    }
  }
})

test('false clearance, false alarms and missed conflicts count distinct directions of error', () => {
  const p = structuredClone(predictions)
  Object.assign(row(p, 'K001'), { status: 'NEEDS_REVIEW', unresolved: ['equipment.fit.T2'] })
  Object.assign(row(p, 'K002'), { status: 'REVIEWABLE', unresolved: [] })
  Object.assign(row(p, 'K003'), { status: 'REVIEWABLE', unresolved: [], blocks: [] })
  Object.assign(row(p, 'K005'), { status: 'CONFLICT', blocks: ['supply.qualification.X2'] })
  Object.assign(row(p, 'K006'), { status: 'NEEDS_REVIEW', blocks: [] })
  const { total, rows, status, groups, splits } = scoreBatch(p)
  assert.equal(status, 'FAIL')
  assert.deepEqual(total.status, measure(67, 72))
  assert.deepEqual(total.falseClear, measure(2, 48))
  assert.deepEqual(total.falseAlarm, measure(1, 24))
  assert.deepEqual(total.missedConflicts, measure(2, 25))
  assert.deepEqual(total.missedBlocks, measure(2, 33))
  assert.deepEqual(total.extraBlocks, measure(1, 32))
  assert.deepEqual(groups.supplier.falseClear, measure(2, 12))
  assert.deepEqual(splits.dev.falseClear, measure(2, 32))
  assert.deepEqual(splits.holdout.falseClear, measure(0, 16))
  assert.deepEqual(row(rows, 'K001').errors.extra, ['equipment.fit.T2'])
  assert.deepEqual(row(rows, 'K002').errors.missing, row(predictions, 'K002').unresolved)
  assert.deepEqual(row(rows, 'K003').errors.missedBlocks, ['supply.qualification.X1'])
  assert.deepEqual(row(rows, 'K005').errors.extraBlocks, ['supply.qualification.X2'])
  assert.deepEqual(row(rows, 'K006').errors.missing, [])
})

test('a second blocking item cannot hide an omitted block when overall status and unresolved IDs agree', () => {
  const p = structuredClone(predictions)
  const target = row(p, 'K008')
  assert.deepEqual(target.blocks, ['impurity.N1', 'impurity.N3'])
  target.blocks.pop()
  const report = scoreBatch(p)
  assert.equal(report.status, 'FAIL')
  assert.deepEqual(report.total.status, measure(72, 72))
  assert.deepEqual(report.total.exact, measure(71, 72))
  assert.deepEqual(report.total.missedConflicts, measure(0, 25))
  assert.deepEqual(report.total.missedBlocks, measure(1, 33))
  assert.deepEqual(row(report.rows, 'K008').errors.missedBlocks, ['impurity.N3'])
  assert.deepEqual(row(report.rows, 'K008').errors.missing, [])
  for (const r of p) if (r.blocks.length) Object.assign(r, { blocks: [], status: 'NEEDS_REVIEW' })
  const allMissed = scoreBatch(p)
  assert.deepEqual(allMissed.total.missedBlocks, measure(33, 33))
  assert.deepEqual(allMissed.total.extraBlocks, { count: 0, total: 0, rate: null })
  assert.deepEqual(allMissed.total.falseClear, measure(0, 48))
})

test('identity swaps are detected even with unchanged task counts and correct dossier status', () => {
  const p = structuredClone(predictions)
  const { recheck, retained } = row(p, 'K001')
  recheck[recheck.indexOf('quality.T2')] = 'equipment.T1'
  retained[retained.indexOf('equipment.T1')] = 'quality.T2'
  const report = scoreBatch(p)
  assert.equal(report.status, 'FAIL')
  assert.deepEqual(report.total.status, measure(72, 72))
  assert.deepEqual(report.total.exact, measure(71, 72))
  assert.deepEqual(report.total.wrongCarry, measure(1, 668))
  assert.deepEqual(report.total.extraReview, measure(1, 340))
  assert.deepEqual(row(report.rows, 'K001').errors.wrongCarry, ['quality.T2'])
  assert.deepEqual(row(report.rows, 'K001').errors.extraReview, ['equipment.T1'])
})

test('CLI exports reproducible artifacts to new directories and refuses to overwrite a prior run', t => {
  const root = mkdtempSync(join(tmpdir(), 'tsi-batch-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cli = fileURLToPath(new URL('../src/batch-cli.mjs', import.meta.url))
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' })
  const { rows, ...summary } = current
  const first = run('first')
  assert.equal(first.status, 0, first.stderr)
  assert.deepEqual(JSON.parse(first.stdout), summary)
  assert.equal(run().stdout, first.stdout)
  const files = ['briefs.json', 'cases.json', 'desk.html', 'differences.json', 'initial.json', 'predictions.json', 'scorecard.json']
  const read = (dir, file) => readFileSync(join(root, dir, file), 'utf8')
  const json = name => JSON.parse(read('first', name + '.json'))
  assert.deepEqual(readdirSync(join(root, 'first')).sort(), files)
  assert.deepEqual(json('scorecard'), current)
  assert.deepEqual(json('initial'), initialScorecard(predictions))
  assert.deepEqual(json('predictions'), predictions)
  assert.equal(fingerprint(json('cases')), current.suiteDigest)
  assert.deepEqual(json('differences'), [])
  assert.equal(json('briefs').length, rows.length)
  const snapshot = files.map(f => read('first', f))
  const second = run('second')
  assert.equal(second.status, 0, second.stderr)
  assert.equal(second.stdout, first.stdout)
  assert.deepEqual(files.map(f => read('second', f)), snapshot)
  // Identical regenerated bytes alone do not prove an earlier copy survived.
  writeFileSync(join(root, 'first', 'cases.json'), 'locally edited copy')
  const modified = files.map(f => read('first', f))
  assert.equal(run('first').status, 2)
  assert.deepEqual(files.map(f => read('first', f)), modified)
  assert.equal(run('a', 'b').status, 2)
  assert.deepEqual(readdirSync(root).sort(), ['first', 'second'])
})
