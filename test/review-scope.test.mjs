// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { reviewRoles, reviewScopes } from '../src/core/review-scope.mjs'
import { fingerprint } from '../src/core/transfer.mjs'
import { demoInput, revisionIds } from '../src/dossier.mjs'
import { reviewDossier } from '../src/intake.mjs'

function dossier(id, edit = () => {}) {
  const data = demoInput(id)
  edit(data.tables)
  return reviewDossier(data)
}

const forCheck = (tasks, id) => tasks.filter(t => t.unresolved.includes(id)).map(t => t.id)
function compare(left, right, same) {
  const before = new Map(left.map(t => [t.id, t.digest]))
  return right.filter(t => (before.get(t.id) === t.digest) === same).map(t => t.id)
}
const stale = edit => compare(reviewScopes(dossier('R1')), reviewScopes(dossier('R1', edit)), false)

test('six roles own every finding and every open issue, with traceable, stable scopes', () => {
  assert.ok(Object.isFrozen(reviewRoles))
  assert.deepEqual(reviewRoles, ['research', 'process', 'equipment', 'quality', 'ehs', 'procurement'])
  for (const id of revisionIds) {
    const report = dossier(id)
    const snapshot = structuredClone(report)
    const tasks = reviewScopes(report)
    assert.deepEqual(report, snapshot)
    assert.equal(tasks.length, 14)
    assert.equal(new Set(tasks.map(t => t.digest)).size, tasks.length)
    assert.deepEqual([...new Set(tasks.map(t => t.role))], reviewRoles)
    assert.deepEqual(tasks.map(t => t.id), reviewRoles.flatMap(r =>
      ['ehs', 'procurement'].includes(r) ? [r + '.all'] : ['T1', 'T2', 'T3'].map(s => r + '.' + s)))
    const all = new Map(report.findings.map(f => [f.id, f]))
    assert.deepEqual(new Set(tasks.flatMap(t => t.checks)), new Set(all.keys()))
    for (const t of tasks) {
      assert.equal(t.id, t.role + '.' + (t.step ?? 'all'))
      assert.match(t.digest, /^[0-9a-f]{64}$/)
      assert.ok(t.checks.length > 0)
      assert.deepEqual(t.checks, [...new Set(t.checks)].sort())
      assert.deepEqual(t.unresolved, t.checks.filter(k => all.get(k).status !== 'PASS'))
      assert.deepEqual(t.refs, [...new Set(t.checks.flatMap(k => all.get(k).refs))].sort())
    }
    const reversed = dossier(id, tables => Object.values(tables).forEach(rows => rows.reverse()))
    assert.deepEqual(reviewScopes(reversed), tasks)
  }
})

test('changing one source invalidates both affected generations but spares the parallel branch', () => {
  const [initial, switched, renewed] = ['R1', 'R2', 'R3'].map(id => reviewScopes(dossier(id)))
  assert.deepEqual(compare(initial, switched, true), ['research.T1', 'process.T1', 'equipment.T1', 'quality.T1'])
  assert.deepEqual(forCheck(switched, 'supply.qualification.X2'), ['quality.T2', 'quality.T3', 'procurement.all'])
  assert.deepEqual(forCheck(switched, 'equipment.fit.T3'), ['equipment.T3', 'ehs.all'])
  assert.deepEqual(forCheck(switched, 'compliance.scope'), ['ehs.all'])
  assert.deepEqual(compare(switched, renewed, false),
    ['equipment.T2', 'equipment.T3', 'quality.T2', 'quality.T3', 'ehs.all', 'procurement.all'])
  assert.equal(renewed.flatMap(t => t.unresolved).length, 0)
  assert.ok(renewed.find(t => t.id === 'quality.T3').refs.includes('Z4'))
})

