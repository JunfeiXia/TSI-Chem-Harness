// SPDX-License-Identifier: Apache-2.0
import { plainData, validHash } from './core/project-fields.mjs'
import { compare, coordinate, flags, hash, kinds, masterKey, normalizeInput, quantity, rank,
  sourceKey } from './core/master-model.mjs'

const indexes = new WeakMap()
const pending = 'NEEDS_REVIEW'
const status = issues => issues.length ? pending : 'READY'
const sorted = values => [...new Set(values)].sort()
const byDigest = (a, b) => compare(a.digest, b.digest)
const bySource = (a, b) => compare(sourceKey(a), sourceKey(b))
const byAuthority = (a, b) => rank(a) - rank(b) || bySource(a, b) || b.version - a.version || byDigest(a, b)

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) freeze(item)
    Object.freeze(value)
  }
  return value
}

function index(report) {
  const entry = indexes.get(report)
  if (!entry) throw new TypeError('请从原始输入重新编译主数据快照')
  return entry
}

const relations = {
  organization: [], site: ['organization'], supplier: ['organization'], line: ['site'],
  equipment: ['line'], inspection: ['equipment'], material: ['supplier'],
  project: ['site', 'equipment', 'material', 'inspection']
}

function entity(mapping) {
  const { tenant, kind, id } = mapping
  return { key: masterKey(mapping), tenant, kind, id, issues: new Set(), sources: [],
    links: new Set(), dependents: [], mappings: [], mappingHistory: [], candidates: [] }
}

// Resolve aliases before joining records. A local code is scoped to one
// tenant, entity type, upstream system and instance. Labels never join rows.
function mapIdentities(groups, date) {
  const byKey = new Map(), unresolved = []
  function target(mapping) {
    const key = masterKey(mapping)
    if (!byKey.has(key)) byKey.set(key, entity(mapping))
    return byKey.get(key)
  }
  for (const g of groups.values()) {
    g.mappings.sort(byDigest)
    g.records.sort(byAuthority)
    const active = g.mappings.filter(m => m.from <= date && date <= m.until)
    const ids = sorted(active.map(m => m.id))
    if (active.length !== 1) {
      const reason = active.length ? 'AMBIGUOUS_MAPPING' : g.mappings.length ? 'INACTIVE_MAPPING' : 'UNMAPPED'
      for (const m of active) target(m).issues.add(reason)
      g.problem = { ...g.identity, issues: [reason], candidates: ids,
        mappings: g.mappings.map(m => m.digest), records: g.records.map(r => r.digest) }
      unresolved.push(g.problem)
      continue
    }
    const [m] = active
    g.mapping = m
    g.target = target(m)
    g.target.mappings.push(m)
    // A record from the previous holder of a reused code cannot be silently
    // attached to the next holder. This applies to foreign references too.
    let lastOtherEnd = '', nextOtherStart = null
    for (const old of g.mappings) {
      if (old !== m) g.target.mappingHistory.push(old)
      if (old.id === m.id) continue
      if (old.from <= date && old.until > lastOtherEnd) lastOtherEnd = old.until
      if (old.from > date && (!nextOtherStart || old.from < nextOtherStart)) nextOtherStart = old.from
    }
    g.reused = from => (lastOtherEnd !== '' && (from <= lastOtherEnd || from < m.from)) ||
      (nextOtherStart !== null && from >= nextOtherStart)
  }
  return { byKey, unresolved: unresolved.sort(bySource) }
}

function referenceKeys(row, groups, issues) {
  const links = new Set()
  for (const ref of row.links) {
    if (!relations[row.kind].includes(ref.kind)) {
      issues.add('INVALID_RELATION')
      continue
    }
    const g = groups.get(sourceKey({ tenant: row.tenant, ...ref }))
    if (!g?.mapping) issues.add('UNRESOLVED_LINK')
    else if (g.reused(row.from)) issues.add('REMAPPED_CODE')
    else if (links.has(g.target.key)) issues.add('INVALID_RELATION')
    else links.add(g.target.key)
  }
  return [...links].sort()
}

