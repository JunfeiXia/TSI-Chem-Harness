// SPDX-License-Identifier: Apache-2.0
import { createHash, createHmac } from 'node:crypto'
import { isDeepStrictEqual as same } from 'node:util'
import { fields, validHash, validId } from './core/project-fields.mjs'
import { day } from './core/review.mjs'
import { appendInspectionAudit, verifyInspectionAudit } from './inspection-audit.mjs'

export { verifyInspectionAudit }
const version = n => Number.isSafeInteger(n) && n > 0
const sha = data => createHash('sha256').update(JSON.stringify(data)).digest('hex')
const utc = v => typeof v === 'string' && v.length === 24 && Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString() === v
const scopeKeys = 'tenant projectId projectHash site line step asset ref start end'

function normalizedScope(value) {
  const s = fields(value, scopeKeys)
  if (![s.tenant, s.projectId, s.site, s.line, s.step, s.asset, s.ref].every(validId) ||
      !validHash(s.projectHash) || !day(s.start) || !day(s.end) || s.start > s.end) {
    throw new TypeError('设备证明范围无效')
  }
  return Object.freeze(s)
}

// Host-side helper for snapshots already replayed by readProject. The snapshot
// digest binds the request and the specific dossier. It never grants access.
export function inspectionScope(snapshot, ref) {
  const { hash, ...body } = snapshot
  const { project, request } = body.input
  const tables = body.revision?.report.tables
  const matches = tables?.inspections.filter(r => r.ref === ref)
  const row = matches?.[0]
  if (body.contract !== 'tsi.project-snapshot/1' || body.synthetic !== true || body.authorized !== false ||
      project.state !== 'active' || body.projectId !== project.id || !body.pilotReview ||
      request?.stage !== 'pilot' || !validHash(hash) || sha(body) !== hash || matches?.length !== 1 ||
      body.revision.hash !== request.dossier.hash || row.site !== request.site || row.line !== request.line ||
      !tables.steps.some(step => step.ref === row.step && step.asset === row.asset)) {
    throw new TypeError('请使用已回放且范围一致的中试快照和设备证明引用')
  }
  return normalizedScope({ tenant: project.owner, projectId: project.id, projectHash: hash,
    site: row.site, line: row.line, step: row.step, asset: row.asset, ref, start: request.start, end: request.end })
}

function certificate(value) {
  const c = fields(value, 'contract synthetic scope version state from until')
  c.scope = normalizedScope(c.scope)
  if (c.contract !== 'tsi.inspection/1' || c.synthetic !== true || !version(c.version) ||
      !['verified', 'withdrawn', 'rejected'].includes(c.state) ||
      !day(c.from) || !day(c.until) || c.from > c.until) throw new TypeError('设备证明字段无效')
  return c
}

export function inspectionDigest(value) {
  return sha(certificate(value))
}

function grant(value, subject, scope) {
  try {
    const g = fields(value, 'subject scope policy state from until version digest')
    g.scope = normalizedScope(g.scope)
    if (g.subject === subject && same(g.scope, scope) && version(g.policy) &&
        ['active', 'revoked'].includes(g.state) && utc(g.from) && utc(g.until) && g.from < g.until &&
        version(g.version) && validHash(g.digest)) return g
  } catch { /* An invalid authorization never identifies an accessible record. */ }
  return null
}

// The timeout bounds the wait even for a provider that ignores the signal.
// Late resolutions are discarded. Remote providers must honour cancellation.
async function call(provider, args, timeout) {
  const controller = new AbortController()
  const end = performance.now() + timeout
  let timer
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => { reject(new Error()); controller.abort() }, timeout)
  })
  try {
    const value = await Promise.race([provider(...args, controller.signal), limit])
    if (performance.now() >= end) {
      controller.abort()
      throw new Error()
    }
    return { value }
  } catch { return null }
  finally { clearTimeout(timer) }
}

function assess(value, scope, g) {
  if (!value) return { status: 'OFFLINE' }
  let record
  try { record = certificate(value.value) }
  catch { return { status: 'CONFLICT' } }
  if (!same(record.scope, scope) || record.version !== g.version || sha(record) !== g.digest) {
    return { status: 'CONFLICT' }
  }
  if (record.state === 'withdrawn') return { status: 'WITHDRAWN' }
  if (record.state === 'rejected') return { status: 'REJECTED' }
  if (record.from > scope.start || record.until < scope.end) return { status: 'OUT_OF_WINDOW' }
  return { status: 'MATCHED', evidence: Object.freeze({ ref: scope.ref, version: g.version,
    digest: g.digest, from: record.from, until: record.until }) }
}

// An authorized read may confirm one reference. It cannot close a P5 gap,
// alter any project version, or authorize equipment operation.
function result(status, evidence = null, audit = null) {
  return Object.freeze({ contract: 'tsi.inspection-check/1', synthetic: true, authorized: false,
    humanEvaluation: null, simulatedReview: null, status, evidence, audit,
    action: status === 'MATCHED' ? 'COMPARE_WITH_DOSSIER' : 'KEEP_PENDING' })
}

