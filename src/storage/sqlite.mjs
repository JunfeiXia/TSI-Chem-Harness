// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import { lstatSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { flags, kinds } from '../core/master-model.mjs'
import { validHash } from '../core/project-fields.mjs'

const schema = [
  'CREATE TABLE metadata(digest TEXT PRIMARY KEY) STRICT, WITHOUT ROWID',
  'CREATE TABLE entities(key TEXT PRIMARY KEY,kind TEXT NOT NULL,status TEXT NOT NULL,name TEXT,payload TEXT NOT NULL) STRICT, WITHOUT ROWID',
  'CREATE TABLE edges(child TEXT REFERENCES entities(key),parent TEXT REFERENCES entities(key),PRIMARY KEY(child,parent)) STRICT, WITHOUT ROWID',
  'CREATE INDEX reverse_edges ON edges(parent,child)',
  'CREATE INDEX by_kind ON entities(kind,key)',
  'CREATE INDEX by_status ON entities(status,key)'
]

function* entities(report) {
  for (const e of report.entities) yield [e.key, e.kind, e.status, e.name, JSON.stringify(e)]
}

function* edges(report) {
  for (const e of report.entities) for (const parent of e.links) yield [e.key, parent]
}

// Hash the logical contents, independent of SQLite version and page layout.
// P6.2 already sorts both entities and their unique links in binary key order.
function digest(reportDigest, rows, links) {
  const h = createHash('sha256').update('tsi.master-index/1\n' + reportDigest + '\n')
  for (const row of rows) h.update(JSON.stringify(row) + '\n')
  h.update('edges\n')
  for (const link of links) h.update(JSON.stringify(link) + '\n')
  return h.digest('hex')
}

function checkTenant(report) {
  const tenants = new Set(report.entities.map(e => e.tenant))
  for (const item of report.unresolved) tenants.add(item.tenant)
  if (tenants.size !== 1 || !validHash(report.digest)) throw new TypeError('需要单一租户的主数据报告')
}

export function indexDigest(report) {
  checkTenant(report)
  return digest(report.digest, entities(report), edges(report))
}

export function writeIndex(file, report) {
  checkTenant(report)
  writeFileSync(file, '', { flag: 'wx', mode: 0o600 })
  const db = new DatabaseSync(file)
  try {
    // Keep common entity payloads on the leaf instead of overflow pages.
    // The page format is deliberately excluded from the logical digest.
    db.exec('PRAGMA page_size=8192; PRAGMA cache_size=-16384; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE')
    for (const sql of schema) db.exec(sql)
    db.prepare('INSERT INTO metadata VALUES(?)').run(report.digest)
    const entity = db.prepare('INSERT INTO entities VALUES(?,?,?,?,?)')
    const edge = db.prepare('INSERT INTO edges VALUES(?,?)')
    for (const row of entities(report)) entity.run(...row)
    for (const row of edges(report)) edge.run(...row)
    db.exec('COMMIT')
  } finally { db.close() }
}

function verify(db, expected, size, descriptor) {
  // SQLite may ignore trailing bytes outside its declared pages.
  const pages = db.prepare('PRAGMA page_count').get().page_count
  if (pages * db.prepare('PRAGMA page_size').get().page_size !== size) throw new Error('索引文件长度不符')
  const definitions = db.prepare('SELECT sql FROM sqlite_schema ORDER BY rowid').all()
  if (definitions.length !== schema.length || definitions.some((row, i) => row.sql !== schema[i])) {
    throw new Error('索引结构不匹配')
  }
  const check = db.prepare('PRAGMA integrity_check').all()
  if (check.length !== 1 || check[0].integrity_check !== 'ok') throw new Error('索引完整性检查失败')
  const meta = db.prepare('SELECT digest FROM metadata').all()
  if (descriptor && (meta[0]?.digest !== descriptor.reportDigest ||
      db.prepare("SELECT 1 FROM entities WHERE substr(key,1,instr(key,'/')-1)<>? LIMIT 1").get(descriptor.tenant))) {
    throw new Error('索引与租户或报告不匹配')
  }
  function rows(sql) {
    const stmt = db.prepare(sql)
    stmt.setReturnArrays(true)
    return stmt.iterate()
  }
  if (meta.length !== 1 || !validHash(meta[0].digest) || digest(meta[0].digest,
    rows('SELECT key,kind,status,name,payload FROM entities ORDER BY key'),
    rows('SELECT child,parent FROM edges ORDER BY child,parent')) !== expected) {
    throw new Error('索引摘要不匹配')
  }
  return meta[0].digest
}

export function openIndex(file, expectedIndexDigest, descriptor) {
  const stat = lstatSync(file)
  if (!validHash(expectedIndexDigest) || !stat.isFile()) throw new TypeError('索引文件或摘要无效')
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    // The first schema read pins the same SQLite snapshot for validation
    // and all following lookups, until the caller closes this handle.
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN')
    const reportDigest = verify(db, expectedIndexDigest, stat.size, descriptor)
    const select = db.prepare('SELECT payload FROM entities WHERE key=?')
    function get(key) {
      const row = select.get(key)
      if (!row) throw new RangeError('未知主数据对象')
      return JSON.parse(row.payload)
    }
    function walk(from, to) {
      const query = db.prepare(`WITH RECURSIVE path(key) AS (
        SELECT ${to} FROM edges WHERE ${from}=?
        UNION SELECT e.${to} FROM edges e JOIN path ON e.${from}=path.key
      ) SELECT key FROM path ORDER BY key`)
      return key => query.all(key).map(row => row.key)
    }
    const upstream = walk('child', 'parent'), downstream = walk('parent', 'child')
    function trace(key) {
      return { contract: 'tsi.master-trace/1', ...flags, reportDigest, key, entity: get(key),
        upstream: upstream(key), downstream: downstream(key) }
    }
    const filters = new Map()
    function list(kind = null, status = null, after = '', limit = 100) {
      if ((kind !== null && !kinds.includes(kind)) || ![null, 'READY', 'NEEDS_REVIEW'].includes(status) ||
          typeof after !== 'string' || !Number.isInteger(limit) || limit < 1 || limit > 1000) {
        throw new RangeError('索引筛选或分页参数无效')
      }
      const where = 'key>?' + (kind ? ' AND kind=?' : '') + (status ? ' AND status=?' : '')
      if (!filters.has(where)) {
        filters.set(where, db.prepare('SELECT key,name,status,kind FROM entities WHERE ' + where + ' ORDER BY key LIMIT ?'))
      }
      return filters.get(where).all(after, ...[kind, status].filter(Boolean), limit).map(row => ({ ...row }))
    }
    return { get, trace, list, close: () => db.close() }
  } catch (error) {
    db.close()
    throw error
  }
}
