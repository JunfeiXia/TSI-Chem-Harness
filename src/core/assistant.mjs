// SPDX-License-Identifier: Apache-2.0
import { caseReview } from '../batch.mjs'
import schema from '../providers/intake.json' with { type: 'json' }
import { fingerprint } from './transfer.mjs'

const titles = Object.fromEntries(schema.sheets.map(s => [s.key, s.title]))
const fields = new Map(schema.sheets.flatMap(s => s.columns.map(c => [s.key + '.' + c.key, c.title])))
const rank = { BLOCK: 0, UNKNOWN: 1, CONDITIONAL: 2, PASS: 3 }
const unique = values => [...new Set(values)]
const reasons = {
  explicit_rejection: '存在明确否决记录', unverified_record: '原件未经有效复核',
  scope_changed: '原有证据未覆盖本次范围', missing_record: '缺少对应记录',
  outside_or_missing_window: '缺少覆盖评审时段的有效记录', incomplete_window: '记录只覆盖部分时段',
  ambiguous_records: '适用记录不唯一或时间范围不清', missing_capability: '缺少设备能力记录',
  invalid_volume_or_unit: '设备容积或单位无法比较', disjoint_volume: '需求与设备能力区间无交集',
  partial_volume: '设备能力只覆盖部分需求', missing_origin: '缺少上游批次依据',
  missing_assay_or_limits: '缺少测定结果或接收限度', different_method: '测定方法不一致',
  different_material: '杂质标识不一致', disjoint: '测定与接收区间无交集',
  invalid_interval_or_unit: '测定区间或单位无法比较', partial_coverage: '测定区间仅部分符合接收限度',
  zero_mass: '出现零质量记录', invalid_mass_or_unit: '质量或单位无法核算',
  unbalanced_step: '工序输入与产出及余料合计不符', overdrawn_lot: '已核定的分配合计超过批次可用量',
  unverified_allocation: '有分配记录待核实', unaccounted_remainder: '尚有未说明去向的余量',
}
const actions = {
  research: '对照上下游样品的杂质标识、分析方法和接收限度',
  process: '按批号核对各去向的分配量，再复算工序收支及余料',
  equipment: '核对工序资产、能力区间与检验时段是否覆盖本版申请',
  quality: '对照供应资质与样品批号，核查方法和接收规格',
  ehs: '按当前物料与装置范围追查整线依据，逐项核实未决事项',
  procurement: '核对供应商、来料批次、规格和资质的对应关系及有效期',
}
const subjects = { 'balance.step': '工序收支', 'balance.allocation': '批次分配', 'impurity': '杂质交接',
  'supply.qualification': '供应资质', 'supply.source': '来料凭据', 'equipment.fit': '设备能力',
  'equipment.inspection': '检验记录', 'compliance.scope': '合规范围' }
const subject = id => subjects[id.startsWith('impurity.') ? 'impurity' : id.split('.').slice(0, 2).join('.')]

// Only a built-in public exercise can reach the assistant. Neither tables,
// source values, opinions nor ballot metadata are part of the model packet.
function prepare(caseId) {
  const { before, after, change } = caseReview(caseId)
  if (![before, after, change].every(x => x.synthetic === true && x.authorized === false) ||
      before.digest !== change.before.digest || after.digest !== change.after.digest) {
    throw new TypeError('Invalid public exercise')
  }
  const labels = new Map()
  for (const [table, rows] of Object.entries(after.tables)) {
    for (const { ref } of rows) labels.set(ref, table)
  }
  const changed = change.changes.map(({ table, ref, kind, fields: affected }) => ({
    table, ref, kind, fields: kind === 'changed'
      ? affected.filter(f => f.key !== 'reviewer').map(f => fields.get(table + '.' + f.key)) : []
  }))
  const touched = new Set(changed.map(c => c.ref))
  const checks = new Map(after.findings.map(f => [f.id, f]))
  const gaps = after.findings.filter(f => f.status !== 'PASS')
    .sort((a, b) => rank[a.status] - rank[b.status]).map(f => f.id)
  const pending = change.tasks.filter(t => t.opinion?.verdict !== 'ACCEPT')
  const groups = Map.groupBy(pending, t => t.role)
  const roles = Array.from(groups, ([role, tasks]) => {
    const all = unique(tasks.flatMap(t => t.checks)).map(id => checks.get(id))
    const highest = Math.min(...all.map(f => rank[f.status]))
    const priority = all.filter(f => rank[f.status] === highest)
    const revised = priority.filter(f => f.refs.some(ref => touched.has(ref)))
    const candidates = highest === rank.PASS && revised.length ? revised : priority
    return { role, choices: candidates.map(f => f.id) }
  })
  // Prefer specific evidence over a common request header. Keep the full
  // chain in the local output even when only one lead citation is selected.
  const offered = unique([...gaps, ...roles.flatMap(r => r.choices)]).map(id => {
    const { status, reason, refs } = checks.get(id)
    const specific = refs.filter(ref => labels.get(ref) !== 'scope' || touched.has(ref))
    const options = (specific.length ? specific : refs).toSorted((a, b) => Number(touched.has(b)) - Number(touched.has(a)))
    return { id, status, reason, refs: options }
  })
  const { directSteps, downstreamSteps, globalChanged } = change
  const packet = { caseId, synthetic: true, authorized: false, changed,
    directSteps, downstreamSteps, globalChanged, gaps, roles, checks: offered }
  const basisDigest = fingerprint(['tsi.assist-basis/1', before.digest, after.digest, packet])
  return { packet, basisDigest, change, checks, groups, labels }
}