// Reuse the audit history as a floor for policy and record versions. A deny
// or timeout cannot erase a prior revocation. A new grant requires a new policy.
function check(g, at, events, tag) {
  if (!g) return 'DENIED'
  if (g.state === 'revoked') return 'REVOKED'
  if (at < g.from || at >= g.until) return 'DENIED'
  for (const { event: e } of events) {
    if (e.scope !== tag.scope || e.subject !== tag.subject) continue
    if (e.status === 'REVOKED' && g.policy <= e.policy) return 'REVOKED'
    if (at < e.at) return 'UNAVAILABLE'
    if (e.grant && (g.policy < e.policy || (g.policy === e.policy && tag.grant !== e.grant))) return 'CONFLICT'
  }
  for (const { event: e } of events) {
    if (e.scope !== tag.scope) continue
    // Record versions belong to the specific project and equipment, whereas
    // grants belong to one subject. Only a verified source advances a record.
    if (e.binding && (g.version < e.revision ||
        (g.version === e.revision && e.binding !== tag.binding))) return 'CONFLICT'
  }
  return null
}

export function createInspectionReader({ subject, auditRoot, auditKey, clock = () => new Date(),
  resolveGrant, readHead, timeoutMs = 3000, expectedHead } = {}) {
  if (!validId(subject) || typeof auditRoot !== 'string' || !auditRoot.trim() ||
      !Buffer.isBuffer(auditKey) || auditKey.length < 32 ||
      ![clock, resolveGrant, readHead].every(f => typeof f === 'function') ||
      !version(timeoutMs) || timeoutMs > 60000 ||
      !(expectedHead == null || validHash(expectedHead))) throw new TypeError('设备只读适配器配置无效')
  const key = Buffer.from(auditKey)
  const mac = (kind, value) => createHmac('sha256', key).update(JSON.stringify([kind, value])).digest('hex')
  const actor = mac('subject', subject)
  const keyId = mac('audit', 'tsi.inspection-event/1')
  let firstRead = true
  let checkpoint = expectedHead
  function history() {
    const log = verifyInspectionAudit(auditRoot, firstRead ? expectedHead : undefined)
    if (log.version && log.events[0].event.keyId !== keyId) throw new Error('审计密钥不匹配')
    firstRead = false
    if (checkpoint !== undefined && checkpoint !== log.hash &&
        !(checkpoint && log.events.some(e => e.hash === checkpoint))) throw new Error('审计链不连续')
    checkpoint = log.hash
    return log
  }
  function tags(scope, g) {
    return { keyId, subject: actor, scope: mac('scope', scope), policy: g?.policy ?? null,
      grant: g ? mac('grant', g) : null, revision: g?.version ?? null, binding: g ? mac('record', g.digest) : null }
  }
  return async function read(scopeInput) {
    let scope = null
    try { scope = normalizedScope(scopeInput) } catch { /* audit invalid queries without serializing them */ }
    try {
      let log = history()
      const now = () => Date.prototype.toISOString.call(clock())
      let observed = null
      function finish(status, g, at, evidence, pin = false) {
        const event = { ...tags(scope, g), at, status }
        // Never advance the policy from an invalid attempt. A validated
        // withdrawal still matters if access was lost during the lookup.
        if (!pin) event.grant = null
        event.binding = observed ? mac('record', observed.digest) : null
        event.revision = observed?.version ?? null
        const { version, hash } = appendInspectionAudit(auditRoot, event, log.hash)
        checkpoint = hash
        return result(status, evidence, Object.freeze({ version, hash }))
      }
      if (!scope) return finish('INVALID', null, now())
      const resolve = () => call(resolveGrant, [subject, scope], timeoutMs)
      const start = await resolve()
      const before = start && grant(start.value, subject, scope)
      log = history()
      const first = now()
      const blocked = !start ? 'UNAVAILABLE' : check(before, first, log.events, tags(scope, before))
      if (blocked) return finish(blocked, before, first, null, !!before && first >= before.until)

      const source = await call(readHead, [scope], timeoutMs)
      const decision = assess(source, scope, before)
      if (!['OFFLINE', 'CONFLICT'].includes(decision.status)) observed = before
      const end = await resolve()
      const after = end && grant(end.value, subject, scope)
      log = history()
      const last = now()
      const stop = !end || last < first ? 'UNAVAILABLE' : check(after, last, log.events, tags(scope, after))
      if (stop) return finish(stop, after, last, null, !!after && last >= after.until)
      if (!same(before, after)) return finish('CONFLICT', after, last, null, after.policy > before.policy)
      return finish(decision.status, after, last, decision.evidence, true)
    } catch {
      return result('AUDIT_FAILED')
    }
  }
}
