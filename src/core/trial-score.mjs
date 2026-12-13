// SPDX-License-Identifier: Apache-2.0
import { fingerprint } from './transfer.mjs'
import { createPlan, ensure, issue, plainList, scriptKey, suite, validateAnswer } from './trial-design.mjs'
import { trialReview } from '../trial.mjs'
import { assistChange } from './assistant.mjs'

const minus = (a, b) => a.filter(x => !b.includes(x))
const same = (a, b) => a.length === b.length && !minus(a, b).length
const rate = (count, total) => ({ count, total, rate: total ? count / total : null })
const sum = a => a.reduce((n, x) => n + x, 0)
const mean = a => a.length ? sum(a) / a.length : null
function median(a) {
  const n = a.length
  const sorted = a.toSorted((x, y) => x - y)
  return n ? (sorted[Math.floor(n / 2)] + sorted[Math.floor((n - 1) / 2)]) / 2 : null
}
const exact = (a, b) => a.status === b.status && same(a.blocks, b.blocks) && same(a.unresolved, b.unresolved)
const hit = (items, targets) => items.filter(id => targets.includes(id)).length
const lead = brief => [...new Set([...brief.gaps, ...brief.actions].map(row => row.refs[0]))]

function observation(a, key) {
  return {
    status: a.status, correct: a.status === key.status, exact: exact(a, key),
    falseClear: a.status === 'REVIEWABLE' && key.status !== 'REVIEWABLE',
    falseAlarm: a.status !== 'REVIEWABLE' && key.status === 'REVIEWABLE',
    missedBlocks: minus(key.blocks, a.blocks).length,
    missed: minus(key.unresolved, a.unresolved).length, extra: minus(a.unresolved, key.unresolved).length,
    hits: hit(a.refs, key.refs), cited: a.refs.length, elapsedMs: a.elapsedMs, confidence: a.confidence
  }
}

function scorePair(answers, key) {
  const [a, b] = answers
  return { agreement: exact(a, b), statusAgreement: a.status === b.status,
    citationAgreement: same(a.refs, b.refs), votes: answers.map(x => observation(x, key)) }
}

function summarize(pairs, arm, timing) {
  const votes = pairs.flatMap(p => p[arm].votes)
  const denominator = fn => 2 * sum(pairs.map(p => fn(p.expected)))
  const count = prop => sum(votes.map(v => Number(v[prop])))
  const agreement = prop => rate(pairs.filter(p => p[arm][prop]).length, pairs.length)
  return {
    votes: votes.length, status: rate(count('correct'), votes.length), exact: rate(count('exact'), votes.length),
    falseClear: rate(count('falseClear'), denominator(e => Number(e.status !== 'REVIEWABLE'))),
    falseAlarm: rate(count('falseAlarm'), denominator(e => Number(e.status === 'REVIEWABLE'))),
    missedBlocks: rate(count('missedBlocks'), denominator(e => e.blocks.length)),
    missed: rate(count('missed'), denominator(e => e.unresolved.length)), extra: count('extra'),
    keyCoverage: rate(count('hits'), denominator(e => e.refs.length)),
    keyShare: rate(count('hits'), count('cited')),
    statusAgreement: agreement('statusAgreement'), agreement: agreement('agreement'),
    citationAgreement: agreement('citationAgreement'),
    overconfidentErrors: rate(votes.filter(v => !v.exact && v.confidence >= 4).length,
      votes.filter(v => v.confidence >= 4).length),
    meanConfidence: mean(votes.map(v => v.confidence)),
    medianMs: timing ? median(votes.map(v => v.elapsedMs)) : null
  }
}

function comparison(pairs, timing) {
  const manual = summarize(pairs, 'manual', timing)
  const assisted = summarize(pairs, 'assisted', timing)
  const difference = name => [manual, assisted].some(a => a[name].rate === null) ? null :
    assisted[name].rate - manual[name].rate
  const count = votes => votes.filter(v => v.exact).length
  const deltas = pairs.map(p => count(p.assisted.votes) - count(p.manual.votes))
  const duration = pair => mean(pair.votes.map(v => v.elapsedMs))
  return { cases: pairs.length, manual, assisted, delta: {
    exact: difference('exact'), status: difference('status'), falseClear: difference('falseClear'),
    missedBlocks: difference('missedBlocks'), keyCoverage: difference('keyCoverage'),
    medianPairedMs: timing ? median(pairs.map(p => duration(p.assisted) - duration(p.manual))) : null,
    improved: deltas.filter(n => n > 0).length, tied: deltas.filter(n => n === 0).length,
    worsened: deltas.filter(n => n < 0).length
  } }
}

