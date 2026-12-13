// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import example from '../src/providers/dossier-example.json' with { type: 'json' }
import { reviewDossier } from '../src/intake.mjs'
import { fingerprint } from '../src/core/transfer.mjs'
import {
  appendRevision, compareRevisions, diffDossiers, listRevisions, readRevision
} from '../src/core/revisions.mjs'

function workspace(t) {
  const parent = fs.mkdtempSync(join(tmpdir(), 'tsi-revision-'))
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }))
  return join(parent, 'history')
}
function change(edit) {
  const input = structuredClone(example)
  edit(input.tables)
  return input
}
const vendor = () => change(t => { t.sources[1].supplier = 'V3' })
const file = (dir, version) => join(dir, 'dossier-E1', String(version).padStart(8, '0') + '.json')

test('revision hashes identify immutable versions and exact canonical reimports are idempotent', t => {
  const dir = workspace(t)
  assert.deepEqual(listRevisions(dir, 'E1'), [])
  assert.throws(() => appendRevision(dir, example), /explicit/)
  assert.throws(() => readRevision(dir, 'E1'), /Unknown/)
  assert.ok(!fs.existsSync(dir))
  const { revision: first, created } = appendRevision(dir, example, null)
  assert.equal(created, true)
  const { hash, ...snapshot } = first
  assert.equal(hash, fingerprint(snapshot))
  assert.equal(first.parent, null)
  assert.equal(first.version, 1)
  assert.equal(first.authorized, false)
  const bytes = fs.readFileSync(file(dir, 1))
  const reordered = change(t => {
    for (const rows of Object.values(t)) rows.reverse()
    t.sources.at(-1).amount = '00100.00'
  })
  assert.deepEqual(appendRevision(dir, reordered, hash), { created: false, revision: first })
  const second = appendRevision(dir, vendor(), hash).revision
  const third = appendRevision(dir, example, second.hash).revision
  assert.equal(second.parent, first.hash)
  assert.equal(third.parent, second.hash)
  assert.equal(third.digest, first.digest)
  assert.notEqual(third.hash, first.hash)
  assert.deepEqual(readRevision(dir, 'E1', 1), first)
  assert.deepEqual(readRevision(dir, 'E1'), third)
  assert.deepEqual(fs.readFileSync(file(dir, 1)), bytes)
  assert.deepEqual(listRevisions(dir, 'E1'), [first, second, third].map(({ report, ...summary }) => summary))
  assert.throws(() => appendRevision(dir, vendor(), first.hash), /Stale/)
  assert.throws(() => appendRevision(dir, example, null), /Stale/)
  assert.throws(() => compareRevisions(dir, 'E1', 2, 4), /Unknown/)
  const replay = compareRevisions(dir, 'E1', 3, 1)
  assert.equal(replay.before.version, 3)
  assert.equal(replay.after.hash, first.hash)
  assert.deepEqual(replay.changes, [])
  assert.deepEqual(replay.findings, [])
})

test('a changed source invalidates its own consumer and downstream merge, not the parallel branch', t => {
  const dir = workspace(t)
  const old = appendRevision(dir, example, null).revision
  const next = appendRevision(dir, vendor(), old.hash).revision
  const delta = compareRevisions(dir, 'E1', 1, 2)
  assert.equal(delta.authorized, false)
  assert.equal(delta.before.status, 'REVIEWABLE')
  assert.equal(delta.after.status, 'NEEDS_REVIEW')
  assert.equal(delta.before.scopes.steps.T1, delta.after.scopes.steps.T1)
  assert.notEqual(delta.before.scopes.steps.T3, delta.after.scopes.steps.T3)
  assert.deepEqual(delta.changes, [{ table: 'sources', ref: 'X2', kind: 'changed',
    fields: [{ key: 'supplier', before: 'V1', after: 'V3' }] }])
  assert.deepEqual(delta.directSteps, ['T2'])
  assert.deepEqual(delta.downstreamSteps, ['T3'])
  assert.deepEqual(delta.affectedSteps, ['T2', 'T3'])
  assert.ok(delta.globalChanged)
  assert.equal(delta.findings.find(x => x.id === 'equipment.fit.T3').before.status, 'PASS')
  assert.equal(delta.findings.find(x => x.id === 'equipment.fit.T3').after.status, 'UNKNOWN')
  assert.deepEqual(delta.unresolved, next.report.findings.filter(f => f.status !== 'PASS'))
  const reversed = compareRevisions(dir, 'E1', 2, 1)
  assert.equal(reversed.changes[0].fields[0].after, 'V1')
  assert.deepEqual(reversed.unresolved, [])
})

test('compare reference changes even if conclusions match, preserve unresolved findings and ignore ordering', () => {
  const left = change(t => { t.compliance[0].state = 'rejected' })
  const right = structuredClone(left)
  right.tables.supply[1].ref = 'Z22'
  const before = reviewDossier(left)
  const after = reviewDossier(right)
  const diff = diffDossiers(before, after)
  assert.deepEqual(diff.changes.map(c => [c.kind, c.ref]), [['removed', 'Z2'], ['added', 'Z22']])
  const edited = diff.findings.find(f => f.before?.refs.includes('Z2'))
  assert.equal(edited.before.status, edited.after.status)
  assert.ok(edited.after.refs.includes('Z22'))
  assert.deepEqual(diff.directSteps, ['T2'])
  assert.ok(diff.unresolved.some(f => f.status === 'BLOCK' && f.domain === 'compliance'))
  const swapped = structuredClone(after)
  swapped.findings.reverse().forEach(f => f.refs.reverse())
  swapped.tables.sources.reverse()
  const same = diffDossiers(after, swapped)
  assert.deepEqual(same.changes, [])
  assert.deepEqual(same.findings, [])
  assert.deepEqual(same.affectedSteps, [])
})

