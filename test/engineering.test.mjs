// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { engineeringChanges, planRoutes, planSupplies, reviewEngineering, routeSites, targetIds } from '../src/index.mjs'
import { buildPage } from '../src/workbench/page.mjs'

const hash = row => createHash('sha256').update(JSON.stringify(row)).digest('hex')
const routeB = options => reviewEngineering('BA', options).routes[1]

test('every engineering view is bound to the plan, has complete evidence and can be reproduced offline', () => {
  const { engineering } = JSON.parse(buildPage().match(/id="data">([\s\S]*?)<\/script>/)[1])
  const seen = new Map()
  const views = new Set()
  const counts = { REVIEWABLE: 0, NEEDS_REVIEW: 0, CONFLICT: 0 }
  for (const targetId of targetIds) for (const site of routeSites) for (const supply of planSupplies) {
    const plan = planRoutes(targetId, { supply })
    for (const change of engineeringChanges) {
      const report = reviewEngineering(targetId, { site, change, supply })
      const { digest, ...body } = report
      assert.equal(digest, hash(body))
      views.add(digest)
      assert.equal(report.contract, 'tsi.engineering/1')
      assert.equal(report.synthetic, true)
      assert.equal(report.authorized, false)
      assert.equal(report.planDigest, plan.digest)
      assert.equal(report.routes.length, 3)
      const supported = site === 'original' && (change === 'requalified' || (change === 'baseline' && supply === 'expand'))
      assert.deepEqual(report.eligible, supported ? ['A', 'B'] : [])
      const snapshot = engineering.views[[targetId, site, supply, change].join('/')]
      for (const r of snapshot.routes) {
        for (const key of ['findings', 'gaps', 'records', 'links', 'assets']) {
          r[key] = r[key].map(i => engineering.rows[i])
        }
      }
      assert.equal(JSON.stringify(snapshot), JSON.stringify(report))
      const { eligible, routes, ...header } = body
      for (const { digest, ...r } of routes) {
        assert.equal(digest, hash({ ...header, route: r }))
        counts[r.status]++
        const path = plan.routes.find(p => p.id === r.id)
        assert.equal(r.steps.length, path.steps.length)
        assert.equal(r.links.length, path.steps.flatMap(s => s.inputs).length)
        assert.equal(r.assets.length, r.steps.length)
        assert.deepEqual(r.gaps, r.findings.filter(f => f.status !== 'PASS'))
        assert.equal(r.status === 'REVIEWABLE', eligible.includes(r.id))
        assert.equal(r.status === 'CONFLICT', r.gaps.some(f => f.status === 'BLOCK'))
        assert.equal(eligible.includes(r.id), !r.gaps.length)
        const refs = new Set(r.records.map(row => row.ref))
        for (const row of r.records) {
          if (seen.has(row.ref)) assert.deepEqual(row, seen.get(row.ref), row.ref)
          seen.set(row.ref, row)
        }
        assert.equal(refs.size, r.records.length)
        assert.ok(refs.has(r.source.ref))
        for (const f of r.findings) {
          assert.ok(f.owner && f.action && f.reason && f.refs.length)
          assert.ok(f.refs.every(ref => refs.has(ref)))
        }
      }
    }
  }
  assert.equal(views.size, 64)
  assert.equal(Object.keys(engineering.views).length, 64)
  assert.deepEqual(counts, { REVIEWABLE: 24, NEEDS_REVIEW: 140, CONFLICT: 28 })
})

test('supplier change propagates transitively while unrelated local checks retain their own status', () => {
  const r = routeB({ change: 'supplier' })
  assert.deepEqual(r.steps.map(s => s.local), ['NEEDS_REVIEW', 'REVIEWABLE', 'REVIEWABLE'])
  assert.deepEqual(r.steps.map(s => s.upstream), [[], ['B1'], ['B1']])
  assert.ok(r.steps.every(s => s.chain === 'NEEDS_REVIEW'))
  assert.equal(r.global, 'NEEDS_REVIEW')
  assert.deepEqual(r.impact.changed.map(x => x.domain), ['supply', 'handoff', 'equipment', 'compliance'])
  assert.equal(r.source.supplier, 'V2')
  assert.equal(r.impact.previousSource.supplier, 'V1')
  assert.equal(r.findings.find(x => x.id === 'equipment.inspection.B1').status, 'PASS')
  const restored = routeB({ change: 'requalified' })
  assert.equal(restored.status, 'REVIEWABLE')
  assert.equal(restored.impact.previousStatus, 'NEEDS_REVIEW')
  assert.equal(restored.source.lot, r.source.lot)
  assert.notEqual(restored.source.ref, r.source.ref)
  const moved = routeB({ change: 'requalified', site: 'transfer' })
  assert.equal(moved.domains.supply, 'REVIEWABLE')
  assert.equal(moved.domains.compliance, 'NEEDS_REVIEW')
  assert.equal(moved.domains.equipment, 'NEEDS_REVIEW')
  assert.equal(moved.domains.handoff, 'NEEDS_REVIEW')
})

test('measured conflict survives scope loss but a missing external basis cannot manufacture a rejection', () => {
  for (const site of routeSites) {
    const make = routeB({ site, change: 'spec' })
    assert.equal(make.gaps.find(f => f.id === 'handoff.lab.B1.1').status, 'BLOCK')
    assert.equal(make.gaps.find(f => f.id === 'handoff.pilot.B1.1').status, 'UNKNOWN')
    assert.equal(make.steps.at(-1).local, site === 'original' ? 'REVIEWABLE' : 'NEEDS_REVIEW')
    assert.equal(make.steps.at(-1).chain, 'CONFLICT')
    const buy = routeB({ site, supply: 'buy-acid', change: 'spec' })
    assert.equal(buy.status, 'NEEDS_REVIEW')
    assert.equal(buy.domains.handoff, 'NEEDS_REVIEW')
    assert.deepEqual(buy.impact.removed.map(s => s.id), ['B1'])
    assert.deepEqual(buy.impact.pairs, [{ step: 'B1', previous: 'B2' }, { step: 'B2', previous: 'B3' }])
    assert.equal(buy.steps[0].product, make.steps[1].product)
  }
})

test('renewed supplier evidence cannot erase independent route holds', () => {
  for (const [target, reason] of Object.entries({
    BA: 'explicit_rejection', EB: 'receipt_only', MS: 'partial_volume', PA: 'review_pending'
  })) {
    const r = reviewEngineering(target, { supply: 'buy-acid', change: 'requalified' }).routes[2]
    assert.ok(r.gaps.some(f => f.reason === reason), target)
    assert.equal(r.domains.supply, 'REVIEWABLE')
    const positions = r.links.filter(l => l.material === r.source.id)
    assert.equal(positions.length, 2)
    assert.equal(positions[0].lot, positions[1].lot)
    assert.notEqual(positions[0].position, positions[1].position)
  }
})

test('options are closed and evidence cannot be injected or modified across calls', () => {
  const expected = reviewEngineering('EB')
  const copy = reviewEngineering('EB', Object.create(null))
  assert.deepEqual(copy, expected)
  copy.routes[0].records[0].ref = 'overwrite'
  assert.deepEqual(reviewEngineering('EB'), expected)
  assert.throws(() => reviewEngineering('BA/../'), RangeError)
  let read = false
  for (const input of [null, [], 1, Object.create({ site: 'original' }), { supply: undefined },
    { [Symbol()]: true }, { evidence: [] }, { site: ['original'] }, { change: 'approved' },
    { get change() { read = true; return 'supplier' } }]) {
    assert.throws(() => reviewEngineering('BA', input))
  }
  assert.equal(read, false)
})