function attach(g, groups, asOf) {
  if (!g.mapping) return
  const { records, target: e, mapping } = g
  // Higher versions which have not started yet are history for this view.
  const selected = records.find(r => r.from <= asOf)
  if (!selected) e.issues.add(records.length ? 'NOT_EFFECTIVE' : 'NO_RECORD')
  const forked = new Set()
  for (let i = 1; i < records.length; i++) {
    if (records[i - 1].version === records[i].version) forked.add(records[i].version)
  }
  if (forked.size) e.issues.add('VERSION_CONFLICT')
  for (const r of records) {
    const { kind, system, space, code, version, from, until, state, name, amount, unit, digest, links } = r
    const item = { kind, system, space, code, version, from, until, state, name, amount, unit,
      digest, mappingDigest: mapping.digest, role: 'HISTORY', links, resolved: [] }
    e.sources.push(item)
    if (g.reused(from)) {
      item.role = 'BLOCKED'
      item.mappingDigest = null
      if (r === selected) e.issues.add('REMAPPED_CODE')
      continue
    }
    if (forked.has(version)) {
      item.role = 'BLOCKED'
      continue
    }
    if (r.version !== selected?.version) continue
    item.role = 'BLOCKED'
    const issues = new Set()
    if (r.until < asOf) issues.add('EXPIRED')
    if (state === 'withdrawn') issues.add('WITHDRAWN')
    if (!name?.trim()) issues.add('MISSING_NAME')
    const normalized = quantity(r, issues)
    item.resolved = referenceKeys(r, groups, issues)
    for (const key of item.resolved) e.links.add(key)
    for (const code of issues) e.issues.add(code)
    e.candidates.push({ row: r, item, normalized, eligible: issues.size === 0 })
  }
}

function reconcile(e) {
  e.sources.sort(byAuthority)
  e.mappings.sort(bySource)
  e.mappingHistory.sort(byDigest)
  e.links = [...e.links].sort()
  e.candidates.sort((a, b) => byAuthority(a.row, b.row))
  const primary = e.candidates[0]
  // Select authority from the mapping register, including sources which
  // failed to deliver a current row. Never silently promote a fallback.
  const intended = e.mappings.slice().sort(byAuthority)[0]
  const available = primary?.eligible && sourceKey(primary.row) === sourceKey(intended) &&
    !e.issues.has('AMBIGUOUS_MAPPING') && !e.issues.has('VERSION_CONFLICT')
  if (primary) {
    for (const c of e.candidates) {
      if (rank(c.row) === rank(primary.row) && c.row.name?.trim() !== primary.row.name?.trim()) {
        e.issues.add('NAME_CONFLICT')
      }
      if (c.normalized && primary.normalized &&
          (c.normalized.amount !== primary.normalized.amount || c.normalized.unit !== primary.normalized.unit)) {
        e.issues.add('QUANTITY_CONFLICT')
      }
      if (c.item.resolved.join(',') !== primary.item.resolved.join(',')) e.issues.add('LINK_CONFLICT')
    }
  }
  const named = available && !e.issues.has('NAME_CONFLICT')
  for (const c of e.candidates) {
    if (c.eligible) c.item.role = c === primary && named ? 'PRIMARY' : 'SUPPORT'
  }
  e.name = named ? primary.row.name.trim() : null
  const q = e.issues.has('QUANTITY_CONFLICT') ? null : primary?.normalized
  e.amount = q?.amount ?? null
  e.unit = q?.unit ?? null
  delete e.candidates
}

function validateRelations(e, byKey) {
  const children = e.links.map(k => byKey.get(k))
  const ofKind = kind => children.filter(c => c.kind === kind)
  if (e.kind === 'project') {
    const sites = ofKind('site'), assets = ofKind('equipment'), materials = ofKind('material')
    if (sites.length !== 1 || !assets.length || !materials.length) e.issues.add('INVALID_RELATION')
    const assigned = new Set(assets.map(a => a.key))
    for (const a of assets) {
      for (const line of a.links) {
        if (byKey.get(line).links.some(site => site !== sites[0]?.key)) e.issues.add('SITE_MISMATCH')
      }
    }
    for (const proof of ofKind('inspection')) {
      if (proof.links.some(k => !assigned.has(k))) e.issues.add('INSPECTION_MISMATCH')
    }
  } else if (children.length !== relations[e.kind].length) e.issues.add('INVALID_RELATION')
  if (children.some(c => c.status !== 'READY')) e.issues.add('UPSTREAM_PENDING')
  e.issues = [...e.issues].sort()
  e.status = status(e.issues)
  if (e.status !== 'READY') e.amount = e.unit = null
  e.dependents.sort()
}

