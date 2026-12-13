// SPDX-License-Identifier: Apache-2.0
import example from './providers/dossier-example.json' with { type: 'json' }
import { reviewDossier } from './intake.mjs'
import { diffDossiers } from './core/revision-model.mjs'

export const revisionIds = Object.freeze(['R1', 'R2', 'R3', 'R4', 'R5'])

// Synthetic fixtures only. Real ingestion never fills or refreshes a scope
// attestation. The scope keys below represent newly reviewed demo records.
export function demoInput(id) {
  if (!revisionIds.includes(id)) throw new RangeError('Unknown demo revision')
  const input = structuredClone(example)
  if (id === 'R1') return input
  const t = input.tables
  const change = { supplier: 'V3', lot: 'B7', spec: 'Q3' }
  Object.assign(t.sources[1], change)
  t.uses.find(u => u.lot === 'B2').lot = change.lot
  if (id === 'R2') return input
  const { scopes } = reviewDossier(input)
  const renewed = { reviewer: 'U2' }
  t.supply.push({ ...t.supply[1], ref: 'Z4', ...change, ...renewed })
  for (const cap of t.equipment.slice(1)) {
    t.equipment.push({ ...cap, ref: 'W' + cap.step.slice(1), scopeKey: scopes.steps[cap.step], ...renewed })
  }
  t.compliance.push({ ...t.compliance[0], ref: 'J2', scopeKey: scopes.line, ...renewed })
  if (id === 'R3') return input
  // The additional use is balanced locally but overdraws the shared B1 lot.
  t.uses[0].amount = '61'
  t.steps[0].residue = '6'
  if (id === 'R5') t.scope[0].line = 'L2'
  return input
}

export function compareDemoRevisions(from, to) {
  if (from === to) throw new RangeError('Choose different demo revisions')
  return diffDossiers(reviewDossier(demoInput(from)), reviewDossier(demoInput(to)))
}
