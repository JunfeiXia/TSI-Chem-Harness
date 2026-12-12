// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { planRoutes, planSupplies } from '../src/core/planner.mjs'
import { assessPlant } from '../src/core/plant.mjs'

function exercise(targetId, routeId, { supply = 'expand', site = 'original', change = 'baseline' } = {}, changes = {}) {
  const plan = planRoutes(targetId, { supply })
  const route = plan.routes.find(r => r.id === routeId)
  const id = route.steps[0].inputs[0]
  const alternate = ['supplier', 'requalified'].includes(change)
  const source = {
    id, name: plan.molecules.find(m => m.id === id).name, scope: site, ref: 'demo/source',
    origin: supply === 'expand' ? 'make' : 'buy', supplier: alternate ? 'V2' : 'V1',
    lot: (alternate ? 'P2-' : 'P1-') + id, spec: change === 'spec' ? 'S2' : 'S1', ...changes
  }
  const options = { supply, site, change }
  const result = assessPlant(plan, route, options, source)
  const get = id => result.findings.find(f => f.id === id)
  return { ...result, plan, route, source, options, get }
}

test('every catalogue step has one asset, two checks and resolvable records across all plant scenarios', () => {
  const versions = new Map()
  for (const target of ['BA', 'EB', 'MS', 'PA']) for (const supply of planSupplies) {
    for (const site of ['original', 'transfer']) for (const routeId of ['A', 'B', 'C']) {
      for (const change of ['baseline', 'supplier', 'spec', 'requalified']) {
        const { route, findings, records, assets, get } = exercise(target, routeId, { supply, site, change })
        const refs = new Set(records.map(r => r.ref))
        assert.equal(refs.size, records.length)
        assert.deepEqual(new Set(findings.flatMap(f => f.refs)), refs)
        for (const record of records) {
          assert.ok(record.ref.startsWith('plant/' + target + '/' + routeId + '/'))
          if (versions.has(record.ref)) assert.deepEqual(versions.get(record.ref), record)
          versions.set(record.ref, record)
        }
        assert.equal(new Set(findings.map(f => f.id)).size, 7 + route.steps.length * 2)
        assert.equal(assets.length, route.steps.length)
        for (const [i, step] of route.steps.entries()) {
          const asset = assets[i]
          assert.equal(asset.step, step.id)
          assert.equal(asset.operation, step.template)
          assert.equal(asset.product, step.product)
          const fit = get('equipment.fit.' + step.id)
          const inspection = get('equipment.inspection.' + step.id)
          assert.equal(fit.step, step.id)
          assert.equal(inspection.step, step.id)
          assert.equal(inspection.status, site === 'transfer' ? 'UNKNOWN' : 'PASS')
          assert.deepEqual(asset.refs, [...fit.refs, ...inspection.refs])
          assert.equal(asset.refs.length, 3)
        }
        const reviewed = change === 'requalified' || (change === 'baseline' && supply === 'expand')
        if (site === 'transfer') {
          assert.ok(findings.filter(f => f.domain === 'equipment').every(f => f.status === 'UNKNOWN'))
          assert.equal(get('compliance.discharge').reason, 'scope_changed')
        } else if (!reviewed) {
          assert.equal(get('equipment.fit.' + route.steps[0].id).reason, 'scope_changed')
          assert.equal(get('equipment.shared').reason, 'scope_changed')
          assert.equal(get('compliance.risk').reason, 'scope_changed')
        } else if (routeId !== 'C' || target === 'PA') {
          assert.ok(findings.every(f => f.status === 'PASS'))
        } else {
          const gap = { BA: 'explicit_rejection', EB: 'receipt_only', MS: 'partial_volume' }[target]
          assert.deepEqual(findings.filter(f => f.status !== 'PASS').map(f => f.reason), [gap])
        }
      }
    }
  }
})

test('a new supplier and a different specification invalidate different evidence without rewriting records', () => {
  const original = exercise('EB', 'B')
  const supplier = exercise('EB', 'B', { change: 'supplier' })
  const spec = exercise('EB', 'B', { change: 'spec' })
  for (const changed of [supplier, spec]) {
    assert.deepEqual(changed.records, original.records)
    assert.equal(changed.get('equipment.fit.B1').status, 'UNKNOWN')
    for (const id of ['equipment.fit.B2', 'equipment.fit.B3', 'compliance.installation']) {
      assert.deepEqual(changed.get(id), original.get(id))
    }
    assert.equal(changed.get('compliance.operator').reason, 'scope_changed')
    assert.equal(changed.get('equipment.line').reason, 'scope_changed')
  }
  assert.equal(supplier.get('compliance.discharge').status, 'PASS')
  assert.equal(spec.get('compliance.discharge').status, 'UNKNOWN')
  const renewed = exercise('EB', 'B', { change: 'requalified' })
  assert.notDeepEqual(renewed.get('equipment.fit.B1').refs, original.get('equipment.fit.B1').refs)
  assert.deepEqual(renewed.get('equipment.inspection.B1'), original.get('equipment.inspection.B1'))
})

test('buying an acid renumbers the steps while retaining the remaining assets and their inspections', () => {
  const original = exercise('MS', 'C')
  const buy = exercise('MS', 'C', { supply: 'buy-acid' })
  const renewed = exercise('MS', 'C', { supply: 'buy-acid', change: 'requalified' })
  assert.deepEqual(buy.assets.map(a => a.asset), original.assets.slice(1).map(a => a.asset))
  assert.deepEqual(buy.get('equipment.inspection.C1').refs, original.get('equipment.inspection.C2').refs)
  assert.equal(buy.get('equipment.fit.C1').reason, 'scope_changed')
  assert.equal(buy.get('equipment.fit.C2').status, 'PASS')
  assert.equal(buy.get('equipment.line').status, 'UNKNOWN')
  assert.equal(renewed.get('equipment.fit.C1').status, 'CONDITIONAL')
  assert.equal(renewed.get('equipment.line').status, 'PASS')
})

test('an installation rejection takes precedence only within the recorded process and configuration', () => {
  for (const change of ['baseline', 'supplier', 'spec', 'requalified']) {
    const original = exercise('BA', 'C', { change })
    const transfer = exercise('BA', 'C', { change, site: 'transfer' })
    assert.equal(original.get('compliance.installation').status, 'BLOCK')
    assert.deepEqual(transfer.records, original.records)
    assert.ok(transfer.records.some(r => r.item === 'installation' && r.state === 'rejected'))
    assert.equal(transfer.get('compliance.installation').status, 'UNKNOWN')
    for (const key of ['configuration', 'path', 'outlet']) {
      assert.notEqual(transfer.scope[key], transfer.scope.historical[key])
    }
  }
  assert.equal(exercise('BA', 'C', { supply: 'buy-acid' }).get('compliance.installation').status, 'UNKNOWN')
})

test('the requalification fixture cannot certify an arbitrary supplied source or altered route', () => {
  const options = { change: 'requalified' }
  for (const patch of [{ id: 'another-material' }, { origin: 'buy' }, { supplier: 'V3' }, { spec: 'S2' }]) {
    const result = exercise('PA', 'A', options, patch)
    assert.equal(result.get('equipment.fit.A1').reason, 'scope_changed')
    assert.equal(result.get('compliance.operator').reason, 'scope_changed')
  }
  const run = exercise('PA', 'A', options)
  run.route.steps[0].product = run.plan.target
  assert.throws(() => assessPlant(run.plan, run.route, run.options, run.source), TypeError)
})
