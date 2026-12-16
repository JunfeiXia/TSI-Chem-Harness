// SPDX-License-Identifier: Apache-2.0
import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync,
  readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { types } from 'node:util'

const flags = { synthetic: true, authorized: false, humanEvaluation: null, simulatedReview: null }
const fields = ['at', 'keyId', 'subject', 'scope', 'policy', 'revision', 'binding', 'grant', 'status']
const statuses = new Set(['MATCHED', 'DENIED', 'REVOKED', 'CONFLICT', 'OFFLINE', 'WITHDRAWN',
  'REJECTED', 'OUT_OF_WINDOW', 'INVALID', 'UNAVAILABLE'])
const digest = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
const positive = v => Number.isSafeInteger(v) && v > 0
const filename = n => String(n).padStart(8, '0') + '.json'
const encode = record => JSON.stringify(record) + '\n'
const requireValue = valid => { if (!valid) throw new Error('审计记录无效') }

// The adapter supplies keyed pseudonyms. Never serialize the caller's object
// or accept free text, hidden fields, getters, proxies or custom prototypes.
function normalize(event) {
  requireValue(event && typeof event === 'object' && !types.isProxy(event) &&
    Object.getPrototypeOf(event) === Object.prototype && Reflect.ownKeys(event).length === fields.length)
  const [at, keyId, subject, scope, policy, revision, binding, grant, status] = fields.map(key => {
    const descriptor = Object.getOwnPropertyDescriptor(event, key)
    requireValue(descriptor?.enumerable && 'value' in descriptor)
    return descriptor.value
  })
  requireValue(typeof at === 'string' && at.length === 24 && Number.isFinite(Date.parse(at)) &&
    new Date(at).toISOString() === at && digest(keyId) && digest(subject) && digest(scope) &&
    (policy === null || positive(policy)) && (revision === null || positive(revision)) &&
    (binding === null || digest(binding)) && (grant === null || digest(grant)) && statuses.has(status))
  return { at, keyId, subject, scope, policy, revision, binding, grant, status }
}

function record(version, parent, event) {
  const body = { contract: 'tsi.inspection-event/1', ...flags, version, parent, event }
  const hash = createHash('sha256').update(JSON.stringify(body)).digest('hex')
  return { ...body, hash }
}

function directory(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return false
  requireValue(stat.isDirectory() && relative(path, realpathSync.native(path)) === '')
  return true
}

function localPath(root) {
  const path = resolve(root)
  if (process.platform === 'win32') {
    // Keep UNC, device namespaces, alternate streams and aliased trailing dots out.
    requireValue(/^[a-z]:\\/i.test(path) && !/[:]|[. ](?:\\|$)/.test(path.slice(2)))
  }
  // Resolve only the standard macOS /var and /tmp aliases. Other directory
  // redirects within or above the journal still fail the physical path check.
  if (process.platform === 'darwin') {
    return path.replace(/^\/(?:var|tmp)(?=\/)/, alias =>
      realpathSync.native(alias) === '/private' + alias ? '/private' + alias : alias)
  }
  return path
}

function read(path) {
  const stat = lstatSync(path)
  requireValue(stat.isFile() && stat.nlink === 1 && stat.size <= 1024)
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const file = fstatSync(fd)
    requireValue(file.isFile() && file.nlink === 1 && file.size <= 1024 &&
      file.dev === stat.dev && file.ino === stat.ino)
    return readFileSync(fd, 'utf8')
  } finally { closeSync(fd) }
}

// A trusted external head detects a rewritten or truncated tail. The files
// alone can only prove that the records currently present agree internally.
function history(root, expectedHead, events) {
  if (typeof root !== 'string' || !root.trim() ||
      (expectedHead !== undefined && expectedHead !== null && !digest(expectedHead))) {
    throw new TypeError('审计目录或预期摘要无效')
  }
  const base = localPath(root)
  const dir = join(base, 'inspection-audit')
  let version = 0, hash = null, keyId = null
  try {
    requireValue(base !== dirname(base) && directory(dirname(base)))
    for (const part of base.split(sep)) {
      requireValue(!/^(?:inspection-audit|(?:project|dossier|changes)-[A-Z]{1,4}[0-9]{1,8})$/i.test(part))
    }
    if (directory(base) && directory(dir)) {
      for (const name of readdirSync(dir).sort()) {
        requireValue(name === filename(++version))
        const raw = read(join(dir, name))
        const entry = record(version, hash, normalize(JSON.parse(raw).event))
        keyId ??= entry.event.keyId
        requireValue(entry.event.keyId === keyId)
        requireValue(raw === encode(entry))
        hash = entry.hash
        events?.push(entry)
      }
    }
  } catch { throw new Error('审计目录或记录链校验失败') }
  if (expectedHead !== undefined && expectedHead !== hash) throw new Error('审计头摘要不匹配')
  return { base, dir, version, hash, keyId }
}

export function verifyInspectionAudit(root, expectedHead) {
  const events = []
  const { version, hash } = history(root, expectedHead, events)
  return { contract: 'tsi.inspection-audit/1', ...flags, verified: true,
    pinned: expectedHead !== undefined, version, hash, events }
}

export function appendInspectionAudit(root, event, expectedHead) {
  const data = normalize(event)
  const { base, dir, version, hash, keyId } = history(root, expectedHead)
  if (keyId !== null && data.keyId !== keyId) throw new Error('审计密钥标识不匹配')
  const entry = record(version + 1, hash, data)
  const tmp = join(base, '.' + randomUUID() + '.tmp')
  try {
    requireValue(version < 99_999_999)
    for (const path of [base, dir]) {
      if (directory(path)) continue
      try { mkdirSync(path, { mode: 0o700 }) }
      catch (error) { if (error.code !== 'EEXIST') throw error }
      requireValue(directory(path))
    }
    // Publish the complete inode once. A writer racing for this version
    // must fail, never replace a previously committed decision.
    const fd = openSync(tmp, 'wx', 0o600)
    try {
      try {
        writeFileSync(fd, encode(entry))
        fsyncSync(fd)
      } finally { closeSync(fd) }
      linkSync(tmp, join(dir, filename(entry.version)))
    } finally { unlinkSync(tmp) }
  } catch { throw new Error('审计追加失败，请核对目录和最新摘要') }
  return entry
}
