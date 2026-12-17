// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { mkdtempDisposableSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { flags } from '../../src/core/master-model.mjs'
import { masterExample } from '../../src/master-example.mjs'
import { backupStorage, openStorage, publishStorage, restoreStorage, verifyStorage } from '../../src/storage.mjs'

// A reproducible local workload, separate from private validation data.
using tmp = mkdtempDisposableSync(join(tmpdir(), 'tsi-bench-'))
const root = join(tmp.path, 'store'), backup = join(tmp.path, 'backup'), copy = join(tmp.path, 'copy')
const { input, changed } = masterExample()
const pick = (rows, code) => rows.find(r => r.tenant === 'O3' && r.code === code)
for (let i = 3; i <= 2002; i++) {
  input.mappings.push({ ...pick(input.mappings, 'MAT-2'), code: 'M-' + i, id: 'M' + i })
  input.records.push({ ...pick(input.records, 'MAT-2'), code: 'M-' + i })
}
const delta = { ...input, mappings: [], records: changed.records.slice(-3) }
const ms = {}
function timed(label, action) {
  const start = performance.now()
  const result = action()
  ms[label] = +(performance.now() - start).toFixed(3)
  return result
}
function sample(action) {
  for (let i = 0; i < 10; i++) action(i)
  const values = Array.from({ length: 300 }, (_, i) => {
    const start = performance.now()
    action(i)
    return performance.now() - start
  }).sort((a, b) => a - b)
  const percentile = p => +values[Math.ceil(values.length * p) - 1].toFixed(5)
  return { samples: values.length, p50: percentile(.5), p95: percentile(.95) }
}
const first = timed('initial', () => publishStorage(root, [input], null))
const head = timed('incremental', () => publishStorage(root, [delta], first.digest))
assert.deepEqual(head.changed, ['O3'])
assert.deepEqual(first.tenants[1], head.tenants[1])
const db = timed('openVerifiedTenant', () => openStorage(root, 'O3', head.digest))
try {
  assert.equal(db.get('O3/project/PJ4').status, 'NEEDS_REVIEW')
  assert.equal(db.list('material', null, '', 50).length, 50)
  assert.deepEqual(db.trace('O3/material/M1').downstream, ['O3/project/PJ4'])
  ms.get = sample(i => db.get('O3/material/M' + (3 + i * 73 % 2000)))
  ms.page50 = sample(() => db.list('material', null, '', 50))
  ms.trace = sample(() => db.trace('O3/project/PJ4'))
} finally { db.close() }
timed('backup', () => backupStorage(root, backup, head.digest))
const restored = timed('restore', () => restoreStorage(backup, copy, head.digest))
assert.equal(restored.rebuilt, 3)
assert.ok(verifyStorage(copy, head.digest).verified)
const bytes = part => readdirSync(join(root, part)).reduce((total, file) =>
  total + statSync(join(root, part, file)).size, 0)
console.log(JSON.stringify({ contract: 'tsi.storage-benchmark/1', ...flags, node: process.version,
  platform: process.platform, status: 'PASS', digest: head.digest, versions: head.version,
  entities: head.tenants.reduce((n, t) => n + t.counts.entities, 0),
  sourceBytes: bytes('sources'), indexBytes: bytes('indexes'), ms }, null, 2))
