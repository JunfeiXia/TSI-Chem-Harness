// SPDX-License-Identifier: Apache-2.0
// Isolated P5 project migration rehearsal, separate from the P6 master index.
// No caller paths, network, customer records or production storage switches.
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { DatabaseSync } from 'node:sqlite'
import { impactExample } from '../../src/impact.mjs'
import { pilotScopeKey } from '../../src/pilot.mjs'
import { exampleTimeline, ledger, replay } from '../../src/core/project-chain.mjs'
import { journal } from '../../src/core/revisions.mjs'
import { projectReports, readProject, comparePilotReviews, projectView, readLabHandoff,
  readPilotReview } from '../../src/core/projects.mjs'
import { buildTransferPackage, verifyTransferPackage } from '../../src/core/transfer-package.mjs'

const id = 'PJ4'
const { encode, filename } = journal
const samples = process.argv[2] === '--quick' ? 3 : 11
assert.ok(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === '--quick'))
const depths = samples === 3 ? [7, 16] : [7, 32, 96]
const root = mkdtempSync(join(tmpdir(), 'tsi-storage-'))
const path = join(root, 'shadow.sqlite')
const dir = join(root, 'project-' + id)

function timeline(count) {
  const entries = impactExample().records
  const base = entries.at(-1)
  // Repeat independent requests with new scope bindings on one revision.
  while (entries.length < count) {
    const input = structuredClone(base.input)
    input.request.id = 'RQ' + (100 + entries.length)
    const scope = pilotScopeKey(input)
    for (const item of [input.pilot.quality, input.pilot.plan, ...input.pilot.compliance]) item.scope = scope
    entries.push({ input, revision: base.revision, recordedAt: base.recordedAt })
  }
  return exampleTimeline(entries).records
}

function compareTimes(actions) {
  const keys = Object.keys(actions)
  const times = Object.fromEntries(keys.map(k => [k, []]))
  for (const k of keys) actions[k]()
  for (let i = 0; i < samples; i++) {
    for (const key of i % 2 ? keys.toReversed() : keys) {
      const start = performance.now()
      actions[key]()
      times[key].push(performance.now() - start)
    }
  }
  return Object.fromEntries(keys.map(k => {
    const values = times[k].sort((a, b) => a - b)
    return [k, { median: +values[Math.floor(samples / 2)].toFixed(3), max: +values.at(-1).toFixed(3) }]
  }))
}

function evaluate(db) {
  db.exec(`CREATE TABLE snapshots(
    project TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
    hash TEXT NOT NULL UNIQUE, parent TEXT REFERENCES snapshots(hash), payload TEXT NOT NULL,
    PRIMARY KEY(project,version)
  ) STRICT`)
  const insert = db.prepare('INSERT INTO snapshots VALUES(?,?,?,?,?)')
  const latest = db.prepare('SELECT version,hash FROM snapshots WHERE project=? ORDER BY version DESC LIMIT 1')
  const select = db.prepare('SELECT version,hash,parent,payload FROM snapshots WHERE project=? ORDER BY version')
  function append(record, abort = false) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const prev = latest.get(id)
      assert.equal(record.parent, prev?.hash ?? null, 'stale parent')
      assert.equal(record.version, (prev?.version ?? 0) + 1)
      insert.run(id, record.version, record.hash, record.parent, encode(record))
      if (abort) throw new Error('rollback probe')
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  function replaySql() {
    const advance = ledger()
    let head = null
    for (const row of select.iterate(id)) {
      head = replay(row.payload, id, head, advance)
      assert.equal(head.hash, row.hash)
      assert.equal(head.parent, row.parent)
      assert.equal(head.version, row.version)
    }
    return head
  }
  const rows = []
  const records = timeline(depths.at(-1) + 1)
  mkdirSync(dir)
  let n = 0, projectBytes = 0
  for (const count of depths) {
    while (n < count) {
      const record = records[n++]
      const text = encode(record)
      writeFileSync(join(dir, filename(n)), text, { flag: 'wx', mode: 0o600 })
      projectBytes += Buffer.byteLength(text)
      append(record)
    }
    const expected = records[n - 1]
    assert.throws(() => append(expected), /stale parent/)
    assert.throws(() => append(records[n], true), /rollback probe/)
    assert.equal(latest.get(id).hash, expected.hash)
    assert.deepEqual(readProject(root, id), expected)
    assert.deepEqual(replaySql(), expected)
    const separate = () => ({ project: projectView(root, id), lab: readLabHandoff(root, id, 1),
      pilot: readPilotReview(root, id, count), impact: comparePilotReviews(root, id, count - 1, count) })
    const linked = () => projectReports(root, id, count - 1, count)
    assert.deepEqual(linked(), separate())
    const pack = buildTransferPackage(root, id, 2, n)
    assert.equal(verifyTransferPackage(pack, pack.digest).pinned, true)
    const ms = compareTimes({ fileReplay: () => readProject(root, id), sqlReplay: replaySql,
      indexOnly: () => latest.get(id), fourReads: separate, linkedReports: linked })
    rows.push({ snapshots: n, projectBytes, databaseBytes: statSync(path).size,
      packageBytes: Buffer.byteLength(encode(pack)), ms })
  }

  // Materialize the migrated bytes into a fresh store, then reconstruct the
  // transfer with no access to the original directory.
  const restored = join(root, 'restored')
  mkdirSync(join(restored, 'project-' + id), { recursive: true })
  for (const row of select.all(id)) {
    writeFileSync(join(restored, 'project-' + id, filename(row.version)), row.payload, { flag: 'wx', mode: 0o600 })
  }
  const original = buildTransferPackage(root, id, 2, n)
  assert.deepEqual(buildTransferPackage(restored, id, 2, n), original)
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare('UPDATE snapshots SET payload=? WHERE project=? AND version=?').run('{}', id, 2)
    assert.equal(latest.get(id).hash, records[n - 1].hash)
    assert.throws(replaySql)
  } finally { db.exec('ROLLBACK') }
  assert.equal(replaySql().hash, records[n - 1].hash)
  return { contract: 'tsi.storage-rehearsal/1', synthetic: true, authorized: false,
    humanEvaluation: null, simulatedReview: null, status: 'PASS', node: process.version,
    sqlite: db.prepare('SELECT sqlite_version() AS version').get().version, platform: process.platform,
    samples, rows, staleRejected: true, rollbackVerified: true, restoredTransferEqual: true,
    tamperDetectedByReplay: true, indexOnlyVerifiesHistory: false }
}

try {
  const db = new DatabaseSync(path)
  try { console.log(JSON.stringify(evaluate(db), null, 2)) }
  finally { db.close() }
} finally { rmSync(root, { recursive: true, force: true }) }
