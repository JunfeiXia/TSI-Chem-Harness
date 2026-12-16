// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { compareMasterData, compileMasterData as compile, resolveIdentity, traceMasterData,
  verifyMasterData } from 'tsi-chem-harness/master-data'
import { masterExample } from '../src/master-example.mjs'

const key = 'O3/material/M1', asset = 'O3/equipment/A1', project = 'O3/project/PJ4'
const query = { tenant: 'O3', kind: 'material', system: 'ERP', space: 'S1', code: 'MAT-1' }
const item = (report, k = key) => report.entities.find(row => row.key === k)
const row = (input, code = 'MAT-1') => input.records.find(r => r.tenant === 'O3' && r.code === code)
const map = (input, code = 'MAT-1') => input.mappings.find(r => r.tenant === 'O3' && r.code === code)
function safe(value) {
  assert.equal(value.synthetic, true)
  assert.equal(value.authorized, false)
  assert.equal(value.humanEvaluation, null)
  assert.equal(value.simulatedReview, null)
}
function blocked(report, issue, k = key) {
  assert.equal(item(report, k).status, 'NEEDS_REVIEW')
  assert.ok(item(report, k).issues.includes(issue), issue)
  if (k === key) {
    assert.equal(resolveIdentity(report, query).key, null)
    assert.equal(item(report).amount, null)
  }
}

test('flat and partitioned systems reconcile deterministically without touching the input', () => {
  const { input, grouped } = masterExample()
  const report = compile(input)
  assert.deepEqual(compile(grouped), report)
  assert.equal(report.status, 'READY')
  assert.deepEqual(report.counts.byKind, { organization: 2, site: 2, line: 2, equipment: 6, supplier: 2,
    material: 4, project: 2, inspection: 6 })
  assert.equal(report.counts.entities, 26)
  assert.equal(report.counts.records, 34)
  for (const r of input.records.reverse()) r.links.reverse()
  input.mappings.reverse()
  assert.equal(compile(input).digest, report.digest)
  row(input).name = '变更'
  assert.equal(item(report).name, '原料甲')
  assert.throws(() => { item(report).sources[0].name = '改写' })
  assert.equal(item(report).amount, '1250')
  assert.equal(item(report).unit, 'g')
  const { system, code, role } = item(report).sources[0]
  assert.deepEqual([system, code, role], ['ERP', 'MAT-1', 'PRIMARY'])
  safe(report)
})

test('matching is tenant, system, space, kind and case specific, with explicit aliases only', () => {
  const report = compile(masterExample().input)
  assert.equal(resolveIdentity(report, query).key, key)
  assert.equal(resolveIdentity(report, { ...query, system: 'LIMS', code: 'LAB-7' }).key, key)
  assert.equal(resolveIdentity(report, { ...query, tenant: 'O8' }).key, 'O8/material/M1')
  for (const change of [{ kind: 'supplier' }, { system: 'ELN' }, { code: 'mat-1' }, { space: 'S2' }, { tenant: 'O9' }]) {
    const resolved = resolveIdentity(report, { ...query, ...change })
    safe(resolved)
    assert.equal(resolved.key, null)
  }
  assert.throws(() => resolveIdentity(report, { ...query, tenant: '*' }))
  assert.throws(() => traceMasterData(report, 'O9/material/M1'))
  assert.throws(() => resolveIdentity(structuredClone(report), query))
})

test('declared packaging quantities compare exactly, without cross-dimension inference', () => {
  for (const [v, u, expected, unit] of [['0.000001', 'mg', '0.000000001', 'g'],
    ['999999999.999999', 'kg', '999999999999.999', 'g'], ['1.500000', 'L', '1500', 'mL'],
    ['2.000', 'pcs', '2', 'pcs']]) {
    const { input } = masterExample()
    for (const code of ['MAT-1', 'LAB-7']) Object.assign(row(input, code), { amount: v, unit: u })
    const x = item(compile(input))
    assert.deepEqual([x.status, x.amount, x.unit], ['READY', expected, unit])
  }
  for (const amount of ['0', null, '1e3', '-3', '0.0000001', '01']) {
    const { input } = masterExample()
    row(input).amount = amount
    blocked(compile(input), 'INVALID_AMOUNT')
  }
  const { input } = masterExample()
  row(input).unit = 'pcs'
  blocked(compile(input), 'INVALID_AMOUNT')
  row(input).unit = 'box'
  blocked(compile(input), 'INVALID_UNIT')
  blocked(compile(masterExample().changed), 'QUANTITY_CONFLICT')
})

test('an exact repeat is counted once, an inconsistent revision remains blocked in history', () => {
  const { input } = masterExample()
  const original = compile(input)
  input.mappings.push(structuredClone(map(input)))
  input.records.push(structuredClone(row(input)))
  const duplicate = compile(input)
  assert.equal(duplicate.counts.duplicates, 2)
  assert.notEqual(duplicate.inputDigest, original.inputDigest)
  assert.deepEqual(compareMasterData(original, duplicate).direct, [])
  input.records.at(-1).name = '同版另一名称'
  blocked(compile(input), 'VERSION_CONFLICT')
  input.records.push({ ...row(input), version: 2 })
  blocked(compile(input), 'VERSION_CONFLICT')
})

