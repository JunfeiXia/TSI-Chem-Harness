// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from 'node:crypto'
import {
  closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync,
  readdirSync, rmdirSync, unlinkSync, writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import pkg from '../../package.json' with { type: 'json' }
import schema from '../providers/intake.json' with { type: 'json' }
import { reviewDossier } from '../intake.mjs'
import { fingerprint } from './transfer.mjs'

const contract = 'tsi.revision/1'
const maxBytes = 32 * 1024 * 1024
const encode = value => JSON.stringify(value) + '\n'
const filename = version => String(version).padStart(8, '0') + '.json'
const validId = id => typeof id === 'string' && /^[A-Z]{1,4}[0-9]{1,8}$/.test(id)
const validHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const requireVersion = version => {
  if (!Number.isSafeInteger(version) || version < 1) throw new TypeError('Expected a positive revision number')
}

function compatible(a, b) {
  const left = a.tables.scope[0]
  const right = b.tables.scope[0]
  if (a.dossierId !== b.dossierId || a.synthetic !== b.synthetic || left.kind !== right.kind ||
      left.authorizationRef !== right.authorizationRef) throw new Error('Incompatible dossier identity or authorization')
}

function directory(path, create) {
  let created = false
  if (create) {
    try {
      mkdirSync(path, { mode: 0o700 })
      created = true
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
    }
  }
  const entry = lstatSync(path, { throwIfNoEntry: false })
  if (entry && !entry.isDirectory()) throw new Error('Invalid revision directory')
  return { exists: Boolean(entry), created }
}

function readFile(path) {
  if (!lstatSync(path).isFile()) throw new Error('Invalid revision file')
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('Invalid revision size')
    return readFileSync(fd, 'utf8')
  } finally { closeSync(fd) }
}

function checkRecord(text, id, version, previous) {
  const record = JSON.parse(text)
  if (encode(record) !== text || record.parent !== (previous?.hash ?? null)) throw new Error('Invalid revision')
  if (previous) compatible(previous.report, record.report)
  return verifyRevision(record, id, version)
}

// Check an embedded revision without requiring access to the original store.
// Its complete external chain is verified when the revision is selected.
export function verifyRevision(record, id, version) {
  const { hash, ...body } = record
  const { report, engine, recordedAt } = record
  const { digest, ...review } = report
  const scope = report.tables.scope[0]
  if (body.contract !== contract || body.version !== version ||
      (version === 1 ? body.parent !== null : !validHash(body.parent)) || fingerprint(body) !== hash ||
      typeof engine !== 'string' || !engine || new Date(recordedAt).toISOString() !== recordedAt ||
      body.dossierId !== id || report.dossierId !== id || scope.dossierId !== id ||
      body.synthetic !== report.synthetic || report.synthetic !== (scope.kind === 'synthetic') ||
      body.status !== report.status || body.authorized !== false || report.authorized !== false ||
      report.contract !== 'tsi.dossier/1' || digest !== body.digest || digest !== fingerprint(review)) {
    throw new Error('Invalid revision')
  }
  // Preserve historical verdicts rather than silently reassessing them under
  // a newer engine. Same-version reads also check the deterministic replay.
  if (engine === pkg.version && reviewDossier({ contract: schema.contract, tables: report.tables }).digest !== digest) {
    throw new Error('Replay mismatch')
  }
  return record
}

// Inspect the whole chain, even when asked for an older version. Keep full
// payloads only for the requested pair and the current head.
function history(root, id, requested = []) {
  if (typeof root !== 'string' || !root.trim() || !validId(id)) throw new TypeError('Invalid revision location or ID')
  const base = resolve(root)
  const dir = join(base, 'dossier-' + id)
  const list = []
  const found = new Map()
  let head = null
  if (directory(base).exists && directory(dir).exists) {
    try {
      const files = readdirSync(dir).sort()
      for (const [index, file] of files.entries()) {
        const version = index + 1
        if (file !== filename(version)) throw new Error('Missing or unexpected version')
        head = checkRecord(readFile(join(dir, file)), id, version, head)
        const { report, ...summary } = head
        list.push(summary)
        if (requested.includes(version)) found.set(version, head)
      }
    } catch { throw new Error('Revision chain failed verification') }
  }
  if (requested.some(v => !found.has(v))) throw new RangeError('Unknown revision')
  return { base, dir, head, list, found }
}

