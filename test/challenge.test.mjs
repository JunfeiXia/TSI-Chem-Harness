// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { reviewScopes } from '../src/core/review-scope.mjs'
import { reviewDossier } from '../src/intake.mjs'
import { challengeCases } from '../src/providers/challenge.mjs'
import example from '../src/providers/dossier-example.json' with { type: 'json' }

const unique = list => [...new Set(list)].sort()
const catalogue = challengeCases()
const groups = ['supplier', 'equipment', 'line', 'compound']
const statuses = ['REVIEWABLE', 'NEEDS_REVIEW', 'CONFLICT']
const baseline = reviewDossier(example)
const originalTasks = new Map(reviewScopes(baseline).map(t => [t.id, t.digest]))

// A renamed supplier or a fresh evidence hash alone cannot create a new case.
// Preserve the original E1 identities and replace all newly invented IDs.
const existing = new Set(Object.values(example.tables).flat().flatMap(row => Object.values(row)))
function businessSignature(tables) {
  const mask = (k, v) => {
    if (k === 'scopeKey' || k === 'reviewer') return v !== null
    if (typeof v === 'string' && /^[A-Z]{1,4}\d+$/.test(v) && !existing.has(v)) return '<new>'
    return v
  }
  return JSON.stringify(Object.entries(tables).map(([table, rows]) =>
    [table, rows.map(row => JSON.stringify(row, mask)).sort()]))
}

test('the fixed challenge has fresh independent inputs and no clones across splits after masking new IDs', () => {
  const copy = challengeCases()
  assert.deepEqual(copy, catalogue)
  assert.equal(catalogue.length, 72)
  assert.equal(unique(catalogue.map(x => x.title)).length, 72)
  const signatures = new Map()
  for (const [i, c] of copy.entries()) {
    assert.equal(c.id, 'K' + String(i + 1).padStart(3, '0'))
    assert.match(c.title, /[\u4e00-\u9fff]/)
    assert.deepEqual(c.before, example)
    assert.notStrictEqual(c.before.tables.steps, c.after.tables.steps)
    const key = businessSignature(reviewDossier(c.after).tables)
    assert.notEqual(key, businessSignature(baseline.tables), c.id)
    assert.equal(signatures.has(key), false, c.id + ' duplicates ' + signatures.get(key))
    signatures.set(key, c.id)
  }
  copy[0].before.tables.steps[0].lot = 'B99'
  copy[0].after.tables.uses[0].lot = 'B99'
  copy[0].expected.recheck.length = 0
  assert.deepEqual(copy[1], catalogue[1])
  assert.deepEqual(challengeCases(), catalogue)
})

test('every category has dev and holdout coverage for complete, incomplete and conflicting evidence', () => {
  for (const group of groups) {
    for (const [split, total] of [['dev', 12], ['holdout', 6]]) {
      const cases = catalogue.filter(c => c.group === group && c.split === split)
      assert.equal(cases.length, total)
      assert.deepEqual(unique(cases.map(c => c.expected.status)), statuses.toSorted())
    }
  }
  const counts = key => catalogue.reduce((sum, c) => sum + c.expected[key].length, 0)
  assert.deepEqual(['blocks', 'unresolved', 'recheck'].map(counts), [33, 113, 668])
})

for (const group of groups) {
  test(group + ' · replay all target checks and independently specified task invalidations', () => {
    assert.equal(baseline.status, 'REVIEWABLE')
    assert.equal(originalTasks.size, 14)
    for (const { id, before, after, expected } of catalogue.filter(c => c.group === group)) {
      assert.deepEqual(before, example, id)
      assert.equal(after.contract, 'tsi.intake/1', id)
      const report = reviewDossier(after)
      assert.equal(report.authorized, false, id)
      assert.equal(report.synthetic, true, id)
      assert.equal(report.dossierId, 'E1', id)
      assert.equal(report.status, expected.status, id)
      assert.deepEqual(report.findings.filter(f => f.status === 'BLOCK').map(f => f.id).sort(), expected.blocks, id)
      assert.deepEqual(report.findings.filter(f => f.status !== 'PASS').map(f => f.id).sort(), expected.unresolved, id)
      assert.ok(expected.blocks.every(k => expected.unresolved.includes(k)), id)
      const tasks = reviewScopes(report)
      assert.deepEqual(tasks.map(t => t.id), [...originalTasks.keys()], id)
      assert.deepEqual(tasks.filter(t => t.digest !== originalTasks.get(t.id)).map(t => t.id).sort(), expected.recheck, id)
      assert.ok(tasks.every(t => !t.unresolved.length || expected.recheck.includes(t.id)), id)
    }
  })
}

test('edge cases distinguish shared stock, methods, overlapping documents and a source without consumers', () => {
  const get = id => catalogue.find(c => c.id === id)
  assert.equal(get('K009').after.tables.sources.length, 4)
  assert.equal(new Set(get('K063').after.tables.sources.map(s => s.supplier)).size, 3)
  const method = reviewDossier(get('K013').after).findings.find(f => f.id === 'impurity.N4')
  assert.equal(method.reason, 'different_method')
  assert.equal(method.status, 'BLOCK')
  const conflict = reviewDossier(get('K036').after).findings.find(f => f.id === 'equipment.fit.T2')
  assert.equal(conflict.reason, 'explicit_rejection')
  assert.equal(conflict.status, 'BLOCK')
  assert.equal(get('K050').expected.unresolved.length, 6)
  assert.equal(get('K051').expected.unresolved.length, 0)
  const shared = get('K066')
  const { uses, steps } = shared.after.tables
  const total = filter => uses.filter(filter).reduce((sum, u) => sum + Number(u.amount), 0)
  assert.equal(total(u => u.step === 'T1'), Number(steps[0].amount) + Number(steps[0].residue))
  assert.equal(total(u => u.lot === 'B1'), 101)
  assert.equal(total(u => u.lot === 'B3'), 29)
  assert.deepEqual(shared.expected.blocks, ['balance.allocation.B1'])
  assert.deepEqual(shared.expected.unresolved, ['balance.allocation.B1', 'balance.allocation.B3'])
  assert.deepEqual(get('K072').expected.recheck, ['ehs.all', 'equipment.T3', 'procurement.all'])
})
