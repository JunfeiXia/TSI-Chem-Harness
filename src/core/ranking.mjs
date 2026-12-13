// SPDX-License-Identifier: Apache-2.0
import { reviewDossier } from '../intake.mjs'
import { caseReview } from '../batch.mjs'
import { trialReview } from '../trial.mjs'
import { diffDossiers } from './revision-model.mjs'
import { reviewScopes } from './review-scope.mjs'
import { priorLeads, validateAssist } from './assistant.mjs'
import { knowledgeCatalog, knowledgeFor } from './knowledge.mjs'
import { fingerprint } from './transfer.mjs'
import { leadCredit, locateEvidence } from './ranking-focus.mjs'
import { diversify } from './ranking-policy.mjs'

const unique = xs => [...new Set(xs)]
const statusLabel = { BLOCK: '冲突', UNKNOWN: '待核', CONDITIONAL: '部分覆盖', PASS: '已覆盖' }
const type = f => f.id.split('.').slice(0, f.domain === 'impurity' ? 1 : 2).join('.')
const fields = {
  'balance.step': ['amount', 'residue', 'unit', 'lot', 'step'],
  'balance.allocation': ['amount', 'unit', 'lot', 'step'],
  'supply.source': ['supplier', 'lot', 'spec'],
  'supply.qualification': ['supplier', 'lot', 'spec', 'from', 'until', 'start', 'end'],
  impurity: ['method', 'analyte', 'low', 'high', 'lot'],
  'equipment.fit': ['asset', 'min', 'max', 'volumeUnit', 'scopeKey'],
  'equipment.inspection': ['asset', 'from', 'until', 'site', 'line', 'start', 'end'],
  'compliance.scope': ['scopeKey', 'from', 'until', 'site', 'line', 'process', 'start', 'end']
}
const evidenceTables = new Set(['equipment', 'inspections', 'supply', 'compliance'])
const severity = { BLOCK: 3, UNKNOWN: 2, CONDITIONAL: 1, PASS: 0 }
const byRef = (a, b) => (a.ref > b.ref) - (a.ref < b.ref)
const index = report => new Map(Object.entries(report.tables).flatMap(([table, rows]) =>
  rows.map(row => [row.ref, { table, row }])))
const keyed = rows => new Map(rows.map(o => [o.ref, o]))

// A check may reference the entire upstream graph. Separate the two sides
// of the actual comparison from the rest of this provenance chain.
function relation(f, entry, records, report) {
  const { table, row, changed } = entry
  const [scope] = report.tables.scope
  const suffix = f.id.split('.').at(-1)
  if (table === 'scope') {
    if (f.domain === 'compliance') return 2
    if ((changed.some(k => ['site', 'line', 'start', 'end', 'process'].includes(k)) ||
        ['incomplete_window', 'outside_or_missing_window'].includes(f.reason)) &&
        ['equipment', 'supply'].includes(f.domain)) return 2
    return 0
  }
  if (evidenceTables.has(table)) {
    let matches
    if (table === 'supply') {
      const source = records.get(row.source)?.row
      matches = source && ['lot', 'spec', 'supplier'].every(k => row[k] === source[k])
    } else if (table === 'compliance') matches = row.scopeKey === report.scopes.line
    else {
      const step = records.get(row.step)?.row
      matches = row.asset === step?.asset && (table === 'equipment'
        ? row.scopeKey === report.scopes.steps[row.step] : row.line === scope.line && row.site === scope.site)
    }
    if (!matches) return f.reason === 'scope_changed' ? 3 : -1
    if (table !== 'equipment' && row.from && row.until && (row.until < scope.start || row.from > scope.end)) {
      return f.reason === 'outside_or_missing_window' ? 3 : -1
    }
    return 3
  }
  switch (type(f)) {
    case 'balance.allocation': return row.lot === suffix ? 2 : 1
    case 'balance.step': return row.ref === suffix ? 3 : 2
    case 'impurity': return row.ref === suffix || row.lot === records.get(suffix)?.row.lot ? 3 : 1
    case 'equipment.inspection':
    case 'equipment.fit': return row.ref === suffix ? 2 : 1
    case 'supply.source':
    case 'supply.qualification': return 2
    default: return 1
  }
}

