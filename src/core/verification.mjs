// SPDX-License-Identifier: Apache-2.0
import { compareHandoff, massTicks } from './handoff.mjs'
import { day, summarize } from './review.mjs'

// Closed, bounded data only. Read data descriptors rather than executing
// getters on reviewer-provided inputs. No arbitrary notes or external paths.
const code = x => typeof x === 'string' && /^[A-Z]{1,4}[0-9]{1,8}$/.test(x)
const number = x => typeof x === 'string' ? /^\d{1,12}(?:\.\d{1,6})?$/.test(x)
  : Number.isSafeInteger(x) && x >= 0 && x < 1e12
const field = (obj, key) => {
  const d = Object.getOwnPropertyDescriptor(obj, key)
  return d?.enumerable && Object.hasOwn(d, 'value') ? d.value : undefined
}
const list = (item, min = 0, max = 16) => x => {
  if (!Array.isArray(x) || Object.getPrototypeOf(x) !== Array.prototype ||
      x.length < min || x.length > max || Reflect.ownKeys(x).length !== x.length + 1) return false
  for (let i = 0; i < x.length; i++) if (!item(field(x, i))) return false
  return true
}
const shape = (fields, required = []) => x => {
  if (!x || typeof x !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(x))) return false
  if (required.some(k => !Object.hasOwn(x, k) || field(x, k) == null)) return false
  return Reflect.ownKeys(x).every(k => {
    const v = field(x, k)
    return Object.hasOwn(fields, k) && (v === null || fields[k](v))
  })
}
const unit = x => ['mg', 'g', 'kg', '%', 'L', 'mL'].includes(x)
const mass = { amount: number, unit }
const interval = { unit, bounds: list(number, 2, 2) }
const assay = shape({ analyte: code, method: code, ...interval })
const output = { lot: code, ...mass, assay }
const receipt = { ref: code, reviewer: code, withdrawn: x => typeof x === 'boolean',
  state: x => ['verified', 'pending', 'rejected'].includes(x) }
const period = { from: day, until: day }
const material = { supplier: code, lot: code, spec: code }
const scope = { site: code, line: code, process: code, ...material }
const request = { ref: code, ...scope, start: day, end: day }
const step = shape({
  ...receipt, id: code, asset: code, demand: shape(interval),
  inputs: list(shape({ lot: code, ...mass, accept: assay }, ['lot']), 1),
  output: shape(output, ['lot']), residue: shape(mass),
  capability: shape({ ...receipt, ...scope, asset: code, step: code, ...interval }, ['ref']),
  inspection: shape({ ...receipt, site: code, line: code, asset: code, ...period }, ['ref'])
}, ['ref', 'id', 'inputs'])
const valid = shape({
  scope: shape(request, Object.keys(request)),
  source: shape({ ...receipt, ...material, ...output }, ['ref', 'lot']),
  supply: list(shape({ ...receipt, ...material, ...period }, ['ref'])),
  compliance: list(shape({ ...receipt, ...scope, ...period }, ['ref'])),
  steps: list(step, 2)
}, ['scope', 'steps'])

const pass = reason => ({ status: 'PASS', reason })
const missing = reason => ({ status: 'UNKNOWN', reason })
const block = reason => ({ status: 'BLOCK', reason })
const partial = reason => ({ status: 'CONDITIONAL', reason })
const unverified = missing('unverified_record')
const stale = missing('scope_changed')
const current = (row, target, fields) => row && fields.every(k => target[k] && row[k] === target[k])
const attested = row => row?.reviewer && row.withdrawn === false
const verified = row => attested(row) && row.state === 'verified'
const veto = row => attested(row) && row.state === 'rejected'

function scoped(rows, target, fields) {
  const matches = rows.filter(r => current(r, target, fields))
  if (!matches.length) return rows.length ? stale : missing('missing_record')
  const active = matches.filter(r => r.from && r.until && r.from <= r.until &&
    r.from <= target.end && r.until >= target.start)
  if (active.some(veto)) return block('explicit_rejection')
  if (!active.length) return missing('outside_or_missing_window')
  if (active.length > 1 || matches.some(r => !r.from || !r.until || r.from > r.until)) {
    return missing('ambiguous_records')
  }
  const [record] = active
  if (!verified(record)) return unverified
  if (record.from > target.start || record.until < target.end) return partial('incomplete_window')
  return pass('scope_covered')
}

// Whole L or mL, as in the pilot model. Require one joint capability record.
function volume(row) {
  if (!row?.bounds || !['mL', 'L'].includes(row.unit)) return
  const [lo, hi] = row.bounds.map(n => Number.isSafeInteger(n) && n > 0 && n * (row.unit === 'L' ? 1000 : 1))
  if (lo && hi && lo <= hi) return [lo, hi]
}
function fit(row, target, scopeFields = Object.keys(scope)) {
  const { capability, demand, id, asset } = row
  if (!capability) return missing('missing_capability')
  if (!current(capability, { ...target, step: id, asset }, [...scopeFields, 'step', 'asset'])) return stale
  if (veto(capability)) return block('explicit_rejection')
  if (!verified(row) || !verified(capability)) return unverified
  const need = volume(demand)
  const have = volume(capability)
  if (!need || !have) return missing('invalid_volume_or_unit')
  if (need[0] > have[1] || need[1] < have[0]) return block('disjoint_volume')
  if (need[0] < have[0] || need[1] > have[1]) return partial('partial_volume')
  return pass('volume_covered')
}