export function compileMasterData(input) {
  const { groups, asOf, inputDigest, records, mappings, duplicates } = normalizeInput(input)
  const { byKey, unresolved } = mapIdentities(groups, asOf)
  for (const g of groups.values()) attach(g, groups, asOf)
  const entities = [...byKey.values()].sort((a, b) => compare(a.key, b.key))
  const byKind = Object.fromEntries(kinds.map(k => [k, 0]))
  for (const e of entities) {
    reconcile(e)
    byKind[e.kind]++
    for (const key of e.links) byKey.get(key).dependents.push(e.key)
  }
  // Parent types precede their consumers. Invalid link directions were
  // quarantined, so a malformed record can never introduce a graph cycle.
  for (const kind of kinds) for (const e of entities) if (e.kind === kind) validateRelations(e, byKey)
  const ready = entities.filter(e => e.status === 'READY').length
  const counts = { entities: entities.length, ready, pending: entities.length - ready,
    records, mappings, duplicates, byKind }
  const body = { contract: 'tsi.master-report/1', ...flags, policy: 'master-data/1', asOf, inputDigest,
    status: unresolved.length || counts.pending ? pending : 'READY', counts, entities, unresolved }
  const report = freeze({ ...body, digest: hash(body) })
  const aliases = new Map()
  for (const [ref, g] of groups) aliases.set(ref, g.target ?? g.problem)
  indexes.set(report, { byKey, aliases })
  return report
}

export function resolveIdentity(report, query) {
  const key = sourceKey(coordinate(query))
  const target = index(report).aliases.get(key)
  const ready = target?.status === 'READY'
  return { contract: 'tsi.master-identity/1', ...flags, reportDigest: report.digest,
    status: ready ? 'READY' : pending, key: ready ? target.key : null, issues: target?.issues ?? ['UNMAPPED'] }
}

function closure(byKey, seeds, direction) {
  const seen = new Set(seeds)
  const queue = [...seen]
  for (const key of queue) {
    const item = byKey.get(key)
    if (!item) continue
    for (const next of item[direction]) {
      if (seen.has(next)) continue
      seen.add(next)
      queue.push(next)
    }
  }
  return queue.slice(seeds.length).sort()
}

export function traceMasterData(report, key) {
  const { byKey } = index(report)
  const entity = byKey.get(key)
  if (!entity) throw new RangeError('未知主数据对象')
  return { contract: 'tsi.master-trace/1', ...flags, reportDigest: report.digest, key, entity,
    upstream: closure(byKey, [key], 'links'), downstream: closure(byKey, [key], 'dependents') }
}

function ownDigest(entity) {
  const { dependents, status, issues, amount, unit, ...data } = entity
  return hash({ ...data, issues: issues.filter(i => !['UPSTREAM_PENDING', 'SITE_MISMATCH', 'INSPECTION_MISMATCH'].includes(i)) })
}

export function compareMasterData(before, after) {
  const a = index(before).byKey, b = index(after).byKey
  const added = [], removed = [], changed = []
  for (const key of sorted([...a.keys(), ...b.keys()])) {
    if (!a.has(key)) added.push(key)
    else if (!b.has(key)) removed.push(key)
    else if (ownDigest(a.get(key)) !== ownDigest(b.get(key))) changed.push(key)
  }
  // Walk each graph independently. A path made from an old edge followed by
  // a new edge may never have existed in either project snapshot.
  const direct = sorted([...added, ...removed, ...changed])
  const affected = sorted([...closure(a, direct, 'dependents'), ...closure(b, direct, 'dependents')])
  const body = { contract: 'tsi.master-diff/1', ...flags, before: before.digest, after: after.digest,
    added, removed, changed, direct, affected, unresolvedChanged: hash(before.unresolved) !== hash(after.unresolved) }
  return { ...body, digest: hash(body) }
}

export function verifyMasterData(input, report, expectedDigest) {
  try {
    plainData(report)
    const rebuilt = compileMasterData(input)
    if ((expectedDigest !== undefined && (!validHash(expectedDigest) || expectedDigest !== rebuilt.digest)) ||
        JSON.stringify(report) !== JSON.stringify(rebuilt)) throw new Error()
    return { contract: 'tsi.master-verification/1', ...flags, digest: rebuilt.digest,
      verified: true, pinned: expectedDigest !== undefined, status: rebuilt.status }
  } catch { throw new Error('主数据输入、映射、报告或指定可信摘要不一致') }
}
