// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { compareRoutes, targetIds, routeModes, routeSites } from '../src/chem.mjs'
import { buildRouteReview } from '../src/core/routes.mjs'
import { reviewLineage } from '../src/lineage.mjs'
import { routeFixture } from '../src/providers/route-evidence.mjs'
import catalog from '../src/providers/molecules.json' with { type: 'json' }

test('all 32 selections evaluate constraints before assigning any utility score', () => {
  const digests = new Set()
  for (const target of targetIds) for (const site of routeSites) for (const mode of routeModes) {
    const report = compareRoutes(target, { mode, site })
    assert.equal(report.contract, 'tsi.routes/1')
    assert.equal(report.synthetic, true)
    assert.equal(report.authorized, false)
    assert.deepEqual(report.options, { mode, site })
    assert.deepEqual(report.routes.map(r => r.id), ['A', 'B', 'C'])
    assert.deepEqual([...report.ranking].sort(), site === 'transfer' ? [] : ['A', 'B'])
    digests.add(report.digest)
    for (const r of report.routes) {
      assert.equal(r.authorized, false)
      assert.equal(r.synthetic, true)
      assert.equal(r.score === null, r.status !== 'REVIEWABLE')
      assert.equal(report.ranking.includes(r.id), r.gaps.length === 0)
      assert.deepEqual(r.gaps, r.findings.filter(f => f.status !== 'PASS'))
      assert.equal(new Set(r.findings.map(f => f.id)).size, r.findings.length)
      if (r.score !== null) {
        const burden = Object.keys(report.weights).reduce((n, k) => n + report.weights[k] * r.metrics[k], 0)
        assert.ok(Math.abs(r.score - (100 - burden)) < 0.050001)
      }
    }
  }
  assert.equal(digests.size, 32)
})

test('preference changes reorder eligible routes without altering their evidence', () => {
  const balanced = compareRoutes('BA')
  const faster = compareRoutes('BA', { mode: 'cycle' })
  assert.deepEqual(balanced.ranking, ['A', 'B'])
  assert.deepEqual(faster.ranking, ['B', 'A'])
  assert.deepEqual(balanced.routes.map(r => r.digest), faster.routes.map(r => r.digest))
  assert.notEqual(balanced.digest, faster.digest)
  const [a, b, c] = balanced.routes
  assert.deepEqual([a.score, b.score, c.score], [65.8, 61.2, null])
  assert.ok(Object.keys(c.metrics).every(k => c.metrics[k] < Math.min(a.metrics[k], b.metrics[k])))
  assert.equal(c.status, 'CONFLICT')
  assert.deepEqual(c.gaps[0].sourceRefs, [
    'demo/applicability/installation', 'demo/evidence/installation', 'demo/denial/installation'
  ])
  assert.ok(c.evidence.find(card => card.kind === 'compliance').summary.includes('否决'))
})

test('exercise-specific evidence remains linked to the underlying P2 and P3 findings', () => {
  const reasons = { BA: 'explicit_rejection', EB: 'receipt_only', MS: 'partial_volume', PA: 'review_pending' }
  const refs = new Set()
  for (const target of targetIds) {
    const { routes } = compareRoutes(target)
    assert.deepEqual(routes[2].gaps.map(g => g.reason), [reasons[target]])
    for (const r of routes) {
      const evaluated = reviewLineage(routeFixture(target, r.id, 'original').bundle)
      assert.deepEqual(r.provenance, { pilot: evaluated.pilot.digest, lineage: evaluated.digest })
      assert.deepEqual(r.domains, { ...evaluated.pilot.domains,
        lineage: evaluated.domains.lineage, schedule: evaluated.domains.schedule })
      for (const card of r.evidence) {
        assert.ok(card.synthetic && card.title && card.source && card.version && card.summary)
        assert.ok(!refs.has(card.ref))
        refs.add(card.ref)
      }
      for (const f of r.findings) {
        assert.ok(f.owner && f.action && f.reason && f.refs.length)
        const records = f.refs.flatMap(ref => r.evidence.find(c => c.ref === ref).sourceRefs)
        assert.ok(f.sourceRefs.every(ref => records.includes(ref)))
      }
    }
  }
})

test('transfer rechecks all five domains and retains out-of-scope evidence for inspection', () => {
  const original = compareRoutes('BA')
  const transfer = compareRoutes('BA', { site: 'transfer' })
  for (const [i, r] of transfer.routes.entries()) {
    assert.notEqual(original.routes[i].digest, r.digest)
    assert.equal(r.status, 'NEEDS_REVIEW')
    assert.deepEqual(r.domains, { handoff: 'NEEDS_REVIEW', equipment: 'NEEDS_REVIEW',
      compliance: 'NEEDS_REVIEW', lineage: 'NEEDS_REVIEW', schedule: 'NEEDS_REVIEW' })
    assert.equal(r.gaps.length, 22)
    assert.ok(r.gaps.every(g => g.reason === 'scope_changed' && g.refs.length))
    assert.ok(r.findings.some(f => f.id === 'handoff.lab.S1' && f.status === 'PASS'))
  }
  assert.ok(transfer.routes[2].gaps.some(g => g.sourceRefs.includes('demo/denial/installation')))
})

test('digest binds identities and inputs but ignores depiction-only changes', () => {
  const source = catalog.targets.find(t => t.id === 'BA')
  const copy = structuredClone(source)
  const first = buildRouteReview(copy)
  assert.deepEqual(copy, source)
  assert.equal(first.target.inchiKey, source.inchiKey)
  assert.equal(first.routes[0].precursors[0].smiles, source.routes[0].precursors[0].smiles)
  assert.ok(!JSON.stringify(first).includes('svg'))
  copy.svg = ''
  copy.routes.reverse()
  assert.deepEqual(buildRouteReview(copy), first)
  copy.routes[0].precursors[0].inchiKey = 'changed'
  assert.notEqual(buildRouteReview(copy).digest, first.digest)
  assert.deepEqual(JSON.parse(JSON.stringify(first)), first)
})

test('unknown, ambiguous or malformed selections cannot silently fall back to the baseline', () => {
  for (const options of [null, [], new Date(), false, 'cost', { mode: ['cost'] }, { site: 'other' },
    { site: undefined }, { mode: 'constructor' }, { authorized: true }, Object.create({ mode: 'cycle' }),
    { [Symbol()]: true }]) assert.throws(() => compareRoutes('BA', options))
  const copy = structuredClone(catalog.targets[0])
  assert.throws(() => buildRouteReview({ ...copy, id: 'missing' }))
  copy.routes[0].id = copy.routes[1].id
  assert.throws(() => buildRouteReview(copy))
})
