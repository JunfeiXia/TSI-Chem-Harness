// SPDX-License-Identifier: Apache-2.0
import { routeSites } from './chem.mjs'
import { planRoutes, planSupplies } from './core/planner.mjs'
import { summarize, token } from './core/review.mjs'
import { fingerprint } from './core/transfer.mjs'
import { assessMaterials } from './core/materials.mjs'
import { assessPlant } from './core/plant.mjs'
import { routeFixture } from './providers/route-evidence.mjs'
import { reviewLineage } from './lineage.mjs'

export const engineeringChanges = Object.freeze(['baseline', 'supplier', 'spec', 'requalified'])
const fields = { supply: planSupplies, change: engineeringChanges, site: routeSites }
const domains = ['supply', 'handoff', 'equipment', 'compliance', 'lineage']

function normalize(input) {
  if (!input || typeof input !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(input)) ||
      Reflect.ownKeys(input).some(k => !Object.hasOwn(fields, k))) throw new TypeError('Invalid engineering options')
  return Object.fromEntries(Object.entries(fields).map(([key, allowed]) => {
    const field = Object.getOwnPropertyDescriptor(input, key)
    if (field && !allowed.includes(field.value)) throw new RangeError('Unknown ' + key)
    return [key, field ? field.value : allowed[0]]
  }))
}

// Preserve the independent recovery hold from the PA exercise. Its anonymous
// ledger cannot serve as a batch record for any structural hypothesis.
function recoveryHold(site, findings, records) {
  const { bundle } = routeFixture('PA', 'C', site)
  const recovery = reviewLineage(bundle).findings.find(f => f.id === 'lineage.review.event.E4')
  if (!recovery) throw new Error('Missing recovery review')
  const prefix = 'recovery/PA/C/'
  for (const ref of recovery.refs) {
    const event = bundle.events.find(e => e.review.ref === ref)
    if (!event) throw new Error('Missing recovery evidence')
    records.push({ ref: prefix + ref, kind: 'independent_recovery', event, scope: event.review.scope })
  }
  findings.push({ ...recovery, step: null, refs: recovery.refs.map(ref => prefix + ref),
    action: '独立回收演练尚未闭合，核对回收批次复核、用途和适用范围' })
}

function assess(plan, route, options) {
  const { source, links, findings, records } = assessMaterials(plan, route, options)
  const plant = assessPlant(plan, route, options, source)
  const { assets, scope } = plant
  findings.push(...plant.findings)
  records.push(...plant.records)
  if (plan.targetId === 'PA' && route.id === 'C') recoveryHold(options.site, findings, records)

  // Join on operation and product as well as the display ID. Buying the
  // intermediate can reuse an ID for a completely different transformation.
  const byStep = new Map()
  const steps = route.steps.map(step => {
    const { id, name, template, product, dependsOn } = step
    const asset = assets.find(a => a.step === id)
    const inputs = links.filter(l => l.to === id)
    const parents = [...new Set(inputs.map(l => l.from).filter(Boolean))]
    if (byStep.has(id) || asset?.operation !== template || asset.product !== product ||
        parents.length !== dependsOn.length || !parents.every(p => dependsOn.includes(p)) ||
        inputs.some(l => l.from && byStep.get(l.from)?.product !== l.material)) {
      throw new Error('Unbound engineering step')
    }
    const refs = [...new Set([...inputs.map(l => l.refs[0]), ...asset.refs])]
    findings.push({ id: 'lineage.binding.' + id, domain: 'lineage', step: id, status: 'PASS',
      reason: 'bound', owner: '工艺工程', action: '核对输入位置、上游产物、分配批号和设备映射', refs })
    const upstream = [...new Set(parents.flatMap(p => {
      const parent = byStep.get(p)
      return [...parent.upstream, ...(parent.local === 'REVIEWABLE' ? [] : [p])]
    }))]
    const local = summarize(findings.filter(f => f.step === id))
    const chain = summarize(findings.filter(f => f.step === id || upstream.includes(f.step)))
    const result = { id, name, template, product, dependsOn, local, chain, upstream }
    byStep.set(id, result)
    return result
  })

  const refs = new Set(records.map(r => r.ref))
  if (assets.length !== steps.length || refs.size !== records.length || records.some(r => !token(r.ref)) ||
      new Set(findings.map(f => f.id)).size !== findings.length ||
      findings.some(f => !domains.includes(f.domain) || (f.step !== null && !byStep.has(f.step))) ||
      [...findings, ...links, ...assets].some(f => !f.refs.length || f.refs.some(ref => !refs.has(ref))) ||
      domains.some(d => !findings.some(f => f.domain === d))) throw new Error('Incomplete engineering dossier')
  return { id: route.id, name: route.name, status: summarize(findings),
    domains: Object.fromEntries(domains.map(d => [d, summarize(findings.filter(f => f.domain === d))])),
    global: summarize(findings.filter(f => f.step === null)), steps, source, links, assets, scope,
    findings, gaps: findings.filter(f => f.status !== 'PASS'), records }
}

// Match steps by chemical transformation across boundaries. A stable status
// does not mean a previous signature or dossier was retained.
function difference(before, after) {
  const key = s => s.template + '/' + s.product
  const pairs = after.steps.map(s => ({ step: s.id,
    previous: before.steps.find(b => key(b) === key(s))?.id ?? null }))
  return {
    pairs, removed: before.steps.filter(s => !pairs.some(p => p.previous === s.id)),
    changed: domains.filter(d => before.domains[d] !== after.domains[d])
      .map(domain => ({ domain, from: before.domains[domain], to: after.domains[domain] })),
    previousStatus: before.status, previousSource: before.source
  }
}

export function reviewEngineering(targetId, input = {}) {
  const options = normalize(input)
  const plan = planRoutes(targetId, { supply: options.supply })
  // Requalification is compared to the outstanding supplier change in the
  // same scope. Other proposals are compared to the original make dossier.
  const reference = normalize(options.change === 'requalified' ? { ...options, change: 'supplier' } : {})
  const baseline = reference.supply === options.supply ? plan : planRoutes(targetId)
  const header = { contract: 'tsi.engineering/1', synthetic: true, authorized: false,
    targetId, options, reference, planDigest: plan.digest }
  const routes = plan.routes.map(route => {
    const current = assess(plan, route, options)
    const previous = Object.keys(fields).every(k => options[k] === reference[k]) ? current :
      assess(baseline, baseline.routes.find(r => r.id === route.id), reference)
    const result = { ...current, impact: difference(previous, current) }
    return { ...result, digest: fingerprint({ ...header, route: result }) }
  })
  const eligible = routes.filter(r => r.status === 'REVIEWABLE').map(r => r.id)
  const report = { ...header, eligible, routes }
  return { ...report, digest: fingerprint(report) }
}
