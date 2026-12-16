// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync, linkSync, mkdirSync, mkdtempDisposableSync, readFileSync,
  readdirSync, symlinkSync, unlinkSync, writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { appendInspectionAudit as append, verifyInspectionAudit as verify } from '../src/inspection-audit.mjs'

const sample = Object.freeze({
  at: '2026-11-17T00:00:00.000Z', subject: 'a'.repeat(64), scope: 'b'.repeat(64),
  policy: 1, revision: 2, binding: 'c'.repeat(64), keyId: 'd'.repeat(64), grant: 'f'.repeat(64), status: 'MATCHED'
})
const workspace = () => mkdtempDisposableSync(join(tmpdir(), 'tsi-inspection-'))
const file = (dir, n) => join(dir, 'inspection-audit', String(n).padStart(8, '0') + '.json')
const sign = ({ hash, ...body }) => ({ ...body,
  hash: createHash('sha256').update(JSON.stringify(body)).digest('hex') })

test('success, denials and failures are separate append-only decisions without raw evidence', () => {
  using temp = workspace()
  const dir = join(temp.path, 'evidence')
  const empty = verify(dir, null)
  assert.equal(empty.version, 0)
  assert.equal(empty.hash, null)
  assert.equal(empty.pinned, true)
  assert.equal(existsSync(dir), false)
  const decisions = ['MATCHED', 'DENIED', 'REVOKED', 'CONFLICT', 'OFFLINE', 'WITHDRAWN',
    'REJECTED', 'OUT_OF_WINDOW', 'INVALID', 'UNAVAILABLE']
  const entries = []
  for (const status of decisions) {
    const event = { ...sample, status }
    if (status === 'INVALID') Object.assign(event, { policy: null, revision: null, binding: null, grant: null })
    const head = entries.at(-1)?.hash ?? null
    const result = append(dir, event, head)
    assert.equal(result.version, entries.length + 1)
    assert.equal(result.parent, head)
    assert.deepEqual(result, sign(result))
    assert.deepEqual(result.event, event)
    assert.equal(readFileSync(file(dir, result.version), 'utf8'), JSON.stringify(result) + '\n')
    entries.push(result)
  }
  const check = verify(dir, entries.at(-1).hash)
  assert.equal(check.pinned, true)
  assert.equal(check.verified, true)
  assert.equal(check.version, entries.length)
  assert.deepEqual(check.events, entries)
  for (const report of [check, ...entries]) {
    assert.equal(report.authorized, false)
    assert.equal(report.humanEvaluation, null)
    assert.equal(report.simulatedReview, null)
  }
  assert.equal(verify(dir).pinned, false)
  for (const pin of [null, entries[0].hash, '', 1, 'X'.repeat(64), {}]) {
    assert.throws(() => verify(dir, pin))
    assert.throws(() => append(dir, sample, pin))
  }
  assert.deepEqual(verify(dir).events, entries)
})

test('unknown, hidden, non-data and identifying fields never reach disk or exceptions', () => {
  using temp = workspace()
  const dir = join(temp.path, 'store')
  const secret = 'private-person-or-certificate'
  let calls = 0
  const probe = () => { calls++; return secret }
  const inputs = [
    null, [], {}, Object.create(sample), new Proxy(sample, { ownKeys: probe }),
    Object.defineProperty({ ...sample }, 'subject', { get: probe }),
    Object.defineProperty({ ...sample }, 'credential', { value: secret }),
    { ...sample, report: secret }, { ...sample, [Symbol()]: secret }, { ...sample, toJSON: probe },
    { ...sample, scope: secret }, { ...sample, subject: secret }, { ...sample, subject: 'F'.repeat(64) },
    { ...sample, status: secret }, { ...sample, at: '2026-02-30T00:00:00.000Z' },
    { ...sample, at: '2026-02-01' }, { ...sample, at: { toString: probe } },
    { ...sample, keyId: secret }, { ...sample, binding: secret }, { ...sample, binding: undefined },
    { ...sample, grant: secret }, { ...sample, grant: undefined },
    ...[NaN, 1.01, 0, -1, '1', Number.MAX_SAFE_INTEGER + 1].flatMap(v =>
      [{ ...sample, policy: v }, { ...sample, revision: v }])
  ]
  for (const event of inputs) {
    assert.throws(() => append(dir, event), error => !error.message.includes(secret))
  }
  assert.equal(calls, 0)
  assert.equal(existsSync(dir), false)
})

