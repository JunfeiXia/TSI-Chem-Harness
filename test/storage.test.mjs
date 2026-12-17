// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync,
  renameSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { hash } from '../src/core/master-model.mjs'
import { compileMasterData, traceMasterData } from '../src/master-data.mjs'
import { masterExample } from '../src/master-example.mjs'
import { backupStorage, openStorage, publishStorage, rebuildStorage, restoreStorage,
  storageHead, storageInput, verifyStorage } from 'tsi-chem-harness/storage'

const { input, grouped, changed } = masterExample()
const delta = { ...input, mappings: [], records: changed.records.slice(-3) }
const sample = () => mkdtempDisposableSync(join(tmpdir(), 'tsi-storage-'))
const one = (data, tenant) => ({ ...data, mappings: data.mappings.filter(m => m.tenant === tenant),
  records: data.records.filter(r => r.tenant === tenant) })
const index = (root, head) => join(root, 'indexes', head.tenants[0].indexDigest + '.sqlite')
const source = (root, head) => join(root, 'sources', head.tenants[0].sourceDigest + '.json')

test('partition order and export format do not change identity, replay or history', () => {
  using temp = sample()
  const a = join(temp.path, 'a'), b = join(temp.path, 'b')
  mkdirSync(a)
  assert.equal(storageHead(a), null)
  assert.equal(storageHead(b), null)
  const base = publishStorage(a, [input], null)
  assert.deepEqual(publishStorage(b, [one(input, 'O8'), one(input, 'O3')], null), base)
  const same = publishStorage(a, [grouped, input], base.digest)
  assert.equal(same.created, false)
  const next = publishStorage(a, [delta], base.digest)
  assert.deepEqual(next, publishStorage(b, [changed], base.digest))
  assert.deepEqual(next.changed, ['O3'])
  assert.equal(next.tenants[0].status, 'NEEDS_REVIEW')
  assert.deepEqual(base.tenants[1], next.tenants[1])
  assert.equal(readdirSync(join(a, 'indexes')).length, 3)
  assert.equal(readdirSync(join(a, 'sources')).length, 3)
  assert.equal(publishStorage(a, [delta], next.digest).created, false)
  assert.equal(next.authorized, false)
  assert.equal(next.humanEvaluation, null)
  assert.equal(next.simulatedReview, null)
  for (const [head, dataset] of [[base, input], [next, changed]]) {
    const db = openStorage(a, 'O3', head.digest)
    try {
      const report = compileMasterData(one(dataset, 'O3'))
      assert.equal(report.digest, db.reportDigest)
      assert.deepEqual(compileMasterData(storageInput(a, 'O3', head.digest)), report)
      for (const entity of report.entities) {
        assert.deepEqual(db.trace(entity.key), traceMasterData(report, entity.key))
      }
    } finally { db.close() }
  }
})

test('version forks stay pending and exact re-import preserves duplicate counts', () => {
  using temp = sample()
  const extra = { ...input, records: [...input.records, input.records[0]] }
  const base = publishStorage(temp.path, [extra], null)
  assert.equal(base.tenants[0].counts.duplicates, 1)
  assert.equal(publishStorage(temp.path, [extra], base.digest).created, false)
  const conflict = { ...input.records.find(r => r.code === 'MAT-1'), amount: '2' }
  const next = publishStorage(temp.path, [{ ...delta, records: [conflict] }], base.digest)
  const db = openStorage(temp.path, 'O3', next.digest)
  try {
    assert.ok(db.get('O3/material/M1').issues.includes('VERSION_CONFLICT'))
    assert.equal(db.get('O3/material/M1').amount, null)
    assert.equal(db.get('O3/project/PJ4').status, 'NEEDS_REVIEW')
  } finally { db.close() }
})

