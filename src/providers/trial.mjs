// SPDX-License-Identifier: Apache-2.0
import { lotScopes } from '../core/multilot.mjs'

// Fictional accounting records only. Each draw is [origin lot, amount].
// There are no substance identities, reactions or operating conditions.
const routes = {
  R1: {
    raw: [45, 15, 12],
    steps: [
      { draws: [['B1', 45], ['B2', 15]], output: 56, residue: 4 },
      { draws: [['G1', 56], ['B3', 12]], output: 64, residue: 4 },
    ],
  },
  R2: {
    raw: [72, 20, 32, 18],
    steps: [
      { draws: [['B1', 40], ['B2', 20]], output: 55, residue: 5 },
      { draws: [['B1', 32], ['B3', 32]], output: 60, residue: 4 },
      { draws: [['G1', 55], ['G2', 60], ['B4', 18]], output: 125, residue: 8 },
    ],
  },
  R3: {
    raw: [80, 16, 12, 22],
    steps: [
      { draws: [['B1', 80], ['B2', 16]], output: 90, residue: 6 },
      { draws: [['G1', 35], ['B3', 12]], output: 44, residue: 3 },
      { draws: [['G1', 55], ['B4', 22]], output: 73, residue: 4 },
      { draws: [['G2', 44], ['G3', 73]], output: 110, residue: 7 },
    ],
  },
}
const plants = {
  S1: { line: 'L11', start: '2027-02-05', end: '2027-02-07' },
  S2: { line: 'L22', start: '2027-05-15', end: '2027-05-17' },
  S3: { line: 'L33', start: '2027-08-20', end: '2027-08-22' },
}
const period = { from: '2027-01-01', until: '2027-12-31' }
const checked = { state: 'verified', reviewer: 'U21' }
const measured = { analyte: 'I5', method: 'M5', low: '1.2', high: '2.2' }

// A dedicates one asset per step. B reuses its wide-range asset at the end,
// with separate assets for the intermediate branches.
function equipment(site, system, n, last) {
  if (system === 'A') return { asset: 'A' + site + n, min: n + 1, max: n + 5, volumeUnit: 'L' }
  const slot = last ? 1 : n
  const [min, max] = [[1000, 9000], [2000, 6800], [3000, 7600]][slot - 1]
  return { asset: 'H' + site + slot, min, max, volumeUnit: 'mL' }
}

function baseline(number, route, plant, system, mass) {
  const { raw, steps } = routes[route]
  const site = plant.slice(1)
  const application = { ref: 'F1', dossierId: 'E' + (500 + number), kind: 'synthetic', authorizationRef: null,
    site: plant, ...plants[plant], process: route }
  const t = { scope: [application], sources: [], supply: [], steps: [], uses: [],
    equipment: [], inspections: [], compliance: [] }
  raw.forEach((amount, i) => {
    const n = i + 1
    const identity = { supplier: 'V' + site + n, lot: 'B' + n, spec: 'Q' + n }
    t.sources.push({ ref: 'X' + n, ...identity, amount: mass(amount), unit: 'g', ...measured, ...checked })
    t.supply.push({ ref: 'Z' + n, source: 'X' + n, ...identity, ...period, ...checked })
  })
  steps.forEach(({ draws, output, residue }, i) => {
    const n = i + 1
    const step = 'T' + n
    const cap = equipment(site, system, n, n === steps.length)
    t.steps.push({ ref: step, seq: n, asset: cap.asset, lot: 'G' + n, amount: mass(output), residue: mass(residue),
      unit: 'g', ...measured, min: n + 2, max: n + 4, volumeUnit: 'L', ...checked })
    for (const [lot, amount] of draws) {
      t.uses.push({ ref: 'N' + (t.uses.length + 1), step, lot, amount: mass(amount), unit: 'g',
        analyte: 'I5', method: 'M5', low: '1', high: '3' })
    }
    t.equipment.push({ ref: 'C' + n, step, ...cap, ...checked })
    t.inspections.push({ ref: 'D' + n, step, asset: cap.asset, site: plant, line: application.line, ...period, ...checked })
  })
  const scope = lotScopes(t)
  for (const record of t.equipment) record.scopeKey = scope.steps[record.step]
  t.compliance.push({ ref: 'J1', scopeKey: scope.line, ...period, ...checked })
  return { contract: 'tsi.intake/1', tables: t }
}

