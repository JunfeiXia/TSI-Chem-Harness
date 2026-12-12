// SPDX-License-Identifier: Apache-2.0
import { plantFixture, plantScope } from '../providers/plant.mjs'
import { assessCompliance } from './compliance.mjs'
import { assessEquipment } from './equipment.mjs'
import { planRoutes } from './planner.mjs'
import { token } from './review.mjs'
import { fingerprint } from './transfer.mjs'

export function assessPlant(plan, route, options, source) {
  const { supply, change, site } = options
  const { targetId } = plan
  const catalogue = planRoutes(targetId, { supply })
  const expected = catalogue.routes.find(r => r.id === route.id)
  if (!expected || plan.options.supply !== supply || catalogue.target !== plan.target ||
      fingerprint(expected.steps) !== fingerprint(route.steps) ||
      !['baseline', 'supplier', 'spec', 'requalified'].includes(change) ||
      !['original', 'transfer'].includes(site) || source?.scope !== site ||
      ![source.id, source.origin, source.supplier, source.spec].every(token)) {
    throw new TypeError('Expected a catalogue route and its material source')
  }
  const archive = plantFixture(targetId, route.id, options)
  const { target, steps } = plantScope(targetId, route, options, source)
  const scope = { ...target, supply, change, historical: archive.target }
  const findings = []
  const assets = []
  const assignments = steps.map(({ id, asset }) => ({
    ...archive.equipment.assignments.find(row => row.step === id), asset
  }))

  // Whole-line topology and shared capacity depend on the entire inventory.
  // Technical fit depends only on the inputs of this particular operation.
  const line = assessEquipment({ target, steps, equipment: { ...archive.equipment, assignments } })
  for (const item of line.filter(f => f.id === 'line' || f.id === 'shared')) {
    findings.push({ ...item, domain: 'equipment', id: 'equipment.' + item.id, step: null })
  }
  for (const unit of steps) {
    const { step, asset, operation, product } = unit
    const checks = assessEquipment({
      target: { ...target, ...unit.scope }, steps: [unit], equipment: { assignments }
    })
    const refs = []
    for (const item of checks.filter(f => f.id.startsWith('fit.') || f.id.startsWith('inspection.'))) {
      const id = 'equipment.' + item.id.split('.')[0] + '.' + step
      findings.push({ ...item, domain: 'equipment', step, id })
      refs.push(...item.refs)
    }
    assets.push({ step, asset, operation, product, refs })
  }
  for (const item of assessCompliance({ target, compliance: archive.compliance })) {
    findings.push({ ...item, domain: 'compliance', id: 'compliance.' + item.id, step: null })
  }

  const used = new Set(findings.flatMap(item => item.refs))
  const records = archive.records.filter(record => used.has(record.ref))
  return { findings, records, assets, scope }
}
