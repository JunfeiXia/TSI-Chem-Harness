// SPDX-License-Identifier: Apache-2.0
import { isDeepStrictEqual, types } from 'node:util'
import { assistMessages, runHostedAssist, validateAssist } from './assistant.mjs'
import { assistedRanking } from './assisted-ranking.mjs'
import { rankEvidence } from './ranking.mjs'
import { trialPilot } from '../trial.mjs'
import { fingerprint } from './transfer.mjs'
import { autoBenchmark } from './auto-benchmark.mjs'
import { trialCases } from '../providers/trial.mjs'

const policies = {
  standard: '',
  cause: '排序侧重直接原因。先找能解释 reason 的具体字段变化、状态或时段，其次找同一批次或工序的对照件。不要仅因原件在多次检查出现就选它。',
  coverage: '排序侧重覆盖不同检查。先确保阻断项有直接依据，再兼顾原料、工序、质量、设备与整线范围。多个同样合适的选择中优先覆盖未选的证据。'
}
// Four cases per route and per verification status. No reference labels
// are consulted to construct messages, select original records or fuse leads.
const panel = ['T004','T018','T032','T020','T023','T017','T011','T003','T033','T007','T013','T031']
function design(suite) {
  if (suite === 'pilot') return { ids:trialPilot(), names:Object.keys(policies) }
  if (suite === 'focus') return { ids:panel, names:['standard','anchored'] }
  throw new TypeError('Unknown strategy suite')
}

// The extra guide contains only public codes already offered by the packet.
// No scores, expected answers, raw values or reviewer fields go to the model.
function guide(caseId, message) {
  const { checks } = JSON.parse(message.content)
  const index = new Map(rankEvidence(caseId).ranked.map(row => [row.ref,row]))
  const entries = checks.filter(c => /^(equipment|supply)\./.test(c.id)).map(c => {
    const pairs = c.refs.map((ref,i) => {
      const row = index.get(ref)
      if (!row.direct.includes(c.id)) return ''
      const partners = row.anchors.filter(p => c.refs.includes(p) && index.get(p).direct.includes(c.id))
      return (i+1) + '=' + ref + '(' + row.table + (partners.length ? '↔'+partners.join('/') : '') + ')'
    }).filter(Boolean)
    return pairs.length ? c.id + ' ' + pairs.join(' ') : ''
  }).filter(Boolean)
  return [
    '按检查逐项定位。仅选择该检查允许的序号。下列对照关系用于找原件，不说明其有效或已通过。',
    '先看 reason。资质问题核对 supply 与 sources，能力问题核对 equipment 与 steps，检验问题核对 inspections 与 steps。',
    '撤回、过期、否决或重复证明优先选对应证明。资产或来料身份变化优先追溯实际变化原件。勿把整条上游谱系当作直接依据。',
    ...entries
  ].join('\n')
}
const flags = { synthetic:true, authorized:false, humanEvaluation:null, simulatedReview:null }
const seal = body => ({ ...body, digest:fingerprint(body) })
const invalid = () => { throw new TypeError('Invalid strategy pilot') }

// Counterbalance request position. Only the system instruction changes.
function schedule(suite) {
  const { ids, names } = design(suite)
  return ids.flatMap((caseId,i) => names.map((_,j) => {
    const strategy = names[(i+j)%names.length]
    const messages = assistMessages(caseId)
    const prefix = strategy === 'anchored' ? guide(caseId,messages[1]) : policies[strategy]
    if (prefix) messages[0].content = prefix + '\n' + messages[0].content
    return { caseId, strategy, requestDigest:fingerprint(messages), packetDigest:fingerprint(messages[1]), messages }
  }))
}

export function strategyPlan(suite = 'pilot') {
  return seal({ contract:'tsi.strategy-plan/1', ...flags,
    requests:schedule(suite).map(({ messages, ...binding }) => binding) })
}

export async function runStrategyPilot(ask, suite = 'pilot') {
  if (typeof ask !== 'function') invalid()
  const rows = []
  for (const { messages, ...binding } of schedule(suite)) {
    const receipt = await runHostedAssist(binding.caseId, input => {
      if (!isDeepStrictEqual(input[1], messages[1])) invalid()
      return ask(messages)
    })
    rows.push({ ...binding, receipt:validateAssist(receipt) })
  }
  return seal({ contract:'tsi.strategy-receipts/1', ...flags, planDigest:strategyPlan(suite).digest, rows })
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
  const suite = bundle?.planDigest === strategyPlan().digest ? 'pilot' : 'focus'
  const { ids, names } = design(suite)
  const plan = strategyPlan(suite)
  if (!Array.isArray(bundle?.rows) || bundle.rows.length !== plan.requests.length) invalid()
  const rows = Array.from(plan.requests, (binding,i) => {
    const receipt = validateAssist(bundle.rows[i]?.receipt)
    if (receipt.caseId !== binding.caseId || receipt.mode !== 'hosted') invalid()
    return { ...binding, receipt }
  })
  const rebuilt = seal({ contract:'tsi.strategy-receipts/1', ...flags, planDigest:plan.digest, rows })
  if (!isDeepStrictEqual(bundle, rebuilt)) invalid()
  const keys = new Map(trialCases().map(r => [r.id,r.expected.refs]))
  const common = ids.filter(id => rows.every(r => r.caseId !== id || r.receipt.source === 'model'))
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
    const guarded = { retained:0, reverted:0, fallback:0, changed:0, first:0, hits:0, five:0 }
    for (const receipt of selected) {
      const applied = assistedRanking(receipt.caseId, receipt)
      const pairedCase = cases.find(c => c.id === receipt.caseId)
      const refs = keys.get(receipt.caseId)
      const count = n => applied.ranked.slice(0,n).filter(r => refs.includes(r.ref)).length
      if (applied.source === 'model') guarded.retained++
      else if (applied.failure === 'prefix_changed') guarded.reverted++
      else guarded.fallback++
      if (!isDeepStrictEqual(applied.ranked.slice(0,3).map(r => r.ref), pairedCase.local.top)) guarded.changed++
      guarded.first += count(1)
      guarded.hits += count(3)
      guarded.five += count(5)
    }
    return [name, { ...result.assistance, changed, commonModel, guarded, cases }]
  }))
  const paired = ids.map(id => {
    const results = Object.fromEntries(names.map(name => [name, arms[name].cases.find(r => r.id === id)]))
    return { id, allModel:names.every(name => results[name].source === 'model'),
      local:results.standard.local.hits,
      hits:Object.fromEntries(names.map(name => [name, results[name].replay.hits])) }
  })
  return seal({ contract:'tsi.strategy-comparison/1', ...flags, evaluationMode:'automated', suite,
    planDigest:plan.digest, bundleDigest:rebuilt.digest, cases:paired.length,
    requests:rows.length, allModel:paired.filter(r => r.allModel).length, arms, paired })
}

// Only fixed summary fields from public exercises enter the offline page.
export function strategySummary(report) {
  const { names } = design(report.suite)
  const arms = Object.fromEntries(names.map(name => {
    const { model, fallback, changed, commonModel, guarded, includingFallback } = report.arms[name]
    return [name,{ model, fallback, changed, commonModel, guarded, includingFallback }]
  }))
  return seal({ contract:'tsi.strategy-summary/1', ...flags, suite:report.suite, planDigest:report.planDigest,
    comparisonDigest:report.digest, cases:report.cases, requests:report.requests, allModel:report.allModel, arms })
}
