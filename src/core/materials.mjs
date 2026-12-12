// SPDX-License-Identifier: Apache-2.0
import { materialDossier } from '../providers/materials.mjs'
import { compareHandoff } from './handoff.mjs'
import { token } from './review.mjs'
import { fingerprint } from './transfer.mjs'

const pass = { status: 'PASS', reason: 'verified' }
const missing = reason => ({ status: 'UNKNOWN', reason })
const block = reason => ({ status: 'BLOCK', reason })

function review(record, kind) {
  if (record?.kind !== kind) return missing('invalid_record_role')
  if (!token(record?.reviewer) || record.withdrawn !== false) return missing('unverified_record')
  if (record.state === 'rejected') return block('review_rejected')
  return record.state === 'verified' ? pass : missing('review_pending')
}

function subject(row, evidence, kind) {
  if (!evidence || row.supplier !== evidence.supplier) return missing('source_changed')
  if (row.material !== evidence.material) return block('different_material')
  if (row.lot !== evidence.lot || row.labLot !== evidence.labLot) return missing('lot_changed')
  return review(evidence, kind)
}

function qualify(row, lab, certificate) {
  const result = subject(row, certificate, 'qualification')
  if (result.status !== 'PASS') return result
  if (certificate.spec !== row.spec) return missing('spec_changed')
  if (certificate.method !== row.method) return block('different_method')
  if (!lab || certificate.labDigest !== fingerprint(lab)) return missing('lab_snapshot_changed')
  return subject(row, lab, 'lab')
}

function compareSample(row, spec, output, evidence) {
  const batch = evidence === 'measured' ? row.labLot : row.lot
  const common = { material: row.material, batch, evidence, phase: 'sample', method: row.method }
  const mass = compareHandoff(output?.mass, { ...common, quantity: 'component_mass',
    basis: 'received', unit: 'mg', bounds: spec.mass })
  const area = compareHandoff(output?.area, { ...common, quantity: 'area',
    basis: 'chromatographic_area', unit: '%', bounds: spec.area })
  const checks = [mass, area]
  for (const status of ['BLOCK', 'UNKNOWN', 'CONDITIONAL']) {
    const result = checks.find(v => v.status === status)
    if (result) return { ...result, details: { mass, area } }
  }
  return { status: 'PASS', reason: 'contained' }
}

function handoff(row, spec, lab, bridge, site) {
  const original = subject(row, lab, 'lab')
  const measured = original.status === 'PASS' ? compareSample(row, spec, lab.output, 'measured') : original
  // Never reinterpret a projection for another line as a test on this one.
  // A measured incompatibility remains visible in its own finding.
  const pilot = () => {
    if (!bridge || bridge.site !== site) return missing('scope_changed')
    if (original.status !== 'PASS') return missing('missing_lab_basis')
    if (bridge.labDigest !== fingerprint(lab)) return missing('lab_snapshot_changed')
    const approval = review(bridge, 'projection')
    if (approval.status !== 'PASS') return approval
    if (bridge.pilotDigest !== fingerprint([site, row, spec, bridge.projected])) return missing('pilot_snapshot_changed')
    if (measured.status !== 'PASS') return missing('missing_lab_basis')
    return compareSample(row, spec, bridge.projected, 'calculated')
  }
  return [measured, pilot()]
}

export function assessMaterials(plan, route, options, dossier) {
  const request = materialDossier(plan, route, options)
  const { controlled, records } = dossier ?? request
  const make = options.supply === 'expand'
  const acid = route.steps.find(s => s.product === plan.acid)
  const expected = make ? acid?.inputs[0] : plan.acid
  const leaf = route.leaves.find(l => l.id === expected)
  if (options.supply !== plan.options.supply || make !== Boolean(acid) || controlled !== expected ||
      leaf?.boundary !== (make ? 'catalog' : 'buy-acid')) throw new Error('Inconsistent controlled input')
  const index = new Map(records.map(r => [r.ref, r]))
  const names = new Map(plan.molecules.map(m => [m.id, m.name]))
  const findings = []
  const links = []
  let source
  const refs = (...rows) => rows.filter(Boolean).map(row => row.ref)
  function add(id, step, result, owner, action, refs) {
    findings.push({ id, domain: id.split('.')[0], step, ...result, owner, action, refs })
  }
  // A slot identifies an occurrence in the structural graph. The allocation
  // identifies the actual lot once, even when two positions consume it.
  const slots = new Set()
  const lots = new Set()
  if (index.size !== records.length) throw new Error('Ambiguous material reference')
  for (const row of records.filter(r => r.kind === 'allocation')) {
    const { from, to, positions, material, supplier, lot, labLot, method, spec } = row
    const step = route.steps.find(s => s.id === to)
    const producer = route.steps.find(s => s.product === material)
    if (!step || !names.has(material) || from !== (producer?.id ?? null) ||
        (from ? !step.dependsOn.includes(from) || supplier !== null : !token(supplier)) ||
        ![lot, labLot, method, spec].every(token) || lot === labLot || lots.has(lot) || lots.has(labLot) ||
        !positions.length) throw new Error('Inconsistent material allocation')
    lots.add(lot)
    lots.add(labLot)
    const name = names.get(material)
    const lab = index.get(row.archive + '/lab')
    const certificate = index.get(row.archive + '/qualification')
    if (material === controlled && !from) {
      // Evidence can be replayed independently, but cannot redefine the
      // requested change (e.g. by substituting a complete baseline packet).
      const proposed = request.records.find(r => r.kind === 'allocation' && r.material === controlled)
      if (['ref', 'archive', 'supplier', 'lot', 'labLot', 'spec'].some(k => row[k] !== proposed?.[k])) {
        throw new Error('Mismatched material proposal')
      }
      source = { id: material, name, origin: options.supply === 'expand' ? 'make' : 'buy',
        supplier, lot, spec, scope: options.site, ref: row.ref }
    }
    if (!from) {
      add('supply.' + to + '.' + positions[0], to, qualify(row, lab, certificate), '采购与质量',
        '核对该供应商、批次、规格及方法对应的质量证明和复核记录', refs(row, certificate, lab))
    }
    for (const position of positions) {
      const id = to + '.' + position
      const accept = index.get(row.ref + '/spec-' + position)
      const bridge = index.get(row.archive + '/pilot-' + position)
      if (slots.has(id) || !Number.isInteger(position) || step.inputs[position - 1] !== material ||
          accept?.kind !== 'acceptance' || accept.template !== step.template || accept.product !== step.product ||
          accept.position !== position || accept.spec !== spec) throw new Error('Unbound receiving position')
      slots.add(id)
      const [measured, projected] = handoff(row, accept, lab, bridge, options.site)
      const inputs = refs(row, lab, accept, bridge)
      links.push({ id, from, to, position, material, name, lot, labLot, spec, method,
        refs: refs(row, lab, accept, bridge, certificate) })
      add('handoff.lab.' + id, to, measured, '研发与质量',
        '核对小试样品、实测组分质量和色谱面积与接收规格', refs(row, lab, accept))
      add('handoff.pilot.' + id, to, projected, '工艺工程',
        '按当前产线、批次和接收位置复核小试依据与中试投影', inputs)
    }
  }
  if (!source || slots.size !== route.steps.flatMap(s => s.inputs).length) throw new Error('Incomplete material links')
  return { findings, records, links, source }
}
