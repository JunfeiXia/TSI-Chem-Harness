// SPDX-License-Identifier: Apache-2.0
import { isDeepStrictEqual as equal } from 'node:util'
import { affectedSteps } from './revision-model.mjs'
import { fingerprint } from './transfer.mjs'
import { requireValue } from './project-fields.mjs'

const flags = { synthetic: true, authorized: false, humanEvaluation: null, simulatedReview: null }
const open = f => f && f.status !== 'PASS'
const tables = ['scope', 'sources', 'supply', 'steps', 'uses', 'equipment', 'inspections', 'compliance']
const union = (a, b) => [...new Set([...a, ...b])]
const index = (rows, key) => new Map(rows.map(row => [row[key], row]))

function describe(s) {
  const { request: r, status, domains, digest } = s.pilotReview
  return { version: s.version, hash: s.hash, requestId: r.id, site: r.site, line: r.line, status, domains,
    lab: s.input.pilot.lab, dossier: r.dossier, digest }
}

function differences(left, right) {
  const changes = []
  function compare(kind, ref, a, b) {
    if (equal(a, b)) return
    const fields = !a ? ['added'] : !b ? ['removed'] :
      union(Object.keys(a), Object.keys(b)).filter(k => !equal(a[k], b[k])).sort()
    changes.push({ kind, ref, fields })
  }
  function rows(kind, a, b, key = 'ref') {
    const x = index(a, key), y = index(b, key)
    for (const ref of union(x.keys(), y.keys()).sort()) compare(kind, ref, x.get(ref), y.get(ref))
  }
  const a = left.input.pilot, b = right.input.pilot
  compare('request', right.input.request.id, left.input.request, right.input.request)
  compare('lab', right.pilotReview.lab.requestId, a.lab, b.lab)
  rows('mapping', a.mapping, b.mapping, 'id')
  compare('quality', b.quality?.ref ?? a.quality?.ref, a.quality, b.quality)
  const header = plan => {
    if (!plan) return null
    const { tasks, reservations, ...rest } = plan
    return rest
  }
  compare('plan', b.plan?.ref ?? a.plan?.ref, header(a.plan), header(b.plan))
  rows('task', a.plan?.tasks ?? [], b.plan?.tasks ?? [], 'event')
  rows('reservation', a.plan?.reservations ?? [], b.plan?.reservations ?? [])
  rows('proof', a.compliance, b.compliance)
  for (const key of tables) rows(key, left.revision.report.tables[key], right.revision.report.tables[key])
  return changes
}

// Walk each material graph independently. Edges from two different revisions
// must never be spliced into a dependency path that existed in neither.
function propagation(left, right, changes, comparable) {
  const all = !comparable || changes.some(c => c.kind === 'request' && c.fields.includes('scale'))
  const extra = new Set(changes.filter(c => ['task', 'mapping'].includes(c.kind)).map(c => c.ref))
  // A downstream re-attestation alone is not a direct equipment edit.
  const rows = changes.filter(c => tables.includes(c.kind) &&
    !(c.kind === 'equipment' && c.fields.every(k => k === 'scopeKey'))).map(c => ({
    table: c.kind, ref: c.ref,
    fields: c.fields.map(key => ({ key }))
  }))
  return affectedSteps(left.revision.report, right.revision.report, rows, extra, all)
}

// Activity checks are numbered within one report. Match the underlying
// activity, source and reason instead of interpreting a row offset as an ID.
function identities(snapshot) {
  const byId = new Map()
  for (const f of snapshot.pilotReview.findings) {
    const gap = f.id.startsWith('handoff.activity.') && snapshot.gaps[Number(f.id.split('.').at(-1))]
    const key = gap ? ['handoff.activity', gap.activity, gap.source, gap.reason].join('.') : f.id
    requireValue(!byId.has(key), '重复联审检查编号')
    byId.set(key, f)
  }
  return byId
}

function disposition(a, b, context) {
  if (!b) return 'recheck'
  if (b.status !== 'PASS') {
    return b.status === 'BLOCK' || /withdrawn|rejected|scope_changed|superseded|window_gap|outside_or_missing_window/.test(b.reason) ||
      context.withdrawn.has(b.id) ? 'invalidated' : 'recheck'
  }
  if (!context.comparable || !equal(a, b)) return 'refreshed'
  if (b.id.includes('.dossier.')) {
    if (b.refs.some(ref => context.edited.has(ref))) return 'refreshed'
    if (b.step && context.affected.has(b.step)) return 'refreshed'
  } else if (b.domain === 'handoff') {
    if (context.labChanged || (b.step && context.affected.has(b.step))) return 'refreshed'
  } else if (b.domain === 'schedule') {
    if (context.planChanged) return 'refreshed'
  } else if (b.refs.some(ref => context.proof.has(ref))) return 'refreshed'
  return 'inherited'
}

function evidenceContext(left, right, changes, steps, comparable) {
  const { pilot } = right.input
  const edited = new Set(changes.filter(c => tables.includes(c.kind)).map(c => c.ref))
  const proof = new Set(changes.filter(c => ['quality', 'proof'].includes(c.kind)).map(c => c.ref))
  const withdrawn = new Set()
  const t = right.revision.report.tables
  const revoked = new Set(tables.flatMap(k => t[k].filter(r => r.state === 'withdrawn').map(r => r.ref)))
  for (const f of right.pilotReview.findings) {
    if (f.id.includes('.dossier.') && f.refs.some(ref => revoked.has(ref))) withdrawn.add(f.id)
  }
  return { comparable, affected: new Set(steps.affectedSteps), edited, proof, withdrawn,
    labChanged: left.input.pilot.lab.hash !== pilot.lab.hash,
    planChanged: !equal(left.input.pilot.plan, pilot.plan) }
}

export function pilotImpact(left, right) {
  requireValue(left?.pilotReview && right?.pilotReview && left.projectId === right.projectId &&
    left.version < right.version, '请选择同一项目中由早到晚的两个中试版本')
  const a = left.input.request, b = right.input.request
  const comparable = a.route === b.route && a.routeVersion === b.routeVersion &&
    a.process === b.process && a.processVersion === b.processVersion && a.spec === b.spec && a.dossier.id === b.dossier.id
  const changes = differences(left, right)
  const steps = propagation(left, right, changes, comparable)
  const context = evidenceContext(left, right, changes, steps, comparable)
  const gaps = { opened: 0, persistent: 0, resolved: 0, removed: 0, clear: 0 }
  const evidence = { inherited: 0, refreshed: 0, invalidated: 0, recheck: 0 }
  const checks = []
  const prior = identities(left), current = identities(right)
  function add(id, before, after) {
    const { domain, step } = after ?? before
    const gap = open(before) ? !after ? 'removed' : open(after) ? 'persistent' : 'resolved' :
      open(after) ? 'opened' : 'clear'
    const state = disposition(before, after, context)
    checks.push({ id, domain, step, before, after, gap, disposition: state })
    gaps[gap]++
    evidence[state]++
  }
  if (comparable) {
    for (const id of union(prior.keys(), current.keys())) add(id, prior.get(id) ?? null, current.get(id) ?? null)
  } else {
    // No implicit equivalence between identically numbered steps on other routes.
    for (const [id, f] of prior) add('before.' + id, f, null)
    for (const [id, f] of current) add('after.' + id, null, f)
  }
  const body = { contract: 'tsi.pilot-impact/1', policy: 'synthetic-pilot-impact/1', projectId: left.projectId,
    ...flags, comparable, before: describe(left), after: describe(right), changes, ...steps, checks, gaps, evidence }
  return { ...body, digest: fingerprint(body) }
}
