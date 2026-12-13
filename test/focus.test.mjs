// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { assistedRanking, rankEvidence, rankPair, strategyPlan, runStrategyPilot,
  compareStrategies, trialPilot } from '../src/index.mjs'
import { trialReview } from '../src/trial.mjs'
import { runHostedAssist } from '../src/core/assistant.mjs'
import { fingerprint } from '../src/core/transfer.mjs'
import snapshot from '../src/providers/focus-snapshot.json' with {type:'json'}
import perf from '../src/providers/performance-snapshot.json' with {type:'json'}

const response = messages => ({role:'assistant',content:messages[0].content.split('\n').at(-1)})
const raw = report => ({contract:'tsi.intake/1',tables:structuredClone(report.tables)})
const row = (report,ref) => report.ranked.find(r => r.ref === ref)

test('exact comparison partners for asset, batch, ambiguous proof and propagation survive a reversal', () => {
  const equip = rankEvidence('T011')
  assert.deepEqual(equip.ranked.slice(0,3).map(r => r.ref),['T1','I1','W1'])
  assert.deepEqual(row(equip,'T1').anchors,['I1','W1'])
  assert.equal(row(equip,'I1').focusScore,9)
  const stale = rankEvidence('T038')
  assert.deepEqual(row(stale,'T2').anchors,['C2','D2'])
  assert.equal(row(stale,'C2').focusScore,18)
  assert.ok(stale.unresolved.includes('equipment.fit.T2'))
  const propagation = rankEvidence('T021')
  assert.equal(row(propagation,'X4').focusScore,28)
  assert.deepEqual(row(propagation,'X4').anchors,['Y4'])
  assert.equal(row(rankEvidence('T032'),'C4').focusScore,36)
  const {before,after} = trialReview('T011')
  const modified = raw(after)
  const proof = modified.tables.inspections.find(v => v.ref === 'I1')
  proof.state = 'pending'
  const fresh = rankPair(raw(before),modified)
  assert.equal(row(fresh,'I1').focusScore,32)
  for (const table of Object.values(modified.tables)) table.reverse()
  assert.deepEqual(rankPair(raw(before),modified),fresh)
  proof.line = 'L99'
  assert.equal(row(rankPair(raw(before),modified),'I1').focusScore,0)
})

test('an older, out-of-window qualification cannot borrow the current proof credit', () => {
  const {before,after} = trialReview('T018')
  const b = raw(after)
  const proof = b.tables.supply.find(v => v.ref === 'Y4')
  b.tables.supply.push({...proof,ref:'Z98',from:'2000-02-01',until:'2000-03-01'})
  const report = rankPair(raw(before),b)
  assert.equal(row(report,'Z98').focusScore,0)
  assert.deepEqual(row(report,'Z98').anchors,[])
  assert.deepEqual(row(report,'X4').anchors,['Y4'])
})

test('assisted ranking restores entire local scores for a changed prefix and never masks a failed request', async () => {
  const id='T017'
  const local=rankEvidence(id)
  const receipt=await runHostedAssist(id,response)
  assert.equal(receipt.source,'model')
  const {digest,...safe}=assistedRanking(id,receipt)
  assert.equal(digest,fingerprint(safe))
  assert.equal(safe.source,'fallback')
  assert.equal(safe.failure,'prefix_changed')
  assert.equal(safe.assistDigest,receipt.digest)
  assert.deepEqual(safe.ranked,local.ranked)
  assert.notDeepEqual(rankEvidence(id,receipt).ranked,safe.ranked)
  const fallback=await runHostedAssist(id,()=>null)
  assert.deepEqual(assistedRanking(id,fallback),rankEvidence(id,fallback))
  assert.throws(()=>assistedRanking('T018',receipt))
  assert.throws(()=>assistedRanking(id,{...receipt,authorized:true}))
})

test('new paired panel is disjoint, same input, balanced, blinded to answers and fails closed on cross-plan replay',async t => {
  t.mock.method(globalThis,'fetch',()=>assert.fail('network'))
  const plan=strategyPlan('focus')
  assert.equal(plan.digest,snapshot.planDigest)
  assert.equal(plan.requests.length,24)
  assert.equal(new Set(plan.requests.map(q=>q.packetDigest)).size,12)
  assert.throws(()=>strategyPlan('external'))
  let i=0
  const bundle=await runStrategyPilot(input=>{
    const q=plan.requests[i++]
    assert.equal(fingerprint(input),q.requestDigest)
    assert.ok(!trialPilot().includes(q.caseId))
    assert.doesNotMatch(JSON.stringify(input),/reviewer|authorized.:true|expected|private|opinion|binding|digest|https?:/i)
    if(q.strategy==='anchored') assert.match(input[0].content,/按检查逐项定位/)
    return response(input)
  },'focus')
  assert.equal(i,24)
  for(let n=0;n<24;n+=2){
    const [a,b]=plan.requests.slice(n,n+2)
    assert.equal(a.packetDigest,b.packetDigest)
    assert.equal(a.strategy,n%4?'anchored':'standard')
    assert.notEqual(a.strategy,b.strategy)
  }
  const report=compareStrategies(bundle)
  assert.equal(report.allModel,12)
  assert.equal(report.suite,'focus')
  for (const a of Object.values(report.arms)) {
    assert.equal(a.guarded.hits,a.includingFallback.before.hits)
    assert.equal(a.guarded.first,a.includingFallback.before.first)
    assert.equal(a.guarded.retained+a.guarded.reverted+a.guarded.fallback,12)
  }
  assert.throws(()=>compareStrategies({...bundle,planDigest:strategyPlan().digest}))
  assert.throws(()=>compareStrategies({...bundle,rows:bundle.rows.toReversed()}))
  for(const summary of [snapshot,report,perf]){
    assert.equal(summary.authorized,false)
    assert.equal(summary.simulatedReview,null)
    assert.equal(summary.humanEvaluation,null)
  }
  assert.equal(perf.serial.resultDigest,perf.parallel.resultDigest)
  assert.equal(perf.comparison.status,'PASS')
  assert.equal(perf.status,'PASS')
  assert.ok(!Object.hasOwn(perf,'machineDigest'))
  const {digest,...body}=snapshot
  assert.equal(digest,fingerprint(body))
  const run=spawnSync(process.execPath,[fileURLToPath(new URL('../src/strategies-cli.mjs',import.meta.url)),
    '--focus','--snapshot'],{encoding:'utf8',windowsHide:true})
  assert.deepEqual(JSON.parse(run.stdout),snapshot)
})
