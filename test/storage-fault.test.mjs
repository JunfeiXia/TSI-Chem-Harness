// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempDisposableSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { masterExample } from '../src/master-example.mjs'
import { backupStorage, openStorage, publishStorage, restoreStorage, storageHead, verifyStorage } from '../src/storage.mjs'

const run = promisify(execFile)
const tenants = ['O3', 'O8']
const { input, changed } = masterExample()
function delta(code) {
  const row = changed.records.find(r => r.code === code && r.version === 2)
  return { ...input, mappings: [], records: tenants.map(tenant => ({ ...row, tenant })) }
}

// Pause inside the real publication call in an isolated process. No production
// fault switches. A file barrier works even with a blocked JS event loop.
const writer = `
  import fs from 'node:fs'
  import { dirname, join } from 'node:path'
  import { syncBuiltinESMExports } from 'node:module'
  const [dir, parent, code, mode, input] = process.argv.slice(1)
  const root = join(dir, 'store')
  const backup = join(dir, 'backup')
  function pause() {
    fs.writeFileSync(join(dir, code), 'paused')
    if (mode === 'full') throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
    const flag = new Int32Array(new SharedArrayBuffer(4))
    while (!fs.existsSync(join(dir, 'release'))) Atomics.wait(flag, 0, 0, 10)
  }
  const link = fs.linkSync, rename = fs.renameSync
  fs.linkSync = (src, dst) => {
    if (mode === 'partial' && dirname(dst) === join(root, 'indexes')) {
      link(src, dst)
      return pause()
    }
    if (mode === 'partial' || dst !== join(root, 'commits', '00000002.json')) return link(src, dst)
    if (mode === 'after') link(src, dst)
    pause()
    if (mode !== 'after') link(src, dst)
  }
  fs.renameSync = (src, dst) => {
    if (mode === 'backup' && dst === backup) pause()
    return rename(src, dst)
  }
  syncBuiltinESMExports()
  const { backupStorage, publishStorage } = await import('./storage.mjs')
  try {
    const result = mode === 'backup' ? backupStorage(root, backup, parent) :
      publishStorage(root, [JSON.parse(input)], parent)
    console.log(result.digest)
  } catch (err) {
    if (err.code !== 'STALE') throw err
    console.log('STALE')
  }
`

function start(dir, parent, code, mode) {
  dir = realpathSync.native(dir)
  const job = run(process.execPath, ['--input-type=module', '-e', writer, dir, parent, code, mode,
    JSON.stringify(delta(code))], { cwd: new URL('../src/', import.meta.url), windowsHide: true, timeout: 30000 })
  let ended = false
  const done = job.catch(err => err).finally(() => { ended = true })
  const marker = join(dir, code)
  async function paused() {
    while (!existsSync(marker)) {
      if (ended) assert.fail((await done).stderr)
      await delay(10)
    }
  }
  return { done, kill: () => !ended && job.child.kill('SIGKILL'), paused }
}

function check(root, version, winner) {
  const head = storageHead(root)
  assert.equal(head.version, version)
  assert.equal(verifyStorage(root, head.digest).verified, true)
  for (const tenant of tenants) {
    const reader = openStorage(root, tenant, head.digest)
    try {
      const status = key => reader.get(tenant + '/' + key).status
      assert.equal(status('project/PJ4'), winner ? 'NEEDS_REVIEW' : 'READY')
      assert.equal(status('inspection/D1'), winner === 'CERT-1' ? 'NEEDS_REVIEW' : 'READY')
      assert.equal(status('material/M1'), winner === 'LAB-7' ? 'NEEDS_REVIEW' : 'READY')
    } finally { reader.close() }
  }
  return head.digest
}

test('two prepared cross-tenant commits have one winner and preserve the open snapshot', async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'tsi-race-'))
  const root = join(temp.path, 'store')
  const first = publishStorage(root, [input], null)
  const reader = openStorage(root, 'O3', first.digest)
  const codes = ['CERT-1', 'LAB-7']
  const jobs = codes.map(code => start(temp.path, first.digest, code, 'race'))
  try {
    await Promise.all(jobs.map(j => j.paused()))
    assert.equal(check(root, 1), first.digest)
    writeFileSync(join(temp.path, 'release'), 'go')
    const results = await Promise.all(jobs.map(j => j.done))
    for (const r of results) if (r instanceof Error) throw r
    const outputs = results.map(r => r.stdout.trim())
    assert.equal(outputs.filter(v => v === 'STALE').length, 1)
    const winner = outputs.findIndex(v => v !== 'STALE')
    assert.equal(check(root, 2, codes[winner]), outputs[winner])
    assert.equal(reader.get('O3/project/PJ4').status, 'READY')
  } finally {
    reader.close()
    for (const j of jobs) j.kill()
    await Promise.all(jobs.map(j => j.done))
  }
})

for (const [mode, message] of Object.entries({
  partial: 'kill after staging one tenant leaves both previous views intact',
  before: 'kill immediately before commit link, reopen both tenants and retry',
  after: 'kill after commit link before acknowledgement, reject stale retry',
  full: 'ENOSPC during publication preserves the previous commit'
})) {
  test(message, async () => {
    using temp = mkdtempDisposableSync(join(tmpdir(), 'tsi-crash-'))
    const root = join(temp.path, 'store')
    const first = publishStorage(root, [input], null)
    const code = 'CERT-1'
    const job = start(temp.path, first.digest, code, mode)
    if (mode !== 'full') {
      await job.paused()
      assert.ok(job.kill())
    }
    const outcome = await job.done
    assert.ok(outcome instanceof Error)
    assert.ok(existsSync(join(temp.path, code)))
    if (mode === 'after') {
      check(root, 2, code)
      assert.throws(() => publishStorage(root, [delta(code)], first.digest), { code: 'STALE' })
    } else {
      assert.equal(check(root, 1), first.digest)
      publishStorage(root, [delta(code)], first.digest)
    }
    const current = check(root, 2, code)
    assert.equal(publishStorage(root, [delta(code)], current).created, false)
    assert.equal(storageHead(root).digest, current)
  })
}

test('interruption before backup rename leaves the destination unused and retriable', async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'tsi-backup-'))
  const root = join(temp.path, 'store'), backup = join(temp.path, 'backup')
  const first = publishStorage(root, [input], null)
  const job = start(temp.path, first.digest, 'CERT-1', 'backup')
  await job.paused()
  assert.ok(job.kill())
  assert.ok((await job.done) instanceof Error)
  assert.equal(existsSync(backup), false)
  assert.equal(check(root, 1), first.digest)
  backupStorage(root, backup, first.digest)
  const restored = join(temp.path, 'restored')
  restoreStorage(backup, restored, first.digest)
  assert.equal(check(restored, 1), first.digest)
})