test('a shared source reaches both branches, while unrelated global evidence does not rewrite step status', () => {
  const base = reviewDossier(example)
  const compare = edit => diffDossiers(base, reviewDossier(change(edit)))
  const shared = compare(t => { t.sources[0].amount = 99 })
  assert.deepEqual(shared.directSteps, ['T1', 'T2'])
  assert.deepEqual(shared.downstreamSteps, ['T3'])
  assert.ok(shared.unresolved.some(f => f.reason === 'overdrawn_lot'))
  const redraw = compare(t => {
    t.uses[0].amount = 61
    t.steps[0].residue = 6
  })
  assert.deepEqual(redraw.directSteps, ['T1', 'T2'])
  assert.deepEqual(redraw.downstreamSteps, ['T3'])
  assert.ok(redraw.unresolved.some(f => f.id === 'balance.allocation.B1'))
  assert.ok(!redraw.unresolved.some(f => f.step === 'T2'))
  const missing = compare(t => { t.compliance = [] })
  assert.equal(missing.globalChanged, true)
  assert.deepEqual(missing.affectedSteps, [])
  assert.deepEqual(compare(t => { t.scope[0].line = 'L2' }).affectedSteps, ['T1', 'T2', 'T3'])
})

test('cross-dossier, changed data classification and changed authorization cannot extend a chain', t => {
  const dir = workspace(t)
  const one = change(t => Object.assign(t.scope[0], { kind: 'deidentified', authorizationRef: 'A1' }))
  const two = change(t => Object.assign(t.scope[0], { kind: 'deidentified', authorizationRef: 'A2' }))
  const first = appendRevision(dir, one, null).revision
  for (const input of [example, two]) {
    assert.throws(() => appendRevision(dir, input, first.hash), /Incompatible/)
    assert.throws(() => diffDossiers(first.report, reviewDossier(input)), /Incompatible/)
  }
  const other = change(t => { t.scope[0].dossierId = 'E2' })
  assert.throws(() => appendRevision(dir, other, first.hash), /Stale/)
  assert.throws(() => diffDossiers(reviewDossier(example), reviewDossier(other)), /Incompatible/)
  assert.deepEqual(fs.readdirSync(dir), ['dossier-E1'])
  assert.equal(listRevisions(dir, 'E1').length, 1)
  for (const id of ['../E1', '.', 'E1/', {}, 'e1', 'E1.json']) {
    assert.throws(() => readRevision(dir, id), /location/)
  }
  for (const version of [0, -1, '1', NaN]) assert.throws(() => readRevision(dir, 'E1', version))
})

test('invalid proposals and publication failures never replace the previous snapshot or leave partial files', t => {
  const dir = workspace(t)
  const first = appendRevision(dir, example, null).revision
  assert.throws(() => appendRevision(dir, change(t => { t.steps[0].seq = 8 }), first.hash))
  const hook = t.mock.method(fs, 'linkSync', () => { throw new Error('Simulated publication failure') })
  syncBuiltinESMExports()
  try {
    assert.throws(() => appendRevision(dir, vendor(), first.hash), /publish/)
  } finally {
    hook.mock.restore()
    syncBuiltinESMExports()
  }
  assert.deepEqual(fs.readdirSync(dir), ['dossier-E1'])
  assert.deepEqual(fs.readdirSync(join(dir, 'dossier-E1')), ['00000001.json'])
  assert.deepEqual(readRevision(dir, 'E1'), first)
})

test('reject broken history even for reads of an earlier revision or a new append', t => {
  const dir = workspace(t)
  const first = appendRevision(dir, example, null).revision
  const second = appendRevision(dir, vendor(), first.hash).revision
  const third = appendRevision(dir, example, second.hash).revision
  const raw = fs.readFileSync(file(dir, 2))
  const refuse = () => {
    assert.throws(() => readRevision(dir, 'E1', 1), /chain/)
    assert.throws(() => listRevisions(dir, 'E1'), /chain/)
    assert.throws(() => appendRevision(dir, vendor(), third.hash), /chain/)
  }
  fs.writeFileSync(file(dir, 2), '{broken')
  refuse()
  const { hash, ...wrong } = second
  wrong.parent = '0'.repeat(64)
  fs.writeFileSync(file(dir, 2), JSON.stringify({ ...wrong, hash: fingerprint(wrong) }) + '\n')
  refuse()
  fs.unlinkSync(file(dir, 2))
  refuse()
  fs.writeFileSync(file(dir, 2), raw)
  assert.deepEqual(readRevision(dir, 'E1'), third)
})

test('two writers with one parent publish at most one version', async t => {
  const dir = workspace(t)
  const first = appendRevision(dir, example, null).revision
  const run = promisify(execFile)
  const script = [
    'import {appendRevision} from ' + JSON.stringify(new URL('../src/core/revisions.mjs', import.meta.url).href),
    'import data from ' + JSON.stringify(new URL('../src/providers/dossier-example.json', import.meta.url).href) +
      " with {type:'json'}",
    'data.tables.sources[1].supplier = process.argv[3]',
    "try { appendRevision(process.argv[1], data, process.argv[2]); console.log('committed') }",
    "catch (error) { if (!/Stale/.test(error.message)) throw error; console.log('stale') }"
  ].join('\n')
  const runs = await Promise.all(['V3', 'V4'].map(v =>
    run(process.execPath, ['--input-type=module', '-e', script, dir, first.hash, v])))
  assert.deepEqual(runs.map(r => r.stdout.trim()).sort(), ['committed', 'stale'])
  assert.deepEqual(listRevisions(dir, 'E1').map(({ version }) => version), [1, 2])
  assert.deepEqual(fs.readdirSync(dir), ['dossier-E1'])
})