function handoff(origin, input, receiver) {
  if (!origin) return missing('missing_origin')
  if (!origin.trusted || !verified(receiver)) return unverified
  if (!origin.port.assay || !input.accept) return missing('missing_assay_or_limits')
  const port = ({ analyte, method, unit, bounds }) => ({
    material: analyte, phase: 'sample', quantity: 'area', basis: 'chromatographic_area',
    evidence: 'measured', batch: input.lot, method, unit, bounds
  })
  return compareHandoff(port(origin.port.assay), port(input.accept))
}

const ticks = port => massTicks(port?.amount, port?.unit)
function reconcile(row) {
  if (veto(row)) return block('explicit_rejection')
  if (!verified(row)) return unverified
  const inputs = row.inputs.map(ticks)
  const output = ticks(row.output)
  const residue = ticks(row.residue)
  if (inputs.includes(0n) || output === 0n) return block('zero_mass')
  if (inputs.includes(null) || output == null || residue == null) return missing('invalid_mass_or_unit')
  return inputs.reduce((a, b) => a + b, 0n) === output + residue
    ? pass('balanced') : block('unbalanced_step')
}

// Even if other uses have missing evidence, a verified subtotal exceeding
// the verified stock is already a conflict. Unknowns never trigger a veto.
function allocation({ port, trusted, uses }) {
  if (!trusted) return unverified
  const available = ticks(port)
  if (available == null) return missing('invalid_mass_or_unit')
  if (!available) return block('zero_mass')
  const known = uses.map(({ row, input }) => verified(row) ? ticks(input) : null)
  const sum = known.reduce((a, b) => a + (b ?? 0n), 0n)
  if (sum > available) return block('overdrawn_lot')
  if (known.includes(null)) return missing('unverified_allocation')
  return sum === available ? pass('allocated') : missing('unaccounted_remainder')
}

// Internal checks shared by the nested single-source and tabular multi-lot
// contracts. Both callers validate the input and supply the evidence scope.
export { allocation, fit, handoff, reconcile, scoped, verified, veto }

const distinct = values => new Set(values).size === values.length

export function verifyFacts(facts) {
  if (!valid(facts) || facts.scope.start > facts.scope.end) throw new TypeError('Invalid verification facts')
  const { scope: target, source, steps } = facts
  const supply = facts.supply ?? []
  const compliance = facts.compliance ?? []
  const rows = [target, source, ...supply, ...compliance,
    ...steps.flatMap(r => [r, r.capability, r.inspection])].filter(Boolean)
  const lots = new Map()
  const findings = []
  function add(domain, key, step, result, records) {
    const refs = [...new Set([target, ...records].filter(Boolean).map(r => r.ref))]
    findings.push({ id: domain + '.' + key, domain, step, ...result, refs })
  }
  if (!distinct(rows.map(r => r.ref)) || !distinct(steps.map(r => r.id))) {
    throw new TypeError('Duplicate verification reference or step')
  }
  const sourceMatches = current(source, target, Object.keys(material))
  const sourceStatus = !source ? missing('missing_source') : !sourceMatches ? stale :
    veto(source) ? block('explicit_rejection') : verified(source) ? pass('source_verified') : unverified
  add('supply', 'source', null, sourceStatus, [source])
  add('supply', 'qualification', null, scoped(supply, target, Object.keys(material)), supply)
  add('compliance', 'scope', null, scoped(compliance, target, Object.keys(scope)), compliance)

  function register(row, port, index, trusted) {
    if (!port) return
    if (lots.has(port.lot)) throw new TypeError('Duplicate verification lot')
    lots.set(port.lot, { row, port, index, trusted, uses: [] })
  }
  register(source, source, -1, sourceStatus.status === 'PASS')
  steps.forEach((row, i) => register(row, row.output, i, verified(row)))
  steps.forEach((row, i) => {
    const { id, inspection } = row
    add('balance', 'step.' + id, id, reconcile(row), [row])
    row.inputs.forEach((input, j) => {
      const origin = lots.get(input.lot)
      const key = id + '.' + (j + 1)
      const refs = [row, origin?.row]
      origin?.uses.push({ row, input })
      const dependency = !origin ? missing('missing_origin') :
        !origin.trusted || !verified(row) ? unverified :
          origin.index >= i ? block('invalid_lot_order') : pass('prior_lot')
      add('balance', 'input.' + key, id, dependency, refs)
      add('impurity', key, id, handoff(origin, input, row), refs)
    })
    add('equipment', 'fit.' + id, id, fit(row, target), [row, row.capability])
    add('equipment', 'inspection.' + id, id,
      scoped(inspection ? [inspection] : [], { ...target, asset: row.asset }, ['site', 'line', 'asset']),
      [row, inspection])
  })
  for (const [lot, entry] of lots) {
    if (entry.index === steps.length - 1 && !entry.uses.length) continue
    add('balance', 'allocation.' + lot, entry.row.id ?? null, allocation(entry),
      [entry.row, ...entry.uses.map(u => u.row)])
  }
  const domains = Object.fromEntries(['balance', 'impurity', 'equipment', 'supply', 'compliance'].map(d =>
    [d, summarize(findings.filter(f => f.domain === d))]))
  return { contract: 'tsi.verification/1', authorized: false, status: summarize(findings), domains, findings }
}
