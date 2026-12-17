// SPDX-License-Identifier: Apache-2.0
// One atomic catalog points at immutable per-tenant source snapshots. The
// SQLite files can all be discarded without changing the pinned catalog.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { masterBatches, compare, flags, hash, kinds } from './core/master-model.mjs'
import { validHash, validId, positive, fields } from './core/project-fields.mjs'
import { day } from './core/review.mjs'
import { compileMasterData } from './master-data.mjs'
import { filename, freshDirectory, layout, publishJson, readJson, requireIndex, stage } from './storage/files.mjs'
import { indexDigest, openIndex, writeIndex } from './storage/sqlite.mjs'

function requireValid(ok) {
  if (!ok) throw new Error('存储快照、版本链或摘要不一致')
}
function stale() {
  throw Object.assign(new Error('存储版本已过期，请核对当前摘要'), { code: 'STALE' })
}

const sourceFile = (store, t) => join(store.sources, t.sourceDigest + '.json')
const cacheFile = (store, t) => join(store.indexes, t.indexDigest + '.sqlite')
const byTenant = (a, b) => compare(a.tenant, b.tenant)

function catalog(parent, tenants) {
  const body = { contract: 'tsi.storage-head/1', ...flags, version: (parent?.version ?? 0) + 1,
    parent: parent?.digest ?? null, tenants }
  return { ...body, digest: hash(body) }
}

function history(store) {
  if (!store) return []
  const names = readdirSync(store.commits).sort()
  const chain = []
  for (const name of names) {
    requireValid(name === filename(chain.length + 1))
    const head = readJson(join(store.commits, name))
    requireValid(Array.isArray(head.tenants) && head.tenants.length && positive(head.version))
    let last = ''
    for (const row of head.tenants) {
      const t = fields(row, 'tenant asOf sourceDigest reportDigest indexDigest status counts')
      requireValid(validId(t.tenant) && t.tenant > last && day(t.asOf) &&
        [t.sourceDigest, t.reportDigest, t.indexDigest].every(validHash))
      last = t.tenant
    }
    requireValid(JSON.stringify(catalog(chain.at(-1), head.tenants)) === JSON.stringify(head))
    chain.push(head)
  }
  return chain
}

export function storageHead(root) {
  return history(layout(root)).at(-1) ?? null
}

function pinned(store, expected) {
  requireValid(validHash(expected))
  const chain = history(store)
  if (chain.at(-1)?.digest !== expected) stale()
  return chain
}

function source(store, t) {
  const input = readJson(sourceFile(store, t))
  requireValid(hash(input) === t.sourceDigest && input.asOf === t.asOf &&
    input.mappings.every(m => m.tenant === t.tenant) && input.records.every(r => r.tenant === t.tenant))
  return input
}

function cache(store, t) {
  const file = cacheFile(store, t)
  requireIndex(file)
  return openIndex(file, t.indexDigest, t)
}

function buildCache(store, t, report, repair = false) {
  const file = cacheFile(store, t)
  const linked = stage(store, file, tmp => {
    writeIndex(tmp, report)
    openIndex(tmp, t.indexDigest, t).close()
  }, repair)
  if (!linked) {
    // A previous crash can leave an unreferenced, damaged cache in the
    // way of a retry. A concurrently completed healthy cache is reused.
    try { cache(store, t).close() }
    catch (err) {
      if (repair) throw err
      buildCache(store, t, report, true)
    }
  }
}

function describe(tenant, input, report) {
  return { tenant, asOf: input.asOf, sourceDigest: hash(input), reportDigest: report.digest,
    indexDigest: indexDigest(report), status: report.status, counts: report.counts }
}

// Keep source multiplicity within an export. Re-sending the same export
// does not append more copies. A fork at one version remains visible to P6.2.
function union(previous, incoming) {
  const facts = new Map()
  for (const rows of [previous, ...incoming]) {
    const occurrences = new Map()
    for (const row of rows) {
      const id = hash(row)
      const n = (occurrences.get(id) ?? 0) + 1
      occurrences.set(id, n)
      if (n > (facts.get(id)?.count ?? 0)) facts.set(id, { row, count: n })
    }
  }
  return [...facts.keys()].sort().flatMap(id => {
    const { count, row } = facts.get(id)
    return Array(count).fill(row)
  })
}

function partition(inputs) {
  const batches = new Map()
  for (const data of masterBatches(inputs)) {
    const parts = new Map()
    for (const type of ['mappings', 'records']) for (const row of data[type]) {
      if (!parts.has(row.tenant)) parts.set(row.tenant, { asOf: data.asOf, mappings: [], records: [] })
      parts.get(row.tenant)[type].push(row)
    }
    for (const [tenant, part] of parts) {
      if (!batches.has(tenant)) batches.set(tenant, [])
      batches.get(tenant).push(part)
    }
  }
  requireValid(batches.size)
  return batches
}

function extend(previous, parts) {
  const asOf = parts[0].asOf
  requireValid(parts.every(p => p.asOf === asOf) && (!previous || previous.asOf <= asOf))
  return { contract: 'tsi.master-input/1', synthetic: true, asOf,
    mappings: union(previous?.mappings ?? [], parts.map(p => p.mappings)),
    records: union(previous?.records ?? [], parts.map(p => p.records)) }
}