function row(t, ref) {
  const record = Object.values(t).flat().find(r => r.ref === ref)
  if (!record) throw new Error('Missing trial record ' + ref)
  return record
}
const edit = (t, ref, values) => Object.assign(row(t, ref), values)
function qualify(t, n, values) {
  const { supplier, lot, spec } = row(t, 'X' + n)
  t.supply.push({ ref: 'Y' + n, source: 'X' + n, supplier, lot, spec, ...period, ...checked,
    reviewer: 'U22', ...values })
}
function inspect(t, n, values) {
  const { site, line } = t.scope[0]
  const { ref, asset } = row(t, 'T' + n)
  t.inspections.push({ ref: 'I' + n, step: ref, asset, site, line, ...period, ...checked, reviewer: 'U22', ...values })
}

// Fill only the explicitly requested new attestations. The old ones stay
// on file. Scope generation never selects or alters reference outcomes.
function attest(t, numbers, includeLine = true) {
  const scope = lotScopes(t)
  for (const n of numbers) {
    const { ref, asset } = row(t, 'T' + n)
    t.equipment.push({ ...row(t, 'C' + n), ref: 'W' + n, asset, scopeKey: scope.steps[ref], reviewer: 'U22' })
  }
  if (includeLine) t.compliance.push({ ref: 'J2', scopeKey: scope.line, ...period, ...checked, reviewer: 'U22' })
}

// Explicit, predeclared case keys. The short names expand to stable check IDs.
const [fit1, fit2, fit3, fit4] = [1, 2, 3, 4].map(n => 'equipment.fit.T' + n)
const [d1, d2, d3, d4] = [1, 2, 3, 4].map(n => 'equipment.inspection.T' + n)
const [q1, q2, q3, q4] = [1, 2, 3, 4].map(n => 'supply.qualification.X' + n)
const line = 'compliance.scope'
const ready = refs => ({ status: 'REVIEWABLE', blocks: [], unresolved: [], refs: refs.toSorted() })
const gap = (refs, unresolved) => ({ status: 'NEEDS_REVIEW', blocks: [],
  unresolved: unresolved.toSorted(), refs: refs.toSorted() })
const stop = (refs, blocks, gaps = []) => ({ status: 'CONFLICT', blocks: blocks.toSorted(),
  unresolved: [...blocks, ...gaps].sort(), refs: refs.toSorted() })

