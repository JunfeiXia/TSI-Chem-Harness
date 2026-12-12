// SPDX-License-Identifier: Apache-2.0
import { summarize } from './core/review.mjs'
import { assessTransfers, checkSnapshot, edges, fingerprint } from './core/transfer.mjs'
import { assessEquipment } from './core/equipment.mjs'
import { assessCompliance } from './core/compliance.mjs'
import { scaleupFixture } from './providers/scaleup.mjs'

const checks = { handoff: assessTransfers, equipment: assessEquipment, compliance: assessCompliance }

// A downstream comparison may pass locally even when the preceding transfer
// is unresolved. Keep both local findings and the cumulative evidence status.
function traceRoute(steps, findings) {
  const handoff = findings.filter(f => f.domain === 'handoff')
  const cumulative = handoff.filter(f => f.id === 'handoff.lineage')
  return edges.map(({ from, to }, i) => {
    const link = from + '-' + to
    const local = handoff.filter(f => f.id.includes('.' + link) ||
      f.id === 'handoff.lab.' + from || f.id === 'handoff.lab.' + to)
    cumulative.push(...local)
    return {
      from, to, plannedLot: steps[i].lot, local: summarize(local),
      chain: summarize(cumulative),
      pilotComparison: local.some(f => f.id === 'handoff.pilot.' + link + '.identity')
        ? 'CHECKED' : 'DEFERRED'
    }
  })
}

export function reviewScaleup(bundle) {
  checkSnapshot(bundle)
  const { contract, policy, id, lab, target, steps } = bundle
  const findings = []
  const domains = {}
  for (const [domain, assess] of Object.entries(checks)) {
    const items = assess(bundle)
    domains[domain] = summarize(items)
    findings.push(...items.map(f => ({ ...f, domain, id: domain + '.' + f.id })))
  }
  const gaps = findings.filter(f => f.status !== 'PASS')
    .map(({ id, status, reason, owner, action }) => ({ id, status, reason, owner, action }))
  const report = {
    contract, policy, requestId: id, digest: fingerprint(bundle), synthetic: true,
    authorized: false, status: summarize(findings), domains,
    lab: { study: lab.study, revision: lab.revision, process: lab.process,
      runs: lab.runs.map(({ step, lot, sample, ref }) => ({ step, lot, sample, ref })) },
    target, route: traceRoute(steps, findings), findings, gaps
  }
  return structuredClone(report)
}

export function scaleupDemo(scenario = 'baseline') {
  return { ...reviewScaleup(scaleupFixture(scenario)), scenario }
}