export function listRevisions(root, dossierId) {
  return history(root, dossierId).list
}

export function readRevision(root, dossierId, version) {
  if (version !== undefined) requireVersion(version)
  const { head, found } = history(root, dossierId, version === undefined ? [] : [version])
  if (!head) throw new RangeError('Unknown revision')
  return version === undefined ? head : found.get(version)
}

function publish(base, dir, revision) {
  const text = encode(revision)
  if (Buffer.byteLength(text) > maxBytes) throw new Error('Revision too large')
  const tmp = join(base, '.' + randomUUID() + '.tmp')
  const created = []
  let staged = false
  let committed = false
  try {
    for (const path of [base, dir]) if (directory(path, true).created) created.push(path)
    const fd = openSync(tmp, 'wx', 0o600)
    staged = true
    try {
      writeFileSync(fd, text)
      fsyncSync(fd)
    } finally { closeSync(fd) }
    // Publish a fully written inode to an unused sequence number. Concurrent
    // writers racing from the same parent cannot replace a winning revision.
    linkSync(tmp, join(dir, filename(revision.version)))
    committed = true
  } catch (err) {
    if (err.code === 'EEXIST') throw new Error('Stale revision parent')
    throw new Error('Could not publish revision')
  } finally {
    if (staged) unlinkSync(tmp)
    if (!committed) {
      for (const path of created.reverse()) {
        try { rmdirSync(path) } catch { /* Never remove a concurrent writer's files. */ }
      }
    }
  }
}

// Coordinate the short publication step across both journals. A change
// cannot close against a moving head, even with two local CLI processes.
export function withDossierWrite(root, id, operation) {
  if (!validId(id) || !directory(root).exists) throw new Error('Missing dossier')
  const lock = join(root, '.write-' + id)
  let fd
  try {
    fd = openSync(lock, 'wx', 0o600)
  } catch (err) {
    if (err.code === 'EEXIST') throw new Error('Stale or busy dossier')
    throw err
  }
  try { return operation() } finally { closeSync(fd); unlinkSync(lock) }
}

// Private storage primitives reused by the change journal, not part of the package API.
export const journal = { directory, filename, readFile, publish, encode, validId, validHash }

export function buildRevision(report, head, recordedAt) {
  const { dossierId, synthetic, status, digest } = report
  const body = { contract, version: (head?.version ?? 0) + 1, parent: head?.hash ?? null, digest, dossierId, synthetic,
    authorized: false, engine: pkg.version, recordedAt, status, report }
  return { ...body, hash: fingerprint(body) }
}

export function appendRevision(root, input, parent) {
  if (parent !== null && !validHash(parent)) throw new TypeError('Expected explicit parent hash or null')
  const report = reviewDossier(input)
  const { dossierId, digest } = report
  function append() {
    const { base, dir, head } = history(root, dossierId)
    if (parent !== (head?.hash ?? null)) throw new Error('Stale revision parent')
    if (head) compatible(head.report, report)
    if (digest === head?.digest) return { created: false, revision: head }
    const revision = buildRevision(report, head, new Date().toISOString())
    publish(base, dir, revision)
    return { created: true, revision }
  }
  // Creation already races solely on the first, no-clobber hard link.
  return parent === null ? append() : withDossierWrite(resolve(root), dossierId, append)
}

function pairs(oldRows, newRows, primary) {
  const a = new Map(oldRows.map(r => [r[primary], r]))
  const b = new Map(newRows.map(r => [r[primary], r]))
  if (a.size !== oldRows.length || b.size !== newRows.length) throw new Error('Ambiguous revision identity')
  return [...new Set([...a.keys(), ...b.keys()])].sort().map(id =>
    [id, a.get(id) ?? null, b.get(id) ?? null, !a.has(id) ? 'added' : !b.has(id) ? 'removed' : 'changed'])
}

function tableChanges(left, right) {
  const changes = []
  for (const { key: table, columns, primary } of schema.sheets) {
    for (const [ref, a, b, kind] of pairs(left[table], right[table], primary)) {
      const fields = []
      for (const { key } of columns) {
        const before = a?.[key] ?? null
        const after = b?.[key] ?? null
        if (key !== primary && before !== after) fields.push({ key, before, after })
      }
      if (fields.length || kind !== 'changed') changes.push({ table, ref, kind, fields })
    }
  }
  return changes
}

