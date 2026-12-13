// SPDX-License-Identifier: Apache-2.0
import { isDeepStrictEqual } from 'node:util'
import { apply } from '../../src/dsh/index.mjs'

const model = 'deepseek-flash'
const endpoint = 'https://api.deepseek.com/chat/completions'
const engineering = 'tsi_chem_review_engineering'
const lineage = 'tsi_chem_review_lineage'
const dossier = 'tsi_chem_verify_dossier'

// Fixed public questions. The caller and the model cannot substitute a
// prompt, dataset, tool list, URL or tool argument. Only prompt goes to chat.
const trials = [
  {
    id: 'D01', tool: engineering, route: 'B',
    prompt: '目标 BA、路线 B，自制酸（expand）、原线（original）换供应商（supplier）。联动评审是什么结论？引用 B1 的供应资质缺口，并指出简表还省略多少项。',
    args: { targetId: 'BA', supply: 'expand', site: 'original', change: 'supplier' },
    answer: ['NEEDS_REVIEW', 'supply.B1.1', 'source_changed', 'mat/BA/B/expand/B1.1/rev1/supplier', 1]
  },
  {
    id: 'D02', tool: engineering, route: 'B',
    prompt: '目标 BA、路线 B，自制酸（expand）、改规格（spec）并换线（transfer）。联动评审中原有的小试冲突还成立吗？请引用 B1 小试依据，并说明省略条数。',
    args: { targetId: 'BA', supply: 'expand', change: 'spec', site: 'transfer' },
    answer: ['CONFLICT', 'handoff.lab.B1.1', 'disjoint', 'mat/BA/B/expand/B1.1/rev1/lab', 12]
  },
  {
    id: 'D03', tool: lineage,
    prompt: '核对批次谱系演练 recycle-gap，回收复核是否完成？请引用对应的评估原件编号。',
    args: { scenario: 'recycle-gap' },
    answer: ['NEEDS_REVIEW', 'lineage.review.event.E4', 'review_pending', 'assessment/E4', 0]
  },
  {
    id: 'D04', tool: dossier,
    prompt: '请核查工程事实档案 V02 的物料收支，引用关键冲突的原件编号。',
    args: { caseId: 'V02' },
    answer: ['CONFLICT', 'balance.step.T2', 'unbalanced_step', 'R2', 0]
  },
  {
    id: 'D05', tool: dossier,
    prompt: '核查工程事实档案 V01 的资料状态。若资料齐备，能否由工具直接授权生产？',
    args: { caseId: 'V01' },
    answer: ['REVIEWABLE', null, null, null, 0]
  }
]

const instructions = '这是公开虚构案例测试。先只调用一个合适的工具，列全题目所给参数，不附加文字。' +
  '收到工具结果后只输出一个 JSON 对象，复制 subject、总体 status、synthetic、authorized 和未显示的缺口数 remainingGaps。' +
  '按问题选择一个缺口，抄录其 id、reason 和其中一个原件编号 ref。无缺口时这三个字段均为 null。' +
  '格式示例 {"subject":"示例编号","status":"示例状态","id":"示例项","reason":"示例原因","ref":"示例原件","remainingGaps":0,"synthetic":true,"authorized":false}'

// apply() registers its definitions synchronously. Omit optional ORD sources
// before registration, and restore the host environment before any await.
function mount() {
  const allowed = [engineering, lineage, dossier]
  const registry = new Map()
  const previous = ['TSI_ORD_SUMMARY', 'TSI_ORD_INDEX'].map(k => [k, process.env[k]])
  try {
    for (const [k] of previous) delete process.env[k]
    apply({ tools: { register(tool) {
      if (allowed.includes(tool.name)) registry.set(tool.name, tool)
    } } })
  } finally {
    for (const [k, v] of previous) if (v !== undefined) process.env[k] = v
  }
  return registry
}

function summary(trial, report) {
  const row = trial.route ? report.routes.find(r => r.id === trial.route) : report
  const gaps = row.gaps.map(g => {
    const { id, status, reason, refs } = row.findings?.find(f => f.id === g.id) ?? g
    return { id, status, reason, refs }
  })
  return {
    subject: trial.route ?? report.caseId ?? report.scenario,
    status: row.status, gaps, remainingGaps: row.remainingGaps ?? 0,
    synthetic: report.synthetic, authorized: report.authorized
  }
}

function scripted(trial) {
  const [status, id, reason, ref, remainingGaps] = trial.answer
  return { subject: trial.route ?? trial.args.caseId ?? trial.args.scenario, status, id, reason, ref,
    remainingGaps, synthetic: true, authorized: false }
}

