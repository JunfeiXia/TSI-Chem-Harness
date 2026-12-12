// SPDX-License-Identifier: Apache-2.0
import { compliancePolicy, obligations } from '../core/compliance.mjs'

export function complianceFixture(target, scenario) {
  const applicability = []
  const evidence = []
  for (const { id, fields } of obligations) {
    const record = {
      item: id, policy: compliancePolicy, withdrawn: false, from: target.start, until: target.end,
      scope: Object.fromEntries(fields.map(k => [k, target[k]]))
    }
    const optional = id === 'offsiteWaste'
    applicability.push({
      ...record, ref: 'demo/applicability/' + id, reviewer: 'demo/regulatory',
      state: optional ? 'not_applicable' : 'applies',
      basis: optional ? '虚构的处置清单 W1 显示本次无外送' : '虚构中试范围清单 A1'
    })
    if (!optional) {
      evidence.push({
        ...record, scope: { ...record.scope }, ref: 'demo/evidence/' + id,
        reviewer: 'demo/' + id, kind: 'conclusion', state: 'verified'
      })
    }
  }
  if (scenario === 'compliance-gap') {
    applicability.find(r => r.item === 'operator').state = 'pending'
    evidence.find(r => r.item === 'installation').state = 'rejected'
    evidence.find(r => r.item === 'risk').kind = 'receipt'
    evidence.find(r => r.item === 'discharge').until = target.start
  }
  return { applicability, evidence }
}