const normalizedFinding = f => f && { ...f, refs: [...f.refs].sort() }
function findingChanges(left, right) {
  const findings = []
  for (const [id, before, after, kind] of pairs(left, right, 'id')) {
    if (!isDeepStrictEqual(normalizedFinding(before), normalizedFinding(after))) {
      findings.push({ id, kind, before, after })
    }
  }
  return findings
}

// Walk each topology separately. Combining edges before traversal would
// create paths that never existed in either of the two revisions.
export function affectedSteps(before, after, changes, extra = new Set(), all = false) {
  const left = before.tables
  const right = after.tables
  const scopeChanged = all || ['site', 'line', 'process', 'start', 'end'].some(k =>
    left.scope[0][k] !== right.scope[0][k])
  const changed = new Set(changes.map(c => c.ref))
  const revisedDraws = new Set(changes.filter(c => c.table === 'uses' &&
    c.fields.some(f => ['added', 'removed', 'lot', 'step', 'amount', 'unit'].includes(f.key))).map(c => c.ref))
  const direct = new Set()
  const affected = new Set()
  for (const report of [before, after]) {
    const { sources, supply, steps, uses, equipment, inspections } = report.tables
    const touched = new Set(changed)
    for (const item of supply) if (changed.has(item.ref)) touched.add(item.source)
    const lots = new Set(sources.filter(s => touched.has(s.ref)).map(s => s.lot))
    // A disputed allocation affects every co-recipient. The records do not
    // establish which recipient should be assigned the missing stock.
    const open = new Set(report.findings.filter(f => f.status !== 'PASS').map(f => f.id))
    for (const u of uses) {
      if (revisedDraws.has(u.ref) && open.has('balance.allocation.' + u.lot)) lots.add(u.lot)
    }
    const local = new Set(steps.filter(s => scopeChanged || extra.has(s.ref) || touched.has(s.ref)).map(s => s.ref))
    for (const row of [...uses, ...equipment, ...inspections]) {
      if (touched.has(row.ref) || lots.has(row.lot)) local.add(row.step)
    }
    for (const id of local) direct.add(id)
    for (const step of [...steps].sort((a, b) => a.seq - b.seq)) {
      if (local.has(step.ref) || uses.some(u => u.step === step.ref && lots.has(u.lot))) {
        affected.add(step.ref)
        lots.add(step.lot)
      }
    }
  }
  const order = [...new Set([...right.steps, ...left.steps].map(s => s.ref))]
  return {
    directSteps: order.filter(id => direct.has(id)),
    downstreamSteps: order.filter(id => affected.has(id) && !direct.has(id)),
    affectedSteps: order.filter(id => affected.has(id))
  }
}

function impact(before, after, changes, findings) {
  return {
    ...affectedSteps(before, after, changes),
    globalChanged: before.scopes.line !== after.scopes.line ||
      changes.some(c => ['scope', 'compliance'].includes(c.table)) ||
      findings.some(f => f.before?.step === null || f.after?.step === null)
  }
}

const overview = ({ digest, status, domains, scopes }) => ({ digest, status, domains, scopes })
export function diffDossiers(before, after) {
  compatible(before, after)
  const changes = tableChanges(before.tables, after.tables)
  const findings = findingChanges(before.findings, after.findings)
  return { contract: 'tsi.revision-diff/1', dossierId: after.dossierId, synthetic: after.synthetic,
    authorized: false, before: overview(before), after: overview(after), changes, findings,
    unresolved: after.findings.filter(f => f.status !== 'PASS'),
    ...impact(before, after, changes, findings) }
}

export function compareRevisions(root, dossierId, from, to) {
  requireVersion(from)
  requireVersion(to)
  const { found } = history(root, dossierId, [from, to])
  const a = found.get(from)
  const b = found.get(to)
  const result = diffDossiers(a.report, b.report)
  result.before = { ...result.before, version: from, hash: a.hash, engine: a.engine }
  result.after = { ...result.after, version: to, hash: b.hash, engine: b.engine }
  return result
}