function serial(add) {
  add('S1', 'A', 27, 1, ready(['X2', 'Y2', 'N2']), t => {
    edit(t, 'X2', { supplier: 'V84', lot: 'B15' })
    edit(t, 'N2', { lot: 'B15' })
    qualify(t, 2)
    attest(t, [1, 2])
  })
  add('S1', 'A', 14, 3, gap(['T1', 'C1'], [fit1]), t => edit(t, 'C1', { min: 4 }))
  add('S1', 'A', 36, 2, stop(['F1', 'J1', 'D2'], [line], [d2]), t => {
    edit(t, 'J1', { state: 'rejected' })
    edit(t, 'D2', { until: t.scope[0].start })
  })
  add('S1', 'B', 19, 2, ready(['T2', 'W2', 'J2']), t => {
    edit(t, 'T2', { min: 5, max: 8 })
    attest(t, [2])
  })
  add('S1', 'B', 24, 1, gap(['X1', 'N1', 'Z1'], ['impurity.N1', q1]), t => {
    edit(t, 'X1', { analyte: null, method: null, low: null, high: null })
    edit(t, 'Z1', { reviewer: null })
  })
  add('S1', 'B', 28, 3, stop(['T1', 'N3'], ['impurity.N3']), t => edit(t, 'N3', { method: 'M7' }))

  add('S2', 'A', 43, 3, ready(['F1', 'J1', 'D1']), t => {
    edit(t, 'F1', { start: '2027-05-16' })
    const { start, end } = t.scope[0]
    for (const ref of ['J1', 'D1']) edit(t, ref, { from: start, until: end })
  })
  add('S2', 'A', 4, 2, gap(['X3', 'Z3', 'C2'], [q3, fit2, line]), t => {
    edit(t, 'X3', { supplier: 'V91', lot: 'B17', spec: 'Q9' })
    edit(t, 'N4', { lot: 'B17' })
  })
  add('S2', 'A', 46, 1, stop(['X3', 'N4', 'T2'], ['balance.allocation.B3']), (t, mass) => {
    edit(t, 'N4', { amount: mass(13) })
    edit(t, 'T2', { residue: mass(5) })
    attest(t, [2])
  })
  add('S2', 'B', 54, 1, ready(['T1', 'N3']), t => {
    for (const ref of ['T1', 'N3']) edit(t, ref, { low: '0.9', high: '2.4' })
  })
  add('S2', 'B', 45, 2, gap(['J1', 'J2', 'D2'], [line, d2]), t => {
    attest(t, [])
    edit(t, 'D2', { state: 'withdrawn' })
  })
  add('S2', 'B', 16, 3, stop(['T2', 'C2', 'D1'], [fit2, d1]), t => {
    edit(t, 'C2', { min: 7000 })
    edit(t, 'D1', { state: 'rejected' })
  })

  add('S3', 'A', 11, 2, ready(['T1', 'W1', 'I1']), t => {
    edit(t, 'T1', { asset: 'A38' })
    inspect(t, 1)
    attest(t, [1, 2])
  })
  add('S3', 'A', 7, 3, gap(['Z2', 'Y2', 'C2'], [q2, fit2]), t => {
    qualify(t, 2, { from: t.scope[0].end })
    edit(t, 'C2', { scopeKey: null })
  })
  add('S3', 'A', 25, 1, stop(['T1', 'N1', 'N2'], ['balance.step.T1']), (t, mass) => {
    edit(t, 'T1', { residue: mass(3) })
    attest(t, [1, 2])
  })
  add('S3', 'B', 50, 3, ready(['X3', 'N4', 'T2']), (t, mass) => {
    for (const ref of ['X3', 'N4']) edit(t, ref, { amount: mass(14) })
    edit(t, 'T2', { amount: mass(66) })
    attest(t, [2])
  })
  add('S3', 'B', 52, 1, gap(['Z2', 'J1'], [q2, line]), t => {
    edit(t, 'Z2', { from: t.scope[0].end })
    edit(t, 'J1', { scopeKey: null })
  })
  add('S3', 'B', 20, 2, stop(['X1', 'N1', 'Z3'], ['impurity.N1', q3]), t => {
    edit(t, 'X1', { low: '4', high: '5' })
    edit(t, 'Z3', { state: 'rejected' })
  })
}

