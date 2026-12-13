// SPDX-License-Identifier: Apache-2.0
import { contract, review } from './core/review.mjs'
import { synthetic, scenarios } from './providers/synthetic.mjs'

export { contract, policy, checks, review } from './core/review.mjs'
export { compareHandoff } from './core/handoff.mjs'
export { fixture, scenarios } from './providers/synthetic.mjs'
export { scaleupScenarios, scaleupFixture } from './providers/scaleup.mjs'
export { scaleupDemo, reviewScaleup } from './scaleup.mjs'
export { lineageScenarios, lineageFixture } from './providers/lineage.mjs'
export { lineageDemo, reviewLineage } from './lineage.mjs'
export { compareRoutes, targetIds, routeModes, routeSites } from './chem.mjs'
export { planRoutes, planSupplies } from './core/planner.mjs'
export { loadPrecedents } from './core/precedents.mjs'
export { reviewPlan } from './planning.mjs'
export { engineeringChanges, reviewEngineering } from './engineering.mjs'
export { verificationIds, verificationDemo } from './verification.mjs'
export { verifyFacts } from './core/verification.mjs'
export { reviewDossier } from './intake.mjs'
export { readDossierFile } from './core/intake-file.mjs'
export { compareDemoRevisions, revisionIds } from './dossier.mjs'
export { appendRevision, readRevision, listRevisions, compareRevisions, diffDossiers } from './core/revisions.mjs'
export { appendProject, readProject, listProjects, projectView, projectRequests, compareProjectSnapshots } from './core/projects.mjs'
export { projectDemo } from './project.mjs'
export { readLabHandoff } from './core/projects.mjs'
export { readPilotReview } from './core/projects.mjs'
export { impactCaseIds, impactDemo, impactBrief, comparePilotReviews } from './impact.mjs'
export { buildTransferPackage, verifyTransferPackage } from './core/transfer-package.mjs'
export { pilotCaseIds, pilotScopeKey, pilotDemo, pilotBrief } from './pilot.mjs'
export { reviewLab, labCaseIds, labDemo, labBrief } from './lab.mjs'
export { reviewRoles, reviewScopes } from './core/review-scope.mjs'
export { changeDemo, changeScenarios, changeSummary } from './change.mjs'
export { changePacket, readChange, submitChange } from './core/change-store.mjs'
export { challengeIds, caseReview } from './batch.mjs'
export { batchPredictions, evaluateBatch, scoreBatch } from './core/scorecard.mjs'
export { buildDesk, projectDesk } from './core/desk.mjs'
export { trialReview, trialIds, trialPilot } from './trial.mjs'
export { rankEvidence, rankPair, priorRanking } from './core/ranking.mjs'
export { autoBenchmark } from './core/auto-benchmark.mjs'
export { assistedRanking } from './core/assisted-ranking.mjs'
export { knowledgeLinks, explainLinks } from './core/knowledge-links.mjs'
export { strategyPlan, runStrategyPilot, compareStrategies } from './core/strategies.mjs'
export { knowledgeCatalog, searchKnowledge, knowledgeFor } from './core/knowledge.mjs'
export { openTrial, submitTrial, trialReport } from './core/trial-store.mjs'
export { controlTrial } from './core/trial-score.mjs'
export { assistChange, runHostedAssist, runLiveAssist, validateAssist } from './core/assistant.mjs'

// Adapters are trusted code supplied at composition time, never loaded from tool arguments.
export function createHarness({ provider = synthetic } = {}) {
  if (provider?.contract !== contract || typeof provider.load !== 'function' ||
      ![provider.id, provider.version].every(v => typeof v === 'string' && v.trim())) {
    throw new TypeError('Incompatible evidence provider')
  }
  const read = key => {
    if (typeof key !== 'string' || !key.trim()) throw new TypeError('Missing dossier key')
    const bundle = provider.load(key)
    return { ...review(bundle), source: { id: provider.id, version: provider.version } }
  }
  return Object.freeze({
    read,
    demo(scenario = 'baseline') {
      if (provider !== synthetic || !scenarios.includes(scenario)) throw new RangeError('Unknown demo scenario')
      return { ...read(scenario), scenario }
    }
  })
}
