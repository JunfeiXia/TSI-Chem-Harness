// SPDX-License-Identifier: Apache-2.0
import { massTicks } from './handoff.mjs'
import { day, token } from './review.mjs'
import { fingerprint } from './transfer.mjs'

const identity = ['material', 'phase', 'basis', 'method']
const scopeFields = ['site', 'process', 'configuration', 'path', 'schedule', 'start', 'end']

// Freeze the measured facts separately from the reviewer and decision.
export function subjectDigest({ review, ...facts }) {
  return fingerprint(facts)
}
const stages = {
  split: (a, b) => a === 1 && b > 1,
  merge: (a, b) => a > 1 && b === 1,
  rework: (a, b) => a === 1 && b === 1,
  recover: (a, b) => a === 1 && b >= 2
}
const block = reason => ['BLOCK', reason]
const missing = reason => ['UNKNOWN', reason]
const pass = reason => ['PASS', reason]
const mass = x => massTicks(x.amount, x.unit)
const gram = ticks => ticks == null ? null :
  (ticks / 1000000000n + '.' + String(ticks % 1000000000n).padStart(9, '0')).replace(/\.?0+$/, '')

function sum(items) {
  let total = 0n
  for (const item of items) {
    const value = mass(item)
    if (value == null) return null
    total += value
  }
  return total
}

function evidence(record, target, item) {
  if (!token(record?.ref) || !token(record.reviewer) || record.withdrawn !== false) {
    return missing('unverified_record')
  }
  const scope = record.scope
  if (!day(target.start) || !day(target.end) || target.start > target.end ||
      scopeFields.some(k => !token(target[k]) || scope?.[k] !== target[k]) ||
      Object.keys(scope).some(k => !Object.hasOwn(target, k) || scope[k] !== target[k])) {
    return missing('scope_changed')
  }
  if (item.id ? record.event !== item.id || record.kind !== item.kind : record.lot !== item.lot) {
    return missing('different_subject')
  }
  if (record.state === 'rejected') return block('review_rejected')
  if (record.digest !== subjectDigest(item)) return missing('review_snapshot_changed')
  return record.state === 'verified' ? pass('reviewed') : missing('review_pending')
}

function compatible(ports) {
  for (const field of identity) {
    if (new Set(ports.map(p => p[field]).filter(token)).size > 1) return block('different_' + field)
  }
  if (ports.some(p => identity.some(field => !token(p[field])) ||
      !['dry', 'received'].includes(p.basis))) return missing('missing_identity_or_basis')
  return pass('comparable')
}

function originCheck(anchor, lots, events) {
  const known = new Set([anchor])
  const outputById = new Map(events.map(e => [e.id, e.outputs]))
  // Trace forward from the pilot handoff; free-standing products and branches
  // with no path from the handoff must not pass as descendants.
  for (const lot of known) {
    for (const use of lots.get(lot)?.uses ?? []) {
      for (const child of outputById.get(use.event)) known.add(child.lot)
    }
  }
  let product = false
  for (const [id, row] of lots) {
    if (!row.producer && row.port.disposition !== 'intermediate') return missing('invalid_source_role')
    if (row.producer && !known.has(id)) return missing('unlinked_branch')
    if (row.port.disposition === 'product') product = true
  }
  return product ? pass('anchored_product') : missing('missing_product')
}

function dependencyCheck(events, lots) {
  // Count each edge once. A material may reappear, but a produced lot may
  // never be its own ancestor. Input array order has no temporal meaning.
  const children = new Map(events.map(e => [e.id, new Set()]))
  const degree = new Map(events.map(e => [e.id, 0]))
  for (const e of events) {
    for (const { lot } of e.inputs) {
      const parent = lots.get(lot)?.producer
      if (!parent || children.get(parent).has(e.id)) continue
      children.get(parent).add(e.id)
      degree.set(e.id, degree.get(e.id) + 1)
    }
  }
  const queue = [...degree.keys()].filter(id => degree.get(id) === 0)
  for (const id of queue) {
    for (const next of children.get(id)) {
      degree.set(next, degree.get(next) - 1)
      if (!degree.get(next)) queue.push(next)
    }
  }
  return queue.length === events.length ? pass('acyclic') : block('dependency_cycle')
}

