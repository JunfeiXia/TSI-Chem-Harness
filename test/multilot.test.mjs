// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { lotScopes, reviewLots } from '../src/core/multilot.mjs'
import { reviewDossier } from '../src/intake.mjs'
import example from '../src/providers/dossier-example.json' with { type: 'json' }

const facts = () => structuredClone(example.tables)
const check = tables => reviewDossier({ contract: example.contract, tables })
const item = (report, id) => report.findings.find(f => f.id === id)
const gaps = report => report.findings.filter(f => f.status !== 'PASS').map(f => f.id)

test('every source lot, receiving position and intermediate batch is reconciled once', () => {
  const tables = facts()
  const report = reviewLots(tables)
  assert.deepEqual(tables, example.tables)
  assert.equal(report.authorized, false)
  assert.equal(report.status, 'REVIEWABLE')
  assert.equal(report.findings.length, 28)
  const originals = new Set(Object.values(tables).flat().map(r => r.ref))
  const ids = report.findings.map(f => f.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const f of report.findings) {
    assert.equal(f.status, 'PASS')
    assert.ok(f.refs.includes('F1') && f.refs.every(r => originals.has(r)))
  }
  assert.deepEqual(item(report, 'balance.allocation.B1').refs, ['F1', 'X1', 'N1', 'T1', 'N3', 'T2'])
  assert.equal(ids.filter(id => id.startsWith('balance.allocation.')).length, 5)
  assert.ok(!ids.includes('balance.allocation.B6'))
  assert.equal(ids.filter(id => id.startsWith('impurity.')).length, 7)
})

test('scope follows the material graph, not row order, unit spelling or administrative review state', () => {
  const t = facts()
  const original = lotScopes(t)
  Object.assign(t.sources[1], { amount: '50000', unit: 'mg' })
  Object.assign(t.uses[3], { amount: '0.050', unit: 'kg' })
  Object.assign(t.steps[1], { unit: 'mg', amount: '85000', residue: '5000',
    min: 2000, max: 4000, volumeUnit: 'mL' })
  for (const rows of Object.values(t)) rows.reverse()
  assert.deepEqual(lotScopes(t), original)
  assert.equal(check(t).status, 'REVIEWABLE')
  t.compliance[0].state = 'pending'
  t.inspections[0].state = 'withdrawn'
  t.supply[0].state = 'rejected'
  assert.deepEqual(lotScopes(t), original)
  t.scope[0].dossierId = 'E2'
  const copy = check(t)
  assert.notEqual(copy.scopes.line, original.line)
  assert.equal(item(copy, 'equipment.fit.T1').reason, 'scope_changed')
})

test('a change to one supplier reaches only the consuming branch, the merged step and the line', () => {
  const t = facts()
  t.sources[1].supplier = 'V3'
  const result = check(t)
  assert.equal(result.status, 'NEEDS_REVIEW')
  assert.deepEqual(gaps(result), ['supply.qualification.X2', 'equipment.fit.T2',
    'equipment.fit.T3', 'compliance.scope'])
  assert.equal(item(result, 'supply.qualification.X1').status, 'PASS')
  assert.ok(item(result, 'equipment.fit.T3').refs.includes('X2'))
  assert.ok(!item(result, 'equipment.fit.T1').refs.includes('X2'))
  assert.equal(item(result, 'equipment.inspection.T2').status, 'PASS')
  // The old approval and the old rejection cannot speak for this new source.
  t.equipment[1].state = t.compliance[0].state = t.supply[1].state = 'rejected'
  assert.equal(check(t).status, 'NEEDS_REVIEW')
  t.supply.push({ ...t.supply[1], ref: 'Z4', supplier: 'V3', state: 'verified' })
  for (const i of [1, 2]) {
    const old = t.equipment[i]
    t.equipment.push({ ...old, ref: 'C' + (i + 3), state: 'verified', scopeKey: result.scopes.steps[old.step] })
  }
  assert.deepEqual(gaps(check(t)), ['compliance.scope'])
  t.compliance.push({ ...t.compliance[0], ref: 'J2', state: 'verified', scopeKey: result.scopes.line })
  assert.equal(check(t).status, 'REVIEWABLE')
  assert.equal(t.compliance[0].state, 'rejected')
})

