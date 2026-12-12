// SPDX-License-Identifier: Apache-2.0
import { fingerprint } from '../core/transfer.mjs'

// Fictional QC samples only. These intervals are neither process charges
// nor measurements from the literature or the structure catalogue.
function sample(material, batch, evidence, mass, area) {
  const base = { material, batch, evidence, phase: 'sample', method: 'QC-demo-1' }
  return {
    mass: { ...base, quantity: 'component_mass', basis: 'received', unit: 'mg', bounds: mass },
    area: { ...base, quantity: 'area', basis: 'chromatographic_area', unit: '%', bounds: area }
  }
}

function identity(material, from, revision) {
  const label = from ? 'internal-' + material : revision + '-' + material
  return { material, supplier: from ? null : 'V' + revision, labLot: 'L' + label, lot: 'P' + label }
}

export function materialDossier(plan, route, { supply, change }) {
  const make = supply === 'expand'
  const acidStep = route.steps.find(s => s.product === plan.acid)
  if (plan.options.supply !== supply || make !== Boolean(acidStep)) throw new Error('Inconsistent acid boundary')
  const controlled = make ? acidStep.inputs[0] : plan.acid
  const records = []
  const prefix = ['mat', plan.targetId, route.id, supply].join('/')
  const producers = new Map()
  for (const step of route.steps) {
    for (const material of new Set(step.inputs)) {
      const from = producers.get(material) ?? null
      const positions = step.inputs.flatMap((key, i) => key === material ? [i + 1] : [])
      const variant = material === controlled ? change : 'baseline'
      const revision = ['supplier', 'requalified'].includes(variant) ? 2 : 1
      const spec = variant === 'spec' ? 'S2' : 'S1'
      const approved = variant === 'requalified' ? 2 : 1
      const base = prefix + '/' + step.id + '.' + positions[0] + '/rev' + approved
      const proposal = ['supplier', 'spec'].includes(variant) ? base + '/' + variant : base
      const allocation = { ref: proposal, archive: base, kind: 'allocation', from, to: step.id, positions,
        ...identity(material, from, revision), spec, method: 'QC-demo-1' }
      // A new proposal keeps the previous records for inspection. Changing the
      // route boundary cannot turn an in-house record into a vendor certificate.
      const internal = from || (!make && material === controlled && variant !== 'requalified')
      const old = identity(material, internal, approved)
      const review = { reviewer: 'demo-QA', state: 'verified', withdrawn: false }
      const lab = { ref: base + '/lab', kind: 'lab', ...review, ...old,
        output: sample(material, old.labLot, 'measured', [101, 103], [91, 93]) }
      const all = [allocation, lab]
      if (!from) {
        all.push({ ref: base + '/qualification', kind: 'qualification', ...review, ...old,
          spec: 'S1', method: 'QC-demo-1', labDigest: fingerprint(lab) })
      }
      for (const position of positions) {
        const accept = { ref: proposal + '/spec-' + position, kind: 'acceptance', template: step.template,
          product: step.product, position, spec, mass: [98, 105], area: spec === 'S2' ? [96, 100] : [88, 100] }
        const projected = sample(material, old.lot, 'calculated', [100, 104], [90, 94])
        const prior = { ...allocation, ref: base, ...old, spec: 'S1' }
        const priorSpec = { ...accept, ref: base + '/spec-' + position, spec: 'S1', area: [88, 100] }
        const bridge = { ref: base + '/pilot-' + position, kind: 'projection', ...review, site: 'original',
          labDigest: fingerprint(lab), pilotDigest: fingerprint(['original', prior, priorSpec, projected]), projected }
        all.push(accept, bridge)
      }
      records.push(...all)
    }
    producers.set(step.product, step.id)
  }
  return { controlled, records }
}
