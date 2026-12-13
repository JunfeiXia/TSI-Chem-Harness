// SPDX-License-Identifier: Apache-2.0
import { massTicks } from './handoff.mjs'
import { summarize } from './review.mjs'
import { fingerprint } from './transfer.mjs'
import { allocation, fit, handoff, reconcile, scoped, verified, veto } from './verification.mjs'

const key = data => fingerprint(data).slice(0, 24)
const mass = (amount, unit) => massTicks(amount, unit)?.toString() ?? null
const millilitres = (n, unit) => unit === 'L' ? n * 1000 : n
const byRef = (a, b) => (a.ref > b.ref) - (a.ref < b.ref)

// Each output carries its upstream scope forward. No record is re-signed
// here. In particular, an old capability cannot acquire the new scope.
export function lotScopes(tables) {
  const { dossierId, kind, site, line, process } = tables.scope[0]
  const base = ['tsi.lot-scope/1', dossierId, kind, site, line, process]
  const lots = new Map()
  const sources = tables.sources.toSorted(byRef).map(s => {
    const token = key([s.ref, s.supplier, s.lot, s.spec, mass(s.amount, s.unit)])
    lots.set(s.lot, token)
    return token
  })
  const uses = Map.groupBy(tables.uses, u => u.step)
  const steps = {}
  for (const s of tables.steps.toSorted((a, b) => a.seq - b.seq)) {
    const inputs = (uses.get(s.ref) ?? []).toSorted(byRef).map(u => {
      if (!lots.has(u.lot)) throw new TypeError('Missing or out-of-order lot')
      return [u.ref, u.lot, mass(u.amount, u.unit), lots.get(u.lot)]
    })
    const token = key([base, s.ref, s.seq, inputs, s.lot, mass(s.amount, s.unit), mass(s.residue, s.unit),
      s.asset, millilitres(s.min, s.volumeUnit), millilitres(s.max, s.volumeUnit)])
    steps[s.ref] = token
    lots.set(s.lot, token)
  }
  return { steps, line: key([base, sources, steps]) }
}

const attestation = row => ({ ...row, withdrawn: row.state === 'withdrawn' })
const interval = row => ({ unit: row.volumeUnit, bounds: [row.min, row.max] })
const assay = ({ analyte, method, low, high }) =>
  analyte && method && low != null && high != null
    ? { analyte, method, unit: '%', bounds: [low, high] } : null

function capability(step, records, scopeKey) {
  const matches = records.filter(r => r.asset === step.asset && r.scopeKey === scopeKey)
  if (matches.some(veto)) return { status: 'BLOCK', reason: 'explicit_rejection' }
  if (matches.length > 1) return { status: 'UNKNOWN', reason: 'ambiguous_records' }
  if (!matches.length && records.length) return { status: 'UNKNOWN', reason: 'scope_changed' }
  const [record] = matches
  return fit({ ...step, id: step.ref, demand: interval(step),
    capability: record && { ...record, ...interval(record) } }, { scopeKey }, ['scopeKey'])
}

// The intake boundary has already checked field types, unique references,
// unique lots, consumption edges and the topological sequence. Keep the
// evidence assessment separate so incomplete and conflicting records survive.
export function reviewLots(tables) {
  const scopes = lotScopes(tables)
  const [request] = tables.scope
  const findings = []
  const lots = new Map()
  function add(domain, id, step, result, refs) {
    findings.push({ id: domain + '.' + id, domain, step, ...result,
      refs: [...new Set([request.ref, ...refs])] })
  }
  function register(row, step, refs) {
    lots.set(row.lot, { step, refs, trusted: verified(row), uses: [],
      port: { ...row, assay: assay(row) } })
  }

  const supply = Map.groupBy(tables.supply.map(attestation), r => r.source)
  for (const source of tables.sources.toSorted(byRef).map(attestation)) {
    const rows = supply.get(source.ref) ?? []
    const result = veto(source) ? { status: 'BLOCK', reason: 'explicit_rejection' }
      : verified(source) ? { status: 'PASS', reason: 'source_verified' }
      : { status: 'UNKNOWN', reason: 'unverified_record' }
    add('supply', 'source.' + source.ref, null, result, [source.ref])
    add('supply', 'qualification.' + source.ref, null,
      scoped(rows, { ...request, ...source }, ['supplier', 'lot', 'spec']),
      [source.ref, ...rows.map(r => r.ref)])
    register(source, null, [source.ref])
  }

  const byStep = rows => Map.groupBy(rows.map(attestation), r => r.step)
  const inspections = byStep(tables.inspections)
  const equipment = byStep(tables.equipment)
  const uses = Map.groupBy(tables.uses.toSorted(byRef), r => r.step)
  const steps = tables.steps.toSorted((a, b) => a.seq - b.seq).map(attestation)
  for (const step of steps) {
    const id = step.ref
    const inputs = uses.get(id) ?? []
    const residue = { amount: step.residue, unit: step.unit }
    const lineage = new Set([id])
    add('balance', 'step.' + id, id, reconcile({ ...step, inputs, output: step, residue }),
      [id, ...inputs.map(r => r.ref)])
    for (const input of inputs) {
      const origin = lots.get(input.lot)
      origin.uses.push({ row: step, input })
      lineage.add(input.ref)
      for (const ref of origin.refs) lineage.add(ref)
      add('impurity', input.ref, id, handoff(origin, { ...input, accept: assay(input) }, step),
        [id, input.ref, origin.port.ref])
    }
    const caps = equipment.get(id) ?? []
    add('equipment', 'fit.' + id, id, capability(step, caps, scopes.steps[id]),
      [id, ...caps.map(r => r.ref), ...lineage])
    const checks = inspections.get(id) ?? []
    add('equipment', 'inspection.' + id, id,
      scoped(checks, { ...request, asset: step.asset }, ['site', 'line', 'asset']),
      [id, ...checks.map(r => r.ref)])
    register(step, id, [...lineage])
  }
  for (const [lot, entry] of lots) {
    if (entry.step === steps.at(-1).ref) continue
    add('balance', 'allocation.' + lot, entry.step, allocation(entry),
      [entry.port.ref, ...entry.uses.flatMap(({ row, input }) => [input.ref, row.ref])])
  }
  add('compliance', 'scope', null,
    scoped(tables.compliance.map(attestation), { ...request, scopeKey: scopes.line }, ['scopeKey']),
    [...tables.compliance, ...tables.sources, ...tables.steps, ...tables.uses].map(r => r.ref))
  const domains = Object.fromEntries(['balance', 'impurity', 'equipment', 'supply', 'compliance']
    .map(domain => [domain, summarize(findings.filter(f => f.domain === domain))]))
  return { status: summarize(findings), authorized: false, domains, findings }
}
