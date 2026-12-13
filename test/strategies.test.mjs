// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { strategyPlan, compareStrategies, runStrategyPilot, trialPilot } from '../src/index.mjs'
import { fingerprint } from '../src/core/transfer.mjs'
import { strategySummary } from '../src/core/strategies.mjs'
import snapshot from '../src/providers/strategy-snapshot.json' with {type:'json'}

const names = ['standard','cause','coverage']
const response = messages => ({ role:'assistant', content:messages[0].content.split('\n').at(-1) })
const resign = ({digest, ...body}) => ({...body,digest:fingerprint(body)})

test('six fixed public cases get identical packets, rotated instructions and bounded requests',async t => {
  t.mock.method(globalThis,'fetch',()=>assert.fail('unexpected network'))
  const plan=strategyPlan()
  const ids=trialPilot()
  assert.equal(plan.requests.length,18)
  assert.equal(new Set(plan.requests.map(q=>q.requestDigest)).size,18)
  assert.equal(new Set(plan.requests.map(q=>q.packetDigest)).size,6)
  for(const id of ids){
    const requests=plan.requests.filter(r=>r.caseId===id)
    assert.equal(new Set(requests.map(q=>q.packetDigest)).size,1)
    assert.deepEqual(requests.map(q=>q.strategy).sort(),names.toSorted())
  }
  for(const name of names) for(let j=0;j<3;j++) {
    assert.equal(plan.requests.filter((r,i)=>i%3===j&&r.strategy===name).length,2)
  }
  const messages=[]
  const bundle=await runStrategyPilot(input=>{
    messages.push(input)
    return response(input)
  })
  assert.equal(messages.length,18)
  for(const [i,input] of messages.entries()){
    assert.equal(fingerprint(input),plan.requests[i].requestDigest)
    assert.equal(fingerprint(input[1]),plan.requests[i].packetDigest)
    assert.match(input[1].content,/"synthetic":true/)
    assert.doesNotMatch(input[1].content,/reviewer|expected|opinion|binding|file:|https?:|noteRef|vote|plant|route|credential/i)
  }
  const report=compareStrategies(bundle)
  assert.equal(report.allModel,6)
  assert.equal(report.humanEvaluation,null)
  assert.equal(report.simulatedReview,null)
  assert.equal(report.authorized,false)
  for(const a of Object.values(report.arms)){
    assert.equal(a.model,6)
    assert.equal(a.fallback,0)
    assert.equal(a.includingFallback.relevant,17)
    assert.equal(a.commonModel.relevant,17)
    assert.equal(a.includingFallback.before.hits,16)
    assert.equal(a.includingFallback.missedBlocks,0)
  }
  const summary=strategySummary(report)
  assert.equal(summary.planDigest,plan.digest)
  assert.doesNotMatch(JSON.stringify(summary),/basisDigest|requestDigest|T0[0-9]{2}|refs|summary":/)
})

test('invalid response and transport failure retain the paired fallback without leaking output',async () => {
  let calls=0
  const bundle=await runStrategyPilot(input=>{
    calls++
    if(calls===1) return {role:'assistant',content:'PRIVATE_TEXT'}
    if(calls===4) throw new Error('PRIVATE_TEXT')
    return response(input)
  })
  const report=compareStrategies(bundle)
  assert.equal(calls,18)
  assert.equal(report.allModel,4)
  assert.equal(report.arms.standard.fallback,1)
  assert.equal(report.arms.cause.fallback,1)
  assert.equal(report.arms.coverage.fallback,0)
  for(const arm of Object.values(report.arms)){
    assert.equal(arm.commonModel.cases,4)
    assert.equal(arm.includingFallback.cases,6)
    for(const row of arm.cases.filter(c=>c.source==='fallback'))assert.deepEqual(row.local,row.replay)
  }
  assert.doesNotMatch(JSON.stringify([report,bundle]),/PRIVATE_TEXT/)
  const empty=compareStrategies(await runStrategyPilot(()=>null))
  for(const a of Object.values(empty.arms)){
    assert.equal(a.commonModel,null)
    assert.equal(a.modelOnly,null)
    assert.deepEqual(a.includingFallback.before,a.includingFallback.after)
  }
})

test('the full request matrix and validation digests must reproduce before scoring',async () => {
  const bundle=await runStrategyPilot(response)
  for(const edit of [
    r=>r.rows.reverse(),r=>r.rows.pop(),r=>r.rows.push(r.rows[0]),
    r=>{r.rows[0].strategy='cause'},r=>{r.rows[0].packetDigest='f'.repeat(64)},
    r=>{r.planDigest='0'.repeat(64)},r=>{r.humanEvaluation=0},r=>{r.authorized=true},
    r=>{r.rows[0].receipt=r.rows[4].receipt},r=>{r.rows[0].receipt.status='forged'}
  ]){
    const bad=structuredClone(bundle)
    edit(bad)
    assert.throws(()=>compareStrategies(resign(bad)),TypeError)
  }
  let invoked=false
  const trap={get rows(){invoked=true}}
  for(const value of [trap,new Proxy(bundle,{get(){invoked=true}}),null,{},[]])assert.throws(()=>compareStrategies(value),TypeError)
  assert.equal(invoked,false)
  await assert.rejects(runStrategyPilot(null),TypeError)
})

test('CLI is offline by default, reserves before online requests, and replays the same aggregate',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'tsi-strategy-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file=join(dir,'bundle.json')
  const script=fileURLToPath(new URL('../src/strategies-cli.mjs',import.meta.url))
  const run=(...args)=>spawnSync(process.execPath,[script,...args],{
    encoding:'utf8',windowsHide:true,env:{...process.env,DEEPSEEK_API_KEY:''}
  })
  assert.deepEqual(JSON.parse(run().stdout),strategyPlan())
  assert.deepEqual(JSON.parse(run('--snapshot').stdout),snapshot)
  assert.deepEqual(resign(snapshot),snapshot)
  assert.equal(snapshot.planDigest,strategyPlan().digest)
  const bundle=await runStrategyPilot(response)
  writeFileSync(file,JSON.stringify(bundle))
  assert.equal(run('--live',file).status,2)
  assert.equal(readFileSync(file,'utf8'),JSON.stringify(bundle))
  assert.deepEqual(JSON.parse(run('--replay',file).stdout),compareStrategies(bundle))
  writeFileSync(file,'{"private":"PRIVATE_TEXT"}')
  const err=run('--replay',file)
  assert.equal(err.status,2)
  assert.equal(err.stdout,'')
  assert.doesNotMatch(err.stderr,/bundle\.json|PRIVATE_TEXT/)
})
