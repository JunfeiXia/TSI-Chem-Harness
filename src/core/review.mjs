// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import { compareHandoff } from './handoff.mjs'

export const contract = 'tsi.review/1'
export const policy = 'pilot-dossier/1'
export const checks = Object.freeze([
  ['use', 'design', 'regulatory', 'operator site activity inventory'],
  ['environment', 'design', 'environment', 'operator site process envelope'],
  ['discharge', 'design', 'environment', 'operator site outlet envelope'],
  ['fit', 'plan', 'engineering', 'site process configuration path envelope'],
  ['inspection', 'plan', 'maintenance', 'site configuration'],
  ['shared', 'plan', 'operations', 'site configuration path schedule envelope'],
  ['quality', 'results', 'quality', 'process batch method'],
  ['handoff', 'results', 'process', 'process batch method envelope']
].map(([id, stage, owner, fields]) =>
  Object.freeze({ id, stage, owner, fields: Object.freeze(fields.split(' ')) })))
const dimensions = new Set(checks.flatMap(s => s.fields))

export function day(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(s + 'T00:00:00Z')
  return Number.isFinite(+d) && d.toISOString().startsWith(s)
}
export const token = value => typeof value === 'string' && value.trim() === value &&
  !['', '?', 'unknown', 'n/a', 'null', 'undefined'].includes(value.toLowerCase())

function assess(bundle, spec) {
  const { request, records } = bundle
  const { id, stage, owner, fields } = spec
  const finding = (status, reason, refs = []) => ({ id, stage, owner, status, reason, refs })
  if (fields.some(k => !token(request[k]))) return finding('UNKNOWN', 'scope_missing')
  const candidates = records.filter(r => r?.item === id)
  const matches = candidates.filter(r => fields.every(k => r.scope?.[k] === request[k]) &&
    Object.entries(r.scope).every(([k, value]) =>
      dimensions.has(k) && token(value) && value === request[k]))
  if (!matches.length) return finding('UNKNOWN', candidates.length ? 'scope_changed' : 'missing_record')
  const refs = matches.map(r => r.ref).filter(token)
  // Do not let another record mask a current, attributable rejection.
  const hasVeto = matches.some(r => r.state === 'rejected' && token(r.ref) && token(r.reviewer) &&
    r.policy === policy && day(r.from) && day(r.until) && r.from <= r.until &&
    r.until >= request.start && r.from <= request.end)
  if (hasVeto) return finding('BLOCK', 'explicit_conflict', refs)
  if (matches.length !== 1) return finding('UNKNOWN', 'ambiguous_records', refs)
  const [record] = matches
  if (!token(record.ref) || !token(record.reviewer) || record.policy !== policy) {
    return finding('UNKNOWN', 'missing_provenance_or_wrong_policy', refs)
  }
  if (!day(record.from) || !day(record.until) || record.from > record.until) {
    return finding('UNKNOWN', 'invalid_record_date', refs)
  }
  if (record.until < request.start || request.end < record.from) {
    return finding('UNKNOWN', 'outside_window', refs)
  }
  if (record.state !== 'verified') return finding('UNKNOWN', 'unverified_record', refs)
  if (id === 'handoff') {
    for (const p of [record.output, record.required]) {
      for (const key of ['batch', 'method']) {
        if (p && Object.hasOwn(p, key) && !token(p[key])) return finding('UNKNOWN', 'missing_' + key, refs)
        if (p && Object.hasOwn(p, key) && p[key] !== request[key]) return finding('BLOCK', 'different_' + key, refs)
      }
    }
  }
  const port = id === 'handoff' && compareHandoff(record.output, record.required)
  if (port && port.status !== 'PASS') return finding(port.status, port.reason, refs)
  if (record.from > request.start || record.until < request.end) {
    return finding('CONDITIONAL', 'incomplete_window', refs)
  }
  if (port) return finding(port.status, port.reason, refs)
  return finding('PASS', 'record_covers_scope', refs)
}

export function summarize(items) {
  if (items.some(x => x.status === 'BLOCK')) return 'CONFLICT'
  if (!items.length || items.some(x => x.status !== 'PASS')) return 'NEEDS_REVIEW'
  return 'REVIEWABLE'
}

// The provider must supply the current evidence selection and scoped access.
// This illustrative policy only covers one synthetic pilot dossier.
export function review(bundle) {
  if (bundle?.contract !== contract || bundle?.policy !== policy || bundle.synthetic !== true ||
      bundle.request?.activity !== 'pilot' || !token(bundle.request?.id) || !Array.isArray(bundle.records)) {
    throw new TypeError('Expected a synthetic tsi.review/1 pilot dossier')
  }
  const { request } = bundle
  if (!day(request.start) || !day(request.end) || request.start > request.end) {
    throw new RangeError('Invalid review window')
  }
  if (bundle.records.some(r => !checks.some(s => s.id === r?.item))) {
    throw new TypeError('Unrecognized review item')
  }
  const findings = checks.map(spec => assess(bundle, spec))
  if (request.scopeConfirmed !== true) {
    findings.push({ id: 'applicability', stage: 'design', owner: 'regulatory',
      status: 'UNKNOWN', reason: 'scope_not_confirmed', refs: [] })
  }
  const stages = Object.fromEntries(['design', 'plan', 'results'].map(stage =>
    [stage, summarize(findings.filter(f => f.stage === stage))]))
  return {
    contract, policy, requestId: request.id, synthetic: true, authorized: false,
    digest: createHash('sha256').update(JSON.stringify(bundle)).digest('hex'),
    status: summarize(findings), stages, findings
  }
}
