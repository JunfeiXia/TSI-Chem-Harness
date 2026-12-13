// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { demoTeam } from '../src/change.mjs'
import { applyChange, beginChange, ballotFor } from '../src/core/change-control.mjs'
import { fingerprint } from '../src/core/transfer.mjs'
import { reviewDossier } from '../src/intake.mjs'
import { trialCases } from '../src/providers/trial.mjs'

const rows = trialCases()
const frozen = '694e4d388a7ab2b61252e1d90a87304527243bdc044a8287a9ee48daba6624e6'
const first = '6f2bae30bb3ff6347c1a9579b6de1025f2b7d725991607152db3780b801be0d5'
const records = tables => Object.values(tables).flat()
const ids = values => [...new Set(values)].sort()

test('pre-replay suite and separately frozen inputs and reference keys remain reproducible', () => {
  assert.equal(fingerprint(rows), frozen)
  assert.equal(fingerprint(rows.map(({ expected, ...pair }) => pair)),
    'e2ca150ee695e587cfc627e79d20252d642251ddbfcb48c5a4f325a4611c9391')
  assert.equal(fingerprint(rows.map(({ id, expected }) => ({ id, expected }))),
    '443b71bfcb4b0b1f256432c16c9c10a17c38f565611ad214deb416580f15294c')
  const copy = trialCases()
  assert.deepEqual(copy, rows)
  copy[0].before.tables.sources[0].lot = 'B999'
  copy[0].after.tables.steps.pop()
  copy[0].expected.refs.length = 0
  assert.notEqual(copy[0].after.tables.sources[0].lot, 'B999')
  assert.equal(fingerprint(trialCases()), frozen)
  assert.equal(fingerprint(rows), frozen)
})

test('the full crossing balances statuses with distinct physical and allocation records', () => {
  assert.equal(rows.length, 54)
  assert.equal(new Set(rows.map(r => r.before.tables.scope[0].dossierId)).size, 54)
  const cells = Map.groupBy(rows, r => r.route + r.plant + r.system)
  assert.equal(cells.size, 18)
  for (const [key, cases] of cells) {
    assert.match(key, /^R[123]S[123][AB]$/)
    assert.deepEqual(cases.map(r => r.expected.status).sort(), ['CONFLICT', 'NEEDS_REVIEW', 'REVIEWABLE'])
    assert.equal(new Set(cases.map(r => r.before.tables.sources[0].amount)).size, 3)
  }
  const edges = { R1: ['T1>T2'], R2: ['T1>T3', 'T2>T3'], R3: ['T1>T2', 'T1>T3', 'T2>T4', 'T3>T4'] }
  const edits = new Set()
  for (const [i, r] of rows.entries()) {
    assert.equal(r.id, 'T' + String(i + 1).padStart(3, '0'))
    assert.deepEqual(Object.keys(r).sort(), ['after', 'before', 'expected', 'id', 'plant', 'route', 'system'])
    const { steps, uses, scope, equipment } = r.before.tables
    assert.equal(scope[0].site, r.plant)
    assert.equal(scope[0].process, r.route)
    const producer = new Map(steps.map(s => [s.lot, s.ref]))
    assert.deepEqual(uses.filter(u => producer.has(u.lot)).map(u => producer.get(u.lot) + '>' + u.step).sort(),
      edges[r.route])
    const assets = steps.map(s => s.asset)
    assert.equal(assets[0] === assets.at(-1), r.system === 'B')
    assert.equal(new Set(assets).size, steps.length - Number(r.system === 'B'))
    const other = cells.get(r.route + r.plant + (r.system === 'A' ? 'B' : 'A'))[0].before.tables
    const bounds = m => [m.min, m.max].map(n => n * (m.volumeUnit === 'L' ? 1000 : 1))
    for (const [n, cap] of equipment.entries()) {
      assert.equal(cap.asset, assets[n])
      assert.notEqual(cap.asset, other.equipment[n].asset)
      assert.notDeepEqual(bounds(cap), bounds(other.equipment[n]))
    }
    const before = new Map(records(r.before.tables).map(record => [record.ref, record]))
    const changes = records(r.after.tables).flatMap(record => Object.entries(record)
      .filter(([k, v]) => k !== 'scopeKey' && k !== 'dossierId' && before.get(record.ref)?.[k] !== v)
      .map(([k, v]) => [record.ref, k, v]))
    assert.ok(changes.some(([ref]) => r.expected.refs.includes(ref)), r.id)
    edits.add(fingerprint(changes))
  }
  assert.equal(edits.size, 54)
})

test('the first result ledger covers 54 baselines, exact dispositions, all blocks and all other gaps', () => {
  assert.equal(fingerprint(rows), frozen)
  const actual = rows.map(({ id, before, after, expected }) => {
    const a = reviewDossier(before)
    const b = reviewDossier(after)
    assert.equal(a.dossierId, b.dossierId)
    assert.ok(a.synthetic && b.synthetic && !a.authorized && !b.authorized)
    assert.notEqual(a.digest, b.digest)
    const blocks = b.findings.filter(f => f.status === 'BLOCK').map(f => f.id).sort()
    const unresolved = b.findings.filter(f => f.status !== 'PASS').map(f => f.id).sort()
    const record = { id, before: a.status, status: b.status, blocks, unresolved }
    const { refs, ...key } = expected
    assert.deepEqual(record, { id, before: 'REVIEWABLE', ...key }, id)
    return record
  })
  assert.equal(fingerprint(actual), first)
  assert.equal(actual.flatMap(r => r.blocks).length, 29)
  assert.equal(actual.flatMap(r => r.unresolved).length, 72)
})

test('all drafts can advance to targets and issue independent evidence packets without reference answers', () => {
  const codes = new Set()
  for (const { id, before, after, expected } of rows) {
    const history = new Map()
    function save(input, parent = null) {
      const report = reviewDossier(input)
      const version = history.size + 1
      const hash = fingerprint([id, version, parent, report.digest])
      history.set(hash, { version, parent, hash, report, digest: report.digest, dossierId: report.dossierId })
      return hash
    }
    const draft = structuredClone(before)
    draft.tables.compliance = []
    const from = save(before)
    const to = save(draft, from)
    const target = save(after, to)
    const lookup = key => history.get(key)
    const state = beginChange({ type: 'open', id, from, to, requestRef: 'TR1', team: demoTeam, reason: 'PROCESS' },
      lookup, fingerprint(['test', id]))
    const binding = state.binding
    applyChange(state, { type: 'advance', binding, to: target, responseRef: 'FX1', owner: demoTeam.owner }, lookup)
    assert.notEqual(state.binding, binding)
    assert.equal(state.target.hash, target)
    assert.equal(state.tasks.length, 4 * after.tables.steps.length + 2)
    const a = ballotFor(state, 'A')
    const b = ballotFor(state, 'B')
    assert.deepEqual(a.facts, b.facts)
    for (const sheet of [a, b]) {
      codes.add(sheet.code)
      assert.doesNotMatch(JSON.stringify(sheet), /"(expected|status|refs|unresolved|blocks|reviewer|dossierId)":/)
    }
    assert.deepEqual(expected.refs, ids(expected.refs))
    assert.ok(expected.refs.length >= 1 && expected.refs.length <= 3)
    for (const ref of expected.refs) assert.ok(a.facts.some(f => f.ref === ref && f.after), id)
  }
  assert.equal(codes.size, 108)
  assert.equal(rows.flatMap(r => r.expected.refs).length, 154)
})
