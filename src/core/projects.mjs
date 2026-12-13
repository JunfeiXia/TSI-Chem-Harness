// SPDX-License-Identifier: Apache-2.0
import { readdirSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { isDeepStrictEqual as equal } from 'node:util'
import pkg from '../../package.json' with { type: 'json' }
import { maxBytes } from './revision-model.mjs'
import { journal, listRevisions, readRevision } from './revisions.mjs'
import { normalizeProject } from './project-model.mjs'
import { compileLab } from './lab-review.mjs'
import { pilotImpact } from './pilot-impact.mjs'
import { flags, build, changes, ledger, replay, summary, view } from './project-chain.mjs'
export { exampleTimeline } from './project-chain.mjs'

const prefix = 'project-'
const { directory, readFile, filename, validId, validHash } = journal

// Journals reject any unexpected file, including an otherwise valid export.
// Check the physical destination even when the caller uses a directory alias.
export function checkProjectDestination(path) {
  const reserved = /^(project|dossier|changes)-[A-Z]{1,4}[0-9]{1,8}$/i
  const target = resolve(path)
  if (reserved.test(basename(target)) || reserved.test(basename(realpathSync.native(dirname(target))))) {
    throw new Error('项目库或导出文件不能写入版本链目录')
  }
}

function history(root, id, wanted = [], { collect = 0, retain = 0, inspect } = {}) {
  if (typeof root !== 'string' || !root.trim() || !validId(id)) throw new TypeError('项目目录或编号无效')
  if (wanted.some(n => !Number.isSafeInteger(n) || n < 1)) throw new RangeError('项目版本无效')
  const base = resolve(root)
  const dir = join(base, prefix + id)
  const found = new Map()
  const records = []
  let retainedBytes = 0
  const snapshots = []
  const advance = ledger()
  let head = null, latest
  if (directory(base).exists && directory(dir).exists) {
    try {
      const files = readdirSync(dir).sort()
      if (!files.length) throw new Error()
      for (const [i, file] of files.entries()) {
        if (file !== filename(i + 1)) throw new Error()
        const raw = readFile(join(dir, file))
        const snapshot = replay(raw, id, head, advance)
        if (i < retain) {
          retainedBytes += Buffer.byteLength(raw)
          if (retainedBytes > maxBytes) throw new RangeError('交接包超出大小限制')
          records.push(snapshot)
        }
        if (i < collect || i === files.length - 1) latest = summary(snapshot, head)
        if (i < collect) snapshots.push(latest)
        if (inspect) inspect(snapshot, Buffer.byteLength(raw))
        head = snapshot
        if (wanted.includes(head.version)) found.set(head.version, head)
      }
    } catch (err) {
      if (err.message === '交接包超出大小限制') throw err
      throw new Error('项目快照链校验失败')
    }
  }
  if (wanted.some(n => !found.has(n))) throw new RangeError('未知项目版本')
  return { base, dir, advance, head, latest, snapshots, found, records }
}

function checkRange(from, to) {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || from >= to) {
    throw new RangeError('请按先后顺序选择两个不同版本')
  }
}

export function projectRange(root, id, from, to, retain = false) {
  checkRange(from, to)
  const { found, records } = history(root, id, [from, to], { retain: retain ? to : 0 })
  return { left: found.get(from), right: found.get(to), records }
}

export function appendProject(root, value, parent) {
  if (parent !== null && !validHash(parent)) throw new TypeError('需要明确的父版本摘要或空值')
  const input = normalizeProject(value)
  const { base, dir, advance, head } = history(root, input.project.id)
  if ((head?.hash ?? null) !== parent) throw new Error('项目父版本已过期')
  const ref = input.request?.dossier
  const revision = ref ? readRevision(base, ref.id, ref.version) : null
  const snapshot = build(input, revision, head, new Date().toISOString(), pkg.version, advance)
  // The dossier reference pins a specific version, never a moving head. As
  // with the dossier journal, concurrent writers compete for one hard link.
  if (snapshot !== head) {
    checkProjectDestination(base)
    journal.publish(base, dir, snapshot)
  }
  return { created: snapshot !== head, snapshot }
}

export function readProject(root, id, version) {
  const { head, found } = history(root, id, version === undefined ? [] : [version])
  if (!head) throw new RangeError('未知项目')
  return version === undefined ? head : found.get(version)
}

export function listProjects(root) {
  if (typeof root !== 'string' || !root.trim()) throw new TypeError('项目目录无效')
  const base = resolve(root)
  if (!directory(base).exists) return []
  return readdirSync(base).filter(name => name.startsWith(prefix) && validId(name.slice(prefix.length))).sort()
    .map(name => history(base, name.slice(prefix.length)).latest)
}

export function readLabHandoff(root, id, version) {
  const snapshot = readProject(root, id, version)
  if (!snapshot.input.lab) throw new Error('请选择包含小试记录的项目版本')
  const report = compileLab(snapshot.input, snapshot.gaps, snapshot.engine)
  if (report.digest !== snapshot.labDigest) throw new Error('小试交接摘要不匹配')
  return { ...report, snapshot: { version: snapshot.version, hash: snapshot.hash } }
}

