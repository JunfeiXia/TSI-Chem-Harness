// SPDX-License-Identifier: Apache-2.0
// Two anonymous, fictional material-accounting steps. No chemical recipe.
export function verificationFixture() {
  const scope = { site: 'S1', line: 'L1', process: 'P1', supplier: 'V1', lot: 'B1', spec: 'Q1' }
  const period = { from: '2026-01-01', until: '2026-12-31' }
  const review = { state: 'verified', reviewer: 'U1', withdrawn: false }
  const record = (ref, fields) => ({ ref, ...review, ...fields })
  const assay = bounds => ({ analyte: 'I1', method: 'M1', unit: '%', bounds })
  const output = (lot, amount) => ({ lot, amount, unit: 'g', assay: assay([1, 2]) })
  function step(n, amount) {
    const asset = 'A' + n
    const step = 'T' + n
    return record('R' + n, {
      id: step, asset, demand: { unit: 'L', bounds: [2, 4] },
      inputs: [{ lot: 'B' + n, amount, unit: 'g', accept: assay([0, 3]) }],
      output: output('B' + (n + 1), amount - 5), residue: { amount: 5, unit: 'g' },
      capability: record('C' + n, { ...scope, asset, step, unit: 'L', bounds: [1, 6] }),
      inspection: record('D' + n, { site: scope.site, line: scope.line, asset, ...period })
    })
  }
  return {
    scope: { ref: 'F1', ...scope, start: '2026-03-01', end: '2026-03-05' },
    source: record('X1', { supplier: scope.supplier, spec: scope.spec, ...output('B1', 100) }),
    supply: [record('V1', { supplier: scope.supplier, lot: scope.lot, spec: scope.spec, ...period })],
    compliance: [record('J1', { ...scope, ...period })],
    steps: [step(1, 100), step(2, 95)]
  }
}
