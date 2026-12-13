// SPDX-License-Identifier: Apache-2.0
import { knowledgeCatalog } from '../core/knowledge.mjs'
import { rankEvidence } from '../core/ranking.mjs'
import { caseReview, challengeIds } from '../batch.mjs'
import { trialReview, trialIds } from '../trial.mjs'

// No disk lookup or private corpus discovery. Each pair is reconstructed
// solely from the public catalogue, including records no longer in force.
const records = report => new Map(Object.values(report.tables).flat().map(({ ref, reviewer, ...rest }) =>
  [ref, rest]))

export function knowledgeData() {
  const examples = {}
  for (const id of [...challengeIds(), ...trialIds()]) {
    const { before, after } = id[0] === 'K' ? caseReview(id) : trialReview(id)
    const ranking = rankEvidence(id)
    const left = records(before)
    const right = records(after)
    const originals = Object.fromEntries(ranking.ranked.map(({ ref, kind }) =>
      [ref, [kind === 'same' ? null : left.get(ref) ?? null, right.get(ref) ?? null]]))
    examples[id] = { ranking, originals }
  }
  return { ...knowledgeCatalog(), examples }
}
