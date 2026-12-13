// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { createPlan, verifyPlan, issue, suite, scriptKey, validateAnswer } from '../src/core/trial-design.mjs'
import { evaluateTrial, controlTrial, controlAnswers } from '../src/core/trial-score.mjs'
import { trialIds, trialPilot, trialReview } from '../src/trial.mjs'
import { fingerprint } from '../src/core/transfer.mjs'

const secret = '1'.repeat(64)
const plan = createPlan({ pilot: true, secret })
const slots = issue(plan)
const rate = (count, total) => ({ count, total, rate: total ? count / total : null })
const { keys } = suite()

// Fabricated test responses, never field observations.
function answers(list = slots) {
  return list.map(({ id, reviewer, packet }) => ({ code: packet.code, reviewer,
    ...structuredClone(keys[id]), elapsedMs: 1000, confidence: 3 }))
}
const vote = (list, id, arm = 'manual') => list[slots.findIndex(s => s.id === id && s.arm === arm)]

test('pilot strata and cached trial views are isolated from changes to returned data', () => {
  assert.deepEqual(trialPilot(), ['T036', 'T054', 'T044', 'T041', 'T042', 'T021'])
  assert.equal(trialIds().length, 54)
  for (const key of ['route', 'plant', 'system']) {
    const groups = Map.groupBy(trialPilot().map(trialReview), item => item[key])
    for (const group of groups.values()) assert.equal(group.length, key === 'system' ? 3 : 2)
  }
  for (const id of ['toString', '__proto__', '../T001', ['T001'], 'T055', 'K001']) {
    assert.throws(() => trialReview(id), RangeError)
  }
  const view = trialReview('T036')
  assert.equal(view.change.authorized, false)
  assert.ok(view.change.tasks.every(t => !t.opinion))
  assert.doesNotMatch(JSON.stringify(view), /"(expected|secret|votes)":/)
  view.change.tasks.pop()
  assert.equal(trialReview('T036').change.tasks.length, 10)
  const copy = suite()
  copy.keys.T036.blocks.length = 0
  assert.deepEqual(suite().keys.T036.blocks, ['compliance.scope'])
})

test('each case has two independent reviewers per arm, with all six pairings balanced and alternating order', () => {
  for (const p of [plan, createPlan({ secret })]) {
    const all = issue(p)
    assert.equal(all.length, 4 * p.ids.length)
    assert.equal(new Set(all.map(s => s.packet.code)).size, all.length)
    const byPerson = Map.groupBy(all, s => s.reviewer)
    assert.equal(byPerson.size, 4)
    for (const list of byPerson.values()) {
      assert.deepEqual(list.map(s => s.id).sort(), p.ids.toSorted())
      assert.equal(list.filter(s => s.arm === 'assisted').length, p.ids.length / 2)
      assert.ok(list.every((s, i) => s.index === i + 1 && (!i || s.arm !== list[i - 1].arm)))
    }
    const pairCounts = new Map()
    for (const list of Map.groupBy(all, s => s.id).values()) {
      const assisted = list.filter(s => s.arm === 'assisted')
      assert.equal(assisted.length, 2)
      const pair = assisted.map(s => s.reviewer).sort().join('/')
      pairCounts.set(pair, (pairCounts.get(pair) ?? 0) + 1)
      assert.notEqual(assisted[0].packet.brief, assisted[1].packet.brief)
      for (const { arm, packet } of list) {
        assert.equal(packet.brief === null, arm === 'manual')
        assert.deepEqual(packet.facts, list[0].packet.facts)
        assert.deepEqual(packet.checks, list[0].packet.checks)
        if (packet !== list[0].packet) assert.notEqual(packet.checks, list[0].packet.checks)
        assert.doesNotMatch(JSON.stringify(packet), /"(expected|reviewer|secret|caseId|arm|provider|sourceModel)":/)
      }
    }
    assert.equal(pairCounts.size, 6)
    assert.ok([...pairCounts.values()].every(n => n === p.ids.length / 6))
  }
  assert.deepEqual(issue(createPlan({ pilot: true, secret })), slots)
  const assigned = list => list.map(s => [s.id, s.reviewer, s.arm])
  assert.notDeepEqual(assigned(issue(createPlan({ pilot: true, secret: '2'.repeat(64) }))), assigned(slots))
})