test('the current head cannot fall back to the preceding version or a lower ranked source', () => {
  const { input } = masterExample()
  const master = row(input)
  input.records.push({ ...master, version: 2, from: input.asOf, until: input.asOf },
    { ...master, version: 3, from: '2026-12-30' })
  assert.equal(item(compile(input)).sources.find(s => s.role === 'PRIMARY').version, 2)
  input.asOf = '2026-12-17'
  blocked(compile(input), 'EXPIRED')
  input.records = input.records.filter(r => r.code !== 'MAT-1' || r.tenant !== 'O3' || r.version === 3)
  blocked(compile(input), 'NOT_EFFECTIVE')
  input.records.pop()
  const missing = compile(input)
  blocked(missing, 'NO_RECORD')
  assert.equal(item(missing).name, null)
  assert.equal(item(missing).sources[0].role, 'SUPPORT')
  input.records.push({ ...master, version: 4, state: 'withdrawn' })
  const withdrawn = compile(input)
  blocked(withdrawn, 'WITHDRAWN')
  assert.equal(item(withdrawn).name, null)
})

test('an old code holder overlapping the source date keeps the current alias unresolved', () => {
  const { input } = masterExample()
  const baseline = compile(input)
  input.mappings.push({ ...map(input), id: 'M9', until: '2026-03-31' })
  row(input).from = '2026-03-01'
  const overlap = compile(input)
  blocked(overlap, 'REMAPPED_CODE')
  assert.equal(item(overlap).mappingHistory.length, 1)
  assert.ok(compareMasterData(baseline, overlap).direct.includes(key))
  row(input).from = '2026-04-01'
  blocked(compile(input), 'REMAPPED_CODE', project)
  row(input, 'P-04').from = '2026-04-01'
  assert.equal(compile(input).status, 'READY')
  input.mappings.at(-1).until = input.asOf
  const ambiguous = compile(input)
  assert.deepEqual(ambiguous.unresolved[0].candidates, ['M1', 'M9'])
  blocked(ambiguous, 'AMBIGUOUS_MAPPING')
  assert.equal(resolveIdentity(ambiguous, query).key, null)
})

test('a future code owner never inherits the active mapping digest', () => {
  const { input } = masterExample()
  map(input).until = '2026-12-30'
  input.mappings.push({ ...map(input), id: 'M9', from: '2026-12-31', until: '2027-12-31' })
  input.records.push({ ...row(input), version: 3, from: '2026-12-31' })
  const result = item(compile(input))
  assert.equal(result.status, 'READY')
  const future = result.sources.find(s => s.version === 3)
  assert.equal(future.mappingDigest, null)
  assert.equal(future.role, 'BLOCKED')
})

test('two same-rank sources cannot disagree on a name, nor disagree on a supplier', () => {
  const { input } = masterExample()
  input.mappings.push({ ...map(input), code: 'ALT' })
  input.records.push({ ...row(input), code: 'ALT', name: '来源分歧' })
  blocked(compile(input), 'NAME_CONFLICT')
  row(input, 'ALT').name = row(input).name
  row(input, 'ALT').links = []
  blocked(compile(input), 'LINK_CONFLICT')
  row(input, 'ALT').name = '  '
  blocked(compile(input), 'MISSING_NAME')
})

test('project links require one site and a certificate for a referenced device', () => {
  const { input } = masterExample()
  input.mappings.push({ ...map(input, 'W-01'), code: 'W-02', id: 'S2' })
  input.records.push({ ...row(input, 'W-01'), code: 'W-02' })
  const p = row(input, 'P-04')
  p.links[0].code = 'W-02'
  blocked(compile(input), 'SITE_MISMATCH', project)
  p.links = p.links.filter(link => link.code !== 'EQ-2')
  blocked(compile(input), 'INSPECTION_MISMATCH', project)
  p.links.push({ kind: 'project', system: 'ELN', space: 'S1', code: 'P-04' })
  const report = compile(input)
  blocked(report, 'INVALID_RELATION', project)
  assert.ok(!traceMasterData(report, project).upstream.includes(project))
})

