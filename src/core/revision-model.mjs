// SPDX-License-Identifier: Apache-2.0
import { isDeepStrictEqual } from 'node:util'
import pkg from '../../package.json' with { type: 'json' }
import schema from '../providers/intake.json' with { type: 'json' }
import { reviewDossier } from '../intake.mjs'
import { fingerprint } from './transfer.mjs'

const contract = 'tsi.revision/1'
export const maxBytes = 32 * 1024 * 1024
export const encode = value => JSON.stringify(value) + '\n'
export const validId = id => typeof id === 'string' && /^[A-Z]{1,4}[0-9]{1,8}$/.test(id)
export const validHash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)

export function compatible(a, b) {
  const left = a.tables.scope[0]
  const right = b.tables.scope[0]
  if (a.dossierId !== b.dossierId || a.synthetic !== b.synthetic || left.kind !== right.kind ||
      left.authorizationRef !== right.authorizationRef) throw new Error('Incompatible dossier identity or authorization')
}

// Check an embedded revision without requiring access to the original store.
// Its complete external chain is verified when the revision is selected.
export function verifyRevision(record, id, version) {
  const { hash, ...body } = record
  const { report, engine, recordedAt } = record
  const { digest, ...review } = report
  const scope = report.tables.scope[0]
  if (body.contract !== contract || body.version !== version ||
      (version === 1 ? body.parent !== null : !validHash(body.parent)) || fingerprint(body) !== hash ||
      typeof engine !== 'string' || !engine || new Date(recordedAt).toISOString() !== recordedAt ||
      body.dossierId !== id || report.dossierId !== id || scope.dossierId !== id ||
      body.synthetic !== report.synthetic || report.synthetic !== (scope.kind === 'synthetic') ||
      body.status !== report.status || body.authorized !== false || report.authorized !== false ||
      report.contract !== 'tsi.dossier/1' || digest !== body.digest || digest !== fingerprint(review)) {
    throw new Error('Invalid revision')
  }
  // Preserve historical verdicts rather than silently reassessing them under
  // a newer engine. Same-version reads also check the deterministic replay.
  if (engine === pkg.version && reviewDossier({ contract: schema.contract, tables: report.tables }).digest !== digest) {
    throw new Error('Replay mismatch')
  }
  return record
}

export function buildRevision(report, head, recordedAt) {
  return revisionRecord(report, (head?.version ?? 0) + 1, head?.hash ?? null, recordedAt, pkg.version)
}

export function revisionRecord(report, version, parent, recordedAt, engine) {
  const { dossierId, synthetic, status, digest } = report
  const body = { contract, version, parent, digest, dossierId, synthetic,
    authorized: false, engine, recordedAt, status, report }
  return { ...body, hash: fingerprint(body) }
}

function pairs(oldRows, newRows, primary) {
  const a = new Map(oldRows.map(r => [r[primary], r]))
  const b = new Map(newRows.map(r => [r[primary], r]))
  if (a.size !== oldRows.length || b.size !== newRows.length) throw new Error('Ambiguous revision identity')
  return [...new Set([...a.keys(), ...b.keys()])].sort().map(id =>
    [id, a.get(id) ?? null, b.get(id) ?? null, !a.has(id) ? 'added' : !b.has(id) ? 'removed' : 'changed'])
}

function tableChanges(left, right) {
  const changes = []
  for (const { key: table, columns, primary } of schema.sheets) {
    for (const [ref, a, b, kind] of pairs(left[table], right[table], primary)) {
      const fields = []
      for (const { key } of columns) {
        const before = a?.[key] ?? null
        const after = b?.[key] ?? null
        if (key !== primary && before !== after) fields.push({ key, before, after })
      }
      if (fields.length || kind !== 'changed') changes.push({ table, ref, kind, fields })
    }
  }
  return changes
}

const normalizedFinding = f => f && { ...f, refs: [...f.refs].sort() }
function findingChanges(left, right) {
  const findings = []
  for (const [id, before, after, kind] of pairs(left, right, 'id')) {
    if (!isDeepStrictEqual(normalizedFinding(before), normalizedFinding(after))) {
      findings.push({ id, kind, before, after })
    }
  }
  return findings
}

// Walk each topology separately. Combining edges before traversal would
// create paths that never existed in either of the two revisions.
export function affectedSteps(before, after, changes, extra = new Set(), all = false) {
  const left = before.tables
  const right = after.tables
  const scopeChanged = all || ['site', 'line', 'process', 'start', 'end'].some(k =>
    left.scope[0][k] !== right.scope[0][k])
  const changed = new Set(changes.map(c => c.ref))
  const revisedDraws = new Set(changes.filter(c => c.table === 'uses' &&
    c.fields.some(f => ['added', 'removed', 'lot', 'step', 'amount', 'unit'].includes(f.key))).map(c => c.ref))
  const direct = new Set()
  const affected = new Set()
  for (const report of [before, after]) {
    const { sources, supply, steps, uses, equipment, inspections } = report.tables
    const touched = new Set(changed)
    for (const item of supply) if (changed.has(item.ref)) touched.add(item.source)
    const lots = new Set(sources.filter(s => touched.has(s.ref)).map(s => s.lot))
    // A disputed allocation affects every co-recipient. The records do not
    // establish which recipient should be assigned the missing stock.
    const open = new Set(report.findings.filter(f => f.status !== 'PASS').map(f => f.id))
    for (const u of uses) {
      if (revisedDraws.has(u.ref) && open.has('balance.allocation.' + u.lot)) lots.add(u.lot)
    }
    const local = new Set(steps.filter(s => scopeChanged || extra.has(s.ref) || touched.has(s.ref)).map(s => s.ref))
    for (const row of [...uses, ...equipment, ...inspections]) {
      if (touched.has(row.ref) || lots.has(row.lot)) local.add(row.step)
    }
    for (const id of local) direct.add(id)
    for (const step of [...steps].sort((a, b) => a.seq - b.seq)) {
      if (local.has(step.ref) || uses.some(u => u.step === step.ref && lots.has(u.lot))) {
        affected.add(step.ref)
        lots.add(step.lot)
      }
    }
  }
  const order = [...new Set([...right.steps, ...left.steps].map(s => s.ref))]
  return {
    directSteps: order.filter(id => direct.has(id)),
    downstreamSteps: order.filter(id => affected.has(id) && !direct.has(id)),
    affectedSteps: order.filter(id => affected.has(id))
  }
}

function impact(before, after, changes, findings) {
  return {
    ...affectedSteps(before, after, changes),
    globalChanged: before.scopes.line !== after.scopes.line ||
      changes.some(c => ['scope', 'compliance'].includes(c.table)) ||
      findings.some(f => f.before?.step === null || f.after?.step === null)
  }
}

const overview = ({ digest, status, domains, scopes }) => ({ digest, status, domains, scopes })
export function diffDossiers(before, after) {
  compatible(before, after)
  const changes = tableChanges(before.tables, after.tables)
  const findings = findingChanges(before.findings, after.findings)
  return { contract: 'tsi.revision-diff/1', dossierId: after.dossierId, synthetic: after.synthetic,
    authorized: false, before: overview(before), after: overview(after), changes, findings,
    unresolved: after.findings.filter(f => f.status !== 'PASS'),
    ...impact(before, after, changes, findings) }
}
