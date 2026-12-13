// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { demoInput } from '../src/dossier.mjs'
import { reviewBytes } from '../src/core/intake-file.mjs'
import { compareDemoRevisions, readDossierFile, reviewDossier, revisionIds } from '../src/index.mjs'

const initial = () => demoInput('R1')
const parse = text => reviewBytes(Buffer.from(text), 'json')

test('intake normalizes row order and representation without rewriting the supplied facts', () => {
  const input = initial()
  const first = reviewDossier(input)
  assert.equal(first.status, 'REVIEWABLE')
  assert.equal(first.authorized, false)
  assert.equal(Object.values(first.tables).flat().length, 24)
  assert.deepEqual(parse(JSON.stringify(input)), first)
  input.tables.sources[0].amount = '0100.000000'
  input.tables.steps[1].seq = '2'
  delete input.tables.scope[0].authorizationRef
  for (const rows of Object.values(input.tables)) rows.reverse()
  const copy = structuredClone(input)
  assert.deepEqual(reviewDossier(input), first)
  assert.deepEqual(input, copy)
  assert.equal(parse(JSON.stringify(initial()).replace('"0.05"', '0.050000')).digest, first.digest)
  const exact = parse(JSON.stringify(initial()).replace('"100"', '999999999999.999999'))
  assert.equal(exact.tables.sources[0].amount, '999999999999.999999')
})

test('file reader checks duplicate decoded names, encoding, bounds, nesting and number syntax', () => {
  const text = JSON.stringify(initial())
  for (const input of [
    text.replace('"F1"', '"F1","r\\u0065f":"F1"'),
    text.replace('"tables":', '"tables":{},"tables":'),
    text.replace('"100"', '1e2'), text.replace('"100"', '100.0000000000000001'),
    text.replace(/"scopeKey":"[^"]+"/, '"scopeKey":123456789012345678901234'),
    Buffer.from([0xff]), Buffer.alloc(0), Buffer.alloc(4194305), '['.repeat(20) + ']'.repeat(20)
  ]) assert.throws(() => parse(input))
  assert.throws(() => reviewBytes(Buffer.from(text), 'csv'))
})

test('rows are closed data objects and unsupported properties or accessors stay unread', () => {
  let reads = 0
  const getter = { get() { reads++ }, enumerable: true }
  for (const mutate of [
    o => Object.defineProperty(o, 'tables', getter),
    o => Object.defineProperty(o.tables.steps, 1, getter),
    o => Object.defineProperty(o.tables.sources[0], 'supplier', getter),
    o => { o.tables.scope[0][Symbol('hidden')] = 1 },
    o => { o.tables.scope[0].extra = 'X1' },
    o => { o.contract = 'tsi.intake/2' },
    o => { delete o.tables.supply },
    o => { delete o.tables.uses[0] },
    o => { o.tables.uses.length = 257 },
    o => { o.tables.steps[0].lot = 'B1' },
    o => { o.tables.inspections[0].ref = 'Z3' },
    o => { o.tables.sources[0].ref = '../F1' },
    o => { o.tables.scope[0].start = '2026-02-29' },
    o => { o.tables.scope[0].authorizationRef = 'P1' },
    o => { o.tables.scope[0].kind = 'deidentified' },
    o => { o.tables.steps[2].seq = 2 },
    o => { o.tables.steps[0].min = 5 },
    o => { o.tables.sources[1].high = '101' },
    o => { o.tables.sources[0].method = null },
    o => { o.tables.equipment[0].step = 'T9' },
    o => { o.tables.supply[0].source = 'X9' },
    o => { o.tables.uses[0].lot = 'B6' },
    o => { o.tables.uses[0].lot = 'B4' },
    o => { o.tables.uses = o.tables.uses.slice(2) }
  ]) {
    const item = initial()
    mutate(item)
    assert.throws(() => reviewDossier(item), TypeError, String(mutate))
  }
  assert.equal(reads, 0)
})

