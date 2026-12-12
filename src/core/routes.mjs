// SPDX-License-Identifier: Apache-2.0
import { reviewLineage } from '../lineage.mjs'
import { reviewScaleup } from '../scaleup.mjs'
import { routeEvidence, routeFixture } from '../providers/route-evidence.mjs'
import { token } from './review.mjs'
import { fingerprint } from './transfer.mjs'

const percentages = {
  balanced: { cost: 40, cycle: 30, waste: 30 },
  cost: { cost: 70, cycle: 15, waste: 15 },
  cycle: { cost: 15, cycle: 70, waste: 15 },
  waste: { cost: 15, cycle: 15, waste: 70 }
}

// Only the local structure catalogue supplies identities. Presentation data
// (SVG, similarity view) must not affect the evidence fingerprint.
function identity(molecule) {
  const { name, formula, smiles, mw, inchiKey } = molecule ?? {}
  if (![name, formula, smiles, inchiKey].every(token) || !Number.isFinite(mw) || mw <= 0) {
    throw new TypeError('Expected a complete catalogue structure')
  }
  return { name, formula, smiles, mw, inchiKey }
}

function linkFindings(evidence, findings) {
  const index = new Map()
  for (const card of evidence) {
    for (const ref of card.sourceRefs) {
      if (index.has(ref)) throw new Error('Ambiguous exercise source: ' + ref)
      index.set(ref, card.ref)
    }
  }
  return findings.map(({ id, domain, owner, status, reason, action, refs: sourceRefs }) => {
    const refs = [...new Set(sourceRefs.map(ref => index.get(ref)))]
    if (refs.includes(undefined)) throw new Error('Unlinked exercise finding: ' + id)
    return { id, domain, owner, status, reason, action, refs, sourceRefs }
  })
}

function assessRoute(target, route, site, shares) {
  if (!token(route?.name) || !Array.isArray(route.precursors) || route.precursors.length !== 2) {
    throw new TypeError('Expected a named route with two precursor structures')
  }
  const precursors = Array.from(route.precursors, identity)
  const { id, name } = route
  const { bundle, metrics } = routeFixture(target.id, id, site)
  const evidence = routeEvidence(target, route, bundle, metrics)
  // P3 reports only the non-passing P2 findings. Rebuild the complete P2
  // trace from the identical snapshot, without counting those gaps twice.
  const pilot = reviewScaleup(bundle.pilot)
  const lineage = reviewLineage(bundle)
  const { lineage: material, schedule } = lineage.domains
  const domains = { ...pilot.domains, lineage: material, schedule }
  const findings = linkFindings(evidence, [
    ...pilot.findings, ...lineage.findings.filter(f => f.domain !== 'pilot')
  ])
  const gaps = findings.filter(f => f.status !== 'PASS')
  const { status } = lineage
  // Keep integer hundredths until the final rounding to one decimal.
  const score = status === 'REVIEWABLE'
    ? Math.round(Object.keys(shares).reduce((n, key) => n + (100 - metrics[key]) * shares[key], 0) / 10) / 10
    : null
  const provenance = { pilot: pilot.digest, lineage: lineage.digest }
  const digest = fingerprint({ target: identity(target), targetId: target.id, id, name, precursors,
    site, provenance, metrics, evidence, domains, findings })
  return { id, name, precursors, status, synthetic: true, authorized: false, metrics, score, domains,
    findings, gaps, evidence, provenance, digest }
}

export function buildRouteReview(target, options = {}) {
  if (!token(target?.id) || !Array.isArray(target.routes) || target.routes.length !== 3) {
    throw new TypeError('Expected three local route candidates')
  }
  if (!options || typeof options !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(options)) ||
      Reflect.ownKeys(options).some(k => k !== 'mode' && k !== 'site')) {
    throw new TypeError('Expected only mode and site options')
  }
  const mode = Object.hasOwn(options, 'mode') ? options.mode : 'balanced'
  const site = Object.hasOwn(options, 'site') ? options.site : 'original'
  if (!token(mode) || !Object.hasOwn(percentages, mode) || !['original', 'transfer'].includes(site)) {
    throw new RangeError('Unknown ranking mode or site scenario')
  }
  const shares = percentages[mode]
  const weights = Object.fromEntries(Object.entries(shares).map(([key, value]) => [key, value / 100]))
  const routes = ['A', 'B', 'C'].map(id =>
    assessRoute(target, target.routes.find(r => r?.id === id), site, shares))
  const ranking = routes.filter(r => r.score !== null).sort((a, b) => b.score - a.score).map(r => r.id)
  const report = { contract: 'tsi.routes/1', synthetic: true, authorized: false,
    targetId: target.id, target: identity(target), options: { mode, site }, weights, routes, ranking }
  return { ...report, digest: fingerprint(report) }
}