function localPlan({ caseId, gaps, roles, checks }) {
  const lead = id => ({ id, ref: checks.find(c => c.id === id).refs[0] })
  return { caseId, authorized: false, gaps: gaps.map(lead),
    actions: roles.map(({ role, choices }) => ({ role, ...lead(choices[0]) })) }
}

const shape = (obj, names) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).length === names.length && names.every(key => Object.hasOwn(obj, key))
const complete = (rows, key, ids) => rows.length === ids.length && ids.every(id => rows.some(row => row[key] === id))

function reject(plan, packet) {
  if (!shape(plan, ['caseId', 'authorized', 'gaps', 'actions']) || plan.authorized !== false ||
      plan.caseId !== packet.caseId) return 'invalid_scope'
  if (!Array.isArray(plan.gaps) || !Array.isArray(plan.actions) ||
      !plan.gaps.every(g => shape(g, ['id', 'ref'])) ||
      !plan.actions.every(a => shape(a, ['role', 'id', 'ref']))) return 'invalid_shape'
  if (!complete(plan.gaps, 'id', packet.gaps)) return 'gap_coverage'
  if (!complete(plan.actions, 'role', packet.roles.map(r => r.role))) return 'role_coverage'
  const lookup = new Map(packet.checks.map(f => [f.id, f]))
  if (plan.gaps.some(({ id }, i) => lookup.get(id).status !== lookup.get(packet.gaps[i]).status)) return 'priority'
  if (plan.actions.some(a => !packet.roles.find(r => r.role === a.role).choices.includes(a.id))) return 'wrong_task'
  if ([...plan.gaps, ...plan.actions].some(a => !lookup.get(a.id).refs.includes(a.ref))) return 'uncited'
}

// The model cannot author a conclusion or pass arbitrary text to a reviewer.
// Its validated selections control prioritisation and the evidence to inspect.
function render(context, mode, plan, failure = '') {
  const { packet, change, groups, checks, labels, basisDigest } = context
  const { caseId, changed, directSteps, downstreamSteps, globalChanged } = packet
  const { stage, retained, recheck, after: { status } } = change
  const locate = ref => titles[labels.get(ref)] + ' ' + ref
  const gaps = plan.gaps.map(({ id, ref }) => {
    const { domain, step, status, reason, refs } = checks.get(id)
    const explanation = `${reasons[reason] ?? '该项需要复核'}，先核对${locate(ref)}。`
    return { id, domain, step, status, reason, refs: unique([ref, ...refs]), explanation }
  })
  const work = plan.actions.toSorted((a, b) => rank[checks.get(a.id).status] - rank[checks.get(b.id).status])
    .map(({ role, id, ref }) => {
      const tasks = groups.get(role)
      const relevant = unique(tasks.flatMap(t => t.unresolved))
      const related = tasks.filter(t => t.checks.includes(id)).map(t => t.step ?? '整线').join('、')
      const action = `先查 ${related} 的${subject(id)}（${locate(ref)}），${actions[role]}。`
      return { role, tasks: tasks.map(t => t.id), checks: unique([id, ...relevant]),
        refs: unique([ref, ...tasks.flatMap(t => t.refs)]), action }
    })
  const areas = unique(changed.map(c => titles[c.table])).join('、')
  const revised = unique(changed.flatMap(c => c.fields)).slice(0, 4)
  const blocks = gaps.filter(g => g.status === 'BLOCK').length
  const summary = `${areas}共变更 ${changed.length} 条记录` +
    (revised.length ? '，涉及' + revised.join('、') : '') +
    `。沿用 ${retained} 项，需重核 ${recheck} 项。` +
    `当前有 ${gaps.length} 项缺口，其中 ${blocks} 项冲突。独立复核待完成。`
  const impact = (directSteps.length ? '直接涉及工序 ' + directSteps.join('、') : '无直接受影响工序') +
    (downstreamSteps.length ? '，影响传至 ' + downstreamSteps.join('、') : '，未识别其他受影响的下游工序') +
    (globalChanged ? '。本轮涉及整线复核。' : '。未识别整线范围变化。') +
    (gaps.length ? `首查${subject(gaps[0].id)}（${gaps[0].id}）。${gaps[0].explanation}` : '仍需核对变更后的岗位职责范围。')
  const source = failure ? 'fallback' : mode === 'local' ? 'local' : 'model'
  const result = { contract: 'tsi.assist/1', caseId, synthetic: true, authorized: false, mode, source,
    failure, status, stage, summary, impact, retained, recheck, gaps, actions: work, basisDigest }
  return { ...result, digest: fingerprint(result) }
}

