// SPDX-License-Identifier: Apache-2.0
import { types } from 'node:util'
import { reviewDossier } from '../intake.mjs'
import { challengeCases } from '../providers/challenge.mjs'
import { trialCases } from '../providers/trial.mjs'
import { knowledgeCatalog, knowledgeFor } from './knowledge.mjs'
import { diffDossiers } from './revision-model.mjs'
import { fingerprint } from './transfer.mjs'

const domains = { supply: 'material', balance: 'process', impurity: 'quality', equipment: 'equipment', compliance: 'compliance' }
const explanation = {
  allocation: '同一来料批号的逐笔领用进入该批累计分配。',
  qualification: '领用批号回到唯一来料，供应资质的来料编号、供方、批号和规格均相符。',
  qualification_scope: '按该笔领用的来源核查资质，尚未选定唯一可归属的本批资质凭据。',
  receipt: '领用数量进入接收工序收支，按同笔领用批号核对实测与接收要求。',
  intermediate: '前一步产出批号与接收方领用批号相同，按该批核对交接。',
  capability: '本步设备编号及能力证明的工序范围摘要相符，分别核对工序收支与能力。',
  inspection: '检验单对应同一工序、设备、场地和产线，检验期与申请有交集。',
  inspection_scope: '按本步设备与申请的场地、产线、期间核对检验范围，尚未选定唯一可归属的检验单。',
  input: '来料经本笔领用进入工序范围，核对该步设备适配。',
  downstream: '沿上游产出批号和下游领用单逐步追溯，来源身份与数量参与下游工序范围。',
  line: '该工序范围参与整线摘要，整线凭据对应本版范围，仍须分别核对各项结论。',
  request: '工序范围参与本版整线申请，未连接唯一可归属的整线凭据。',
  unused: '未领用的来料仍进入整线申请范围，不能从工序适配推断整线覆盖。',
  unused_qualification: '按未领用来料的身份核对供应资质，整线申请仍登记该批来源。',
  unused_allocation: '该非末批没有登记领用去向，按整线申请内的批号回查分配。'
}

function requireValue(ok) {
  if (!ok) throw new TypeError('Invalid synthetic knowledge link input')
}

// Reject accessors and proxies before the intake validator visits the input.
function dataOnly(value, level = 0) {
  if (value === null || typeof value !== 'object') return
  requireValue(level <= 4 && !types.isProxy(value))
  for (const key of Reflect.ownKeys(value)) {
    const prop = Object.getOwnPropertyDescriptor(value, key)
    requireValue(Object.hasOwn(prop, 'value'))
    dataOnly(prop.value, level + 1)
  }
}