export function publishStorage(root, inputs, expected) {
  requireValid(expected === null || validHash(expected))
  const batches = partition(inputs)
  const store = layout(root, expected === null)
  const parent = history(store).at(-1)
  if ((parent?.digest ?? null) !== expected) stale()
  const current = new Map(parent?.tenants.map(t => [t.tenant, t]))
  const changed = []
  for (const tenant of [...new Set([...current.keys(), ...batches.keys()])].sort()) {
    const prior = current.get(tenant)
    const base = prior && source(store, prior)
    const parts = batches.get(tenant)
    const input = parts && extend(base, parts)
    if (!input || hash(input) === prior?.sourceDigest) {
      cache(store, prior).close()
      continue
    }
    const report = compileMasterData(input)
    const t = describe(tenant, input, report)
    if (!publishJson(store, sourceFile(store, t), input)) source(store, t)
    buildCache(store, t, report)
    current.set(tenant, t)
    changed.push(tenant)
  }
  if (!changed.length) {
    pinned(store, expected)
    return { ...parent, created: false, changed }
  }
  const head = catalog(parent, [...current.values()].sort(byTenant))
  requireValid(positive(head.version))
  // A single non-overwriting hard link is the linearization point for the
  // whole batch. A stale writer may leave unreferenced objects, never a head.
  if (!publishJson(store, join(store.commits, filename(head.version)), head)) stale()
  return { ...head, created: true, changed }
}

function select(store, tenant, digest) {
  requireValid(validId(tenant) && validHash(digest))
  const head = history(store).find(h => h.digest === digest)
  const t = head?.tenants.find(row => row.tenant === tenant)
  requireValid(t)
  return { head, t }
}

// Export the canonical input for P6.2 replay even if every index was lost.
export function storageInput(root, tenant, digest) {
  const store = layout(root)
  const { t } = select(store, tenant, digest)
  const input = source(store, t)
  requireValid(hash(describe(t.tenant, input, compileMasterData(input))) === hash(t))
  return input
}

// An explicit digest can select a historical version. Opening a tenant
// validates its source and the SQLite view, not every other tenant's history.
export function openStorage(root, tenant, digest) {
  const store = layout(root)
  const { head, t } = select(store, tenant, digest)
  source(store, t)
  const db = cache(store, t)
  function scoped(key) {
    const parts = typeof key === 'string' && key.split('/')
    requireValid(parts.length === 3 && parts[0] === tenant && kinds.includes(parts[1]) && validId(parts[2]))
    return key
  }
  return { ...flags, tenant, digest, version: head.version, reportDigest: t.reportDigest,
    get: key => db.get(scoped(key)),
    trace: key => db.trace(scoped(key)),
    list(kind = null, status = null, after = '', limit = 100) {
      requireValid((kind === null || kinds.includes(kind)) && [null, 'READY', 'NEEDS_REVIEW'].includes(status) &&
        positive(limit) && limit <= 1000)
      return db.list(kind, status, after === '' ? '' : scoped(after), limit)
    },
    close: () => db.close() }
}

function inspectHistory(store, expected, mode) {
  const chain = pinned(store, expected)
  const checked = new Map()
  let rebuilt = 0
  for (const head of chain) for (const t of head.tenants) {
    if (checked.has(t.sourceDigest)) {
      requireValid(checked.get(t.sourceDigest) === hash(t))
      continue
    }
    const input = source(store, t)
    const report = compileMasterData(input)
    requireValid(hash(describe(t.tenant, input, report)) === hash(t))
    if (mode !== 'sources') {
      try { cache(store, t).close() }
      catch (err) {
        if (mode !== 'repair') throw err
        buildCache(store, t, report, true)
        rebuilt++
      }
    }
    checked.set(t.sourceDigest, hash(t))
  }
  pinned(store, expected)
  return { contract: 'tsi.storage-verification/1', ...flags, digest: expected, versions: chain.length,
    snapshots: checked.size, rebuilt, verified: true }
}

export function verifyStorage(root, expected) {
  return inspectHistory(layout(root), expected, 'verify')
}

export function rebuildStorage(root, expected) {
  const store = layout(root)
  pinned(store, expected)
  return inspectHistory(layout(root, true), expected, 'repair')
}

function copyHistory(root, destination, expected, restore) {
  const store = layout(root)
  const chain = pinned(store, expected)
  return freshDirectory(destination, out => {
    const copied = new Set()
    for (const head of chain) {
      for (const t of head.tenants) if (!copied.has(t.sourceDigest)) {
        requireValid(publishJson(out, sourceFile(out, t), source(store, t)))
        copied.add(t.sourceDigest)
      }
      requireValid(publishJson(out, join(out.commits, filename(head.version)), head))
    }
    const result = inspectHistory(out, expected, restore ? 'repair' : 'sources')
    return { ...result, operation: restore ? 'restore' : 'backup' }
  })
}

export function backupStorage(root, destination, expected) {
  return copyHistory(root, destination, expected, false)
}

export function restoreStorage(backup, destination, expected) {
  return copyHistory(backup, destination, expected, true)
}
