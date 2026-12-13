// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { knowledgeCatalog, knowledgeFor } from '../src/core/knowledge.mjs'
import { explainLinks, knowledgeLinks } from '../src/core/knowledge-links.mjs'
import { fingerprint } from '../src/core/transfer.mjs'
import { reviewDossier } from '../src/intake.mjs'
import { challengeCases } from '../src/providers/challenge.mjs'
import example from '../src/providers/dossier-example.json' with { type: 'json' }
import { trialCases } from '../src/providers/trial.mjs'

const domains = { supply: 'material', balance: 'process', impurity: 'quality', equipment: 'equipment', compliance: 'compliance' }
const current = result => result.links.filter(l => l.revision === 'current')
const historical = result => result.links.filter(l => l.revision === 'historical')
const trail = l => [l.from.ref, ...l.via, l.to.ref]
const reverse = raw => {
  const copy = structuredClone(raw)
  for (const rows of Object.values(copy.tables)) rows.reverse()
  return copy
}
function revise(edit) {
  const next = structuredClone(example)
  edit(next.tables)
  return explainLinks(example, next)
}

function index(raw) {
  const report = reviewDossier(raw)
  const records = new Map(Object.entries(report.tables).flatMap(([table, rows]) =>
    rows.map(row => [row.ref, { table, row }])))
  const checks = new Map(report.findings.map(f => [f.id, { f, cards: knowledgeFor(f).map(c => c.id) }]))
  return { report, records, checks }
}

test('all public pairs have complete, version-local, cross-domain citations and unchanged decisions', t => {
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected network'))
  const catalog = knowledgeCatalog()
  const suite = [...challengeCases(), ...trialCases()]
  assert.equal(suite.length, 126)
  const kinds = new Set()
  let count = 0
  for (const { id, before, after } of suite) {
    const { digest, ...body } = knowledgeLinks(id)
    const old = index(before)
    const now = index(after)
    assert.equal(body.contract, 'tsi.knowledge-links/1')
    assert.equal(digest, fingerprint(body))
    assert.equal(body.caseId, id)
    assert.equal(body.authorized, false)
    assert.equal(body.synthetic, true)
    assert.equal(body.humanEvaluation, null)
    assert.equal(body.simulatedReview, null)
    assert.equal(body.beforeDigest, old.report.digest)
    assert.equal(body.afterDigest, now.report.digest)
    assert.equal(body.knowledgeDigest, catalog.digest)
    assert.equal(body.status, now.report.status)
    assert.deepEqual(body.blocks, now.report.findings.filter(f => f.status === 'BLOCK').map(f => f.id).sort())
    assert.deepEqual(body.unresolved, now.report.findings.filter(f => f.status !== 'PASS').map(f => f.id).sort())
    assert.doesNotMatch(JSON.stringify(body), /"reviewer"|"expected"|"opinion"|"ranking"|"score"|"tables"/)
    const covered = new Set()
    const activeRefs = new Set()
    const unique = new Set()
    for (const l of body.links) {
      assert.ok(['current', 'historical'].includes(l.revision))
      const { checks, records } = l.revision === 'current' ? now : old
      if (l.revision === 'historical') assert.equal(l.changed, true)
      assert.notEqual(l.from.domain, l.to.domain)
      assert.ok(l.reason.length && Object.keys(l.keys).length)
      assert.equal(new Set(trail(l)).size, trail(l).length)
      assert.ok(trail(l).every(ref => records.has(ref)))
      kinds.add(l.kind)
      unique.add(JSON.stringify(l))
      for (const side of [l.from, l.to]) {
        const { f, cards } = checks.get(side.check)
        assert.equal(side.table, records.get(side.ref).table)
        assert.ok(f.refs.includes(side.ref))
        assert.equal(side.domain, domains[f.domain])
        assert.equal(side.status, f.status)
        assert.ok(side.cards.length)
        assert.deepEqual(side.cards, cards)
        if (l.revision === 'current') {
          covered.add(side.check)
          activeRefs.add(side.ref)
        }
      }
      if (l.kind === 'downstream' || l.kind === 'input') {
        const path = trail(l).map(ref => records.get(ref).row)
        for (let i = 1; i < path.length; i += 2) {
          assert.equal(path[i - 1].lot, path[i].lot)
          assert.equal(path[i].step, path[i + 1].ref)
        }
        assert.equal(l.keys.lot, path[0].lot)
        assert.equal(l.keys.asset, path.at(-1).asset)
      }
    }
    assert.equal(unique.size, body.links.length)
    assert.deepEqual(covered, new Set(now.checks.keys()))
    count += covered.size
    for (const exclusion of body.excluded) {
      const { records, checks } = exclusion.revision === 'current' ? now : old
      assert.equal(records.get(exclusion.ref).table, exclusion.table)
      assert.ok(checks.get(exclusion.check).f.refs.includes(exclusion.ref))
      if (exclusion.revision === 'current') assert.ok(!activeRefs.has(exclusion.ref))
    }
  }
  assert.equal(count, 3611)
  assert.equal(kinds.size, 15)
  assert.equal(network.mock.callCount(), 0)
})

