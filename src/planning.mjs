// SPDX-License-Identifier: Apache-2.0
import { planRoutes } from './core/planner.mjs'
import { loadPrecedents } from './core/precedents.mjs'
import { fingerprint } from './core/transfer.mjs'
import { findLiterature } from './providers/literature.mjs'

// Reading an external index is a host decision. Neither tool arguments nor
// process-wide environment lookups in the planner can select a file.
export function reviewPlan(targetId, options = {}, index = loadPrecedents()) {
  const plan = planRoutes(targetId, options)
  const molecules = plan.molecules.map(({ svg, ...identity }) => identity)
  const byId = new Map(molecules.map(m => [m.id, m]))
  const references = new Map()
  function annotate(step) {
    const product = byId.get(step.product)
    const inputs = step.inputs.map(id => byId.get(id))
    const papers = findLiterature(inputs.map(m => m.smiles), product.smiles)
    const citations = papers.map(({ match, ...paper }) => {
      references.set(paper.id, paper)
      return { id: paper.id, match }
    })
    const { status, exact, productOnly, rows } = index.match(product, inputs)
    const examples = rows.map(({ row, match }) => ({ row, match }))
    return { ...step, citations, ord: { status, exact, productOnly, examples } }
  }
  const routes = plan.routes.map(route => {
    const steps = route.steps.map(annotate)
    const coverage = {
      steps: steps.length,
      paperPairs: steps.filter(s => s.citations.some(c => c.match === 'pair')).length,
      ordExact: index.summary.loaded ? steps.filter(s => s.ord.status === 'EXACT').length : null,
    }
    return { ...route, steps, coverage }
  })
  const report = {
    contract: 'tsi.plan-review/1', targetId, target: plan.target, acid: plan.acid,
    options: plan.options, synthetic: true, authorized: false, planDigest: plan.digest,
    molecules, shared: plan.shared, routes, references: [...references.values()], ord: index.summary,
  }
  return { ...report, digest: fingerprint(report) }
}