test('current negative evidence takes priority, missing and ambiguous approvals cannot grant coverage', () => {
  for (const [name, id] of [['equipment', 'equipment.fit.T1'], ['inspections', 'equipment.inspection.T1'],
    ['supply', 'supply.qualification.X1'], ['compliance', 'compliance.scope']]) {
    const t = facts()
    const list = t[name]
    const added = { ...list[0], ref: 'W9' }
    list.push(added)
    assert.equal(item(check(t), id).reason, 'ambiguous_records')
    added.state = 'rejected'
    const conflict = item(check(t), id)
    assert.equal(conflict.status, 'BLOCK')
    assert.ok(conflict.refs.includes('W9'))
    added.reviewer = null
    assert.equal(item(check(t), id).status, 'UNKNOWN')
    list.length = 0
    assert.equal(item(check(t), id).status, 'UNKNOWN')
  }
})

test('the same batch can be overdrawn across individually balanced steps', () => {
  const t = facts()
  t.uses[0].amount = '60.000001'
  t.steps[0].residue = '5.000001'
  const over = check(t)
  for (const s of t.steps) assert.equal(item(over, 'balance.step.' + s.ref).status, 'PASS')
  assert.equal(item(over, 'balance.allocation.B1').reason, 'overdrawn_lot')
  assert.equal(over.status, 'CONFLICT')
  t.steps[0].state = 'pending'
  assert.equal(item(check(t), 'balance.allocation.B1').status, 'UNKNOWN')
  t.uses[2].amount = '101'
  assert.equal(item(check(t), 'balance.allocation.B1').status, 'BLOCK')
  t.sources[0].state = 'withdrawn'
  assert.equal(item(check(t), 'balance.allocation.B1').status, 'UNKNOWN')
})

test('unaccounted stock and duplicated positions are checked independently from per-step totals', () => {
  const t = facts()
  t.uses[0].amount = '35'
  t.uses.push({ ...t.uses[0], amount: '25', ref: 'N8', low: '3', high: '4' })
  const split = check(t)
  assert.equal(split.domains.balance, 'REVIEWABLE')
  assert.equal(item(split, 'impurity.N1').status, 'PASS')
  assert.equal(item(split, 'impurity.N8').status, 'BLOCK')
  t.sources[0].amount = '101'
  assert.equal(item(check(t), 'balance.allocation.B1').reason, 'unaccounted_remainder')
  t.uses[4].amount = '64'
  t.steps[2].residue = '4'
  assert.equal(item(check(t), 'balance.allocation.B4').reason, 'unaccounted_remainder')
})

test('each receiving position uses its own measured lot and method, never a pooled estimate', () => {
  for (const [change, status, reason] of [
    [{ high: '4' }, 'CONDITIONAL', 'partial_coverage'],
    [{ low: '4', high: '5' }, 'BLOCK', 'disjoint'],
    [{ method: 'M2' }, 'BLOCK', 'different_method'],
    [{ low: null, high: null, method: null, analyte: null }, 'UNKNOWN', 'missing_assay_or_limits']
  ]) {
    const t = facts()
    Object.assign(t.sources[2], change)
    const result = check(t)
    for (const id of ['impurity.N2', 'impurity.N7']) {
      assert.equal(item(result, id).reason, reason)
      assert.equal(item(result, id).status, status)
    }
    assert.equal(item(result, 'impurity.N5').status, 'PASS')
    t.sources[2].reviewer = null
    assert.equal(item(check(t), 'impurity.N2').status, 'UNKNOWN')
  }
})

test('matching scope, capacity, inspection and dates remain separate gates', () => {
  const t = facts()
  Object.assign(t.equipment[0], { min: 3000, max: 6000, volumeUnit: 'mL' })
  t.inspections[1].until = '2026-11-02'
  t.compliance[0].until = '2026-10-31'
  const result = check(t)
  assert.equal(item(result, 'equipment.fit.T1').status, 'CONDITIONAL')
  assert.equal(item(result, 'equipment.inspection.T2').status, 'CONDITIONAL')
  assert.equal(item(result, 'compliance.scope').status, 'UNKNOWN')
  t.equipment[0].min = 4001
  assert.equal(item(check(t), 'equipment.fit.T1').status, 'BLOCK')
  t.equipment[0].scopeKey = null
  assert.equal(item(check(t), 'equipment.fit.T1').status, 'UNKNOWN')
  t.scope[0].line = 'L2'
  const moved = check(t)
  assert.equal(moved.domains.supply, 'REVIEWABLE')
  assert.equal(gaps(moved).length, 7)
})