test('a changed source reaches its own branch and the merged step, never the sibling input', () => {
  const result = revise(t => { t.sources[1].spec = 'Q8' })
  const paths = current(result).filter(l => l.from.ref === 'X2' && l.to.domain === 'equipment')
  assert.deepEqual(paths.map(trail), [['X2', 'N4', 'T2'], ['X2', 'N4', 'T2', 'N6', 'T3']])
  assert.ok(paths.every(l => l.changed && l.keys.lot === 'B2' && l.to.cards.includes('EQ-07')))
  assert.ok(!current(result).some(l => l.kind === 'capability' && ['C2', 'C3'].includes(l.to.ref)))
  assert.ok(historical(result).some(l => l.to.ref === 'C3'))
  const gap = current(result).find(l => l.kind === 'qualification_scope')
  assert.equal(gap.from.ref, 'X2')
  assert.deepEqual(gap.from.cards, ['MAT-03', 'MAT-06'])
  assert.ok(result.excluded.some(x => x.ref === 'Z2' && x.reason === 'scope_changed'))
})

test('removing a draw cannot stitch its historical producer to the new receiver', () => {
  const next = structuredClone(example)
  next.tables.uses[4].lot = 'B2'
  const result = explainLinks(example, next)
  assert.ok(historical(result).some(l => l.kind === 'intermediate' && l.from.ref === 'T1' && l.to.ref === 'N5'))
  assert.ok(!current(result).some(l => l.kind === 'downstream' && l.from.ref === 'X1' && l.via.includes('N5')))
  assert.ok(current(result).some(l => l.kind === 'input' && l.from.ref === 'X2' && l.via.includes('N5')))
  assert.ok(current(result).some(l => l.kind === 'unused_allocation' && l.from.check === 'balance.allocation.B4'))
  assert.deepEqual(explainLinks(reverse(example), reverse(next)), result)
})

test('asset reuse, moved lines and stale scopes never select evidence by asset alone', () => {
  const result = revise(t => {
    t.steps[1].asset = t.steps[0].asset
    t.inspections[1].asset = t.steps[0].asset
    t.inspections[1].line = 'L2'
    t.equipment[1].asset = t.steps[0].asset
    t.equipment[1].scopeKey = t.equipment[0].scopeKey
  })
  assert.deepEqual(current(result).filter(l => l.kind === 'inspection').map(trail), [['T1', 'D1'], ['T3', 'D3']])
  assert.ok(current(result).some(l => l.kind === 'inspection_scope' && l.from.ref === 'T2'))
  assert.ok(!current(result).some(l => trail(l).includes('C2')))
  assert.ok(historical(result).some(l => trail(l).includes('D2')))
})