test('full scripted negative control yields no benefit, including in each subgroup', () => {
  const result = controlTrial()
  const { digest, ...body } = result
  assert.equal(fingerprint(body), digest)
  assert.deepEqual(result.returned, rate(216, 216))
  assert.deepEqual(result.paired, rate(54, 54))
  assert.deepEqual(result.engine, rate(54, 54))
  assert.equal(result.authorized, false)
  assert.equal(result.mode, 'scripted')
  const { manual } = result.outcome
  assert.equal(manual.votes, 108)
  assert.deepEqual(manual.exact, rate(81, 108))
  assert.deepEqual(manual.falseClear, rate(20, 72))
  assert.deepEqual(manual.falseAlarm, rate(7, 36))
  assert.deepEqual(manual.missedBlocks, rate(15, 58))
  assert.deepEqual(manual.missed, rate(38, 144))
  assert.deepEqual(manual.keyCoverage, rate(262, 308))
  assert.deepEqual(manual.agreement, rate(27, 54))
  assert.deepEqual(manual.overconfidentErrors, rate(27, 54))
  for (const group of [result.outcome, ...Object.values(result.groups).flatMap(Object.values)]) {
    assert.deepEqual(group.manual, group.assisted)
    assert.equal(group.delta.tied, group.cases)
    for (const [key, value] of Object.entries(group.delta)) if (key !== 'tied') assert.ok(value === 0 || value === null)
  }
  assert.equal(result.groups.status.REVIEWABLE.delta.missedBlocks, null)
  assert.equal(result.groups.status.REVIEWABLE.delta.falseClear, null)
  assert.deepEqual(result.assistance.modelCoverage, rate(0, 0))
})

test('incomplete returns report progress only, including when just one of 24 votes is absent', () => {
  for (const [count, paired] of [[0, 0], [1, 0], [23, 5]]) {
    const result = evaluateTrial(plan, answers().slice(0, count))
    assert.deepEqual(result.returned, rate(count, 24))
    assert.deepEqual(result.paired, rate(paired, 6))
    assert.equal(result.outcome, null)
    assert.equal(result.groups, null)
    assert.equal(result.rows.reduce((n, r) => n + r.received.assisted + r.received.manual, 0), count)
  }
})

test('omissions, spurious alarms and same-status substitutions use distinct vote, issue and pair denominators', () => {
  const given = answers()
  Object.assign(vote(given, 'T036'), { status: 'REVIEWABLE', blocks: [], unresolved: [], confidence: 5 })
  Object.assign(vote(given, 'T054'), { status: 'NEEDS_REVIEW', unresolved: ['balance.step.T1'] })
  vote(given, 'T044').unresolved = ['equipment.fit.T2']
  vote(given, 'T041', 'assisted').unresolved = ['impurity.N5']
  const result = evaluateTrial(plan, given)
  assert.deepEqual(evaluateTrial(plan, given.toReversed()), result)
  const { manual, assisted, delta } = result.outcome
  assert.deepEqual(manual.status, rate(10, 12))
  assert.deepEqual(manual.exact, rate(9, 12))
  assert.deepEqual(manual.falseClear, rate(1, 8))
  assert.deepEqual(manual.falseAlarm, rate(1, 4))
  assert.deepEqual(manual.missedBlocks, rate(1, 4))
  assert.deepEqual(manual.missed, rate(3, 14))
  assert.equal(manual.extra, 2)
  assert.deepEqual(manual.statusAgreement, rate(4, 6))
  assert.deepEqual(manual.agreement, rate(3, 6))
  assert.deepEqual(manual.overconfidentErrors, rate(1, 1))
  assert.deepEqual(assisted.overconfidentErrors, rate(0, 0))
  assert.deepEqual(assisted.status, rate(12, 12))
  assert.deepEqual(assisted.exact, rate(11, 12))
  assert.deepEqual(assisted.missed, rate(1, 14))
  assert.deepEqual(assisted.statusAgreement, rate(6, 6))
  assert.deepEqual(assisted.agreement, rate(5, 6))
  assert.deepEqual([delta.improved, delta.tied, delta.worsened], [3, 2, 1])
})

test('changing citations alone alters evidence coverage, share and pair agreement only', () => {
  const given = answers()
  vote(given, 'T036').refs = ['X1', 'J1', 'Z1', 'F1']
  for (const a of given) a.refs.reverse()
  const { manual, assisted, delta } = evaluateTrial(plan, given).outcome
  assert.deepEqual(manual.exact, rate(12, 12))
  assert.deepEqual(manual.agreement, rate(6, 6))
  assert.deepEqual(manual.citationAgreement, rate(5, 6))
  assert.deepEqual(manual.keyCoverage, rate(33, 34))
  assert.deepEqual(manual.keyShare, rate(33, 35))
  assert.deepEqual(assisted.keyCoverage, rate(34, 34))
  assert.equal(delta.tied, 6)
  assert.equal(delta.exact, 0)
})

