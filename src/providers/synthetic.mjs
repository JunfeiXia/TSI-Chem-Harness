// SPDX-License-Identifier: Apache-2.0
import { checks, contract, policy } from '../core/review.mjs'

export const scenarios = Object.freeze(['baseline', 'transfer', 'conflict', 'unknown'])

export function fixture(scenario) {
  if (!scenarios.includes(scenario)) throw new RangeError('Unknown scenario')
  const request = {
    id: 'EXAMPLE-1', activity: 'pilot', operator: 'ORG-A', site: 'A', process: 'R-v3',
    configuration: 'P1-v2', path: 'line-1', schedule: 'slot-1', outlet: 'D1',
    batch: 'DEMO-01', method: 'M-v1', inventory: 'inventory-v2', envelope: 'conditions-v1',
    scopeConfirmed: true,
    start: '2026-12-16', end: '2026-12-19'
  }
  const records = checks.map(({ id, fields, owner }) => ({
    item: id, ref: 'example/' + id + '/1', reviewer: 'fictional-' + owner,
    scope: Object.fromEntries(fields.map(key => [key, request[key]])),
    state: 'verified', policy, from: '2026-12-01', until: '2026-12-31'
  }))
  const item = id => records.find(r => r.item === id)
  const handoff = item('handoff')
  const port = { material: 'X', quantity: 'component_mass', basis: 'received', phase: 'solid', evidence: 'measured' }
  handoff.output = { ...port, unit: 'g', bounds: ['95', '105'] }
  handoff.required = { ...port, unit: 'kg', bounds: ['0.09', '0.11'] }

  if (scenario === 'transfer') {
    request.configuration = 'P2-v1'
    request.path = 'line-2'
    request.outlet = 'D2'
  } else if (scenario === 'conflict') {
    item('use').state = 'rejected'
    item('shared').state = 'pending'
    handoff.output.phase = 'slurry'
  } else if (scenario === 'unknown') {
    handoff.output.evidence = 'predicted'
    item('inspection').until = '2026-12-17'
    request.scopeConfirmed = false
  }
  return { contract, policy, synthetic: true, request, records }
}

export const synthetic = Object.freeze({ id: 'tsi.synthetic', version: '1', contract, load: fixture })