test('replay rejects gaps, tampering, noncanonical records and extra fields even when rehashed', () => {
  using temp = workspace()
  const { path } = temp
  const first = append(path, sample)
  const second = append(path, sample)
  const p = file(path, 1)
  const original = readFileSync(p, 'utf8')
  const bad = () => {
    assert.throws(() => verify(path))
    assert.throws(() => append(path, sample))
  }
  unlinkSync(p)
  bad()
  for (const value of [
    first.hash, original + ' ', '{}', 'x'.repeat(1025),
    JSON.stringify({ ...first, event: { ...sample, status: 'DENIED' } }) + '\n',
    JSON.stringify(sign({ ...first, event: { ...sample, status: 'DENIED' } })) + '\n'
  ]) {
    writeFileSync(p, value)
    bad()
  }
  writeFileSync(p, original)
  for (const change of [{ data: 'secret' }, { authorized: true }, { parent: null }, { version: 3 },
    { event: { ...sample, data: 'secret' } }]) {
    writeFileSync(file(path, 2), JSON.stringify(sign({ ...second, ...change })) + '\n')
    bad()
  }
  writeFileSync(file(path, 2), JSON.stringify(second) + '\n')
  const extra = join(path, 'inspection-audit', 'extra.json')
  writeFileSync(extra, '{}')
  bad()
  unlinkSync(extra)
  assert.deepEqual(verify(path, second.hash).events, [first, second])
})

test('pseudonyms from a different key cannot bypass the history of a prior revocation', () => {
  using temp = workspace()
  const { path } = temp
  const first = append(path, { ...sample, status: 'REVOKED' })
  const other = { ...sample, keyId: 'e'.repeat(64) }
  assert.throws(() => append(path, other, first.hash))
  assert.deepEqual(verify(path).events, [first])
  const second = append(path, sample, first.hash)
  writeFileSync(file(path, 2), JSON.stringify(sign({ ...second, event: other })) + '\n')
  assert.throws(() => verify(path))
  assert.throws(() => append(path, sample))
})

test('an independently stored head catches tail deletion or a fully rehashed replacement', () => {
  using temp = workspace()
  const { path } = temp
  const first = append(path, sample)
  const head = append(path, sample).hash
  unlinkSync(file(path, 2))
  assert.equal(verify(path).hash, first.hash)
  assert.throws(() => verify(path, head))
  assert.throws(() => append(path, sample, head))
  const replacement = append(path, { ...sample, status: 'DENIED' }, first.hash)
  assert.equal(verify(path).hash, replacement.hash)
  assert.throws(() => verify(path, head))
  assert.throws(() => append(path, sample, head))
})

test('audit storage rejects reserved journal paths, redirected directories and linked files', () => {
  using temp = workspace()
  const { path } = temp
  const alias = join(path, 'alias')
  const target = join(path, 'target')
  mkdirSync(target)
  symlinkSync(target, alias, process.platform === 'win32' ? 'junction' : 'dir')
  const windows = process.platform === 'win32' ? ['\\\\host\\share\\path', join(path, 'x:stream'),
    join(path, 'project-P1.'), join(path, 'inspection-audit ')] : []
  for (const dir of ['', null, alias, join(alias, 'nested'), ...windows,
    ...['project-P1', 'dossier-D1', 'changes-E1', 'inspection-audit'].map(name => join(path, name))]) {
    assert.throws(() => append(dir, sample))
    assert.throws(() => verify(dir))
  }
  assert.deepEqual(readdirSync(target), [])
  const root = join(path, 'other')
  mkdirSync(root)
  symlinkSync(target, join(root, 'inspection-audit'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => append(root, sample))
  const record = append(path, sample)
  const twin = join(target, 'copy.json')
  linkSync(file(path, 1), twin)
  assert.throws(() => verify(path, record.hash))
  assert.throws(() => append(path, sample))
  unlinkSync(twin)
  assert.equal(verify(path).hash, record.hash)
})

test('two processes can never overwrite the same parent decision', async () => {
  using temp = workspace()
  const { path } = temp
  const first = append(path, sample, null)
  const source = new URL('../src/inspection-audit.mjs', import.meta.url).href
  const script = [
    'import {appendInspectionAudit} from ' + JSON.stringify(source),
    'const [path, parent, event] = process.argv.slice(1)',
    'try { console.log(appendInspectionAudit(path, JSON.parse(event), parent).hash) }',
    "catch { console.log('rejected') }"
  ].join('\n')
  const run = promisify(execFile)
  const writes = await Promise.all(['REVOKED', 'MATCHED'].map(status =>
    run(process.execPath, ['--input-type=module', '-e', script, path, first.hash, JSON.stringify({ ...sample, status })])))
  const { events, hash } = verify(path)
  assert.equal(events.length, 2)
  assert.equal(events[1].parent, first.hash)
  assert.deepEqual(writes.map(r => r.stdout.trim()).sort(), [hash, 'rejected'])
  assert.deepEqual(readdirSync(path), ['inspection-audit'])
})
