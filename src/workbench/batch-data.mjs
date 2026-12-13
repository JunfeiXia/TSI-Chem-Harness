// SPDX-License-Identifier: Apache-2.0
import { evaluateBatch, initialScorecard } from '../core/scorecard.mjs'
import { projectDesk } from '../core/desk.mjs'
import { assistChange } from '../core/assistant.mjs'
import { caseReview } from '../batch.mjs'
import { renderDesk } from './desk.mjs'

// Each challenge is a separate branch of E1. Keep exercise aliases out
// of the evidence and the scoring of the dossier itself.
export function batchData() {
  const card = evaluateBatch()
  const initial = initialScorecard(card.rows.map(row => row.actual))
  const branches = []
  const cases = {}
  for (const { id } of card.rows) {
    const { after, change } = caseReview(id)
    const tag = id.slice(1)
    branches.push({ ...change, dossierId: 'E' + tag,
      audit: [
        { id, type: 'open', round: 1, from: 1, target: 3, ref: change.requestRef },
        { id, type: 'advance', round: 2, target: 4, ref: 'FIX' + tag, removed: change.removed,
          retained: change.tasks.filter(t => t.opinion), recheck: change.tasks.filter(t => !t.opinion) }
      ] })
    cases[id] = { brief: assistChange(id), changes: change.changes,
      records: Object.values(after.tables).flat(), pendingRoles: change.pendingRoles }
  }
  return { card, initial: { total: initial.total, suiteDigest: initial.suiteDigest }, cases,
    desk: renderDesk(projectDesk(branches)) }
}