test('traversal visits a shared dependency once, propagation follows both graphs only within tenant', () => {
  const { input, changed } = masterExample()
  const a = compile(input), b = compile(changed)
  const trace = traceMasterData(a, project)
  assert.equal(trace.upstream.length, 12)
  assert.deepEqual(trace.downstream, [])
  assert.deepEqual(traceMasterData(a, asset).downstream, ['O3/inspection/D1', project])
  const impact = compareMasterData(a, b)
  assert.deepEqual(impact.direct, ['O3/inspection/D1', key])
  assert.deepEqual(impact.affected, [project])
  assert.ok(impact.unresolvedChanged)
  assert.deepEqual(b.unresolved[0].issues, ['UNMAPPED'])
  blocked(b, 'UPSTREAM_PENDING', project)
  assert.equal(item(b, 'O8/project/PJ4').status, 'READY')
  for (const value of [trace, impact, verifyMasterData(input, a, a.digest)]) safe(value)
  row(input, 'SUP-1').state = 'withdrawn'
  const c = compile(input)
  assert.deepEqual(compareMasterData(a, c).direct, ['O3/supplier/V1'])
  assert.deepEqual(compareMasterData(a, c).affected, [key, 'O3/material/M2', project])
  input.records = input.records.filter(r => r.code !== 'SUP-1' || r.tenant !== 'O3')
  input.mappings = input.mappings.filter(m => m.code !== 'SUP-1' || m.tenant !== 'O3')
  const d = compile(input)
  blocked(d, 'UNRESOLVED_LINK')
  assert.deepEqual(compareMasterData(a, d).removed, ['O3/supplier/V1'])
  assert.deepEqual(compareMasterData(d, a).added, ['O3/supplier/V1'])
})

test('rejects malformed envelopes, unsafe shape, overlaid scope and excess link counts', () => {
  const { grouped } = masterExample()
  grouped.sources[0].rows[0].tenant = 'O8'
  assert.throws(() => compile(grouped))
  let touched = false
  for (const mutate of [
    i => { i.synthetic = false }, i => { i.asOf = '2026-02-29' },
    i => { row(i).version = 1.5 }, i => { map(i).space = '../' },
    i => { row(i).links[0].tenant = 'O8' }, i => { row(i).links = Array(129).fill(row(i).links[0]) },
    i => { row(i).name = { toJSON() { touched = true } } },
    i => { Object.defineProperty(row(i), 'name', { get() { touched = true } }) },
    i => { i.mappings = new Proxy([], { get() { touched = true } }) },
    i => { i.records = new Array(10) }
  ]) {
    const { input } = masterExample()
    mutate(input)
    assert.throws(() => compile(input))
  }
  assert.equal(touched, false)
})

test('offline verification rebuilds the whole graph instead of trusting a recomputed outer digest', () => {
  const { input } = masterExample()
  const report = compile(input)
  const copy = structuredClone(report)
  assert.equal(verifyMasterData(input, copy).pinned, false)
  assert.equal(verifyMasterData(input, copy, report.digest).pinned, true)
  assert.throws(() => verifyMasterData(input, copy, '0'.repeat(64)))
  item(copy).links = []
  delete copy.digest
  copy.digest = createHash('sha256').update(JSON.stringify(copy)).digest('hex')
  assert.throws(() => verifyMasterData(input, copy))
  row(input).name = '已变更'
  assert.throws(() => verifyMasterData(input, report))
})

test('CLI exports are replayable, reject duplicate fields, and cross-check real PJ4 snapshots read-only', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'tsi-master-'))
  const demo = join(dir.path, 'demo'), pilot = join(dir.path, 'pilot')
  const input = join(demo, 'input.json'), review = join(demo, 'changed.json')
  const run = (cli, code, ...args) => {
    const file = fileURLToPath(new URL('../src/' + cli + '-cli.mjs', import.meta.url))
    const r = spawnSync(process.execPath, [file, ...args], { encoding: 'utf8' })
    assert.equal(r.status, code, r.stderr)
    if (!code) return JSON.parse(r.stdout)
    assert.ok(!r.stderr.includes(dir.path))
  }
  const ok = (...args) => run('master', 0, ...args)
  const receipt = ok('demo', demo)
  run('master', 2, 'demo', demo)
  assert.ok(readFileSync(join(demo, 'report.html'), 'utf8').includes(receipt.after.digest))
  assert.ok(ok('verify', join(demo, 'grouped.json'), join(demo, 'report.json'), receipt.before.digest).pinned)
  assert.deepEqual(ok('compare', input, review), receipt.diff)
  assert.equal(ok('trace', input, project).upstream.length, 12)
  assert.equal(ok('resolve', input, ...Object.values(query)).key, key)
  assert.equal(ok('compile', input, join(dir.path, 'out')).digest, receipt.before.digest)
  const broken = join(dir.path, 'broken.json')
  writeFileSync(broken, readFileSync(input, 'utf8').replace('{', '{"synthetic":false,'))
  run('master', 2, 'compile', broken, join(dir.path, 'bad'))
  run('project', 0, 'pilot-demo', pilot)
  const store = join(pilot, 'store')
  const before = run('project', 0, 'audit', store, 'PJ4')
  const args = [store, 'PJ4', '2', 'D1']
  const clean = ok('check-pilot', input, ...args)
  safe(clean)
  assert.equal(clean.checks.length, 6)
  assert.equal(clean.status, 'READY')
  assert.equal(ok('check-pilot', review, ...args).status, 'NEEDS_REVIEW')
  assert.deepEqual(run('project', 0, 'audit', store, 'PJ4'), before)
})
