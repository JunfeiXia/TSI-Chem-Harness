// SPDX-License-Identifier: Apache-2.0
import { scaleupFixture } from './scaleup.mjs'
import { subjectDigest } from '../core/ledger.mjs'

export const lineageScenarios = Object.freeze([
  'baseline', 'overdraw', 'merge-mismatch', 'recycle-gap', 'rework-loop',
  'resource-clash', 'transfer', 'combined'
])

// The ledger follows one fictional component on one mass basis. Each material
// movement is recorded exactly once, including the non-reusable remainder.
export function lineageFixture(scenario = 'baseline') {
  if (!lineageScenarios.includes(scenario)) throw new RangeError('Unknown lineage scenario')
  const pilot = scaleupFixture(scenario === 'combined' ? 'compliance-gap' : 'baseline')
  const { target } = pilot
  const { site, process, configuration, path, schedule, start, end } = target
  const scope = { site, process, configuration, path, schedule, start, end }
  const input = (lot, amount, unit = 'g') => ({ lot, amount, unit })
  const output = (lot, amount, disposition = 'intermediate', unit = 'g') => ({
    ...input(lot, amount, unit), material: 'DEMO-X', phase: 'solid',
    basis: 'dry', method: 'METHOD-1', disposition
  })
  const review = ref => ({
    ref, state: 'verified', reviewer: 'DEMO-QA', withdrawn: false, scope: { ...scope }
  })
  const sources = [
    { ...output('P-03', 1, 'intermediate', 'kg'), review: { ...review('input/01'), lot: 'P-03' } },
    { ...output('EXT', 100), review: { ...review('input/02'), lot: 'EXT' } }
  ]
  const event = (id, kind, inputs, outputs) => ({
    id, kind, inputs, outputs,
    review: { ...review('assessment/' + id), event: id, kind }
  })
  const events = [
    event('E1', 'split', [input('P-03', 1000)], [output('A', 600), output('B', 400)]),
    event('E2', 'merge', [input('A', 600), input('EXT', 100)], [output('C', 700)]),
    event('E3', 'rework', [input('B', 400)], [output('D', 400)]),
    event('E4', 'recover', [input('D', 400)], [output('R', 350), output('W', 50, 'residue')]),
    event('E5', 'merge', [input('C', 700), input('R', 350)], [output('F', '1.05', 'product', 'kg')])
  ]
  const task = (event, asset, start, end, load) => ({ event, asset, start, end, load })
  const plan = {
    ...review('schedule/01'), slots: 8, capacity: 10, unit: 'slot',
    reservations: [{ ref: 'reservation/01', start: 2, end: 3, load: 2 }],
    tasks: [task('E1', 'U1', 1, 1, 3), task('E2', 'U2', 2, 4, 4),
      task('E3', 'U3', 2, 3, 3), task('E4', 'U4', 4, 5, 3), task('E5', 'U2', 6, 7, 4)]
  }

  const combined = scenario === 'combined'
  if (scenario === 'overdraw' || combined) events[2].inputs[0].lot = 'A'
  if (scenario === 'merge-mismatch' || combined) sources[1].basis = 'received'
  if (scenario === 'recycle-gap' || combined) events[3].review.state = 'pending'
  if (scenario === 'rework-loop') events[2].inputs[0].lot = 'R'
  if (scenario === 'resource-clash' || combined) {
    plan.tasks[2].asset = 'U2'
    plan.reservations[0].load = 4
  }
  if (scenario === 'transfer') {
    target.configuration = 'LINE-B-v1'
    target.path = 'PATH-B'
    target.outlet = 'OUTLET-B'
  }
  for (const item of [...sources, ...events]) item.review.digest = subjectDigest(item)
  return {
    contract: 'tsi.lineage/1', policy: 'synthetic-lineage/1', synthetic: true,
    pilot, sources, events, plan
  }
}
