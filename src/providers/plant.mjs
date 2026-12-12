// SPDX-License-Identifier: Apache-2.0
import { planRoutes } from '../core/planner.mjs'
import { fingerprint } from '../core/transfer.mjs'
import { complianceFixture } from './compliance.mjs'
import { equipmentFixture } from './equipment.mjs'

// Fictional site and review scopes. Lot release is a separate materials check.
// The template is a stable station key when a make/buy change renumbers steps.
export function plantScope(targetId, route, { supply, site }, source) {
  const { id, origin, supplier, spec } = source
  const line = site === 'transfer' ? 'B' : 'A'
  const target = {
    operator: 'ORG-A', site: 'SITE-A', jurisdiction: 'DEMO-REGION', activity: 'pilot',
    process: [targetId, route.id, supply].join('/'), scale: 'PILOT-B',
    inventory: [targetId, route.id, origin, id, supplier, spec].join('/'),
    envelope: 'WINDOW-' + spec, configuration: 'LINE-' + line, path: 'PATH-' + line,
    outlet: 'OUTLET-' + line, schedule: 'SLOT-1', start: '2026-12-16', end: '2026-12-19'
  }
  const steps = route.steps.map(({ id: step, template, product, inputs }) => {
    const direct = inputs.includes(id)
    const scope = {
      process: template + '/' + product,
      inventory: inputs.join('+') + (direct ? '/' + target.inventory : ''),
      envelope: direct ? target.envelope : 'WINDOW-internal'
    }
    return { id: template, operation: template, product, step, asset: 'DEMO-' + line + '-' + template, scope }
  })
  return { target, steps }
}

// Build the archive from a catalogue route and fixed V1 or independently
// qualified V2 records. Never sign the current request's source or location.
export function plantFixture(targetId, routeId, { supply, change }) {
  const renewed = change === 'requalified'
  const archived = renewed ? supply : 'expand'
  const plan = planRoutes(targetId, { supply: archived })
  const route = plan.routes.find(r => r.id === routeId)
  const source = {
    id: route.steps[0].inputs[0], origin: archived === 'expand' ? 'make' : 'buy',
    supplier: renewed ? 'V2' : 'V1', spec: 'S1'
  }
  const { target, steps } = plantScope(targetId, route, { supply: archived, site: 'original' }, source)
  const equipment = equipmentFixture(target, steps, 'baseline')
  const { assignments, route: path, shared } = equipment
  path.assets = steps.map(s => s.asset)
  for (const row of assignments) {
    const { scope, asset } = steps.find(s => s.id === row.step)
    row.asset = row.capability.asset = row.inspection.asset = asset
    Object.assign(row.required.scope, scope)
    Object.assign(row.capability.scope, scope)
    if (targetId === 'MS' && row.operation === 'symmetric-anhydride') row.capability.bounds = [1, 3]
  }

  const compliance = complianceFixture(target, 'baseline')
  const { applicability, evidence } = compliance
  if (routeId === 'C' && targetId === 'BA') {
    const approval = evidence.find(r => r.item === 'installation')
    evidence.push({ ...approval, ref: 'demo/denial/installation', state: 'rejected' })
  }
  if (routeId === 'C' && targetId === 'EB') evidence.find(r => r.item === 'risk').kind = 'receipt'

  // Version by content so unchanged inspections remain traceable across
  // scenarios and a new scope cannot overwrite an old record at the same ref.
  const records = [path, ...shared.bookings, shared, ...applicability, ...evidence,
    ...assignments.flatMap(row => [row.required, row.capability, row.inspection])]
  for (const record of records) {
    record.ref = ['plant', targetId, routeId, record.ref, fingerprint(record).slice(0, 16)].join('/')
  }
  return { target, equipment, compliance, records }
}
