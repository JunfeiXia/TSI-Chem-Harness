// SPDX-License-Identifier: Apache-2.0
import { day, token } from './review.mjs'

// Fictional document policy, independent of the documents supplied by a caller.
export const compliancePolicy = 'synthetic-pilot/1'
export const obligations = Object.freeze([
  ['operator', '法规专员', '核对主体、活动、物料清单及规模', 'inventory scale'],
  ['installation', '工程负责人', '复核建设范围和装置用途', 'process configuration scale'],
  ['risk', '工艺安全负责人', '复核风险报告对应的实装、工艺及工况', 'process inventory configuration path envelope scale'],
  ['discharge', '环保负责人', '核对排放去向、路径及负荷范围', 'process path outlet envelope scale'],
  ['offsiteWaste', '废物管理专员', '核查外送处置的适用依据和去向', 'inventory path outlet scale']
].map(([id, owner, action, extra]) => Object.freeze({
  id, owner, action, fields: Object.freeze(('operator jurisdiction site activity ' + extra).split(' '))
})))
const dimensions = new Set([...obligations.flatMap(spec => spec.fields), 'schedule'])

function scopeMatches(record, spec, target) {
  const { scope } = record
  return spec.fields.every(k => token(target[k]) && scope?.[k] === target[k]) &&
    Object.entries(scope).every(([k, v]) => dimensions.has(k) && token(v) && v === target[k])
}

function invalid(record, target, reviewer) {
  if (!token(record.ref) || record.reviewer !== reviewer) return 'unverified_origin'
  if (record.policy !== compliancePolicy) return 'policy_mismatch'
  if (record.withdrawn !== false) return 'withdrawal_unresolved'
  if (!day(record.from) || !day(record.until) || record.from > record.until) return 'invalid_dates'
  if (record.until < target.start || record.from > target.end) return 'outside_window'
}

function assess(spec, target, applicability, evidence) {
  const { id, owner, action } = spec
  const candidates = applicability.filter(r => r.item === id)
  const documents = evidence.filter(r => r.item === id)
  const decisions = candidates.filter(r => scopeMatches(r, spec, target))
  const records = documents.filter(r => scopeMatches(r, spec, target))
  const covers = r => r.from <= target.start && r.until >= target.end
  const decision = decisions[0]
  const decided = decisions.length === 1 && !invalid(decision, target, 'demo/regulatory') &&
    covers(decision) && token(decision.basis)
  const applies = decided && decision.state === 'applies'
  // Only this optional item has a scoped, independently reviewed exception in the demo.
  const excluded = decided && id === 'offsiteWaste' && decision.state === 'not_applicable'
  const refs = [...candidates, ...documents].map(r => r.ref).filter(token)
  const result = (status, reason) => ({
    id, owner, status, reason, refs, action,
    applicability: applies ? 'APPLIES' : excluded ? 'NOT_APPLICABLE' : 'UNKNOWN',
    basis: applies || excluded ? decision.basis : null
  })

  // An overlapping, current rejection remains visible even with a competing
  // positive record or an unresolved claim that the obligation does not apply.
  const reviewer = 'demo/' + id
  if (records.some(r => r.kind === 'conclusion' && r.state === 'rejected' &&
      !invalid(r, target, reviewer))) return result('BLOCK', 'explicit_rejection')
  if (!decisions.length && candidates.length) return result('UNKNOWN', 'scope_changed')
  if (excluded) return records.length ? result('UNKNOWN', 'applicability_conflict')
    : result('PASS', 'documented_exclusion')
  if (!applies) return result('UNKNOWN', 'applicability_unconfirmed')
  if (!records.length) return result('UNKNOWN', documents.length ? 'scope_changed' : 'missing_evidence')
  if (records.length > 1) return result('UNKNOWN', 'ambiguous_evidence')
  const [record] = records
  const reason = invalid(record, target, reviewer)
  if (reason) return result('UNKNOWN', reason)
  if (record.kind === 'receipt') return result('UNKNOWN', 'receipt_only')
  if (record.kind !== 'conclusion' || record.state !== 'verified') return result('UNKNOWN', 'unverified')
  if (!covers(record)) return result('CONDITIONAL', 'incomplete_window')
  return result('PASS', 'evidence_covers_scope')
}

export function assessCompliance({ target, compliance }) {
  if (target?.activity !== 'pilot' || !day(target.start) || !day(target.end) || target.start > target.end) {
    throw new TypeError('Expected a pilot review window')
  }
  const { applicability = [], evidence = [] } = compliance ?? {}
  for (const rows of [applicability, evidence]) {
    if (!Array.isArray(rows) || rows.some(r => !obligations.some(spec => spec.id === r?.item))) {
      throw new TypeError('Unrecognized compliance item')
    }
  }
  return obligations.map(spec => assess(spec, target, applicability, evidence))
}