function collect(report, prior, changes, model) {
  const records = index(report)
  const old = index(prior)
  const changed = keyed(changes)
  const rows = new Map()
  for (const ref of unique([...records.keys(), ...old.keys()])) {
    const delta = changed.get(ref)
    const { table, row } = records.get(ref) ?? old.get(ref)
    if (old.has(ref) && old.get(ref).table !== table) throw new TypeError('Ambiguous record across revisions')
    rows.set(ref, { ref, table, row, kind: delta?.kind ?? 'same', changed: delta?.fields.map(x => x.key) ?? [],
      links: [], boost: false })
  }
  // A deleted original can explain a gap, but is never evidence of current coverage.
  const present = new Map(report.findings.map(f => [f.id, f]))
  for (const f of report.findings) {
    const cards = knowledgeFor(f).map(c => c.id)
    for (const ref of f.refs) {
      const item = rows.get(ref)
      const direct = relation(f, item, records, report)
      item.links.push({ f, direct, cards, previous: false })
    }
  }
  for (const previous of prior.findings) for (const ref of previous.refs) {
    const item = rows.get(ref)
    if (item.kind !== 'removed') continue
    const f = present.get(previous.id) ?? previous
    const direct = relation(previous, item, old, prior)
    item.links.push({ f, direct, cards: knowledgeFor(f).map(c => c.id), previous: true })
  }
  if (model?.source === 'model') {
    for (const suggestion of [...model.gaps, ...model.actions]) {
      const item = rows.get(suggestion.refs[0])
      const link = item.links.find(l => l.f.id === (suggestion.id ?? suggestion.checks[0]))
      if (leadCredit(item,link)) item.boost = true
    }
  }
  return [...rows.values()]
}

function weight({ f, direct, previous }, item) {
  if (direct < 0) return -35
  if (!direct) return 0
  if (direct === 1) return 3
  const meaningful = item.changed.some(k => ['state', 'reviewer', ...fields[type(f)]].includes(k))
  const currentIssue = !previous || f.reason === 'missing_record' || f.reason === 'missing_capability'
  const level = currentIssue ? severity[f.status] : 0
  const veto = !previous && f.reason === 'explicit_rejection' && item.row.state === 'rejected'
  const cause = f.reason === 'scope_changed' && evidenceTables.has(item.table)
  return 8 * direct + (meaningful ? 18 : 0) + (level === 3 ? 130 : level * 27) +
    (veto ? 34 : 0) + (cause ? 24 : 0)
}

function score(item) {
  const { ref, table, kind, changed, links, boost } = item
  for (const link of links) link.points = weight(link, item)
  links.sort((a, b) => b.points - a.points || (a.f.id > b.f.id) - (a.f.id < b.f.id))
  const relevant = links.filter(l => l.direct >= 2)
  const top = links[0]
  const outOfScope = top?.direct === -1
  const touched = changed.some(k => k !== 'reviewer')
  const reasons = []
  if (kind === 'removed') reasons.push('已移除，仅供核对历史变化')
  if (outOfScope) reasons.push('与当前范围或时间不匹配')
  if (kind === 'added') reasons.push('本版新增原件')
  if (kind === 'changed') reasons.push('本版修改 ' + changed.length + ' 个字段')
  if (relevant.length) reasons.push((top.previous ? '历史关联' : '直接关联') + ' · ' + top.f.id +
    (top.previous ? '' : ' · ' + statusLabel[top.f.status]))
  if (boost) reasons.push('模型首引已核验')
  const issues = relevant.filter(l => l.f.status !== 'PASS' && !l.previous).map(l => l.f.id)
  // Prioritize the actual amendment over incidental reissuance of every
  // capability or line certificate downstream. Keep the old record visible.
  const priority = { scope: 24, uses: 21, sources: 18, steps: 15, supply: 11, inspections: 8 }
  const bonus = touched ? (outOfScope ? 65 : 58 + (priority[table] ?? 0)) : 0
  const origin = relevant.some(({ f }) => type(f) === 'balance.allocation' &&
    f.status !== 'PASS' && table !== 'uses' && f.id.endsWith('.' + item.row.lot))
  const interfaceRef = relevant.some(({ f }) => f.status !== 'PASS' &&
    (table === 'scope' && f.reason.includes('window') ||
     table === 'steps' && f.id.startsWith('equipment.fit.')))
  const support = origin || interfaceRef ? 10 : 0
  if (support) reasons.push('核对判断所需的数量、时段或设备范围')
  // Model credit is bounded and applied once even when multiple roles agree.
  const points = (top?.points ?? 0) + bonus + support + Math.min(10, issues.length * 3) + (boost ? 7 : 0)
  return { ref, table, kind, score: points, reasons: reasons.length ? reasons : ['关联上下文'],
    checks: links.map(l => l.f.id), cards: unique(links.flatMap(l => l.cards)),
    direct: relevant.map(l => l.f.id), issues,
    conflicts: relevant.filter(l => l.f.status === 'BLOCK' && !l.previous).map(l => l.f.id) }
}