test('paired timing compares means per case before taking the median and suppresses proxy timings', () => {
  const given = answers()
  for (const [i, id] of plan.ids.entries()) {
    const manual = slots.flatMap((s, j) => s.id === id && s.arm === 'manual' ? [given[j]] : [])
    manual[0].elapsedMs = (i + 1) * 10000
    manual[1].elapsedMs = i ? manual[0].elapsedMs : 90000
    slots.forEach((s, j) => { if (s.id === id && s.arm === 'assisted') given[j].elapsedMs = (i + 2) * 10000 })
  }
  const { manual, assisted, delta } = evaluateTrial(plan, given).outcome
  assert.equal(manual.medianMs, 40000)
  assert.equal(assisted.medianMs, 45000)
  assert.equal(delta.medianPairedMs, 10000)
  const proxy = createPlan({ pilot: true, mode: 'proxy', secret })
  const simulated = evaluateTrial(proxy, answers(issue(proxy))).outcome
  assert.equal(simulated.manual.medianMs, null)
  assert.equal(simulated.assisted.medianMs, null)
  assert.equal(simulated.delta.medianPairedMs, null)
  assert.throws(() => evaluateTrial(proxy, given))
})

test('a plan binds its secret, case order and brief contents, with separate keys for scripted controls', () => {
  assert.deepEqual(verifyPlan(structuredClone(plan)), plan)
  for (const mutate of [
    p => { p.secret = 'f'.repeat(64) }, p => { p.binding = 'c'.repeat(64) }, p => { p.mode = 'proxy' },
    p => { p.authorized = true }, p => { p.ids.reverse() }, p => { p.ids[0] = 'toString' },
    p => { delete p.briefs[0] }, p => { p.briefs[0].summary = 'changed' }, p => { p.briefs[0] = p.briefs[1] },
  ]) {
    const tampered = structuredClone(plan)
    mutate(tampered)
    assert.throws(() => issue(tampered))
  }
  for (const options of [{ mode: 'scripted', secret }, { secret: scriptKey }, { mode: 'toString' },
    { pilot: 'true' }, { secret: 'abc' }]) assert.throws(() => createPlan(options))
  assert.throws(() => controlAnswers(plan))
})

test('crossed reviewers, duplicate submissions, out-of-scope fields and non-data arrays fail closed', () => {
  const given = answers()
  const a = vote(given, 'T036')
  const other = vote(given, 'T036', 'assisted')
  const fresh = createPlan({ pilot: true, secret: '3'.repeat(64) })
  assert.throws(() => evaluateTrial(fresh, [a]))
  assert.throws(() => evaluateTrial(plan, [a, structuredClone(a)]))
  assert.throws(() => evaluateTrial(plan, [{ ...a, code: other.code }]))
  for (const list of [Array(2), Object.assign([a], { toString: 'extra' }),
    Object.assign(Array(2), { [Symbol.iterator]: function * () { yield a } })]) {
    assert.throws(() => evaluateTrial(plan, list))
  }
  for (const patch of [
    { reviewer: other.reviewer }, { code: 'toString' }, { arm: 'assisted' }, { status: 'REVIEWABLE' },
    { confidence: 0 }, { confidence: 6 }, { confidence: 1.5 }, { elapsedMs: 0 }, { elapsedMs: 1.5 },
    { elapsedMs: Number.MAX_SAFE_INTEGER + 1 }, { refs: ['toString'] }, { refs: [] }, { refs: ['X1', 'X1'] },
    { refs: ['X4'] }, { blocks: ['impurity.N1'] }, { blocks: [] }, { unresolved: ['toString'] },
    { blocks: ['compliance.scope', 'compliance.scope'] }, { unresolved: ['compliance.scope', 'compliance.scope'] },
    { refs: Array(1) }, { unresolved: Array(1) }, { blocks: Array(1) },
  ]) assert.throws(() => validateAnswer(slots, { ...a, ...patch }), TypeError)
  let read = false
  const getter = { ...a, get code() { read = true; return a.code } }
  assert.throws(() => validateAnswer(slots, getter), TypeError)
  assert.equal(read, false)
})
