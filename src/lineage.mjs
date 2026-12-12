// SPDX-License-Identifier: Apache-2.0
import { assessLedger } from './core/ledger.mjs'
import { assessSchedule } from './core/schedule.mjs'
import { fingerprint } from './core/transfer.mjs'
import { summarize } from './core/review.mjs'
import { reviewScaleup } from './scaleup.mjs'
import { lineageFixture } from './providers/lineage.mjs'

export function reviewLineage(bundle) {
  if (bundle?.contract !== 'tsi.lineage/1' || bundle.policy !== 'synthetic-lineage/1' ||
      bundle.synthetic !== true) throw new TypeError('Expected a synthetic tsi.lineage/1 dossier')
  const { pilot, events, sources, plan } = bundle
  const prior = reviewScaleup(pilot)
  const context = { target: pilot.target, anchor: pilot.steps.at(-1).lot, sources, events, plan }
  const ledger = assessLedger(context)
  const schedule = assessSchedule(context)
  const domains = { lineage: summarize(ledger.findings), schedule: summarize(schedule), pilot: prior.status }
  const findings = [
    ...ledger.findings.map(f => ({ ...f, domain: 'lineage', id: 'lineage.' + f.id })),
    ...schedule.map(f => ({ ...f, domain: 'schedule', id: 'schedule.' + f.id })),
    ...prior.findings.filter(f => f.status !== 'PASS')
      .map(f => ({ ...f, domain: 'pilot', id: 'pilot.' + f.id }))
  ]
  const gaps = findings.filter(f => f.status !== 'PASS')
    .map(({ id, status, reason, owner, action }) => ({ id, status, reason, owner, action }))
  const status = Object.values(domains).includes('CONFLICT') ? 'CONFLICT'
    : Object.values(domains).includes('NEEDS_REVIEW') ? 'NEEDS_REVIEW' : 'REVIEWABLE'
  return structuredClone({
    contract: bundle.contract, policy: bundle.policy, synthetic: true, authorized: false,
    digest: fingerprint(bundle), status, domains, anchor: context.anchor, trace: ledger.trace,
    pilot: { digest: prior.digest, domains: prior.domains, checked: prior.findings.length },
    findings, gaps
  })
}

export function lineageDemo(scenario = 'baseline') {
  return { ...reviewLineage(lineageFixture(scenario)), scenario }
}
