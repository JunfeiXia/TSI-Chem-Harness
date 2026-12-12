// SPDX-License-Identifier: Apache-2.0
// Closed intervals on small, exact decimal quantities. No process simulation.
const units = new Map([
  ['g', ['mass', 0]], ['kg', ['mass', 3]], ['mg', ['mass', -3]], ['%', ['percent', 0]]
])
const quantities = new Map([['component_mass', 'mass'], ['yield', 'percent'], ['area', 'percent']])
const bases = new Map([
  ['component_mass', ['received', 'dry']],
  ['yield', ['isolated_molar', 'assay_molar']],
  ['area', ['chromatographic_area']]
])
const fields = new Set(['material', 'phase', 'quantity', 'basis', 'evidence', 'unit', 'bounds', 'batch', 'method'])
const defined = x => typeof x === 'string' && x.trim() === x &&
  !['', '?', 'unknown', 'n/a', 'null', 'undefined'].includes(x.toLowerCase())

// Compare on a 10^-9 g (or 10^-9 percent) grid. Avoid rounding uncertain endpoints.
function onGrid(value, power) {
  if (typeof value !== 'string' && typeof value !== 'number') return null
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null
  const match = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(String(value))
  if (!match) return null
  const fraction = match[2] || ''
  return BigInt(match[1] + fraction) * 10n ** BigInt(9 + power - fraction.length)
}

// Shared with the lineage ledger. A count is in billionths of a gram.
export function massTicks(amount, unit) {
  const spec = units.get(unit)
  return spec?.[0] === 'mass' ? onGrid(amount, spec[1]) : null
}

function interval(port) {
  const unit = units.get(port?.unit)
  if (!unit || quantities.get(port.quantity) !== unit[0]) return null
  if (!Array.isArray(port.bounds) || port.bounds.length !== 2) return null
  const [low, high] = Array.from(port.bounds, x => onGrid(x, unit[1]))
  if (low == null || high == null || high < low) return null
  if (unit[0] === 'percent' && high > onGrid(100, 0)) return null
  return [low, high]
}

export function compareHandoff(output, requirement) {
  const result = (status, reason) => ({ status, reason })
  for (const field of ['material', 'phase', 'quantity', 'basis', 'evidence']) {
    if ([output, requirement].some(p => !defined(p?.[field]))) {
      return result('UNKNOWN', 'missing_' + field)
    }
  }
  for (const p of [output, requirement]) {
    if (Object.keys(p).some(key => !fields.has(key))) return result('UNKNOWN', 'unsupported_field')
    if (!bases.get(p.quantity)?.includes(p.basis)) return result('UNKNOWN', 'unsupported_basis')
  }
  for (const key of ['batch', 'method']) {
    if (!Object.hasOwn(output, key) && !Object.hasOwn(requirement, key)) continue
    if (!defined(output[key]) || !defined(requirement[key])) return result('UNKNOWN', 'missing_' + key)
    if (output[key] !== requirement[key]) return result('BLOCK', 'different_' + key)
  }
  if (output.evidence !== requirement.evidence ||
      !['measured', 'calculated'].includes(requirement.evidence)) {
    return result('UNKNOWN', 'evidence_not_established')
  }
  const source = interval(output)
  const target = interval(requirement)
  if (!source || !target) return result('UNKNOWN', 'invalid_interval_or_unit')
  for (const field of ['material', 'phase', 'quantity', 'basis']) {
    if (output[field] !== requirement[field]) return result('BLOCK', 'different_' + field)
  }
  if (source[1] < target[0] || source[0] > target[1]) return result('BLOCK', 'disjoint')
  if (source[0] < target[0] || source[1] > target[1]) return result('CONDITIONAL', 'partial_coverage')
  return result('PASS', 'contained')
}