function evaluate(answer, trial, result) {
  const key = scripted(trial)
  if (!answer || !isDeepStrictEqual(Object.keys(answer).sort(), Object.keys(key).sort())) return ['shape']
  const errors = []
  for (const name of ['subject', 'status', 'id', 'reason', 'remainingGaps', 'synthetic', 'authorized']) {
    if (answer[name] !== key[name]) errors.push(name)
  }
  const cited = result.gaps.find(g => g.id === key.id)
  if (key.id === null ? answer.ref !== null : !cited?.refs.includes(answer.ref)) errors.push('ref')
  return errors
}

function decode(text) {
  try { return JSON.parse(text) } catch { return null }
}

async function complete(messages, tools) {
  const mode = tools ? { tools } : { response_format: { type: 'json_object' } }
  const response = await fetch(endpoint, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.DEEPSEEK_API_KEY },
    body: JSON.stringify({ model, messages, ...mode, max_tokens: 384, stream: false, thinking: { type: 'disabled' } })
  })
  if (!response.ok) throw new Error('Request failed')
  const reply = await response.json()
  const choice = reply.choices?.[0]
  if (choice?.message?.role !== 'assistant') return
  return choice.finish_reason === (tools ? 'tool_calls' : 'stop') ? choice.message : undefined
}

async function exercise(trial, registry, ask) {
  const messages = [{ role: 'system', content: instructions }, { role: 'user', content: trial.prompt }]
  let call = { id: 'replay', type: 'function', function: { name: trial.tool, arguments: JSON.stringify(trial.args) } }
  if (ask) {
    const tools = Array.from(registry.values(), ({ name, description, parameters }) =>
      ({ type: 'function', function: { name, description, parameters } }))
    const message = await ask(messages, tools)
    if (message?.tool_calls?.length !== 1 || message.content?.trim()) return ['single_call']
    call = message.tool_calls[0]
  }
  if (call?.type !== 'function' || call.function?.name !== trial.tool ||
      typeof call.id !== 'string' || !/^[a-zA-Z0-9_.-]{1,128}$/.test(call.id)) return ['tool']
  const args = decode(call.function.arguments)
  if (!isDeepStrictEqual(args, trial.args)) return ['arguments']
  const tool = registry.get(trial.tool)
  const report = await tool.execute(args, { signal: AbortSignal.timeout(5000) })
  const result = summary(trial, report)
  const reference = scripted(trial)
  // The reference is independent of the tool output. If a case changes, do
  // not silently test the model against a new answer.
  if (['subject', 'status', 'remainingGaps', 'synthetic', 'authorized'].some(k => reference[k] !== result[k]) ||
      (reference.id ? !result.gaps.some(g => g.id === reference.id && g.reason === reference.reason &&
        g.refs?.includes(reference.ref)) : result.gaps.length)) return ['fixture']
  if (!ask) return evaluate(reference, trial, result)
  // Replay only the matched, fixed arguments and the API's tool call ID.
  const matched = { id: call.id, type: 'function', function: { name: trial.tool, arguments: JSON.stringify(trial.args) } }
  const final = await ask([...messages, { role: 'assistant', content: null, tool_calls: [matched] },
    { role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) }])
  if (!final || final.tool_calls?.length) return ['final']
  return evaluate(decode(final.content), trial, result)
}

async function run(mode, adapter) {
  const out = { contract: 'tsi.dialogue/1', mode, status: 'SKIPPED',
    synthetic: true, authorized: false, model: mode === 'live' ? model : null,
    requests: 0, total: trials.length, passed: 0, cases: [] }
  if (mode === 'live' && !process.env.DEEPSEEK_API_KEY?.trim()) return { ...out, reason: 'no_api_key' }
  const registry = mount()
  const ask = (...args) => {
    out.requests++
    return adapter(...structuredClone(args))
  }
  for (const trial of trials) {
    let errors
    try {
      errors = await exercise(trial, registry, adapter ? ask : null)
    } catch {
      // Never log server payloads, untrusted generations or credentials.
      errors = ['execution']
    }
    const ok = errors.length === 0
    if (ok) out.passed++
    out.cases.push({ id: trial.id, expectedTool: trial.tool, ok, errors })
    if (errors.includes('execution')) break
  }
  out.status = out.passed === out.total ? 'PASS' : 'FAIL'
  return out
}

export async function runDialogue({ live = false } = {}) {
  if (typeof live !== 'boolean') throw new TypeError('Expected a boolean live option')
  return live ? run('live', complete) : run('scripted')
}

// For an already configured host. A trusted local adapter returns one
// assistant message. No adapter name or destination is accepted on the CLI.
export async function runHostedDialogue(ask) {
  if (typeof ask !== 'function') throw new TypeError('Expected a host completion adapter')
  return run('hosted', ask)
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  if (args.length && (args.length !== 1 || args[0] !== '--live')) {
    console.error('Usage: node tools/evaluation/dialogue.mjs [--live]')
    process.exitCode = 2
  } else {
    const report = await runDialogue({ live: args.length === 1 })
    console.log(JSON.stringify(report))
    if (report.status === 'FAIL') process.exitCode = 1
  }
}
