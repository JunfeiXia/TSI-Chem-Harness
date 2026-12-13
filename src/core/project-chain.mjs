// SPDX-License-Identifier: Apache-2.0
import { isDeepStrictEqual as equal } from 'node:util'
import pkg from '../../package.json' with { type: 'json' }
import { encode, verifyRevision } from './revision-model.mjs'
import { fingerprint } from './transfer.mjs'
import { normalizeProject, projectGaps, projectPolicy } from './project-model.mjs'
import { compileLab } from './lab-review.mjs'
import { compilePilot } from './pilot-review.mjs'

export const flags = Object.freeze({ synthetic: true, authorized: false, humanEvaluation: null, simulatedReview: null })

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
export function ledger() {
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
    handoff(version) {
      const { hash, report } = labVersions.get(version)
      return { ...report, snapshot: { version, hash } }
    },
    assess(input, revision, gaps, engine) {
      const version = input.pilot.lab.version
      const lab = labVersions.get(version)
      return compilePilot(input, revision, lab, gaps, engine, sources, latest.get(lab?.report.request.id) === version)
    }
  }
}

export function changes(before, after) {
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

export function build(input, revision, head, recordedAt, engine, advance) {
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

export function summary(snapshot, previous) {
  const { input, revision, contract, labDigest, pilotReview, ...meta } = snapshot
  const { project, request, activities } = input
  const sources = input.sources.map(({ content, ...s }) => ({ ...s, digest: fingerprint(content) }))
  return { contract: 'tsi.project-summary/1', ...meta, project, request, activities, sources,
    dossierStatus: revision?.status ?? null, changes: changes(previous?.input, input) }
}

export function replay(raw, id, head, advance) {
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

export function view(projectId, snapshots) {
  return { contract: 'tsi.project-view/1', ...flags, projectId, snapshots }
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
