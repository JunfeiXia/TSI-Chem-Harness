// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { appendFileSync, mkdtempDisposableSync, readFileSync, truncateSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { compileMasterData, traceMasterData } from 'tsi-chem-harness/master-data'
import { masterExample } from '../src/master-example.mjs'
import { indexDigest, openIndex, writeIndex } from '../src/storage/sqlite.mjs'

function source(input = masterExample().changed) {
  const here = row => row.tenant === 'O3'
  return { ...input, mappings: input.mappings.filter(here), records: input.records.filter(here) }
}
const report = compileMasterData(source()), expected = indexDigest(report)
const temporary = () => mkdtempDisposableSync(join(tmpdir(), 'tsi-sqlite-'))

test('every indexed record and transitive lineage matches a single P6.2 tenant, including pending rows', () => {
  using temp = temporary()
  const file = join(temp.path, 'current.sqlite')
  const input = source()
  input.records.reverse()
  input.mappings.reverse()
  assert.equal(indexDigest(compileMasterData(input)), expected)
  writeIndex(file, report)
  const before = readFileSync(file)
  assert.throws(() => writeIndex(file, report), { code: 'EEXIST' })
  assert.throws(() => openIndex(file, indexDigest(compileMasterData(source(masterExample().input)))))
  const index = openIndex(file, expected)
  try {
    for (const entity of report.entities) {
      assert.deepEqual(index.get(entity.key), entity)
      assert.deepEqual(index.trace(entity.key), traceMasterData(report, entity.key))
    }
    assert.throws(() => index.get('O8/material/M1'), RangeError)
    assert.throws(() => index.trace('O3/equipment/A999'), RangeError)
    const rows = report.entities.map(({ key, name, status, kind }) => ({ key, name, status, kind }))
    const page = index.list(null, null, '', 3)
    assert.deepEqual([...page, ...index.list(null, null, page[2].key)], rows)
    assert.deepEqual(index.list('material', 'READY'), rows.filter(r => r.kind === 'material' && r.status === 'READY'))
    assert.deepEqual(index.list(null, 'NEEDS_REVIEW'), rows.filter(r => r.status === 'NEEDS_REVIEW'))
    for (const n of [-1, 0, 1.5, 1001]) assert.throws(() => index.list(null, null, '', n), RangeError)
  } finally { index.close() }
  assert.throws(() => index.list())
  assert.deepEqual(readFileSync(file), before)
})

test('unresolved inputs stay unqueryable and no tenant can share a file with another', () => {
  using temp = temporary()
  const file = join(temp.path, 'empty.sqlite')
  assert.throws(() => writeIndex(file, compileMasterData(masterExample().input)), /单一租户/)
  const pending = compileMasterData({ ...source(), mappings: [] })
  writeIndex(file, pending)
  const index = openIndex(file, indexDigest(pending))
  try {
    assert.deepEqual(index.list(), [])
    assert.throws(() => index.get('O3/material/M1'))
  } finally { index.close() }
})

test('verification rejects modified logical rows, unexpected SQL objects and truncation before returning a handle', () => {
  using temp = temporary()
  for (const [n, sql] of [
    "UPDATE metadata SET digest=lower(hex(zeroblob(32)))",
    "INSERT INTO metadata VALUES('extra')",
    "UPDATE entities SET payload='{}'",
    "UPDATE entities SET name='edited'",
    "UPDATE entities SET status='READY'",
    "DELETE FROM edges WHERE child='O3/project/PJ4'",
    "INSERT INTO edges VALUES('O3/project/PJ4','O3/supplier/V1')",
    'CREATE VIEW extra AS SELECT * FROM entities',
    'CREATE TRIGGER extra AFTER DELETE ON edges BEGIN DELETE FROM metadata; END',
    'DROP INDEX by_kind',
    null
  ].entries()) {
    const file = join(temp.path, n + '.sqlite')
    writeIndex(file, report)
    if (sql) {
      const db = new DatabaseSync(file)
      try { db.exec(sql) } finally { db.close() }
    } else {
      appendFileSync(file, 'trailing bytes')
      assert.throws(() => openIndex(file, expected), /长度/)
      truncateSync(file, 128)
    }
    assert.throws(() => openIndex(file, expected), undefined, sql ?? 'truncated')
  }
})

test('read handle pins its verified snapshot until close', () => {
  using temp = temporary()
  const file = join(temp.path, 'locked.sqlite')
  writeIndex(file, report)
  const writer = new DatabaseSync(file)
  try {
    const reader = openIndex(file, expected)
    try {
      writer.exec("BEGIN IMMEDIATE; UPDATE entities SET payload='{}'")
      assert.throws(() => writer.exec('COMMIT'), /locked|busy/i)
      assert.deepEqual(reader.get(report.entities[0].key), report.entities[0])
    } finally { reader.close() }
    writer.exec('COMMIT')
    assert.throws(() => openIndex(file, expected), /摘要/)
  } finally { writer.close() }
})
