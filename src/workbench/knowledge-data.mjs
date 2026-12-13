// SPDX-License-Identifier: Apache-2.0
import { knowledgeCatalog } from '../core/knowledge.mjs'
import { knowledgeLinks } from '../core/knowledge-links.mjs'
import { rankEvidence } from '../core/ranking.mjs'
import { caseReview, challengeIds } from '../batch.mjs'
import { trialReview, trialIds } from '../trial.mjs'

// No disk lookup or private corpus discovery. Each pair is reconstructed
// solely from the public catalogue, including records no longer in force.
const records = report => new Map(Object.values(report.tables).flat().map(({ ref, reviewer, ...rest }) =>
  [ref, rest]))

export function knowledgeData() {
  const examples = {}
  const catalog = knowledgeCatalog()
  // The same paths, endpoints and text recur across the public pairs. Share
  // them in the offline bundle, restoring the exact report on export.
  const linkIndex = []
  const seen = new Map()
  function intern(value) {
    const key = JSON.stringify(value)
    if (!seen.has(key)) seen.set(key, linkIndex.push(value) - 1)
    return seen.get(key)
  }
  for (const id of [...challengeIds(), ...trialIds()]) {
    const { before, after } = id[0] === 'K' ? caseReview(id) : trialReview(id)
    const ranking = rankEvidence(id)
    const report = knowledgeLinks(id)
    if (report.beforeDigest !== ranking.beforeDigest || report.afterDigest !== ranking.afterDigest ||
        report.knowledgeDigest !== catalog.digest) throw new Error('Knowledge snapshot mismatch for ' + id)
    const paths = { ...report, links: report.links.map(link => intern({
      ...link, reason: intern(link.reason), from: intern(link.from), to: intern(link.to), keys: intern(link.keys)
    })) }
    const left = records(before)
    const right = records(after)
    const originals = Object.fromEntries(ranking.ranked.map(({ ref, kind }) =>
      [ref, [kind === 'same' ? null : left.get(ref) ?? null, right.get(ref) ?? null]]))
    examples[id] = { ranking, originals, paths }
  }
  return { ...catalog, examples, linkIndex }
}