function graph(report) {
  const { tables, findings, scopes } = report
  const [request] = tables.scope
  const records = new Map(Object.entries(tables).flatMap(([table, rows]) =>
    rows.map(row => [row.ref, table])))
  const checks = new Map(findings.map(f => [f.id, { f, cards: knowledgeFor(f).map(c => c.id) }]))
  const links = new Map()
  const excluded = []
  function endpoint(check, ref) {
    const item = checks.get(check)
    requireValue(item?.cards.length && records.has(ref) && item.f.refs.includes(ref))
    return { ref, table: records.get(ref), domain: domains[item.f.domain], check,
      status: item.f.status, cards: [...item.cards] }
  }
  function connect(kind, from, to, via, keys) {
    const path = [from.ref, ...via, to.ref]
    requireValue(from.domain !== to.domain && new Set(path).size === path.length &&
      path.every(ref => records.has(ref)))
    const link = { kind, reason: explanation[kind], from, to, via, keys }
    const key = JSON.stringify(link)
    requireValue(!links.has(key))
    links.set(key, link)
  }

  // Never guess a proof from the common application header or from all the
  // provenance refs of a check. Match identity and period before uniqueness,
  // including a withdrawn candidate when deciding whether a choice is unique.
  function proof(check, rows, matches, dated = true) {
    const active = []
    const reject = (row, reason) => excluded.push({ ref: row.ref, table: records.get(row.ref), check, reason })
    for (const row of rows) {
      if (!matches(row)) reject(row, 'scope_changed')
      else if (dated && (row.until < request.start || row.from > request.end)) reject(row, 'outside_window')
      else active.push(row)
    }
    const veto = active.filter(row => row.state === 'rejected' && row.reviewer)
    if (veto.length === 1) {
      for (const row of active) if (row !== veto[0]) reject(row, 'rejection_precedence')
      return veto[0]
    }
    if (active.length !== 1) {
      for (const row of active) reject(row, 'ambiguous_records')
      return null
    }
    const [row] = active
    if (row.state === 'withdrawn' || row.state === 'pending' || !row.reviewer) {
      reject(row, row.state === 'withdrawn' ? 'withdrawn' : 'unverified_record')
      return null
    }
    // A unique, attributable rejection is traceable evidence of a conflict.
    return row
  }

  const lineCheck = 'compliance.scope'
  const line = proof(lineCheck, tables.compliance, row => row.scopeKey === scopes.line)
  const uses = Map.groupBy(tables.uses, row => row.step)
  const supplied = Map.groupBy(tables.supply, row => row.source)
  const capabilities = Map.groupBy(tables.equipment, row => row.step)
  const inspections = Map.groupBy(tables.inspections, row => row.step)
  const consumed = new Set(tables.uses.map(u => u.lot))
  const lots = new Map()
  for (const source of tables.sources) {
    const { ref, supplier, lot, spec } = source
    const check = 'supply.qualification.' + ref
    const qualification = proof(check, supplied.get(ref) ?? [],
      row => row.supplier === supplier && row.lot === lot && row.spec === spec)
    lots.set(lot, { row: source, qualification, ancestry: new Map([[ref, []]]) })
    if (!consumed.has(lot)) {
      connect('unused', endpoint('supply.source.' + ref, ref), endpoint(lineCheck, request.ref),
        [], { lot, scopeKey: scopes.line })
      connect('unused_qualification', endpoint(check, qualification?.ref ?? ref), endpoint(lineCheck, request.ref),
        qualification ? [ref] : [], { lot, supplier, spec, scopeKey: scopes.line })
    }
  }

  for (const step of tables.steps) {
    const { ref, asset } = step
    const balance = 'balance.step.' + ref
    const fit = 'equipment.fit.' + ref
    const inspection = 'equipment.inspection.' + ref
    const scopeKey = scopes.steps[ref]
    const cap = proof(fit, capabilities.get(ref) ?? [],
      row => row.asset === asset && row.scopeKey === scopeKey, false)
    const inspected = proof(inspection, inspections.get(ref) ?? [],
      row => row.asset === asset && row.site === request.site && row.line === request.line)
    const ancestry = new Map()
    for (const use of uses.get(ref) ?? []) {
      const { lot } = use
      const origin = lots.get(lot)
      requireValue(origin)
      const producer = origin.row
      const handoff = 'impurity.' + use.ref
      const keys = { lot, step: ref }
      if (producer.seq) {
        connect('intermediate', endpoint('balance.allocation.' + lot, producer.ref),
          endpoint(handoff, use.ref), [], keys)
      } else {
        connect('allocation', endpoint('supply.source.' + producer.ref, producer.ref),
          endpoint('balance.allocation.' + lot, use.ref), [], keys)
        if (origin.qualification) {
          connect('qualification', endpoint('supply.qualification.' + producer.ref, origin.qualification.ref),
            endpoint(handoff, use.ref), [producer.ref],
            { ...keys, supplier: producer.supplier, spec: producer.spec })
        } else {
          connect('qualification_scope', endpoint('supply.qualification.' + producer.ref, producer.ref),
            endpoint(handoff, use.ref), [], { ...keys, supplier: producer.supplier, spec: producer.spec })
        }
      }
      connect('receipt', endpoint(handoff, use.ref), endpoint(balance, ref), [], keys)

      // Keep every direct draw. At a merge, retain one shortest, deterministic
      // witness per raw source for transitive reachability, never a path
      // assembled by mixing branches or revisions.
      for (const [source, trail] of origin.ancestry) {
        const route = [...trail, use.ref]
        if (!ancestry.has(source) || route.length < ancestry.get(source).length) ancestry.set(source, route)
      }
    }
    for (const [source, route] of ancestry) {
      const row = tables.sources.find(s => s.ref === source)
      requireValue(row && checks.get(fit).f.refs.includes(source))
      connect(route.length === 1 ? 'input' : 'downstream', endpoint('supply.source.' + source, source),
        endpoint(fit, ref), route, { lot: row.lot, step: ref, asset, scopeKey })
    }
    lots.set(step.lot, { row: step, ancestry: new Map(Array.from(ancestry, ([source, route]) =>
      [source, [...route, ref]])) })
    if (cap) {
      connect('capability', endpoint(balance, ref), endpoint(fit, cap.ref), [], { step: ref, asset, scopeKey })
    }
    if (inspected) {
      connect('inspection', endpoint(balance, ref), endpoint(inspection, inspected.ref),
        [], { step: ref, asset, site: request.site, line: request.line })
    } else {
      connect('inspection_scope', endpoint(inspection, ref), endpoint(lineCheck, request.ref),
        [], { step: ref, asset, site: request.site, line: request.line })
    }
    connect(line ? 'line' : 'request', endpoint(fit, cap?.ref ?? ref), endpoint(lineCheck, line?.ref ?? request.ref),
      cap ? [ref] : [], { step: ref, asset, scopeKey, lineScopeKey: scopes.line })
  }
  for (const [lot, { row }] of lots) {
    if (!consumed.has(lot) && row !== tables.steps.at(-1)) {
      connect('unused_allocation', endpoint('balance.allocation.' + lot, row.ref),
        endpoint(lineCheck, request.ref), [], { lot, scopeKey: scopes.line })
    }
  }
  // A proof can remain unselected. Its check must still have a real target
  // original, so a missing or ambiguous proof never hides an open finding.
  const linked = new Set(Array.from(links.values()).flatMap(l => [l.from.check, l.to.check]))
  requireValue(findings.every(f => linked.has(f.id)))
  return { links, excluded, records }
}