// Follow actual ledger edges, never a shared site or a broad lineage tag.
// A row can be a peer for many changes. Give credit for the strongest link
// only, so a frequently referenced lot does not crowd out the actual edits.
function linkedScores(items) {
  const scored = items.map(score)
  const evidence = new Map(scored.map(r => [r.ref, r]))
  const current = items.filter(i => i.kind !== 'removed')
  const byLot = new Map(current.filter(i => ['sources', 'steps'].includes(i.table)).map(i => [i.row.lot, i]))
  const outputs = new Map(current.filter(i => i.table === 'steps').map(i => [i.ref, i.row.lot]))
  const draws = Map.groupBy(current.filter(i => i.table === 'uses'), i => i.row.lot)
  const byStep = Map.groupBy(current.filter(i => i.row.step), i => i.row.step)
  const proofs = Map.groupBy(current.filter(i => i.table === 'supply'), i => i.row.source)
  const relocation = current.some(i => i.table === 'scope' &&
    i.changed.some(key => ['site','line','process','start','end'].includes(key)))
  const adjustments = new Map()
  function credit(ref, points, reason) {
    if (!ref || !evidence.has(ref) || (adjustments.get(ref)?.points ?? -Infinity) >= points) return
    adjustments.set(ref, { points, reason })
  }
  for (const { table, ref, row, changed, links, kind } of current) {
    const changedAny = (...keys) => keys.some(k => changed.includes(k))
    const mass = changedAny('amount','unit')
    const quality = changedAny('analyte','method','low','high')
    const unresolved = links.some(l => l.direct >= 2 && l.f.status !== 'PASS')
    // A transfer may trigger routine reissuance of many unrelated documents.
    // Prefer the actual status change and new scope over the number of edits.
    if (kind === 'changed' && changedAny('state','reviewer','from','until') &&
        (unresolved || changedAny('state'))) {
      credit(ref, 29, '证明状态、确认记录或覆盖时段变更')
    }
    if (table === 'scope' && relocation) credit(ref, 12, '核对变更后的整线适用范围')
    if (table === 'compliance' && relocation && (kind === 'added' || unresolved)) {
      credit(ref, 21, '交叉核对新范围与整线依据')
    }
    if (table === 'uses' && (mass || quality || changedAny('step'))) {
      credit(ref, mass || unresolved ? 36 : 8, '优先核对本次领用变更')
      credit(byLot.get(row.lot)?.ref, 25, '追溯领用 ' + ref + ' 的来源批')
      if (!quality || mass) credit(row.step, 17, '复核领用 ' + ref + ' 所属工序收支')
    }
    if (['steps','sources'].includes(table) && (mass || quality || changedAny('residue'))) {
      credit(ref, mass || changedAny('residue') || unresolved ? 27 : 8,
        table === 'steps' ? '工序产出、余料或交接条件变更' : '来料数量或交接条件变更')
      if (mass || quality) for (const use of draws.get(row.lot) ?? []) {
        credit(use.ref, 27, '核对变更原件 ' + ref + ' 对应的下游领用')
      }
    }
    if (table === 'steps' && changedAny('asset','min','max','volumeUnit')) {
      credit(ref, unresolved ? 16 : 5, '设备或需求范围变更')
      for (const peer of byStep.get(ref) ?? []) {
        if (peer.table === 'equipment' || (peer.table === 'inspections' && changedAny('asset'))) {
          credit(peer.ref, peer.links.some(l => l.direct >= 2 && l.f.status !== 'PASS') ? 18 : 4,
            '与变更工序 ' + ref + ' 逐项核对设备证据')
        }
      }
    }
    if (table === 'sources' && changedAny('supplier','lot','spec')) {
      credit(ref, unresolved ? 20 : 8, '来料身份或规格变更')
      for (const doc of proofs.get(ref) ?? []) credit(doc.ref, unresolved ? 20 : 7, '交叉核对来料 ' + ref + ' 的资质')
    }
    if (kind === 'changed' && changed.includes('scopeKey') &&
        changed.every(k => ['scopeKey','reviewer'].includes(k)) &&
        links.length && links.every(l => l.f.status === 'PASS' && l.direct >= 2)) {
      credit(ref, -50, '范围摘要随上游更新，本项已覆盖')
    }
    if (table === 'equipment' && links.some(l => l.direct >= 2 && l.f.status === 'PASS')) {
      // Select the downstream boundary too when several scopes are reissued.
      const output = outputs.get(row.step)
      if (output && !draws.has(output) && kind === 'added') credit(ref, 6, '核对末端工序的能力证明')
    }
  }
  for (const entry of scored) {
    const addition = adjustments.get(entry.ref)
    entry.linkScore = addition?.points ?? 0
    if (addition) {
      entry.score += addition.points
      entry.reasons.push(addition.reason)
    }
  }
  return scored
}

