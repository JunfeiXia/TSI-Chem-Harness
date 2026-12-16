// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createInspectionReader, inspectionDigest, inspectionScope, verifyInspectionAudit } from 'tsi-chem-harness/inspection'
import { pilotExample } from '../src/pilot.mjs'

const [lab, pilot] = pilotExample().records
const scope = inspectionScope(pilot, 'D1')
const valid = { contract: 'tsi.inspection/1', synthetic: true, scope, version: 1,
  state: 'verified', from: scope.start, until: scope.end }
const instant = '2026-12-01T00:00:00.000Z'
function grant(record = valid, policy = 1, subject = 'U1') {
  return { subject, scope, policy, state: 'active', from: instant, until: '2026-12-05T00:00:00.000Z',
    version: record.version, digest: inspectionDigest(record) }
}
function temp(t) {
  const root = mkdtempSync(join(tmpdir(), 'tsi-inspection-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  return root
}
function fixture(t) {
  const f = { record: valid, grant: grant(), time: instant, reads: 0, resolves: 0 }
  const options = { auditRoot: temp(t), subject: 'U1', auditKey: randomBytes(32),
    clock: () => new Date(f.time), resolveGrant() { f.resolves++; return f.grant },
    readHead() { f.reads++; return f.record } }
  return Object.assign(f, { options, read: createInspectionReader(options),
    log: () => verifyInspectionAudit(options.auditRoot) })
}

function expect(output, status) {
  assert.equal(output.status, status)
  assert.equal(output.authorized, false)
  assert.equal(output.humanEvaluation, null)
  assert.equal(output.simulatedReview, null)
  assert.equal(output.action, status === 'MATCHED' ? 'COMPARE_WITH_DOSSIER' : 'KEEP_PENDING')
  if (status !== 'MATCHED') assert.equal(output.evidence, null)
  if (status === 'AUDIT_FAILED') assert.equal(output.audit, null)
  else assert.ok(output.audit.version > 0)
}

test('one replayed pilot, one scoped certificate and an immutable minimal projection', async t => {
  const f = fixture(t)
  assert.throws(() => inspectionScope(lab, 'D1'))
  assert.throws(() => inspectionScope(pilot, 'D100'))
  const copy = structuredClone(pilot)
  copy.input.request.line = 'L9'
  assert.throws(() => inspectionScope(copy, 'D1'))
  assert.throws(() => inspectionDigest({ ...valid, note: 'PRIVATE' }))
  assert.throws(() => inspectionDigest({ ...valid, synthetic: false }))
  assert.throws(() => inspectionDigest({ ...valid, from: '2026-02-29' }))
  assert.equal(inspectionDigest(Object.fromEntries(Object.entries(valid).reverse())), grant().digest)
  const output = await f.read(scope)
  expect(output, 'MATCHED')
  assert.deepEqual(output.evidence, { ref: 'D1', version: 1, from: scope.start, until: scope.end, digest: grant().digest })
  assert.ok(Object.isFrozen(output.evidence))
  assert.equal(f.resolves, 2)
  assert.equal(f.reads, 1)
  assert.equal(f.log().hash, output.audit.hash)
  assert.doesNotMatch(JSON.stringify(f.log()), /PJ4|U1|tsi\.inspection\/1|projectHash/)
  assert.ok(!JSON.stringify(f.log()).includes(grant().digest))
})

test('no wildcard, inherited access, caller identity, path or wrong project coordinates reach the source', async t => {
  const f = fixture(t)
  for (const key of Object.keys(scope)) {
    const other = { projectHash: 'f'.repeat(64), start: '2026-11-30', end: '2026-12-20' }[key] ?? 'X9'
    expect(await f.read({ ...scope, [key]: other }), 'DENIED')
  }
  let touched = false
  for (const target of [{ ...scope, path: 'private' }, { ...scope, subject: 'U1' }, Object.create(scope),
    new Proxy(scope, { ownKeys() { touched = true } }), { ...scope, get asset() { touched = true } }]) {
    expect(await f.read(target), 'INVALID')
  }
  assert.equal(touched, false)
  for (const denied of [null, { ...grant(), subject: 'U2' }, { ...grant(), extra: true },
    { ...grant(), until: instant }, { ...grant(), from: '2026-12-01T00:00:00.001Z' }]) {
    f.grant = denied
    expect(await f.read(scope), 'DENIED')
  }
  assert.equal(f.reads, 0)
})

test('changed or missing permission during a read discards the result even after a provider error', async t => {
  for (const [next, status] of [[null, 'DENIED'], [{ ...grant(), state: 'revoked' }, 'REVOKED'],
    [grant(valid, 2), 'CONFLICT'], [{ ...grant(), until: '2026-12-07T00:00:00.000Z' }, 'CONFLICT']]) {
    const f = fixture(t)
    const read = createInspectionReader({ ...f.options, readHead() {
      f.grant = next
      if (status === 'REVOKED') throw new Error('PRIVATE')
      return valid
    } })
    const result = await read(scope)
    expect(result, status)
    assert.equal(f.resolves, 2)
    assert.ok(!JSON.stringify([result, f.log()]).includes('PRIVATE'))
  }
})

test('revocation survives restart and a parallel late response, re-grant requires a newer policy', async t => {
  const f = fixture(t)
  expect(await f.read(scope), 'MATCHED')
  const suspended = Promise.withResolvers(), started = Promise.withResolvers()
  const delayed = createInspectionReader({ ...f.options, resolveGrant: () => grant(),
    readHead() { started.resolve(); return suspended.promise } })(scope)
  await started.promise
  f.grant = { ...grant(valid, 2), state: 'revoked' }
  expect(await f.read(scope), 'REVOKED')
  suspended.resolve(valid)
  expect(await delayed, 'REVOKED')
  f.grant = grant(valid, 2)
  expect(await createInspectionReader({ ...f.options, expectedHead: f.log().hash })(scope), 'REVOKED')
  assert.equal(f.reads, 1)
  f.grant = grant(valid, 3)
  expect(await f.read(scope), 'MATCHED')
})

test('clock rollback, validity extensions under one policy and future grants do not reopen or poison access', async t => {
  const f = fixture(t)
  expect(await f.read(scope), 'MATCHED')
  f.grant = { ...grant(valid, 90), from: '2026-12-03T00:00:00.000Z' }
  expect(await f.read(scope), 'DENIED')
  f.grant = grant()
  expect(await f.read(scope), 'MATCHED')
  f.time = f.grant.until
  expect(await f.read(scope), 'DENIED')
  f.time = instant
  expect(await createInspectionReader(f.options)(scope), 'UNAVAILABLE')
  f.time = f.grant.until
  f.grant.until = '2026-12-15T00:00:00.000Z'
  expect(await f.read(scope), 'CONFLICT')
  assert.equal(f.reads, 2)
  f.grant.policy++
  expect(await f.read(scope), 'MATCHED')
})

test('withdrawn, rejected and insufficient coverage stay pending, older or edited proofs cannot return', async t => {
  const f = fixture(t)
  const states = [['withdrawn', 'WITHDRAWN'], ['rejected', 'REJECTED'], ['verified', 'OUT_OF_WINDOW']]
  for (const [i, [state, status]] of states.entries()) {
    f.record = { ...valid, version: i + 2, state, from: '2026-12-02' }
    f.grant = grant(f.record, i + 2)
    expect(await f.read(scope), status)
  }
  for (const record of [valid, { ...valid, version: 4 }]) {
    f.grant = grant(record, 6, 'U2')
    f.record = record
    expect(await createInspectionReader({ ...f.options, subject: 'U2' })(scope), 'CONFLICT')
  }
  assert.equal(f.reads, 3)
  f.record = { ...valid, version: 5 }
  f.grant = grant(f.record, 7)
  expect(await f.read(scope), 'MATCHED')
})

test('a verified withdrawal blocks rollback even if the second authorization is missing', async t => {
  const f = fixture(t)
  const newer = { ...valid, state: 'withdrawn', version: 2 }
  f.grant = grant(newer, 2)
  const read = createInspectionReader({ ...f.options, readHead() { f.grant = null; return newer } })
  expect(await read(scope), 'DENIED')
  f.grant = grant()
  expect(await f.read(scope), 'CONFLICT')
  assert.equal(f.reads, 0)
})

test('timeouts abort, late data never fills a cache, and recovery requires a fresh read', async t => {
  const f = fixture(t)
  expect(await f.read(scope), 'MATCHED')
  const late = Promise.withResolvers()
  let signal
  const offline = createInspectionReader({ ...f.options, timeoutMs: 20, readHead(s, token) {
    signal = token
    return late.promise
  } })
  expect(await offline(scope), 'OFFLINE')
  assert.equal(signal.aborted, true)
  late.resolve(valid)
  const unavailable = createInspectionReader({ ...f.options, resolveGrant() { throw new Error('PRIVATE') } })
  expect(await unavailable(scope), 'UNAVAILABLE')
  assert.equal(f.reads, 1)
  for (const bad of [null, { ...valid, scope: { ...scope, asset: 'A8' } },
    { ...valid, version: 2 }, { ...valid, state: 'withdrawn' }, { ...valid, text: 'PRIVATE' }]) {
    f.record = bad
    expect(await f.read(scope), 'CONFLICT')
  }
  f.record = valid
  expect(await f.read(scope), 'MATCHED')
  assert.equal(f.log().version, 9)
})

test('audit failures never release data, including a truncated tail or write failure during recheck', async t => {
  const f = fixture(t)
  const first = await f.read(scope)
  expect(first, 'MATCHED')
  for (const options of [{ expectedHead: null }, { expectedHead: '0'.repeat(64) }, { auditKey: randomBytes(32) }]) {
    expect(await createInspectionReader({ ...f.options, ...options })(scope), 'AUDIT_FAILED')
  }
  assert.equal(f.resolves, 2)
  const file = join(f.options.auditRoot, 'inspection-audit', '00000001.json')
  const race = createInspectionReader({ ...f.options, readHead() {
    rmSync(file)
    return valid
  } })
  expect(await race(scope), 'AUDIT_FAILED')
  expect(await f.read(scope), 'AUDIT_FAILED')
  assert.throws(() => verifyInspectionAudit(f.options.auditRoot, first.audit.hash))
  assert.throws(() => createInspectionReader({ ...f.options, auditKey: Buffer.alloc(1) }))
})

test('the file adapter reads a P5 pilot without writing the store, rejects duplicate JSON and verifies the trace', t => {
  const dir = temp(t)
  const home = join(dir, 'source'), audit = join(dir, 'trace'), demo = join(dir, 'pilot')
  const env = { ...process.env, TSI_INSPECTION_HOME: home, TSI_INSPECTION_AUDIT_ROOT: audit,
    TSI_INSPECTION_SUBJECT: 'U1', TSI_INSPECTION_AUDIT_KEY: randomBytes(32).toString('hex') }
  delete env.TSI_INSPECTION_EXPECTED_HEAD
  function run(script, code, ...args) {
    const cli = fileURLToPath(new URL('../src/' + script + '-cli.mjs', import.meta.url))
    const out = spawnSync(process.execPath, [cli, ...args], { env, encoding: 'utf8' })
    assert.equal(out.status, code, out.stderr + out.stdout)
    if (code !== 2) return JSON.parse(out.stdout)
    assert.ok(!out.stderr.includes(dir))
  }
  const receipt = run('inspection', 0, 'demo', home)
  assert.deepEqual(receipt.decisions, ['MATCHED', 'DENIED', 'OFFLINE', 'CONFLICT', 'REVOKED', 'REVOKED', 'WITHDRAWN'])
  assert.deepEqual(run('inspection', 0, 'verify', join(home, 'audit'), receipt.hash), receipt)
  run('inspection', 2, 'demo', home)
  run('inspection', 2, 'verify', join(home, 'audit'), '1'.repeat(64))
  run('project', 0, 'pilot-demo', demo)
  const store = join(demo, 'store')
  const original = run('project', 0, 'audit', store, 'PJ4')
  const check = (code, ref = 'D1') => run('inspection', code, 'check', store, 'PJ4', '2', ref)
  const first = check(0)
  expect(first, 'MATCHED')
  env.TSI_INSPECTION_EXPECTED_HEAD = first.audit.hash
  expect(check(1, 'D2'), 'DENIED')
  expect(check(1), 'AUDIT_FAILED')
  delete env.TSI_INSPECTION_EXPECTED_HEAD
  const path = join(home, 'head.json')
  const raw = readFileSync(path, 'utf8')
  writeFileSync(path, raw.replace('{', '{"version":1,'))
  expect(check(1), 'OFFLINE')
  writeFileSync(path, raw)
  expect(check(0), 'MATCHED')
  assert.deepEqual(run('project', 0, 'audit', store, 'PJ4'), original)
})
