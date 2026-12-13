// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from 'node:crypto'
import {
  closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync,
  readdirSync, rmdirSync, unlinkSync, writeFileSync
} from 'node:fs'
import { join, resolve } from 'node:path'
import { reviewDossier } from '../intake.mjs'
import { buildRevision, compatible, diffDossiers, encode, maxBytes, validHash, validId, verifyRevision } from './revision-model.mjs'
export { buildRevision, diffDossiers, verifyRevision } from './revision-model.mjs'

const filename = version => String(version).padStart(8, '0') + '.json'
const requireVersion = version => {
  if (!Number.isSafeInteger(version) || version < 1) throw new TypeError('Expected a positive revision number')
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
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(fd))
  } finally { closeSync(fd) }
}

function checkRecord(text, id, version, previous) {
  const record = JSON.parse(text)
  if (encode(record) !== text || record.parent !== (previous?.hash ?? null)) throw new Error('Invalid revision')
  if (previous) compatible(previous.report, record.report)
  return verifyRevision(record, id, version)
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
