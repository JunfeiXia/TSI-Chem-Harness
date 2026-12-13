// SPDX-License-Identifier: Apache-2.0
import { isDeepStrictEqual, types } from 'node:util'
import { assistMessages, runHostedAssist, validateAssist } from './assistant.mjs'
import { trialPilot } from '../trial.mjs'
import { fingerprint } from './transfer.mjs'
import { autoBenchmark } from './auto-benchmark.mjs'
import { trialCases } from '../providers/trial.mjs'

const policies = {
  standard: '',
  cause: '排序侧重直接原因。先找能解释 reason 的具体字段变化、状态或时段，其次找同一批次或工序的对照件。不要仅因原件在多次检查出现就选它。',
  coverage: '排序侧重覆盖不同检查。先确保阻断项有直接依据，再兼顾原料、工序、质量、设备与整线范围。多个同样合适的选择中优先覆盖未选的证据。'
}
const names = Object.keys(policies)
const flags = { synthetic:true, authorized:false, humanEvaluation:null, simulatedReview:null }
const seal = body => ({ ...body, digest:fingerprint(body) })
const invalid = () => { throw new TypeError('Invalid strategy pilot') }

// Counterbalance request position. Only the system instruction changes.
function schedule() {
  return trialPilot().flatMap((caseId,i) => names.map((_,j) => {
    const strategy = names[(i+j)%names.length]
    const messages = assistMessages(caseId)
    if (policies[strategy]) messages[0].content = policies[strategy] + '\n' + messages[0].content
    return { caseId, strategy, requestDigest:fingerprint(messages), packetDigest:fingerprint(messages[1]), messages }
  }))
}

export function strategyPlan() {
  return seal({ contract:'tsi.strategy-plan/1', ...flags,
    requests:schedule().map(({ messages, ...binding }) => binding) })
}

export async function runStrategyPilot(ask) {
  if (typeof ask !== 'function') invalid()
  const rows = []
  for (const { messages, ...binding } of schedule()) {
    const receipt = await runHostedAssist(binding.caseId, input => {
      if (!isDeepStrictEqual(input[1], messages[1])) invalid()
      return ask(messages)
    })
    rows.push({ ...binding, receipt:validateAssist(receipt) })
  }
  return seal({ contract:'tsi.strategy-receipts/1', ...flags, planDigest:strategyPlan().digest, rows })
}

// Restrict untrusted replay to plain JSON data before comparing or hashing.
function plain(input, depth = 0) {
  if (input === null || typeof input !== 'object') {
    if (!['string','number','boolean'].includes(typeof input) && input !== null) invalid()
    return
  }
  if (depth > 10 || types.isProxy(input)) invalid()
  const array = Array.isArray(input)
  if (Object.getPrototypeOf(input) !== (array ? Array.prototype : Object.prototype)) invalid()
  const keys = Reflect.ownKeys(input)
  if (keys.length > 512 || (array && keys.length !== input.length + 1)) invalid()
  for (const key of keys) {
    if (array && key === 'length') continue
    const prop = Object.getOwnPropertyDescriptor(input,key)
    if (typeof key !== 'string' || !prop.enumerable || !Object.hasOwn(prop,'value')) invalid()
    plain(prop.value,depth+1)
  }
}

export function compareStrategies(bundle) {
  plain(bundle)
  const plan = strategyPlan()
  if (!Array.isArray(bundle?.rows) || bundle.rows.length !== plan.requests.length) invalid()
  const rows = Array.from(plan.requests, (binding,i) => {
    const receipt = validateAssist(bundle.rows[i]?.receipt)
    if (receipt.caseId !== binding.caseId || receipt.mode !== 'hosted') invalid()
    return { ...binding, receipt }
  })
  const rebuilt = seal({ contract:'tsi.strategy-receipts/1', ...flags, planDigest:plan.digest, rows })
  if (!isDeepStrictEqual(bundle, rebuilt)) invalid()
  const keys = new Map(trialCases().map(r => [r.id,r.expected.refs]))
  const common = trialPilot().filter(id => rows.every(r => r.caseId !== id || r.receipt.source === 'model'))
  const arms = Object.fromEntries(names.map(name => {
    const selected = rows.filter(r => r.strategy === name).map(r => r.receipt)
    const result = autoBenchmark(selected)
    const cases = result.rows.filter(r => r.replay).map(({ id, source, failure, local, replay }) =>
      ({ id, source, failure, local, replay }))
    const changed = cases.filter(r => !isDeepStrictEqual(r.replay.top, r.local.top)).length
    // Compare raw lead choices on the same complete cases. A fallback is
    // never counted as a model suggestion. The fused arm keeps all cases.
    const complete = selected.filter(r => common.includes(r.caseId))
    const direct = complete.map(r => {
      const leads = [...new Set([...r.gaps,...r.actions].map(item => item.refs[0]))].slice(0,3)
      const refs = keys.get(r.caseId)
      const fused = cases.find(c => c.id === r.caseId).replay
      return { relevant:refs.length, hits:leads.filter(ref => refs.includes(ref)).length, fused:fused.hits }
    })
    const sum = k => direct.reduce((total,x) => total + x[k], 0)
    const commonModel = direct.length ? { cases:direct.length, relevant:sum('relevant'),
      rawHits:sum('hits'), fusedHits:sum('fused') } : null
    return [name, { ...result.assistance, changed, commonModel, cases }]
  }))
  const paired = trialPilot().map(id => {
    const results = Object.fromEntries(names.map(name => [name, arms[name].cases.find(r => r.id === id)]))
    return { id, allModel:names.every(name => results[name].source === 'model'),
      local:results.standard.local.hits,
      hits:Object.fromEntries(names.map(name => [name, results[name].replay.hits])) }
  })
  return seal({ contract:'tsi.strategy-comparison/1', ...flags, evaluationMode:'automated',
    planDigest:plan.digest, bundleDigest:rebuilt.digest, cases:paired.length,
    requests:rows.length, allModel:paired.filter(r => r.allModel).length, arms, paired })
}

// Only fixed summary fields from public exercises enter the offline page.
export function strategySummary(report) {
  const arms = Object.fromEntries(names.map(name => {
    const { model, fallback, changed, commonModel, includingFallback } = report.arms[name]
    return [name,{ model, fallback, changed, commonModel, includingFallback }]
  }))
  return seal({ contract:'tsi.strategy-summary/1', ...flags, planDigest:report.planDigest,
    comparisonDigest:report.digest, cases:report.cases, requests:report.requests, allModel:report.allModel, arms })
}
