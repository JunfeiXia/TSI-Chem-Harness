// SPDX-License-Identifier: Apache-2.0
import { isDeepStrictEqual, types } from 'node:util'
import { caseReview } from '../batch.mjs'
import { trialReview } from '../trial.mjs'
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
  if (typeof caseId !== 'string' || !/^[KT][0-9]{3}$/.test(caseId)) throw new RangeError('Unknown public exercise')
  const { before, after, change } = caseId[0] === 'T' ? trialReview(caseId) : caseReview(caseId)
  return evidenceContext(caseId, before, after, change)
}

function evidenceContext(caseId, before, after, change) {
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

// Reuse the exact pre-ranking lead order for local paired evaluation.
// This helper cannot reach the model adapter or register an opinion.
export function priorLeads(before, after, change) {
  const context = evidenceContext('', before, after, change)
  const brief = render(context, 'local', localPlan(context.packet))
  return unique([...brief.gaps, ...brief.actions].map(item => item.refs[0]))
}

const failures = new Set(['unavailable', 'invalid_response', 'invalid_json', 'invalid_scope',
  'invalid_shape', 'gap_coverage', 'role_coverage', 'priority', 'wrong_task', 'uncited'])

// Accept data only. Do not call getters or custom serializers while verifying
// a brief imported by a coordinator. Ordinary frozen JSON objects are fine.
function plainData(value, depth = 0) {
  if (value === null || typeof value !== 'object') return value === null || ['string', 'number', 'boolean'].includes(typeof value)
  if (depth > 4 || types.isProxy(value)) return false
  const array = Array.isArray(value)
  if (Object.getPrototypeOf(value) !== (array ? Array.prototype : Object.prototype)) return false
  const keys = Reflect.ownKeys(value)
  if (keys.length > 512 || (array && keys.length !== value.length + 1)) return false
  return keys.every((key, index) => {
    if (array && key === 'length') return true
    if (array && key !== String(index)) return false
    const prop = Object.getOwnPropertyDescriptor(value, key)
    return typeof key === 'string' && prop.enumerable && 'value' in prop && plainData(prop.value, depth + 1)
  })
}

// Rebuild from the immutable exercise, never from the submitted narrative or
// its self-reported digest. A consistent report is not proof of model identity.
export function validateAssist(brief) {
  const invalid = () => { throw new TypeError('Invalid assist report') }
  if (!plainData(brief) || !brief) invalid()
  const { caseId, mode, source, failure } = brief
  let context
  try { context = prepare(caseId) } catch { invalid() }
  const { packet } = context
  let plan = localPlan(packet)
  if (mode === 'local') {
    if (source !== 'local' || failure !== '') invalid()
  } else if (mode === 'live' || mode === 'hosted') {
    if (source === 'model' && failure === '') {
      if (![brief.gaps, brief.actions].every(rows => Array.isArray(rows) && rows.every(row => row != null))) invalid()
      plan = { caseId, authorized: false,
        gaps: brief.gaps.map(g => ({ id: g.id, ref: g.refs?.[0] })),
        actions: brief.actions.map(a => ({ role: a.role, id: a.checks?.[0], ref: a.refs?.[0] })) }
      if (reject(plan, packet)) invalid()
    } else if (source !== 'fallback' || !(failures.has(failure) || (mode === 'live' && failure === 'no_api_key'))) invalid()
  } else invalid()
  const result = render(context, mode, plan, failure)
  if (!isDeepStrictEqual(result, brief)) invalid()
  return result
}

const legacyInstruction = [
  '你只为虚构变更案例选择复核顺序和证据。只回复 JSON，不要解释，不得批准、投票或执行操作。',
  '复制 caseId，authorized 必须为 false。gaps 内每个输入缺口 id 必须恰好一次，按 BLOCK、UNKNOWN、CONDITIONAL 排序。',
  '同等级时，优先影响更多工序的依据。为每项从 checks 中同 id 的 refs 里选最能解释原因的 ref，优先选择相关的变更原件。',
  'actions 按优先级列出 roles 中每个 role 恰好一次。id 必须从该 role 的 choices 选取，优先解决共同根因。ref 须来自所选 id 的 refs。',
  '只能使用以下字段。格式示例 {"caseId":"K000","authorized":false,"gaps":[{"id":"检查编号","ref":"原件编号"}],"actions":[{"role":"岗位","id":"检查编号","ref":"原件编号"}]}。无项目用空数组。'
].join('\n')

// Keep the evidence packet and basis digest stable. A concrete slot per gap
// and per role avoids asking the model to copy long IDs from multiple lists.
function compactInstruction({ caseId, gaps, roles, checks }) {
  const slots = Object.fromEntries([...gaps.map((_, i) => ['g' + (i + 1), 1]),
    ...roles.map(r => [r.role, [1, 1]])])
  const refs = new Map(checks.map(c => [c.id, c.refs]))
  const choices = (id, choice) => {
    const rows = refs.get(id)
    const values = rows.map((ref, i) => (choice ? `[${choice},${i + 1}]` : i + 1) + '=' + ref)
    return `${id} 引用 1–${rows.length}  ${values.join(' ')}`
  }
  return [
    '只为虚构案例选择复核项和证据。严格按末行 JSON 模板回答，只改 slots 中的数字。所有键都必须保留且仅出现一次。不得批准、投票、执行或解释。',
    '每个槽从下列同名清单中选一个值。只复制等号左边的数字或整对数字。右边是原件编号，不能用编号末位作序号。',
    '缺口 g 的值为引用序号。岗位的值为 [该岗位检查序号, 该检查引用序号]。各槽独立编号，不得跨行拼接。',
    '结合 reason 和 changed 选最能直接解释原因的变更记录。优先选涉及多项缺口或影响较多工序的检查。每项都应独立判断。',
    ...gaps.map((id, i) => `g${i + 1}  ${choices(id)}`),
    ...roles.flatMap(r => [`${r.role} 检查 1–${r.choices.length}`,
      ...r.choices.map((id, i) => '  ' + choices(id, i + 1))]),
    '逐槽核实每个值可在该槽清单中找到，严格按此模板只回复一个 JSON 对象。',
    JSON.stringify({ caseId, authorized: false, slots })
  ].join('\n')
}

function expandSlots(answer, packet) {
  const { caseId, authorized, slots } = answer
  if (!shape(answer, ['caseId', 'authorized', 'slots']) || caseId !== packet.caseId || authorized !== false) return 'invalid_scope'
  if (!slots || typeof slots !== 'object' || Array.isArray(slots)) return 'invalid_shape'
  if (!packet.gaps.every((_, i) => Object.hasOwn(slots, 'g' + (i + 1)))) return 'gap_coverage'
  if (!packet.roles.every(r => Object.hasOwn(slots, r.role))) return 'role_coverage'
  if (Object.keys(slots).length !== packet.gaps.length + packet.roles.length) return 'invalid_shape'
  const pick = (items, n) => Number.isSafeInteger(n) && n > 0 ? items[n - 1] : undefined
  const refs = new Map(packet.checks.map(c => [c.id, c.refs]))
  const gaps = packet.gaps.map((id, i) => ({ id, ref: pick(refs.get(id), slots['g' + (i + 1)]) }))
  const actions = []
  for (const { role, choices } of packet.roles) {
    const pair = slots[role]
    if (!Array.isArray(pair) || pair.length !== 2) return 'invalid_shape'
    const id = pick(choices, pair[0])
    if (!id) return 'wrong_task'
    actions.push({ role, id, ref: pick(refs.get(id), pair[1]) })
  }
  return { caseId, authorized, gaps, actions }
}

function messagesFor(packet, protocol) {
  const instruction = protocol === 'legacy' ? legacyInstruction : compactInstruction(packet)
  return [{ role: 'system', content: instruction }, { role: 'user', content: JSON.stringify(packet) }]
}

export function assistMessages(caseId) {
  return messagesFor(prepare(caseId).packet, 'compact')
}

async function request(caseId, mode, ask, protocol = 'compact') {
  if (!['compact', 'legacy'].includes(protocol)) throw new TypeError('Unknown assist protocol')
  const context = prepare(caseId)
  const fallback = reason => render(context, mode, localPlan(context.packet), reason)
  if (!ask) return fallback('no_api_key')
  let response
  try {
    response = await ask(messagesFor(context.packet, protocol))
  } catch {
    return fallback('unavailable')
  }
  if (response?.role !== 'assistant' || response.function_call != null ||
      (response.tool_calls != null && (!Array.isArray(response.tool_calls) || response.tool_calls.length)) ||
      typeof response.content !== 'string' ||
      response.content.length > 16384) return fallback('invalid_response')
  let answer
  try { answer = JSON.parse(response.content) } catch { return fallback('invalid_json') }
  const compact = protocol === 'compact' && answer && Object.hasOwn(answer, 'slots')
  const plan = compact ? expandSlots(answer, context.packet) : answer
  if (compact && typeof plan === 'string') return fallback(plan)
  const reason = reject(plan, context.packet)
  if (reason) return fallback(reason)
  // JSON.parse otherwise silently discards earlier duplicate keys.
  const count = response.content.match(/"(?:\\.|[^"\\])*"\s*:/g)?.length
  const expected = compact ? 3 + plan.gaps.length + plan.actions.length : 4 + 2 * plan.gaps.length + 3 * plan.actions.length
  if (count !== expected) return fallback('invalid_shape')
  return render(context, mode, plan)
}

// Trusted, in-process adapter. Neither an adapter nor a destination is a CLI argument.
export async function runHostedAssist(caseId, ask, protocol = 'compact') {
  if (typeof ask !== 'function') throw new TypeError('Expected a host completion adapter')
  return request(caseId, 'hosted', ask, protocol)
}

export async function completeChat(messages) {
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