let knowledgeDigest
function explain(beforeRaw, afterRaw, caseId) {
  dataOnly(beforeRaw)
  dataOnly(afterRaw)
  const before = reviewDossier(beforeRaw)
  const after = reviewDossier(afterRaw)
  requireValue(before.synthetic && after.synthetic && before.dossierId === after.dossierId && before.digest !== after.digest)
  const changedRefs = new Set(diffDossiers(before, after).changes.map(c => c.ref))
  const previous = graph(before)
  const current = graph(after)
  for (const [ref, table] of previous.records) {
    requireValue(!current.records.has(ref) || current.records.get(ref) === table)
  }
  const links = []
  const excluded = []
  for (const [revision, here, other] of [['current', current, previous], ['historical', previous, current]]) {
    for (const [key, link] of here.links) {
      const changed = !other.links.has(key) ||
        [link.from.ref, ...link.via, link.to.ref].some(ref => changedRefs.has(ref))
      if (changed || revision === 'current') links.push({ revision, changed, ...link })
    }
    for (const row of here.excluded) excluded.push({ revision, ...row })
  }
  links.sort((a, b) => Number(b.revision === 'current') - Number(a.revision === 'current') ||
    Number(b.changed) - Number(a.changed))
  knowledgeDigest ??= knowledgeCatalog().digest
  const body = { contract: 'tsi.knowledge-links/1', version: '1.0.0', caseId,
    synthetic: true, authorized: false, humanEvaluation: null, simulatedReview: null,
    beforeDigest: before.digest, afterDigest: after.digest, knowledgeDigest,
    status: after.status, blocks: after.findings.filter(f => f.status === 'BLOCK').map(f => f.id).sort(),
    unresolved: after.findings.filter(f => f.status !== 'PASS').map(f => f.id).sort(), links, excluded }
  return { ...body, digest: fingerprint(body) }
}

export function explainLinks(before, after) {
  return explain(before, after, null)
}

let samples
export function knowledgeLinks(caseId) {
  if (typeof caseId !== 'string' || !/^[KT]\d{3}$/.test(caseId)) throw new RangeError('Unknown public exercise')
  // Take the raw public inputs only. No labels, review workflow or ranking.
  samples ??= new Map([...challengeCases(), ...trialCases()].map(({ id, before, after }) => [id, { before, after }]))
  const pair = samples.get(caseId)
  if (!pair) throw new RangeError('Unknown public exercise')
  return explain(pair.before, pair.after, caseId)
}
