// SPDX-License-Identifier: Apache-2.0
import { verificationFixture } from './providers/verification.mjs'
import { verifyFacts } from './core/verification.mjs'
import { fingerprint } from './core/transfer.mjs'

// Each public exercise starts from fresh records. The second series has an
// independent process, month, input quantity and number of operations.
function secondSeries(facts) {
  const third = structuredClone(facts.steps[1])
  facts.steps.push(third)
  facts.source.amount = 160
  Object.assign(facts.scope, { process: 'P2', start: '2026-10-01', end: '2026-10-05' })
  facts.compliance[0].process = 'P2'
  facts.steps.forEach((s, i) => {
    const n = i + 1
    Object.assign(s, { ref: 'R' + n, id: 'T' + n, asset: 'A' + n })
    Object.assign(s.inputs[0], { lot: 'B' + n, amount: 160 - i * 5 })
    Object.assign(s.output, { lot: 'B' + (n + 1), amount: 160 - n * 5 })
    Object.assign(s.capability, { ref: 'C' + n, process: 'P2', asset: s.asset, step: s.id })
    Object.assign(s.inspection, { ref: 'D' + n, asset: s.asset })
  })
}

const variants = {
  V01() {},
  V02({ steps }) { steps[1].output.amount = 89 },
  V03({ steps }) { steps[0].output.assay.bounds = [4, 5] },
  V04({ steps }) { steps[0].output.assay = null },
  V05({ steps }) { steps[0].capability.bounds = [5, 7] },
  V06({ steps }) { steps[1].inspection.until = '2026-03-02' },
  V07({ supply }) { supply[0].state = 'pending' },
  V08({ compliance }) { compliance[0].state = 'rejected' },
  V09() {},
  V10({ steps }) { steps[2].inputs[0].amount = 151; steps[2].output.amount = 146 },
  V11({ steps }) { steps[1].output.assay.bounds = [2, 4] },
  V12({ scope }) { scope.supplier = 'V2' },
  V13({ steps }) { steps[2].capability.bounds = [3, 6] },
  V14({ scope }) { scope.line = 'L2' },
  V15({ compliance }) { compliance.push({ ...compliance[0], ref: 'J2', state: 'rejected' }) },
  V16({ steps, supply, compliance }) {
    steps[0].output.assay.bounds = [5, 6]
    steps[2].capability.bounds = [6, 8]
    supply[0].withdrawn = true
    compliance[0].state = 'pending'
  }
}
export const verificationIds = Object.freeze(Object.keys(variants))

export function verificationDemo(caseId) {
  if (!verificationIds.includes(caseId)) throw new RangeError('Unknown verification case')
  const facts = verificationFixture()
  if (caseId >= 'V09') secondSeries(facts)
  variants[caseId](facts)
  const result = verifyFacts(facts)
  const report = { ...result, caseId, synthetic: true, facts,
    gaps: result.findings.filter(f => f.status !== 'PASS') }
  return { ...report, digest: fingerprint(report) }
}