test('ambiguous, expired, withdrawn and unverified proofs have no current evidence edge', () => {
  const result = revise(t => {
    t.supply.push({ ...t.supply[1], ref: 'Z9' })
    t.equipment[0].reviewer = null
    t.inspections[0].until = '2026-10-31'
    t.compliance[0].state = 'withdrawn'
  })
  assert.deepEqual(Object.fromEntries(result.excluded.map(x => [x.ref, x.reason])), {
    Z2: 'ambiguous_records', Z9: 'ambiguous_records', C1: 'unverified_record',
    D1: 'outside_window', J1: 'withdrawn'
  })
  const rejected = new Set(result.excluded.map(r => r.ref))
  assert.ok(current(result).every(l => !trail(l).some(ref => rejected.has(ref))))
  assert.ok(current(result).some(l => l.kind === 'request' && l.to.ref === 'F1'))
  assert.ok(current(result).some(l => l.kind === 'qualification_scope' && l.from.ref === 'X2'))
})

test('one attributable veto is traceable and two vetoes cannot select a single original', () => {
  const add = t => t.inspections.push({ ...t.inspections[1], ref: 'D4', state: 'rejected' })
  const result = revise(add)
  const veto = current(result).find(l => l.to.ref === 'D4')
  assert.equal(veto.to.status, 'BLOCK')
  assert.equal(veto.from.ref, 'T2')
  assert.ok(result.excluded.some(x => x.ref === 'D2' && x.reason === 'rejection_precedence'))
  const ambiguous = revise(t => { add(t); t.inspections[1].state = 'rejected' })
  assert.deepEqual(ambiguous.blocks, result.blocks)
  assert.ok(!current(ambiguous).some(l => ['D2', 'D4'].includes(l.to.ref)))
  assert.ok(current(ambiguous).some(l => l.from.check === 'equipment.inspection.T2' && l.from.status === 'BLOCK'))
})

test('public entry point only accepts catalog IDs and returns independent snapshots', () => {
  for (const id of ['K000', 'K073', 'T055', 'k001', '../secret', null, ['K001'], { caseId: 'T001' }]) {
    assert.throws(() => knowledgeLinks(id), RangeError)
  }
  const c = challengeCases().find(x => x.id === 'K001')
  const { digest, caseId, ...publicReport } = knowledgeLinks(c.id)
  const { digest: directDigest, caseId: directId, ...direct } = explainLinks(c.before, c.after)
  assert.equal(caseId, 'K001')
  assert.equal(directId, null)
  assert.notEqual(directDigest, digest)
  assert.deepEqual(publicReport, direct)
  publicReport.links[0].from.cards.length = 0
  assert.deepEqual(knowledgeLinks(c.id), { ...direct, caseId, digest })
})

test('reject incompatible, non-synthetic, dangling, ambiguous and active inputs', () => {
  assert.throws(() => explainLinks(example, example), TypeError)
  for (const mutate of [
    t => { t.scope[0].dossierId = 'E2' },
    t => { t.scope[0].kind = 'deidentified'; t.scope[0].authorizationRef = 'U1' },
    t => { t.uses[0].lot = 'B99' },
    t => { t.uses[0].lot = t.steps.at(-1).lot },
    t => { t.sources[0].lot = t.sources[1].lot },
    t => { t.supply[0].source = 'X99' },
    t => { t.inspections[0].step = 'T99' },
    t => { t.supply[0].ref = 'D1'; t.inspections[0].ref = 'Z1' }
  ]) assert.throws(() => revise(mutate), TypeError)
  const trap = () => assert.fail('executed caller code')
  assert.throws(() => explainLinks(new Proxy(example, { ownKeys: trap }), example), TypeError)
  assert.throws(() => revise(t => Object.defineProperty(t.uses[0], 'lot', { get: trap })), TypeError)
})