export function assessLedger({ sources, events, anchor, target }) {
  if (!Array.isArray(sources) || !Array.isArray(events) || !token(anchor) ||
      events.some(e => !token(e?.id) || !Array.isArray(e.inputs) || !Array.isArray(e.outputs)) ||
      [...sources, ...events.flatMap(e => [...e.inputs, ...e.outputs])].some(p => !token(p?.lot))) {
    throw new TypeError('Expected named sources, events and batch ports')
  }
  const findings = []
  function add(id, level, [status, reason], action, refs, details) {
    findings.push({ id, level, status, reason, owner: id.startsWith('review.') ? '质量复核' : '工艺工程',
      action, refs: [...new Set(refs.filter(token))], ...(details && { details }) })
  }
  const lots = new Map()
  const refs = [...sources, ...events].map(item => item.review?.ref)
  const trace = []
  let duplicate = false
  function define(port, event) {
    if (lots.has(port.lot)) duplicate = true
    else lots.set(port.lot, { port, producer: event?.id ?? null,
      ref: (event ?? port).review?.ref, uses: [], parents: event?.inputs.map(i => i.lot) ?? [] })
  }
  for (const source of sources) define(source)
  for (const e of events) for (const output of e.outputs) define(output, e)
  if (duplicate || new Set(events.map(e => e.id)).size !== events.length) {
    add('graph', 'A', block('duplicate_lot_or_event'), '核对同名批号或事件的唯一来源', refs)
    return { findings, trace }
  }

  const absent = new Set()
  for (const event of events) {
    for (const input of event.inputs) {
      const origin = lots.get(input.lot)
      if (origin) origin.uses.push({ ...input, event: event.id, ref: event.review?.ref })
      else absent.add(input.lot)
    }
  }
  const complete = events.length && sources.some(s => s.lot === anchor) &&
    lots.get(anchor)?.uses.length && !absent.size
  add('graph', 'A', complete ? pass('connected_inputs') : missing('missing_origin'),
    '核对中试末批及各输入批次的来源', refs, { anchor, absent: [...absent] })
  add('dependencies', 'A', dependencyCheck(events, lots), '追查循环引用，返工和回收必须另建批号', refs)
  add('anchor', 'A', originCheck(anchor, lots, events), '核实每条产出链都能回查中试末批', refs)

  const checkedRefs = refs.filter(token)
  add('documents', 'C', checkedRefs.length !== new Set(checkedRefs).size
    ? missing('reused_review') : pass('distinct_reviews'), '核对每份审查依据的唯一关联', refs)
  for (const source of sources) {
    add('review.input.' + source.lot, 'C', evidence(source.review, target, source),
      '核对起始批号、质量复核及适用范围', [source.review?.ref])
  }
  for (const event of events) {
    const { inputs, outputs, id, kind, review } = event
    const known = inputs.map(i => lots.get(i.lot)).filter(Boolean)
    const evidenceRefs = [review?.ref, ...known.map(x => x.ref)]
    const distinct = new Set(inputs.map(i => i.lot)).size === inputs.length
    const shape = Object.hasOwn(stages, kind) && stages[kind](inputs.length, outputs.length)
    add('ports.' + id, 'A', shape && distinct ? pass('ports_match') : block('invalid_event_ports'),
      '核对事件类型、输入与输出批号和数量', evidenceRefs)
    add('review.event.' + id, 'C', evidence(review, target, event),
      '核对本工序的专用复核记录、用途和版本', evidenceRefs)
    const consumed = inputs.map(input => ({ ...lots.get(input.lot)?.port, ...input }))
    add('identity.' + id, 'B', known.length === inputs.length
      ? compatible([...known.map(x => x.port), ...consumed, ...outputs]) : missing('unknown_input'),
    '核对同一物料、相态、基准及分析方法', evidenceRefs)
    const debit = sum(inputs)
    const credit = sum(outputs)
    const balance = [...inputs, ...outputs].some(p => mass(p) === 0n)
      ? block('zero_mass') : debit == null || credit == null ? missing('invalid_mass_or_unit')
        : debit === credit ? pass('balanced') : block('unbalanced_event')
    add('balance.' + id, 'B', balance, '逐笔核对组分质量和余料去向', evidenceRefs,
      { inputG: gram(debit), outputG: gram(credit) })
    if (kind === 'recover') {
      const valid = outputs.some(p => p.disposition === 'residue') &&
        outputs.some(p => p.disposition === 'intermediate')
      add('recovery.' + id, 'B', valid ? pass('separate_residue') : missing('missing_recovery_partition'),
        '分列回收物与余料，不得把余料计为可用库存', evidenceRefs)
    }
  }
  for (const [lot, { port, producer, uses, parents, ref }] of lots) {
    const available = mass(port)
    const used = sum(uses)
    const partial = sum(uses.filter(p => mass(p) != null))
    const terminal = ['residue', 'product', 'stock'].includes(port.disposition)
    let result
    if (terminal && uses.length) result = block('terminal_lot_reused')
    else if (available != null && partial > available) result = block('overdrawn_lot')
    else if (available == null || used == null) result = missing('invalid_mass_or_unit')
    else if (available === 0n) result = block('zero_mass')
    else if (!terminal && (port.disposition !== 'intermediate' || used !== available)) {
      result = missing('unaccounted_remainder')
    } else result = pass('allocated')
    const row = { lot, producer, parents, consumers: uses.map(p => p.event), disposition: port.disposition,
      availableG: gram(available), allocatedG: gram(used) }
    trace.push(row)
    add('allocation.' + lot, 'C', result, '核对该批次所有去向和已分配总量',
      [ref, ...uses.map(p => p.ref)], { availableG: row.availableG, allocatedG: row.allocatedG })
  }
  return { findings, trace }
}