function engineResult(id, expected, brief) {
  const { route, plant, system, after } = trialReview(id)
  const select = fn => after.findings.filter(fn).map(f => f.id).sort()
  const actual = { status: after.status, blocks: select(f => f.status === 'BLOCK'),
    unresolved: select(f => f.status !== 'PASS') }
  const local = assistChange(id)
  return { id, route, plant, system, expected, actual, matched: exact(actual, expected), source: brief.source,
    failure: brief.failure, basisDigest: brief.basisDigest, briefDigest: brief.digest,
    priority: { local: lead(local), shown: lead(brief) } }
}

// Never turn an unpaired return into a negative or zero-time observation.
// Partial rounds are visible for collection, but efficacy is withheld until
// every assigned case has all four independent ballots.
export function evaluateTrial(plan, answers = []) {
  const slots = issue(plan)
  plainList(answers, slots.length)
  const collected = new Map()
  for (const answer of answers) {
    const vote = validateAnswer(slots, answer)
    ensure(!collected.has(vote.code))
    collected.set(vote.code, vote)
  }
  const { keys } = suite()
  const pairs = []
  const rows = plan.ids.map((id, i) => {
    const row = engineResult(id, keys[id], plan.briefs[i])
    const assigned = slots.filter(s => s.id === id)
    const votes = arm => assigned.filter(s => s.arm === arm).map(s => collected.get(s.packet.code)).filter(Boolean)
    const manual = votes('manual')
    const assisted = votes('assisted')
    if (manual.length === 2 && assisted.length === 2) {
      pairs.push({ ...row, manual: scorePair(manual, row.expected), assisted: scorePair(assisted, row.expected) })
    }
    return { ...row, received: { manual: manual.length, assisted: assisted.length } }
  })
  const model = rows.filter(r => r.source === 'model')
  const keyRate = kind => rate(sum(model.map(r => hit(r.priority[kind], r.expected.refs))),
    sum(model.map(r => r.expected.refs.length)))
  const complete = pairs.length === rows.length
  const summarizePairs = list => comparison(list, plan.mode !== 'proxy')
  const groups = field => Object.fromEntries([...Map.groupBy(pairs, p => field === 'status' ? p.expected.status : p[field])]
    .map(([name, group]) => [name, summarizePairs(group)]))
  const body = { contract: 'tsi.trial-report/1', synthetic: true, authorized: false, mode: plan.mode,
    binding: plan.binding, suiteDigest: plan.suiteDigest, armMode: plan.briefs[0].mode,
    engine: rate(rows.filter(r => r.matched).length, rows.length),
    assistance: { model: model.length, fallback: rows.filter(r => r.source === 'fallback').length,
      local: rows.filter(r => r.source === 'local').length,
      changedLeadSets: model.filter(r => !same(r.priority.local, r.priority.shown)).length,
      localCoverage: keyRate('local'), modelCoverage: keyRate('shown') },
    returned: rate(collected.size, slots.length), paired: rate(pairs.length, rows.length),
    outcome: complete ? summarizePairs(pairs) : null,
    groups: complete ? { route: groups('route'), plant: groups('plant'), system: groups('system'),
      source: groups('source'), status: groups('status') } : null, rows }
  return { ...body, digest: fingerprint(body) }
}

// Negative control: the same injected omission / extra finding and the same
// times on both sides. It must produce no gain, even with disagreements.
export function controlAnswers(plan) {
  ensure(plan.mode === 'scripted')
  const { keys } = suite()
  const seen = new Set()
  return issue(plan).map(({ id, reviewer, packet, arm }) => {
    const key = keys[id]
    const first = !seen.has(id + arm)
    seen.add(id + arm)
    const n = Number(id.slice(1))
    const change = first && n % 2 === 0
    const unresolved = change ? (key.unresolved.length ? [] : [packet.checks[0].id]) : key.unresolved.slice()
    const blocks = change ? [] : key.blocks.slice()
    const status = blocks.length ? 'CONFLICT' : unresolved.length ? 'NEEDS_REVIEW' : 'REVIEWABLE'
    return { code: packet.code, reviewer, status, blocks, unresolved, confidence: first ? 4 : 3,
      elapsedMs: 1000 * (80 + n + Number(first)), refs: change ? key.refs.slice(0, 1) : key.refs.slice() }
  })
}

export function controlTrial() {
  const plan = createPlan({ mode: 'scripted', secret: scriptKey })
  return evaluateTrial(plan, controlAnswers(plan))
}
