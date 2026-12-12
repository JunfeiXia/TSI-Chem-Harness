// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { assessMaterials } from '../src/core/materials.mjs'
import { planRoutes, planSupplies } from '../src/core/planner.mjs'
import { materialDossier } from '../src/providers/materials.mjs'
import catalog from '../src/providers/molecules.json' with { type: 'json' }

test('each actual step input has independent lab and pilot checks backed by resolvable records', () => {
  for (const target of catalog.targets) for (const supply of planSupplies) {
    const plan = planRoutes(target.id, { supply })
    for (const route of plan.routes) for (const change of ['baseline', 'supplier', 'spec', 'requalified']) {
      const options = { supply, change, site: 'original' }
      const { source, links, findings, records } = assessMaterials(plan, route, options)
      const allRefs = new Set(records.map(r => r.ref))
      assert.equal(records.length, allRefs.size)
      assert.equal(new Set(findings.map(f => f.id)).size, findings.length)
      for (const item of [...links, ...findings]) {
        assert.ok(item.refs.length && item.refs.every(ref => allRefs.has(ref)))
      }
      assert.ok(allRefs.has(source.ref))
      assert.equal(source.id, supply === 'buy-acid' ? plan.acid : route.steps[0].inputs[0])
      assert.equal(source.supplier, ['supplier', 'requalified'].includes(change) ? 'V2' : 'V1')
      assert.equal(source.spec, change === 'spec' ? 'S2' : 'S1')
      assert.deepEqual(links.map(l => [l.to, l.position, l.material, l.from]),
        route.steps.flatMap(s => s.inputs.map((k, i) => [s.id, i + 1, k,
          route.steps.find(p => p.product === k)?.id ?? null])))
      for (const link of links) {
        assert.notEqual(link.lot, link.labLot)
        assert.ok(['lab', 'pilot'].every(stage => findings.some(f => f.id === 'handoff.' + stage + '.' + link.id)))
      }
      const issues = findings.filter(f => f.status !== 'PASS')
      const unresolved = change === 'supplier' || (supply === 'buy-acid' && change !== 'requalified')
      if (unresolved) {
        assert.deepEqual(new Set(issues.map(f => f.domain)), new Set(['handoff', 'supply']))
        assert.ok(issues.every(f => f.status === 'UNKNOWN'))
      } else if (change === 'spec') {
        assert.ok(issues.some(f => f.status === 'BLOCK' && f.details.area.reason === 'disjoint'))
      } else assert.deepEqual(issues, [])
      assert.ok(issues.every(f => f.step === route.steps[0].id))

      const other = assessMaterials(plan, route, { ...options, site: 'transfer' })
      assert.deepEqual(other.records, records)
      const local = f => !f.id.startsWith('handoff.pilot.')
      assert.deepEqual(other.findings.filter(local), findings.filter(local))
      assert.ok(other.findings.filter(f => !local(f))
        .every(f => f.status === 'UNKNOWN' && f.reason === 'scope_changed'))
    }
  }
})

test('C retains both acid positions with a single allocation and one supplier check per external lot', () => {
  for (const supply of planSupplies) {
    const plan = planRoutes('MS', { supply })
    const { links, records, findings } = assessMaterials(plan, plan.routes[2], {
      supply, change: 'requalified', site: 'original'
    })
    const acid = links.filter(l => l.material === plan.acid)
    assert.deepEqual(acid.map(l => l.position), [1, 2])
    const rows = records.filter(r => r.kind === 'allocation' && r.material === plan.acid)
    assert.equal(rows.length, 1)
    assert.deepEqual(rows[0].positions, [1, 2])
    assert.equal(acid[0].lot, acid[1].lot)
    assert.equal(acid[0].labLot, acid[1].labLot)
    assert.equal(acid[0].refs[0], acid[1].refs[0])
    assert.equal(findings.filter(f => f.domain === 'supply').length,
      new Set(links.filter(l => !l.from).map(l => l.lot)).size)
  }
})

test('old supplier records and in-house records do not qualify a proposed purchase', () => {
  for (const supply of planSupplies) {
    const plan = planRoutes('PA', { supply })
    const run = change => assessMaterials(plan, plan.routes[0], { supply, change, site: 'original' })
    const before = run('baseline')
    const changed = run('supplier')
    const qualified = run('requalified')
    const lab = report => report.records.find(r => r.kind === 'lab' && r.material === report.source.id)
    assert.equal(lab(before).supplier, supply === 'buy-acid' ? null : 'V1')
    assert.deepEqual(lab(changed), lab(before))
    assert.notEqual(lab(changed).lot, changed.source.lot)
    assert.equal(lab(qualified).supplier, 'V2')
    assert.equal(lab(qualified).lot, changed.source.lot)
    assert.notEqual(lab(qualified).ref, lab(changed).ref)
    assert.notEqual(lab(qualified).labLot, lab(changed).labLot)
  }
})