function prioritize(remaining, onSelect) {
  const seen = new Set()
  const output = []
  // Reward the first direct supporting record of a still-uncovered issue.
  // Retain all originals and all finding IDs, including low-ranked evidence.
  while (remaining.length) {
    const extra = item => item.conflicts.some(id => !seen.has(id)) ? 300 :
      item.issues.some(id => !seen.has(id)) ? 26 : 0
    remaining.sort((a, b) => (b.score + extra(b)) - (a.score + extra(a)) || byRef(a, b))
    const coverage = extra(remaining[0])
    const { issues, conflicts, ...item } = remaining.shift()
    if (coverage) {
      item.score += coverage
      item.reasons.push(coverage === 300 ? '优先核对未列出的阻断项' : '补充尚未列出的未决项')
    }
    issues.forEach(id => seen.add(id))
    output.push(item)
    onSelect?.(item, remaining)
    if ((!onSelect || output.length >= 5) && !remaining.some(extra)) {
      for (const { issues, conflicts, ...rest } of remaining.sort((a, b) => b.score - a.score || byRef(a, b))) {
        output.push(rest)
      }
      break
    }
  }
  return output
}

let library
function rank(before, after, change, caseId, brief) {
  if (!before.synthetic || !after.synthetic || before.digest === after.digest) throw new TypeError('Invalid synthetic pair')
  const items = collect(after, before, change.changes, brief)
  const prior = previousOrder(items)
  const scored = linkedScores(items)
  locateEvidence(items,scored,after)
  const ranked = prioritize(scored, diversify(scored, items))
  const blocks = after.findings.filter(f => f.status === 'BLOCK').map(f => f.id).sort()
  const unresolved = after.findings.filter(f => f.status !== 'PASS').map(f => f.id).sort()
  library ??= knowledgeCatalog().digest
  const body = { contract: 'tsi.ranking/1', version: '1.3.0', caseId, synthetic: true, authorized: false,
    priorVersion: '1.2.0', prior,
    knowledgeDigest: library, beforeDigest: before.digest, afterDigest: after.digest,
    status: after.status, blocks, unresolved, baseline: priorLeads(before, after, change),
    source: brief?.source ?? 'local', failure: brief?.failure ?? '', assistDigest: brief?.digest ?? null, ranked }
  return { ...body, digest: fingerprint(body) }
}

function previousOrder(items) {
  const scored = linkedScores(items.map(item => ({ ...item, boost: false })))
  return prioritize(scored, diversify(scored, items)).map(row => row.ref)
}

export function priorRanking(beforeRaw, afterRaw) {
  const before = reviewDossier(beforeRaw)
  const after = reviewDossier(afterRaw)
  if (!before.synthetic || !after.synthetic || before.digest === after.digest) throw new TypeError('Invalid synthetic pair')
  const diff = diffDossiers(before, after)
  return previousOrder(collect(after, before, diff.changes, null))
}

export function rankPair(beforeRaw, afterRaw) {
  const before = reviewDossier(beforeRaw)
  const after = reviewDossier(afterRaw)
  const diff = diffDossiers(before, after)
  return rank(before, after, { ...diff, tasks: reviewScopes(after) }, null, null)
}

export function rankEvidence(caseId, suggestion) {
  if (typeof caseId !== 'string' || !/^[KT][0-9]{3}$/.test(caseId)) throw new RangeError('Unknown public exercise')
  const { before, after, change } = caseId[0] === 'T' ? trialReview(caseId) : caseReview(caseId)
  const brief = suggestion === undefined ? null : validateAssist(suggestion)
  if (brief && brief.caseId !== caseId) throw new TypeError('Assistant case mismatch')
  return rank(before, after, change, caseId, brief)
}
