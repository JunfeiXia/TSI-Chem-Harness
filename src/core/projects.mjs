// SPDX-License-Identifier: Apache-2.0
import { readdirSync, realpathSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { isDeepStrictEqual as equal } from 'node:util'
import pkg from '../../package.json' with { type: 'json' }
import { journal, readRevision, verifyRevision } from './revisions.mjs'
import { fingerprint } from './transfer.mjs'
import { normalizeProject, projectGaps, projectPolicy } from './project-model.mjs'
import { compileLab } from './lab-review.mjs'
import { compilePilot } from './pilot-review.mjs'

const flags = { synthetic: true, authorized: false, humanEvaluation: null, simulatedReview: null }
const prefix = 'project-'
const { directory, readFile, filename, encode, validId, validHash } = journal

// Journals reject any unexpected file, including an otherwise valid export.
// Check the physical destination even when the caller uses a directory alias.
export function checkProjectDestination(path) {
  const reserved = /^(project|dossier|changes)-[A-Z]{1,4}[0-9]{1,8}$/i
  const target = resolve(path)
  if (reserved.test(basename(target)) || reserved.test(basename(realpathSync.native(dirname(target))))) {
    throw new Error('项目库或导出文件不能写入版本链目录')
  }
}

function labLedger() {
  const graphs = new Map()
  const records = new Map()
  const requests = new Map()
  return (request, lab) => {
    const graphKey = request.route + '/' + request.routeVersion
    const graph = fingerprint(lab.steps)
    if (graphs.has(graphKey) && graphs.get(graphKey) !== graph) throw new Error('路线已变更，请更新路线版本')
    graphs.set(graphKey, graph)
    const keys = new Set()
    for (const table of ['batches', 'samples', 'measurements']) {
      for (const row of lab[table]) {
        const key = table + '/' + row.id
        const value = fingerprint([request.id, row])
        if (records.has(key) && records.get(key) !== value) throw new Error('批次、样品或测量记录不可改写或跨请求复用')
        records.set(key, value)
        keys.add(key)
      }
    }
    const prior = requests.get(request.id)
    if (prior && !prior.isSubsetOf(keys)) throw new Error('不可移除既有小试记录')
    requests.set(request.id, keys)
  }
}

// Keep a request's scope and accumulated facts even when a different request
// intervenes. A withdrawal is one-way across all requests in this project.
function ledger() {
  const requests = new Map()
  const activities = new Map()
  const sources = new Map()
  const advanceLab = labLedger()
  const labVersions = new Map()
  const latest = new Map()
  let latestDay
  function check({ project, request, activities: rows, sources: records, lab, pilot }, previous) {
    if (!previous && project.state !== 'active') throw new Error('新项目必须处于活动状态')
    if (previous) {
      const p = previous.project
      if (p.state === 'archived') throw new Error('已归档项目不可变更')
      if (['id', 'owner', 'product'].some(k => p[k] !== project[k])) throw new Error('项目身份不可变更')
      if (p.state === 'paused' && request) throw new Error('请先恢复项目再提交请求')
    }
    if (!request) return
    const { asOf, ...scope } = request
    if (latestDay && latestDay > asOf) throw new Error('项目判定日不能倒退')
    latestDay = asOf
    const prior = requests.get(scope.id)
    if (prior && (!equal(prior.scope, scope) || !equal(prior.target, lab?.target) || !equal(prior.pilot, pilot))) {
      throw new Error('范围或比较目标变化须新建请求')
    }
    if (lab) advanceLab(request, lab)
    const versions = new Map()
    for (const { withdrawnOn, ...record } of records) {
      const key = record.id + '/' + record.version
      const old = sources.get(key)
      const digest = fingerprint(record)
      if (old && (old.digest !== digest || (old.withdrawnOn !== null && old.withdrawnOn !== withdrawnOn))) {
        throw new Error('来源原件或撤回记录不可改写')
      }
      sources.set(key, { digest, withdrawnOn })
      versions.set(record.id, record.version)
    }
    const ids = new Set()
    for (const row of rows) {
      const digest = fingerprint([scope.id, row, row.sources.map(id => versions.get(id))])
      if (activities.has(row.id) && activities.get(row.id) !== digest) throw new Error('活动或其来源版本不可改写')
      activities.set(row.id, digest)
      ids.add(row.id)
    }
    if (prior && !prior.ids.isSubsetOf(ids)) throw new Error('同一请求不可移除旧活动')
    requests.set(scope.id, { scope, ids, target: lab?.target, pilot })
  }
  return {
    check,
    remember(snapshot, report) {
      labVersions.set(snapshot.version, { hash: snapshot.hash, report })
      latest.set(report.request.id, snapshot.version)
    },
    assess(input, revision, gaps, engine) {
      const version = input.pilot.lab.version
      const lab = labVersions.get(version)
      return compilePilot(input, revision, lab, gaps, engine, sources, latest.get(lab?.report.request.id) === version)
    }
  }
}

function changes(before, after) {
  if (!before) return []
  const result = []
  for (const key of ['project', 'request', 'sources', 'activities', 'lab', 'pilot']) {
    if (equal(before[key], after[key])) continue
    if (before[key] && after[key] && !Array.isArray(after[key])) {
      for (const field of Object.keys(after[key])) {
        if (!equal(before[key][field], after[key][field])) result.push(key + '.' + field)
      }
    } else result.push(key)
  }
  return result
}

function build(input, revision, head, recordedAt, engine, advance) {
  const gaps = projectGaps(input, revision)
  const policy = projectPolicy(input)
  const digest = fingerprint({ policy, engine, input })
  if (digest === head?.digest) return head
  advance.check(input, head?.input)
  const body = { contract: 'tsi.project-snapshot/1', ...flags, projectId: input.project.id,
    version: (head?.version ?? 0) + 1, parent: head?.hash ?? null, digest, recordedAt, engine,
    policy, input, revision, gaps }
  const lab = input.lab && compileLab(input, gaps, engine)
  if (lab) body.labDigest = lab.digest
  if (input.pilot) body.pilotReview = advance.assess(input, revision, gaps, engine)
  const snapshot = { ...body, hash: fingerprint(body) }
  if (lab) advance.remember(snapshot, lab)
  return snapshot
}

function summary(snapshot, previous) {
  const { input, revision, contract, labDigest, pilotReview, ...meta } = snapshot
  const { project, request, activities } = input
  const sources = input.sources.map(({ content, ...s }) => ({ ...s, digest: fingerprint(content) }))
  return { contract: 'tsi.project-summary/1', ...meta, project, request, activities, sources,
    dossierStatus: revision?.status ?? null, changes: changes(previous?.input, input) }
}

function replay(raw, id, head, advance) {
  const { input: value, revision, engine, recordedAt } = JSON.parse(raw)
  const input = normalizeProject(value)
  if (input.project.id !== id || !engine || typeof engine !== 'string' ||
      new Date(recordedAt).toISOString() !== recordedAt) throw new Error()
  const ref = input.request?.dossier
  if (ref) verifyRevision(revision, ref.id, ref.version)
  const snapshot = build(input, revision, head, recordedAt, engine, advance)
  if (snapshot === head || encode(snapshot) !== raw) throw new Error()
  return snapshot
}

// A bundle replays exactly the same transitions as the local journal, without
// opening any path from the supplied document or writing records to disk.
export function replayProjectPrefix(id, entries) {
  const advance = ledger()
  let head = null
  return entries.map(entry => {
    head = replay(encode(entry), id, head, advance)
    return head
  })
}

function history(root, id, wanted = [], collect = false, retain = 0) {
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
          if (retainedBytes > 32 * 1024 * 1024) throw new RangeError('交接包超出大小限制')
          records.push(snapshot)
        }
        if (collect || i === files.length - 1) latest = summary(snapshot, head)
        if (collect) snapshots.push(latest)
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

export function projectRange(root, id, from, to, retain = false) {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || from >= to) {
    throw new RangeError('请按先后顺序选择两个不同版本')
  }
  const { found, records } = history(root, id, [from, to], false, retain ? to : 0)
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

function view(projectId, snapshots) {
  return { contract: 'tsi.project-view/1', ...flags, projectId, snapshots }
}

export function projectView(root, id) {
  const { head, snapshots } = history(root, id, [], true)
  if (!head) throw new RangeError('未知项目')
  return view(id, snapshots)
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

// Walk the same model and transitions with fixed public timestamps. This
// internal helper never accepts a filesystem location or publishes data.
export function exampleTimeline(entries) {
  const advance = ledger()
  const snapshots = []
  const records = []
  let head = null
  for (const { input, revision, recordedAt } of entries) {
    const next = build(normalizeProject(input), revision, head, recordedAt, pkg.version, advance)
    snapshots.push(summary(next, head))
    records.push(next)
    head = next
  }
  return { records, view: view(head.projectId, snapshots) }
}