test('tenant scope, exclusive cursors, stale dates and invalid batches fail closed', () => {
  using temp = sample()
  const root = temp.path
  const { digest } = publishStorage(root, [input], null)
  const db = openStorage(root, 'O3', digest)
  try {
    const first = db.list('material', 'READY', '', 1)
    assert.equal(first[0].key, 'O3/material/M1')
    assert.equal(db.list('material', 'READY', first[0].key)[0].key, 'O3/material/M2')
    for (const value of ['O8/project/PJ4', 'O3/../file', 'O3/project/PJ4\0', null]) {
      assert.throws(() => db.get(value))
      assert.throws(() => db.trace(value))
      assert.throws(() => db.list(null, null, value))
    }
    for (const limit of [0, 1.2, '1', 1001]) assert.throws(() => db.list(null, null, '', limit))
  } finally { db.close() }
  assert.throws(() => openStorage(root, 'O7', digest))
  assert.throws(() => openStorage(root, 'O3', '0'.repeat(64)))
  assert.throws(() => publishStorage(root, [changed], null), { code: 'STALE' })
  assert.throws(() => publishStorage(root, [delta, { ...input, synthetic: false }], digest))
  assert.throws(() => publishStorage(root, [{ ...delta, asOf: '2026-01-01' }], digest))
  assert.throws(() => publishStorage(root, [delta, { ...input, asOf: '2026-12-17' }], digest))
  let accessed = false
  const trap = Object.defineProperty([], '0', { enumerable: true, get() { accessed = true } })
  for (const arr of [trap, new Proxy([], { get() { accessed = true } }), [], [input, , delta]]) {
    assert.throws(() => publishStorage(root, arr, digest))
  }
  assert.equal(accessed, false)
  assert.equal(storageHead(root).digest, digest)
  const later = publishStorage(root, [{ ...input, asOf: '2027-01-01' }], digest)
  assert.equal(later.tenants[0].status, 'NEEDS_REVIEW')
  assert.equal(later.tenants[0].counts.entities, 0)
})

test('rebuild and restore replay the full pinned source history without trusting any cache', () => {
  using temp = sample()
  const a = join(temp.path, 'store'), b = join(temp.path, 'backup'), c = join(temp.path, 'copy')
  const base = publishStorage(a, [input], null)
  const head = publishStorage(a, [changed], base.digest)
  writeFileSync(index(a, head), 'corrupted')
  unlinkSync(index(a, base))
  assert.throws(() => openStorage(a, 'O3', head.digest))
  assert.throws(() => verifyStorage(a, head.digest))
  assert.throws(() => rebuildStorage(a, base.digest), { code: 'STALE' })
  assert.equal(storageInput(a, 'O3', head.digest).records.length, one(changed, 'O3').records.length)
  assert.equal(backupStorage(a, b, head.digest).snapshots, 3)
  assert.deepEqual(readdirSync(join(b, 'indexes')), [])
  assert.throws(() => backupStorage(a, b, head.digest))
  assert.throws(() => restoreStorage(b, a, head.digest))
  assert.throws(() => restoreStorage(b, c, base.digest), { code: 'STALE' })
  assert.ok(!existsSync(c))
  assert.equal(restoreStorage(b, c, head.digest).rebuilt, 3)
  assert.equal(rebuildStorage(a, head.digest).rebuilt, 2)
  assert.equal(rebuildStorage(a, head.digest).rebuilt, 0)
  assert.deepEqual(verifyStorage(c, head.digest), verifyStorage(a, head.digest))
  assert.deepEqual(storageHead(c), storageHead(a))
  renameSync(join(c, 'indexes'), join(temp.path, 'lost'))
  assert.equal(rebuildStorage(c, head.digest).rebuilt, 3)
  writeFileSync(source(b, base), '{}')
  const d = join(temp.path, 'rejected')
  assert.throws(() => restoreStorage(b, d, head.digest))
  assert.ok(!existsSync(d))
})

test('damaged uncommitted cache can be retried, damaged source is never healed from SQLite', () => {
  using temp = sample()
  const root = temp.path
  const first = publishStorage(root, [input], null)
  const head = publishStorage(root, [delta], first.digest)
  unlinkSync(join(root, 'commits', '00000002.json'))
  assert.throws(() => verifyStorage(root, head.digest), { code: 'STALE' })
  writeFileSync(index(root, head), 'torn')
  assert.deepEqual(publishStorage(root, [delta], first.digest), head)
  writeFileSync(source(root, head), '{}')
  assert.throws(() => openStorage(root, 'O3', head.digest))
  assert.throws(() => rebuildStorage(root, head.digest))
  assert.throws(() => publishStorage(root, [input], head.digest))
})