test('missing evidence never becomes a default proof or an automatic authorization', () => {
  const item = initial()
  Object.assign(item.tables.scope[0], { kind: 'deidentified', authorizationRef: 'AU2' })
  for (const key of ['supply', 'equipment', 'inspections', 'compliance']) item.tables[key] = []
  const result = reviewDossier(item)
  assert.equal(result.synthetic, false)
  assert.equal(result.authorized, false)
  assert.equal(result.status, 'NEEDS_REVIEW')
  assert.equal(result.tables.supply.length, 0)
})

test('replay distinguishes a supplier change, scoped renewal, shared draw and line change', () => {
  const expected = ['REVIEWABLE', 'NEEDS_REVIEW', 'REVIEWABLE', 'CONFLICT', 'CONFLICT']
  for (const [i, from] of revisionIds.entries()) for (const [j, to] of revisionIds.entries()) {
    if (i === j) {
      assert.throws(() => compareDemoRevisions(from, to))
      continue
    }
    const d = compareDemoRevisions(from, to)
    assert.equal(d.before.status, expected[i])
    assert.equal(d.after.status, expected[j])
    assert.equal(d.authorized, false)
    assert.equal(d.after.digest, reviewDossier(demoInput(to)).digest)
  }
  const change = compareDemoRevisions('R1', 'R2')
  assert.deepEqual(change.directSteps, ['T2'])
  assert.deepEqual(change.downstreamSteps, ['T3'])
  assert.equal(change.unresolved.length, 4)
  assert.ok(change.unresolved.every(f => !f.id.includes('inspection')))
  const renew = compareDemoRevisions('R2', 'R3')
  assert.equal(renew.unresolved.length, 0)
  assert.equal(renew.changes.filter(c => c.kind === 'added').length, 4)
  assert.deepEqual(compareDemoRevisions('R3', 'R4').directSteps, ['T1', 'T2'])
  assert.ok(compareDemoRevisions('R4', 'R5').unresolved.some(f => f.id === 'balance.allocation.B1'))
})

test('CLI imports, pins parents, preserves history on failure, and never clobbers exports', t => {
  const path = mkdtempSync(join(tmpdir(), 'tsi-intake-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  const cli = fileURLToPath(new URL('../src/dossier-cli.mjs', import.meta.url))
  const invoke = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: path, encoding: 'utf8' })
  const run = (...args) => {
    const p = invoke(...args)
    assert.equal(p.status, 0, p.stderr)
    return JSON.parse(p.stdout)
  }
  const fail = (...args) => {
    const p = invoke(...args)
    assert.equal(p.status, 2)
    assert.equal(p.stdout, '')
    assert.ok(!p.stderr.includes(path))
  }
  assert.equal(run('demo', 'samples').length, 5)
  fail('demo', 'samples')
  const r1 = join('samples', 'R1.json')
  const r2 = join('samples', 'R2.json')
  const original = run('check', r1)
  const normalized = run('normalize', r1, 'norm.json')
  assert.equal(normalized.digest, original.digest)
  fail('normalize', r2, 'norm.json')
  assert.deepEqual(readDossierFile(join(path, 'norm.json')), original)
  const first = run('save', 'history', r1, 'new')
  assert.ok(first.created)
  assert.equal(run('save', 'history', 'norm.json', first.hash).created, false)
  const broken = initial()
  broken.tables.uses[0].lot = 'B99'
  writeFileSync(join(path, 'broken.json'), JSON.stringify(broken))
  fail('save', 'history', 'broken.json', first.hash)
  assert.equal(run('list', 'history', 'E1').length, 1)
  const second = run('save', 'history', r2, first.hash)
  assert.equal(second.parent, first.hash)
  fail('save', 'history', r1, first.hash)
  assert.equal(run('show', 'history', 'E1').hash, second.hash)
  assert.deepEqual(run('show', 'history', 'E1', '1').report, original)
  assert.equal(run('diff', 'history', 'E1', '1', '2').unresolved.length, 4)
  assert.equal(run('diff', 'history', 'E1', '1', '2', 'out.html').before, first.hash)
  fail('diff', 'history', 'E1', '2', '1', 'out.html')
  assert.match(readFileSync(join(path, 'out.html'), 'utf8'), /<!doctype html>/i)
  assert.equal(run('list', 'history', 'E1').length, 2)
})
