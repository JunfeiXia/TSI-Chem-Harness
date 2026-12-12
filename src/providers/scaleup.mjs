// SPDX-License-Identifier: Apache-2.0
import { equipmentFixture } from './equipment.mjs'
import { complianceFixture } from './compliance.mjs'
import { edges, fingerprint, pilotFingerprint, scaleupContract, scaleupPolicy } from '../core/transfer.mjs'

export const scaleupScenarios = Object.freeze([
  'baseline', 'handoff-gap', 'equipment-gap', 'compliance-gap', 'transfer', 'combined'
])

// Fictional records. The pilot estimates have their own review evidence.
// There is no automatic extrapolation of a laboratory quantity.
function ports(batch, material, phase, evidence, unit, mass, area) {
  const common = { batch, material, phase, evidence }
  return {
    mass: { ...common, quantity: 'component_mass', basis: 'received',
      method: 'WEIGH-v1', unit, bounds: mass },
    area: { ...common, quantity: 'area', basis: 'chromatographic_area',
      method: 'AREA-v2', unit: '%', bounds: area }
  }
}

export function scaleupFixture(scenario = 'baseline') {
  if (!scaleupScenarios.includes(scenario)) throw new RangeError('Unknown scale-up scenario')
  const target = {
    operator: 'ORG-A', site: 'SITE-A', jurisdiction: 'DEMO-REGION', activity: 'pilot',
    process: 'ROUTE-v3', inventory: 'INV-v2', envelope: 'WINDOW-v3', scale: 'PILOT-B',
    configuration: 'LINE-A-v2', path: 'PATH-A', outlet: 'OUTLET-A', schedule: 'SLOT-1',
    start: '2026-12-16', end: '2026-12-19'
  }
  const steps = [
    { id: 'S1', operation: 'reaction', lot: 'P-01' },
    { id: 'S2', operation: 'isolation', lot: 'P-02', specRef: 'pilot/spec/S2/v2',
      accept: ports('P-01', 'INT-A', 'solution', 'calculated', 'g', [900, 1100], [80, 100]) },
    { id: 'S3', operation: 'finishing', lot: 'P-03', specRef: 'pilot/spec/S3/v2',
      accept: ports('P-02', 'INT-B', 'solid', 'calculated', 'kg', ['0.4', '0.6'], [90, 100]) }
  ]
  const lab = {
    study: 'LAB-01', revision: 'DATA-v2', process: target.process,
    runs: steps.map((step, i) => ({
      step: step.id, lot: 'L-0' + (i + 1), sample: 'SAMPLE-' + (i + 1),
      ref: 'lab/batch/' + step.id + '/v2', state: 'verified', reviewer: 'demo-quality', withdrawn: false
    }))
  }
  const [first, second, third] = lab.runs
  first.output = ports('L-01', 'INT-A', 'solution', 'measured', 'g', [9, 10], [85, 87])
  second.accept = ports('L-01', 'INT-A', 'solution', 'measured', 'mg', [8500, 10500], [80, 100])
  second.output = ports('L-02', 'INT-B', 'solid', 'measured', 'g', [4, 5], [93, 95])
  third.accept = ports('L-02', 'INT-B', 'solid', 'measured', 'g', [4, 6], [90, 100])

  const { start, end, ...assessmentScope } = target
  const bridges = edges.map(({ from, to }, i) => ({
    from, to, ref: 'pilot/assessment/' + from + '/' + to + '/v1',
    policy: scaleupPolicy, reviewer: 'demo-process', state: 'verified', withdrawn: false,
    scope: { ...assessmentScope }, sourceDigest: fingerprint([lab.runs[i], lab.runs[i + 1]]),
    study: lab.study, revision: lab.revision, fromDate: '2026-12-01', until: '2026-12-31',
    projected: i === 0
      ? ports('P-01', 'INT-A', 'solution', 'calculated', 'kg', ['0.95', '1.05'], [83, 88])
      : ports('P-02', 'INT-B', 'solid', 'calculated', 'g', [450, 550], [91, 96])
  }))
  const combined = scenario === 'combined'
  const equipment = equipmentFixture(target, steps, combined ? 'equipment-gap' : scenario)
  const compliance = complianceFixture(target, combined ? 'compliance-gap' : scenario)

  if (scenario === 'handoff-gap' || combined) {
    steps[1].accept.area.method = 'AREA-v3'
    bridges[0].projected.mass.bounds = ['0.85', '1.05']
    bridges.pop()
  }
  if (scenario === 'transfer') {
    target.configuration = 'LINE-B-v1'
    target.path = 'PATH-B'
    target.outlet = 'OUTLET-B'
  }
  bridges.forEach((b, i) => {
    b.pilotDigest = pilotFingerprint(steps[i], steps[i + 1], b.projected)
  })
  return { contract: scaleupContract, policy: scaleupPolicy, synthetic: true,
    id: 'SYNTHETIC-TRANSFER-01', lab, target, steps, bridges, equipment, compliance }
}
