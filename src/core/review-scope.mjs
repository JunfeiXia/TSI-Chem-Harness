// SPDX-License-Identifier: Apache-2.0
import { isDeepStrictEqual } from 'node:util'
import { reviewDossier } from '../intake.mjs'
import schema from '../providers/intake.json' with { type: 'json' }
import { fingerprint } from './transfer.mjs'

export const reviewRoles = Object.freeze(['research', 'process', 'equipment', 'quality', 'ehs', 'procurement'])

// An allocated lot may mention sibling steps, and a handoff its next receiver.
// Only their attestation participates in those checks, not their other feeds,
// equipment choices or output. Never walk from one input into a sibling input.
function evidence(role, inside, table, row) {
  if (table === 'steps' && !inside) return { ref: row.ref, state: row.state, reviewer: row.reviewer }
  if (!['sources', 'steps', 'uses'].includes(table)) return row
  if (role === 'research' || role === 'quality') {
    const { asset, min, max, volumeUnit, ...material } = row
    return material
  }
  const { analyte, method, low, high, ...physical } = row
  return physical
}

function scope(role, step, chain, records, selected) {
  const id = role + '.' + (step ?? 'all')
  const items = selected.toSorted((a, b) => (a.id > b.id) - (a.id < b.id))
  const refs = [...new Set(items.flatMap(f => f.refs))].sort()
  const checks = items.map(f => f.id)
  const unresolved = items.filter(f => f.status !== 'PASS').map(f => f.id)
  const basis = refs.map(ref => {
    const [table, row] = records.get(ref)
    return [table, evidence(role, chain.has(ref), table, row)]
  })
  const digest = fingerprint(['tsi.review-scope/1', id, basis, items])
  return { id, role, step, refs, checks, unresolved, digest }
}

export function reviewScopes(report) {
  // A removed finding or an edited PASS must never reduce a task's obligations.
  const replay = reviewDossier({ contract: schema.contract, tables: report?.tables })
  if (!isDeepStrictEqual(report, replay)) throw new TypeError('Expected a reproducible dossier report')
  const { tables, findings } = replay
  const records = new Map(Object.entries(tables).flatMap(([table, rows]) =>
    rows.map(row => [row.ref, [table, row]])))
  const tasks = new Map(reviewRoles.map(role => [role, []]))
  const assign = (role, step, chain, selected) =>
    tasks.get(role).push(scope(role, step, chain, records, selected))

  // Each output inherits its producers and their inputs. The checked intake
  // orders steps topologically, even for split lots and multi-stage merges.
  const ancestry = new Map(tables.sources.map(s => [s.lot, new Set([s.ref])]))
  const byStep = Map.groupBy(tables.uses, u => u.step)
  for (const { ref, lot } of tables.steps) {
    const chain = new Set([ref])
    for (const use of byStep.get(ref)) {
      chain.add(use.ref)
      for (const origin of ancestry.get(use.lot)) chain.add(origin)
    }
    ancestry.set(lot, chain)
    const balance = new Set()
    const supply = new Set()
    const impurity = new Set()
    for (const key of chain) {
      const [table, row] = records.get(key)
      if (table === 'uses') {
        impurity.add('impurity.' + key)
        continue
      }
      balance.add('balance.allocation.' + row.lot)
      if (table === 'steps') balance.add('balance.step.' + key)
      else {
        supply.add('supply.source.' + key)
        supply.add('supply.qualification.' + key)
      }
    }
    // Producers also review the actual receiving limits on their own output.
    for (const use of tables.uses) if (use.lot === lot) impurity.add('impurity.' + use.ref)
    assign('research', ref, chain, findings.filter(f => impurity.has(f.id)))
    assign('process', ref, chain, findings.filter(f => balance.has(f.id)))
    assign('equipment', ref, chain, findings.filter(f => f.domain === 'equipment' && f.step === ref))
    assign('quality', ref, chain, findings.filter(f => impurity.has(f.id) || supply.has(f.id)))
  }
  assign('ehs', null, records, findings.filter(f => ['balance', 'equipment', 'compliance'].includes(f.domain)))
  // Raw stock with no recipient still needs an owner for the open allocation.
  const raw = new Set(tables.sources.map(s => 'balance.allocation.' + s.lot))
  assign('procurement', null, new Set(), findings.filter(f => f.domain === 'supply' || raw.has(f.id)))
  const result = [...tasks.values()].flat()
  const owned = new Set(result.flatMap(t => t.checks))
  if (findings.some(f => !owned.has(f.id))) throw new Error('Unassigned dossier finding')
  return result
}
