// SPDX-License-Identifier: Apache-2.0
import { trialCases } from './providers/trial.mjs'
import { reviewDossier } from './intake.mjs'
import { demoTeam } from './change.mjs'
import { beginChange, viewChange } from './core/change-control.mjs'
import { fingerprint } from './core/transfer.mjs'

let catalog
const reviews = new Map()
function fixtures() {
  if (!catalog) {
    const rows = trialCases()
    const map = new Map(rows.map(row => [row.id, row]))
    if (map.size !== 54 || rows.length !== map.size) throw new Error('Invalid trial suite')
    catalog = map
  }
  return catalog
}
export const trialIds = () => [...fixtures().keys()].sort()

// Both arms start from an untouched opening, with no inherited opinions,
// scripted reviewers or reference decisions in the evidence projection.
export function trialReview(id) {
  if (!fixtures().has(id)) throw new RangeError('Unknown public trial')
  if (!reviews.has(id)) {
    const { route, plant, system, before: baseline, after: proposal } = fixtures().get(id)
    const before = reviewDossier(baseline)
    const after = reviewDossier(proposal)
    if (before.status !== 'REVIEWABLE' || !before.synthetic || !after.synthetic ||
        before.dossierId !== after.dossierId || before.digest === after.digest) {
      throw new TypeError('Expected distinct synthetic versions')
    }
    const records = new Map()
    function version(report, parent = null) {
      const version = records.size + 1
      const hash = fingerprint(['trial/1', id, version, parent, report.digest])
      records.set(hash, { hash, version, parent, report, digest: report.digest,
        dossierId: report.dossierId, synthetic: true })
      return hash
    }
    const from = version(before)
    const to = version(after, from)
    const state = beginChange({ type: 'open', id, from, to, reason: 'PROCESS',
      team: demoTeam, requestRef: 'TR' + id.slice(1) }, key => records.get(key), fingerprint(['trial', id]))
    reviews.set(id, { id, route, plant, system, before, after, change: viewChange(state) })
  }
  return structuredClone(reviews.get(id))
}

// Prespecified pilot cells. Pick by stratum, never by model success.
export function trialPilot() {
  const plan = [
    ['R1', 'S1', 'A', 'CONFLICT'], ['R1', 'S2', 'B', 'REVIEWABLE'],
    ['R2', 'S2', 'A', 'NEEDS_REVIEW'], ['R2', 'S3', 'B', 'CONFLICT'],
    ['R3', 'S3', 'A', 'REVIEWABLE'], ['R3', 'S1', 'B', 'NEEDS_REVIEW']
  ]
  return plan.map(([route, plant, system, status]) => {
    const rows = [...fixtures().values()].filter(c =>
      c.route === route && c.plant === plant && c.system === system && c.expected.status === status)
    if (rows.length !== 1) throw new TypeError('Invalid trial stratum')
    return rows[0].id
  })
}
