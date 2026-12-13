// SPDX-License-Identifier: Apache-2.0
import { pilotExample, pilotScopeKey } from './pilot.mjs'
import { reviewDossier } from './intake.mjs'
import { buildRevision } from './core/revisions.mjs'
import { exampleTimeline, projectRange } from './core/projects.mjs'
import { pilotImpact } from './core/pilot-impact.mjs'

export const impactCaseIds = Object.freeze(['IMP1', 'IMP2', 'IMP3', 'IMP4', 'IMP5'])

export function comparePilotReviews(root, id, from, to) {
  const { left, right } = projectRange(root, id, from, to)
  return pilotImpact(left, right)
}

// Continue the public PJ4 timeline. Each proof below is a separate synthetic
// fixture for one request. There is no provider for automatic renewal.
export function impactExample() {
  const { records } = pilotExample()
  const entries = [...records]
  for (const version of [5, 6, 7]) {
    const { revision: parent, input: previous } = entries.at(-1)
    const file = { contract: 'tsi.intake/1', tables: structuredClone(parent.report.tables) }
    const t = file.tables
    if (version === 5) {
      Object.assign(t.equipment[1], { min: 1, max: 6 })
    } else if (version === 6) {
      t.sources[1].supplier = 'V3'
    } else {
      t.supply[1].supplier = 'V3'
      const { scopes } = reviewDossier(file)
      for (const row of t.equipment) row.scopeKey = scopes.steps[row.step]
      t.compliance[0].scopeKey = scopes.line
    }
    const recordedAt = '2026-11-' + (version + 18) + 'T09:00:00.000Z'
    const revision = buildRevision(reviewDossier(file), parent, recordedAt)
    const input = structuredClone(previous)
    const { request, pilot } = input
    request.id = 'RQ' + (version + 9)
    request.asOf = recordedAt.slice(0, 10)
    request.dossier = { id: revision.dossierId, version: revision.version, hash: revision.hash }
    const scope = pilotScopeKey(input)
    pilot.plan.reservations[0].start = 4
    pilot.plan.scope = scope
    Object.assign(pilot.quality, { scope, min: '80' })
    for (const row of pilot.compliance) Object.assign(row, { scope, state: 'verified' })
    entries.push({ input, revision, recordedAt })
  }
  return exampleTimeline(entries)
}

let publicRecords
export function impactDemo(caseId = 'IMP1') {
  const i = impactCaseIds.indexOf(caseId)
  if (i < 0) throw new RangeError('未知变更影响案例')
  publicRecords ??= impactExample().records
  return structuredClone(pilotImpact(publicRecords[i + 1], publicRecords[i + 2]))
}

export function impactBrief(caseId) {
  if (!impactCaseIds.includes(caseId)) throw new RangeError('未知变更影响案例')
  const { projectId, before, after, directSteps, downstreamSteps, gaps, evidence, checks, digest } = impactDemo(caseId)
  const issues = checks.filter(c => c.gap !== 'clear').map(({ id, domain, gap, before: a, after: b }) => ({
    id, domain, gap, beforeStatus: a?.status ?? null, afterStatus: b?.status ?? null,
    refs: [...new Set([...(a?.refs ?? []), ...(b?.refs ?? [])])]
  }))
  return { contract: 'tsi.impact-brief/1', caseId, projectId, synthetic: true, authorized: false,
    humanEvaluation: null, simulatedReview: null, from: before.version, to: after.version,
    beforeStatus: before.status, afterStatus: after.status, directSteps, downstreamSteps, gaps, evidence, issues, digest }
}