test('a changed original invalidates only its owners even when the check stays PASS', () => {
  assert.deepEqual(stale(t => { t.inspections[1].reviewer = 'U7' }), ['equipment.T2', 'ehs.all'])
  assert.deepEqual(stale(t => { t.equipment[1].max = 7 }), ['equipment.T2', 'ehs.all'])
  assert.deepEqual(stale(t => { t.compliance[0].until = '2026-12-12' }), ['ehs.all'])
  assert.deepEqual(stale(t => { t.supply[1].reviewer = 'U7' }), ['quality.T2', 'quality.T3', 'procurement.all'])
  assert.deepEqual(stale(t => { t.sources[1].high = '2.5' }),
    ['research.T2', 'research.T3', 'quality.T2', 'quality.T3'])
})

test('a narrower receiving interval affects the actual producer and receiver on either side of a merge', () => {
  const after = reviewScopes(dossier('R1', t => { t.uses.find(u => u.ref === 'N5').high = '1.5' }))
  const expected = ['research.T1', 'research.T3', 'quality.T1', 'quality.T3']
  assert.deepEqual(forCheck(after, 'impurity.N5'), expected)
  assert.deepEqual(compare(reviewScopes(dossier('R1')), after, false), expected)
  const pending = reviewScopes(dossier('R1', t => { t.steps[2].state = 'pending' }))
  assert.deepEqual(forCheck(pending, 'impurity.N5'), expected)
  assert.deepEqual(forCheck(pending, 'balance.allocation.B4'), ['process.T1', 'process.T3', 'ehs.all'])
})

test('an overdraw belongs to each co-recipient and its downstream, even if local balances still pass', () => {
  const [base, excess, transfer] = ['R3', 'R4', 'R5'].map(id => reviewScopes(dossier(id)))
  assert.deepEqual(compare(base, excess, true), ['research.T2', 'equipment.T2', 'quality.T2'])
  const owners = ['process.T1', 'process.T2', 'process.T3', 'ehs.all', 'procurement.all']
  assert.deepEqual(forCheck(excess, 'balance.allocation.B1'), owners)
  assert.deepEqual(forCheck(transfer, 'balance.allocation.B1'), owners)
  assert.deepEqual(compare(excess, transfer, true), [])
})

test('an unused source still has owners, and an additional downstream step inherits supplier issues', () => {
  const report = dossier('R2', t => {
    t.sources.push({ ...t.sources[0], ref: 'X4', lot: 'B8' })
    t.steps.push({ ...t.steps[2], ref: 'T4', seq: 4, asset: 'A4', lot: 'B9', residue: '0' })
    t.uses.push({ ...t.uses[4], ref: 'N8', step: 'T4', lot: 'B6', amount: '165' })
  })
  const tasks = reviewScopes(report)
  assert.equal(tasks.length, 18)
  assert.deepEqual(forCheck(tasks, 'balance.allocation.B8'), ['ehs.all', 'procurement.all'])
  assert.deepEqual(forCheck(tasks, 'supply.qualification.X4'), ['procurement.all'])
  assert.deepEqual(forCheck(tasks, 'supply.qualification.X2'),
    ['quality.T2', 'quality.T3', 'quality.T4', 'procurement.all'])
  assert.deepEqual(forCheck(tasks, 'equipment.fit.T4'), ['equipment.T4', 'ehs.all'])
  assert.deepEqual(forCheck(tasks, 'equipment.inspection.T4'), ['equipment.T4', 'ehs.all'])
})

test('a removed or downgraded issue is rejected even with a freshly computed report hash', () => {
  for (const edit of [
    r => { r.findings = r.findings.filter(f => f.status === 'PASS') },
    r => { r.findings.find(f => f.status === 'BLOCK').status = 'PASS' },
    r => { r.tables.sources[0].amount = '101' },
    r => { r.authorized = true },
  ]) {
    const { digest, ...report } = dossier('R4')
    edit(report)
    assert.throws(() => reviewScopes({ ...report, digest: fingerprint(report) }), TypeError)
  }
})
