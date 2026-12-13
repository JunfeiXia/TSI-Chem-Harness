// SPDX-License-Identifier: Apache-2.0
import { challengeCases } from './providers/challenge.mjs'
import { demoTeam } from './change.mjs'
import { reviewDossier } from './intake.mjs'
import { reviewRoles } from './core/review-scope.mjs'
import { beginChange, applyChange, viewChange } from './core/change-control.mjs'
import { fingerprint } from './core/transfer.mjs'

let catalog
const reviews = new Map()
function cases() {
  if (!catalog) {
    const rows = challengeCases()
    catalog = new Map(rows.map(row => [row.id, row]))
    if (catalog.size !== rows.length) throw new Error('Repeated exercise')
  }
  return catalog
}
export const challengeIds = () => [...cases().keys()]

// Replay a return to the approved baseline after an incomplete draft.
// Four distinct synthetic revision identities let us exercise the same
// opinion transfer used by the local journal, including version binding.
function replay({ id, title, group, split, before: baseline, after: proposal }) {
  const before = reviewDossier(baseline)
  const after = reviewDossier(proposal)
  if (before.status !== 'REVIEWABLE' || !before.synthetic || !after.synthetic ||
      before.digest === after.digest) throw new Error('Expected two different public fixtures')
  const draft = structuredClone(baseline)
  draft.tables.compliance = []
  const records = new Map()
  function version(report, parent = null) {
    const version = records.size + 1
    const hash = fingerprint(['batch-fixture/1', id, version, parent, report.digest])
    records.set(hash, { hash, version, parent, report, digest: report.digest,
      dossierId: report.dossierId, synthetic: true })
    return hash
  }
  const first = version(before)
  const incomplete = version(reviewDossier(draft), first)
  const reviewed = version(before, incomplete)
  const target = version(after, reviewed)
  const lookup = key => records.get(key)
  const reason = { supplier: 'SUPPLIER', equipment: 'EQUIPMENT', line: 'LINE', compound: 'PROCESS' }[group]
  const state = beginChange({ type: 'open', id, from: first, to: reviewed, reason,
    team: demoTeam, requestRef: 'REQ' + id.slice(1) }, lookup, fingerprint(['batch-script', id]))
  let note = 0
  for (const role of reviewRoles) {
    const items = state.tasks.filter(t => t.role === role).map(t => ({
      task: t.id, digest: t.digest, verdict: 'ACCEPT', reason: 'SUPPORTED', refs: t.refs, noteRef: 'OP' + ++note
    }))
    applyChange(state, { type: 'opinion', binding: state.binding, role, reviewer: demoTeam[role], items }, lookup)
  }
  applyChange(state, { type: 'advance', owner: demoTeam.owner, binding: state.binding,
    to: target, responseRef: 'FIX' + id.slice(1) }, lookup)
  const change = viewChange(state)
  return { id, title, group, split, before, after, change }
}

// No reference labels, voting script or private paths in a case review.
export function caseReview(id) {
  if (typeof id !== 'string' || !cases().has(id)) throw new RangeError('Unknown public exercise')
  if (!reviews.has(id)) reviews.set(id, replay(cases().get(id)))
  return structuredClone(reviews.get(id))
}
