// SPDX-License-Identifier: Apache-2.0
import { rankEvidence } from './ranking.mjs'
import { fingerprint } from './transfer.mjs'

// Protect the first original and membership of the first three. Reverting the
// complete candidate also restores the reasons and coverage bonuses of every
// local row. Never splice lists scored under different coverage histories.
export function assistedRanking(caseId, receipt) {
  const candidate = rankEvidence(caseId,receipt)
  if (candidate.source !== 'model') return candidate
  const { digest, ...local } = rankEvidence(caseId)
  const sameFirst = local.ranked[0].ref === candidate.ranked[0].ref
  const prefix = new Set(local.ranked.slice(0,3).map(row => row.ref))
  if (sameFirst && candidate.ranked.slice(0,3).every(row => prefix.has(row.ref))) return candidate
  const body = { ...local, source:'fallback', failure:'prefix_changed', assistDigest:candidate.assistDigest }
  return { ...body, digest:fingerprint(body) }
}