export function assistChange(caseId) {
  const context = prepare(caseId)
  return render(context, 'local', localPlan(context.packet))
}

const instruction = [
  '你只为虚构变更案例选择复核顺序和证据。只回复 JSON，不要解释，不得批准、投票或执行操作。',
  '复制 caseId，authorized 必须为 false。gaps 内每个输入缺口 id 必须恰好一次，按 BLOCK、UNKNOWN、CONDITIONAL 排序。',
  '同等级时，优先影响更多工序的依据。为每项从 checks 中同 id 的 refs 里选最能解释原因的 ref，优先选择相关的变更原件。',
  'actions 按优先级列出 roles 中每个 role 恰好一次。id 必须从该 role 的 choices 选取，优先解决共同根因。ref 须来自所选 id 的 refs。',
  '只能使用以下字段。格式示例 {"caseId":"K000","authorized":false,"gaps":[{"id":"检查编号","ref":"原件编号"}],"actions":[{"role":"岗位","id":"检查编号","ref":"原件编号"}]}。无项目用空数组。'
].join('\n')

async function request(caseId, mode, ask) {
  const context = prepare(caseId)
  const fallback = reason => render(context, mode, localPlan(context.packet), reason)
  if (!ask) return fallback('no_api_key')
  let response
  try {
    response = await ask([{ role: 'system', content: instruction },
      { role: 'user', content: JSON.stringify(context.packet) }])
  } catch {
    return fallback('unavailable')
  }
  if (response?.role !== 'assistant' || response.function_call != null ||
      (response.tool_calls != null && (!Array.isArray(response.tool_calls) || response.tool_calls.length)) ||
      typeof response.content !== 'string' ||
      response.content.length > 16384) return fallback('invalid_response')
  let plan
  try { plan = JSON.parse(response.content) } catch { return fallback('invalid_json') }
  const reason = reject(plan, context.packet)
  if (reason) return fallback(reason)
  // JSON.parse otherwise silently discards earlier duplicate keys.
  const count = response.content.match(/"(?:\\.|[^"\\])*"\s*:/g)?.length
  if (count !== 4 + 2 * plan.gaps.length + 3 * plan.actions.length) return fallback('invalid_shape')
  return render(context, mode, plan)
}

// Trusted, in-process adapter. Neither an adapter nor a destination is a CLI argument.
export async function runHostedAssist(caseId, ask) {
  if (typeof ask !== 'function') throw new TypeError('Expected a host completion adapter')
  return request(caseId, 'hosted', ask)
}

async function completeChat(messages) {
  const response = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(45000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.DEEPSEEK_API_KEY },
    body: JSON.stringify({ model: 'deepseek-flash', thinking: { type: 'disabled' }, messages,
      response_format: { type: 'json_object' }, max_tokens: 2048, stream: false })
  })
  if (!response.ok) throw new Error('Request failed')
  const choice = (await response.json()).choices?.[0]
  return choice?.finish_reason === 'stop' ? choice.message : undefined
}

export async function runLiveAssist(caseId) {
  return request(caseId, 'live', process.env.DEEPSEEK_API_KEY?.trim() ? completeChat : null)
}