function parallel(add) {
  add('S1', 'A', 37, 2, ready(['N1', 'N3', 'X1']), (t, mass) => {
    edit(t, 'N1', { amount: mass(38) })
    edit(t, 'N3', { amount: mass(34) })
    edit(t, 'T1', { residue: mass(3) })
    edit(t, 'T2', { residue: mass(6) })
    attest(t, [1, 2, 3])
  })
  add('S1', 'A', 23, 3, gap(['C2', 'T2', 'D3'], [fit2, d3]), t => {
    edit(t, 'C2', { max: 5 })
    edit(t, 'D3', { state: 'withdrawn' })
  })
  add('S1', 'A', 34, 1, stop(['X1', 'N1', 'N3'], ['impurity.N1', 'impurity.N3']), t => {
    edit(t, 'X1', { low: '4', high: '5' })
  })
  add('S1', 'B', 18, 3, ready(['X4', 'Y4', 'W3']), t => {
    edit(t, 'X4', { supplier: 'V86', spec: 'Q8' })
    qualify(t, 4)
    attest(t, [3])
  })
  add('S1', 'B', 38, 2, gap(['T2', 'C2', 'D2'], [fit2, d2, fit3, line]), t => {
    edit(t, 'T2', { asset: 'H44' })
  })
  add('S1', 'B', 3, 1, stop(['X1', 'N3', 'Z3'], ['balance.allocation.B1'], [q3]), (t, mass) => {
    edit(t, 'N3', { amount: mass(33) })
    edit(t, 'T2', { residue: mass(5) })
    edit(t, 'Z3', { state: 'pending' })
    attest(t, [2, 3])
  })

  add('S2', 'A', 35, 2, ready(['C3', 'D3', 'I3']), t => {
    edit(t, 'C3', { min: 5, max: 7 })
    edit(t, 'D3', { until: '2027-05-14', state: 'rejected' })
    inspect(t, 3, { from: '2027-05-15' })
  })
  add('S2', 'A', 44, 1, gap(['X1', 'N1', 'N3'], ['balance.allocation.B1']), (t, mass) => {
    edit(t, 'X1', { amount: mass(73) })
    attest(t, [1, 2, 3])
  })
  add('S2', 'A', 8, 3, stop(['J1', 'J2', 'Z2'], [line, q2]), t => {
    attest(t, [])
    edit(t, 'J2', { state: 'rejected' })
    edit(t, 'Z2', { state: 'rejected' })
  })
  add('S2', 'B', 39, 3, ready(['F1', 'W3', 'J2']), t => {
    edit(t, 'F1', { process: 'P21' })
    attest(t, [1, 2, 3])
  })
  add('S2', 'B', 2, 1, gap(['X1', 'N1', 'N3'], ['impurity.N1']), t => {
    edit(t, 'X1', { high: '3.6' })
    edit(t, 'N3', { high: '4' })
  })
  add('S2', 'B', 13, 2, stop(['D1', 'C2', 'T2'], [d1, fit2]), t => {
    edit(t, 'D1', { state: 'rejected' })
    edit(t, 'C2', { min: 1000, max: 3000 })
  })

  add('S3', 'A', 12, 1, ready(['T1', 'T2', 'W3']), t => {
    edit(t, 'T1', { asset: 'A32' })
    edit(t, 'T2', { asset: 'A31' })
    inspect(t, 1)
    inspect(t, 2)
    attest(t, [1, 2, 3])
  })
  add('S3', 'A', 48, 2, gap(['J1', 'Z3'], [line, q3]), t => {
    edit(t, 'J1', { state: 'withdrawn' })
    edit(t, 'Z3', { until: '2027-08-19' })
  })
  add('S3', 'A', 6, 3, stop(['T2', 'N6'], ['balance.allocation.G2']), (t, mass) => {
    edit(t, 'T2', { amount: mass(59), residue: mass(5) })
    attest(t, [2, 3])
  })
  add('S3', 'B', 53, 1, ready(['X2', 'N2', 'Z2']), t => {
    for (const ref of ['X2', 'N2']) edit(t, ref, { method: 'M8' })
    edit(t, 'Z2', { until: t.scope[0].end })
  })
  add('S3', 'B', 9, 3, gap(['F1', 'D1', 'J2'], [d1, line]), t => {
    edit(t, 'F1', { line: 'L91' })
    attest(t, [1, 2, 3])
    inspect(t, 2)
    inspect(t, 3)
    edit(t, 'J2', { from: t.scope[0].end })
  })
  add('S3', 'B', 41, 2, stop(['T1', 'N5', 'N6'], ['impurity.N5'], ['impurity.N6']), t => {
    edit(t, 'T1', { low: '4', high: '5' })
    edit(t, 'N6', { low: '1.7' })
  })
}