test('proposals retain the original records and never change the content behind a reference', () => {
  const seen = new Map()
  for (const target of catalog.targets) for (const supply of planSupplies) {
    const plan = planRoutes(target.id, { supply })
    for (const route of plan.routes) for (const change of ['baseline', 'supplier', 'spec', 'requalified']) {
      const { records } = materialDossier(plan, route, { supply, change })
      for (const item of records) {
        if (seen.has(item.ref)) assert.deepEqual(item, seen.get(item.ref), item.ref)
        else seen.set(item.ref, item)
      }
      if (supply === 'buy-acid' && change !== 'requalified') {
        const historical = records.filter(r => r.material === plan.acid && ['qualification', 'lab'].includes(r.kind))
        assert.equal(historical.length, 2)
        assert.ok(historical.every(r => r.supplier === null))
      }
    }
  }
})

function evaluate(edit) {
  const plan = planRoutes('BA')
  const route = plan.routes[2]
  const options = { supply: 'expand', change: 'baseline', site: 'original' }
  const dossier = materialDossier(plan, route, options)
  const record = kind => dossier.records.find(r => r.kind === kind)
  edit(record, dossier.records)
  return assessMaterials(plan, route, options, dossier).findings
}

test('mixed samples, unverified projections and changed acceptance snapshots cannot silently pass', () => {
  for (const [key, value, reason] of [
    ['material', 'other', 'different_material'], ['batch', 'wrong', 'different_batch'],
    ['method', 'wrong', 'different_method'], ['evidence', 'calculated', 'evidence_not_established'],
    ['bounds', [50, 99], 'partial_coverage'], ['unit', 'invalid', 'invalid_interval_or_unit']
  ]) {
    const found = evaluate(get => { get('lab').output.mass[key] = value })
    const lab = found.find(f => f.id === 'handoff.lab.C1.1')
    assert.equal(lab.reason, reason)
    assert.equal(found.find(f => f.id === 'handoff.pilot.C1.1').reason, 'lab_snapshot_changed')
    assert.equal(found.find(f => f.id === 'supply.C1.1').reason, 'lab_snapshot_changed')
  }
  for (const [edit, reason] of [
    [get => { get('projection').projected.area.bounds = [91, 92] }, 'pilot_snapshot_changed'],
    [get => { get('projection').projected.area.bounds = [1, 2] }, 'pilot_snapshot_changed'],
    [get => { get('acceptance').mass = [96, 104] }, 'pilot_snapshot_changed'],
    [get => { get('projection').withdrawn = true }, 'unverified_record']
  ]) {
    const found = evaluate(edit)
    assert.equal(found.find(f => f.id === 'handoff.pilot.C1.1').reason, reason)
    assert.equal(found.find(f => f.id === 'handoff.lab.C1.1').status, 'PASS')
  }
})

test('a receipt cannot stand in for a review and changing a site label cannot requalify a projection', () => {
  for (const [role, id] of [['projection', 'handoff.pilot.C1.1'], ['lab', 'handoff.lab.C1.1'],
    ['qualification', 'supply.C1.1']]) {
    const found = evaluate(get => { get(role).kind = 'receipt' }).find(f => f.id === id)
    assert.equal(found.status, 'UNKNOWN')
    assert.equal(found.reason, 'invalid_record_role')
  }
  for (const supply of planSupplies) {
    const plan = planRoutes('BA', { supply })
    const route = plan.routes[0]
    const options = { supply, site: 'transfer', change: 'requalified' }
    const dossier = materialDossier(plan, route, options)
    for (const r of dossier.records.filter(r => r.kind === 'projection')) r.site = 'transfer'
    const { findings } = assessMaterials(plan, route, options, dossier)
    assert.ok(findings.filter(f => f.id.startsWith('handoff.pilot.'))
      .every(f => f.status === 'UNKNOWN' && f.reason === 'pilot_snapshot_changed'))
    dossier.controlled = route.steps.at(-1).inputs[1]
    assert.throws(() => assessMaterials(plan, route, options, dossier), /controlled input/)
  }
})

test('invalid links, duplicate batches and ambiguous references are rejected', () => {
  assert.throws(() => evaluate(get => { get('allocation').positions.push(1) }), /receiving position/)
  assert.throws(() => evaluate(get => { get('allocation').from = 'C2' }), /allocation/)
  assert.throws(() => evaluate((get, rows) => {
    rows.filter(r => r.kind === 'allocation')[1].lot = get('allocation').lot
  }), /allocation/)
  assert.throws(() => evaluate((get, rows) => { rows.push(get('lab')) }), /reference/)
})

test('a complete historical packet cannot replace the selected supplier or specification request', () => {
  for (const supply of planSupplies) {
    const plan = planRoutes('EB', { supply })
    const route = plan.routes[1]
    const options = { supply, change: 'baseline', site: 'original' }
    const old = materialDossier(plan, route, options)
    for (const change of ['supplier', 'spec', 'requalified']) {
      assert.throws(() => assessMaterials(plan, route, { ...options, change }, old), /material proposal/)
    }
  }
})