export function readPilotReview(root, id, version) {
  const { pilotReview, version: number, hash } = readProject(root, id, version)
  if (!pilotReview) throw new Error('请选择包含工程联审的中试请求版本')
  return { ...pilotReview, snapshot: { version: number, hash } }
}

export function projectView(root, id) {
  const { head, snapshots } = history(root, id, [], { collect: Infinity })
  if (!head) throw new RangeError('未知项目')
  return view(id, snapshots)
}

// One validated pass binds all four exports, including the exact lab version
// referenced by the later pilot. Newer records are checked but not exported.
export function projectReports(root, id, from, to) {
  checkRange(from, to)
  const { found, snapshots, advance } = history(root, id, [from, to], { collect: to })
  const end = found.get(to)
  const impact = pilotImpact(found.get(from), end)
  const pilot = { ...end.pilotReview, snapshot: { version: to, hash: end.hash } }
  return { project: view(id, snapshots), lab: advance.handoff(pilot.lab.version), pilot, impact }
}

// Check the independent dossier journals as well as the embedded copies.
// A detached project remains replayable but is not a complete store backup.
export function auditProjectStore(root, id) {
  const dossiers = new Map()
  let bytes = 0, largest = 0, labs = 0, pilots = 0, references = 0
  const { head, base } = history(root, id, [], {
    inspect(snapshot, size) {
      bytes += size
      largest = Math.max(largest, size)
      if (snapshot.input.lab) labs++
      if (snapshot.pilotReview) pilots++
      const ref = snapshot.input.request?.dossier
      if (!ref) return
      references++
      if (!dossiers.has(ref.id)) dossiers.set(ref.id, new Map())
      const revisions = dossiers.get(ref.id)
      if (revisions.has(ref.version) && revisions.get(ref.version) !== ref.hash) throw new Error()
      revisions.set(ref.version, ref.hash)
    }
  })
  if (!head) throw new RangeError('未知项目')
  let matched = 0, missing = 0
  for (const [key, refs] of dossiers) {
    const records = listRevisions(base, key)
    for (const [version, hash] of refs) {
      const record = records[version - 1]
      if (!record) missing++
      else if (record.hash === hash) matched++
      else throw new Error('项目引用与工程档案版本不一致')
    }
  }
  return { contract: 'tsi.project-store-audit/1', ...flags, projectId: id, hash: head.hash,
    status: missing ? 'DETACHED' : 'COMPLETE', snapshots: head.version, labs, pilots,
    projectBytes: bytes, largestSnapshotBytes: largest, recordLimitBytes: maxBytes,
    dossierReferences: references, distinctRevisions: matched + missing, matched, missing }
}

// A management snapshot (pause, archive, etc.) has no active request.
// Index each request independently without joining unlike activity scopes.
export function projectRequests(root, id) {
  const { snapshots } = projectView(root, id)
  const latest = snapshots.at(-1)
  const index = new Map()
  for (const s of snapshots) {
    if (!s.request) continue
    const { id: key } = s.request
    const versions = index.get(key)?.versions ?? []
    versions.push(s.version)
    index.set(key, { request: s.request, versions, hash: s.hash, dossierStatus: s.dossierStatus,
      activities: s.activities.map(a => a.id), failed: s.activities.filter(a => a.outcome === 'failed').map(a => a.id),
      gaps: s.gaps })
  }
  return { contract: 'tsi.project-requests/1', ...flags, projectId: id, project: latest.project,
    version: latest.version, hash: latest.hash, requests: [...index.values()] }
}

export function compareProjectSnapshots(root, id, from, to) {
  const { found } = history(root, id, [from, to])
  const before = found.get(from), after = found.get(to)
  const details = changes(before.input, after.input)
  const diff = {}
  const tables = ['activities', 'sources']
  if (before.input.lab || after.input.lab) tables.push('steps', 'batches', 'samples', 'measurements')
  for (const key of tables) {
    const index = input => new Map((input[key] ?? input.lab?.[key] ?? []).map(row => [row.id, row]))
    const left = index(before.input)
    const right = index(after.input)
    diff[key] = {
      added: [...right.keys()].filter(k => !left.has(k)),
      removed: [...left.keys()].filter(k => !right.has(k)),
      changed: [...left.keys()].filter(k => right.has(k) && !equal(left.get(k), right.get(k)))
    }
  }
  const ref = s => ({ version: s.version, hash: s.hash, project: s.input.project, request: s.input.request,
    dossierStatus: s.revision?.status ?? null, gaps: s.gaps,
    ...(s.input.lab ? { target: s.input.lab.target, labDigest: s.labDigest } : {}),
    ...(s.pilotReview ? { pilot: { digest: s.pilotReview.digest, status: s.pilotReview.status,
      domains: s.pilotReview.domains, lab: s.input.pilot.lab } } : {}) })
  return { contract: 'tsi.project-diff/1', ...flags, projectId: id, before: ref(before), after: ref(after),
    changes: details, ...diff }
}

export function comparePilotReviews(root, id, from, to) {
  const { left, right } = projectRange(root, id, from, to)
  return pilotImpact(left, right)
}