function splitMerge(add) {
  add('S1', 'A', 51, 1, ready(['T1', 'N3', 'N5']), (t, mass) => {
    edit(t, 'N3', { amount: mass(36) })
    edit(t, 'N5', { amount: mass(54) })
    edit(t, 'T2', { residue: mass(4) })
    edit(t, 'T3', { residue: mass(3) })
    attest(t, [2, 3, 4])
  })
  add('S1', 'A', 49, 2, gap(['T1', 'N3', 'N5'], ['impurity.N5']), t => {
    edit(t, 'T1', { high: '3.5' })
    edit(t, 'N3', { high: '3.8' })
  })
  add('S1', 'A', 33, 3, stop(['N3', 'N5', 'I4'], ['balance.allocation.G1', d4]), (t, mass) => {
    edit(t, 'N3', { amount: mass(36) })
    edit(t, 'T2', { residue: mass(4) })
    inspect(t, 4, { state: 'rejected' })
    attest(t, [2, 4])
  })
  add('S1', 'B', 31, 2, ready(['C2', 'T2', 'N7']), t => {
    edit(t, 'C2', { min: 4000, max: 6000 })
    for (const ref of ['T2', 'N7']) edit(t, ref, { low: '1.1', high: '2.1' })
  })
  add('S1', 'B', 21, 3, gap(['X4', 'C4', 'J1'], [fit4, line]), t => {
    edit(t, 'X4', { spec: 'Q8' })
    qualify(t, 4)
    attest(t, [3], false)
  })
  add('S1', 'B', 10, 1, stop(['X3', 'N4'], ['supply.source.X3'], ['balance.allocation.B3', 'impurity.N4']), t => {
    edit(t, 'X3', { state: 'rejected' })
  })

  add('S2', 'A', 30, 3, ready(['F1', 'I4', 'J2']), t => {
    edit(t, 'F1', { line: 'L92' })
    attest(t, [1, 2, 3, 4])
    for (const n of [1, 2, 3, 4]) inspect(t, n)
  })
  add('S2', 'A', 1, 1, gap(['F1', 'D2', 'D3'], [d2, d3]), t => {
    edit(t, 'D2', { until: t.scope[0].start })
    edit(t, 'D3', { from: t.scope[0].end })
  })
  add('S2', 'A', 47, 2, stop(['C3', 'C4', 'J1'], [fit3, fit4], [line]), t => {
    edit(t, 'C3', { state: 'rejected' })
    edit(t, 'C4', { min: 1, max: 5 })
    edit(t, 'J1', { until: '2027-05-14' })
  })
  add('S2', 'B', 17, 1, ready(['Y4', 'W3', 'I3']), t => {
    edit(t, 'X4', { supplier: 'V88' })
    qualify(t, 4)
    edit(t, 'T3', { asset: 'H28' })
    inspect(t, 3)
    attest(t, [3, 4])
  })
  add('S2', 'B', 40, 3, gap(['T2', 'N7', 'Z4'], ['balance.allocation.G2', q4]), (t, mass) => {
    edit(t, 'N7', { amount: mass(43) })
    edit(t, 'T4', { residue: mass(6) })
    edit(t, 'Z4', { reviewer: null })
    attest(t, [4])
  })
  add('S2', 'B', 5, 2, stop(['T1', 'N3', 'N5'], ['impurity.N3', 'impurity.N5']), t => {
    edit(t, 'N3', { method: 'M9' })
    edit(t, 'N5', { analyte: 'I9' })
  })

  add('S3', 'A', 42, 2, ready(['N7', 'N8', 'T4']), (t, mass) => {
    edit(t, 'T2', { amount: mass(43), residue: mass(4) })
    edit(t, 'T3', { amount: mass(74), residue: mass(3) })
    edit(t, 'N7', { amount: mass(43) })
    edit(t, 'N8', { amount: mass(74) })
    attest(t, [2, 3, 4])
  })
  add('S3', 'A', 15, 1, gap(['X1', 'N1', 'J1'], ['supply.source.X1', 'balance.allocation.B1', 'impurity.N1', line]), t => {
    edit(t, 'X1', { state: 'withdrawn' })
    edit(t, 'J1', { state: 'pending' })
  })
  add('S3', 'A', 22, 3, stop(['D4', 'J1'], [d4, line]), t => {
    edit(t, 'D4', { state: 'rejected' })
    edit(t, 'J1', { state: 'rejected' })
  })
  add('S3', 'B', 26, 3, ready(['J1', 'J2', 'D4']), t => {
    edit(t, 'J1', { until: '2027-08-19' })
    attest(t, [])
    edit(t, 'J2', { from: t.scope[0].start })
    edit(t, 'D4', { from: t.scope[0].start, until: t.scope[0].end })
  })
  add('S3', 'B', 32, 2, gap(['C1', 'C4', 'W4'], [fit1, fit4]), t => {
    edit(t, 'C1', { reviewer: null })
    attest(t, [4], false)
  })
  add('S3', 'B', 29, 1, stop(['N8', 'T4', 'Y1'], ['balance.step.T4', 'balance.allocation.G3', q1]), (t, mass) => {
    edit(t, 'N8', { amount: mass(74) })
    qualify(t, 1, { state: 'rejected' })
    attest(t, [4])
  })
}

export function trialCases() {
  const cases = []
  // IDs were shuffled once, independently of case decisions. Within each
  // route each decision occurs twice at each of the three inventory scales.
  for (const [route, build] of Object.entries({ R1: serial, R2: parallel, R3: splitMerge })) {
    build((plant, system, number, scale, expected, revise) => {
      const id = 'T' + String(number).padStart(3, '0')
      const mass = units => String(units * scale)
      const before = baseline(number, route, plant, system, mass)
      const after = structuredClone(before)
      revise(after.tables, mass)
      cases.push({ id, route, plant, system, before, after, expected })
    })
  }
  return cases.sort((a, b) => (a.id > b.id) - (a.id < b.id))
}