test('missing, extra or incorrectly labeled journal entries cannot be accepted as a tenant', () => {
  using temp = sample()
  const root = join(temp.path, 'store')
  publishStorage(root, [input], null)
  const dir = join(root, 'commits'), path = join(dir, '00000001.json')
  const original = readFileSync(path)
  const { digest, ...body } = JSON.parse(original)
  body.tenants[0].tenant = 'O2'
  const wrong = hash(body)
  writeFileSync(path, JSON.stringify({ ...body, digest: wrong }))
  assert.throws(() => openStorage(root, 'O2', wrong))
  writeFileSync(path, original)
  const head = publishStorage(root, [delta], digest)
  writeFileSync(join(dir, 'junk'), '')
  assert.throws(() => storageHead(root))
  unlinkSync(join(dir, 'junk'))
  unlinkSync(path)
  assert.throws(() => verifyStorage(root, head.digest))
  renameSync(dir, join(temp.path, 'lost'))
  assert.throws(() => publishStorage(root, [input], null))
  assert.equal(existsSync(dir), false)
})

test('reject unsafe destinations and directory aliases into an existing journal', () => {
  using temp = sample()
  const journal = join(temp.path, 'project-PJ4'), root = join(temp.path, 'store')
  mkdirSync(journal)
  const alias = join(temp.path, 'alias')
  symlinkSync(journal, alias, 'junction')
  for (const path of [journal, alias, join(alias, 'nested'), join(temp.path, 'inspection-audit')]) {
    assert.throws(() => publishStorage(path, [input], null))
  }
  assert.deepEqual(readdirSync(journal), [])
  const head = publishStorage(root, [input], null)
  assert.throws(() => backupStorage(root, join(root, 'sources', 'copy'), head.digest))
  assert.throws(() => publishStorage(join(root, 'staging', 'nested'), [input], null))
  assert.equal(verifyStorage(root, head.digest).verified, true)
})

test('CLI publishes two versions and returns replayable P6.2 inputs with safe errors', () => {
  using temp = sample()
  const root = join(temp.path, 'data'), b = join(temp.path, 'backup'), c = join(temp.path, 'copy')
  function invoke(...args) {
    return spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning',
      fileURLToPath(new URL('../src/storage-cli.mjs', import.meta.url)), ...args], { encoding: 'utf8' })
  }
  function run(...args) {
    const r = invoke(...args)
    assert.equal(r.status, 0, r.stderr)
    return JSON.parse(r.stdout)
  }
  const { before, after } = run('demo', root)
  assert.equal(run('head', root).digest, after)
  assert.equal(run('get', root, before, 'O3', 'O3/project/PJ4').entity.status, 'READY')
  assert.deepEqual(run('trace', root, after, 'O3', 'O3/material/M1').downstream, ['O3/project/PJ4'])
  assert.equal(run('list', root, after, 'O3', '-', 'NEEDS_REVIEW', '-', '1').rows.length, 1)
  assert.equal(run('input', root, before, 'O3').contract, input.contract)
  assert.ok(run('verify', root, after).verified)
  assert.equal(run('backup', root, after, b).digest, after)
  assert.equal(run('restore', b, after, c).rebuilt, 3)
  assert.equal(run('rebuild', c, after).rebuilt, 0)
  const file = join(temp.path, 'batch.json')
  writeFileSync(file, JSON.stringify(input))
  assert.equal(run('publish', join(temp.path, 'new'), 'new', file).digest, before)
  assert.equal(invoke('publish', root, before, file).status, 3)
  writeFileSync(file, '{"synthetic":true,' + JSON.stringify(input).slice(1))
  const err = invoke('publish', root, after, file)
  assert.equal(err.status, 2)
  assert.ok(!err.stderr.includes(temp.path))
  assert.equal(invoke('list', root, after, 'O3', '-', '-', '-', '1.1').status, 2)
})
