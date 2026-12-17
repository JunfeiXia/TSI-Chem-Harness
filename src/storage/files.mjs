// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from 'node:crypto'
import { closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync,
  mkdtempSync, openSync, readFileSync, readdirSync, realpathSync, renameSync,
  rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'

const parts = ['commits', 'sources', 'indexes', 'staging']
const reserved = /^(?:inspection-audit|(?:project|dossier|changes)-[a-z]{1,4}[0-9]{1,8})$/i
const inspect = path => lstatSync(path, { throwIfNoEntry: false })
const bytes = 128 * 1024 * 1024
export const filename = version => String(version).padStart(8, '0') + '.json'

function check(ok) {
  if (!ok) throw new Error('存储目录、文件类型或大小不符合要求')
}

// Keep the store separate from append-only P5/P6.1 journals and from any
// other storage root. The parent is a trusted, pre-existing local directory.
function location(path) {
  check(typeof path === 'string' && path.trim())
  const base = resolve(path)
  const parent = realpathSync.native(dirname(base))
  const root = join(parent, basename(base))
  check(root !== parent && !root.split(sep).some(p => reserved.test(p)))
  for (let p = parent; p !== dirname(p); p = dirname(p)) {
    if (inspect(join(p, 'commits')) && inspect(join(p, 'sources'))) check(false)
  }
  return root
}

function syncDir(path) {
  if (process.platform === 'win32') return
  const fd = openSync(path, 'r')
  try { fsyncSync(fd) } finally { closeSync(fd) }
}

function directory(path, create) {
  if (create) {
    try { mkdirSync(path, { mode: 0o700 }) }
    catch (err) { if (err.code !== 'EEXIST') throw err }
  }
  const entry = inspect(path)
  if (entry) check(entry.isDirectory())
  return Boolean(entry)
}

export function layout(path, create = false) {
  const root = location(path)
  if (!directory(root, create)) return null
  const names = readdirSync(root)
  check(names.every(name => parts.includes(name)))
  if (!names.length && !create) return null
  // commits is created first. Never recreate a lost journal over other data.
  if (names.length) check(names.includes('commits'))
  if (names.includes('commits') && !names.includes('sources')) {
    const dir = join(root, 'commits')
    check(directory(dir, false) && !readdirSync(dir).length)
    if (!create) return null
  }
  const store = { root }
  for (const part of parts) {
    store[part] = join(root, part)
    const present = directory(store[part], create)
    if (!present && ['commits', 'sources'].includes(part) && names.length) check(false)
  }
  if (create) {
    syncDir(root)
    syncDir(dirname(root))
  }
  return store
}

export function readJson(file) {
  check(inspect(file)?.isFile())
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    check(stat.isFile() && stat.size <= bytes)
    const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(fd))
    const value = JSON.parse(raw)
    check(JSON.stringify(value) === raw)
    return value
  } finally { closeSync(fd) }
}

export function requireIndex(file) {
  check(inspect(file)?.isFile())
  for (const suffix of ['-journal', '-wal', '-shm']) check(!inspect(file + suffix))
}

// A collision is never permission to overwrite an immutable source or a
// numbered commit. Only a derived cache can be atomically replaced.
export function stage(store, file, build, replace = false) {
  const tmp = join(store.staging, randomUUID())
  try {
    build(tmp)
    const fd = openSync(tmp, 'r+')
    try { fsyncSync(fd) } finally { closeSync(fd) }
    if (replace && inspect(file)) {
      requireIndex(file)
      renameSync(tmp, file)
    } else {
      try { linkSync(tmp, file) }
      catch (err) {
        if (err.code === 'EEXIST') return false
        throw err
      }
    }
    syncDir(dirname(file))
    return true
  } finally {
    try { unlinkSync(tmp) } catch (err) { if (err.code !== 'ENOENT') throw err }
  }
}

export function publishJson(store, file, value) {
  const raw = JSON.stringify(value)
  check(Buffer.byteLength(raw) <= bytes)
  return stage(store, file, tmp => writeFileSync(tmp, raw, { mode: 0o600, flag: 'wx' }))
}

export function freshDirectory(path, build) {
  const target = location(path)
  check(!inspect(target))
  const tmp = mkdtempSync(join(dirname(target), '.tsi-copy-'))
  let moved = false
  try {
    const result = build(layout(tmp, true))
    check(!inspect(target))
    renameSync(tmp, target)
    moved = true
    syncDir(dirname(target))
    return result
  } finally {
    if (!moved) rmSync(tmp, { recursive: true, force: true })
  }
}
