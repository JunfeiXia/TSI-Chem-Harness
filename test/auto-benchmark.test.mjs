// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { autoBenchmark, assistChange, rankPair, rankEvidence } from '../src/index.mjs'
import { lotScopes } from '../src/core/multilot.mjs'
import { runHostedAssist } from '../src/core/assistant.mjs'
import { fingerprint } from '../src/core/transfer.mjs'
import base from '../src/providers/dossier-example.json' with { type: 'json' }

test('public benchmark counts originals, not ballots, and leaves unobserved data null', t => {
  t.mock.method(globalThis,'fetch',()=>assert.fail('unexpected network'))
  const { digest, ...report } = autoBenchmark()
  assert.equal(fingerprint(report),digest)
  assert.equal(report.humanEvaluation, null)
  assert.equal(report.simulatedReview, null)
  assert.equal(report.assistance, null)
  assert.equal(report.authorized,false)
  assert.equal(report.total.cases,54)
  assert.equal(report.total.relevant,154)
  assert.equal(report.total.before.hits,137)
  assert.equal(report.total.after.hits,145)
  assert.equal(report.total.after.first,54)
  assert.equal(report.total.declined,0)
  assert.equal(report.total.missedBlocks,0)
  assert.equal(report.total.exact,54)
  for (const group of Object.values(report.groups)) {
    const values = Object.values(group)
    for (const field of ['relevant','cases','exact','improved','tied','declined']) {
      assert.equal(values.reduce((sum, g) => sum + g[field], 0),report.total[field])
    }
    for (const arm of ['before','after']) {
      assert.equal(values.reduce((sum,g)=>sum+g[arm].hits,0),report.total[arm].hits)
    }
  }
  for (const row of report.rows) {
    assert.equal(row.replay,null)
    const full = rankEvidence(row.id)
    assert.equal(full.digest,row.digest)
    assert.deepEqual(row.prior.top,full.prior.slice(0,3))
    assert.deepEqual(row.local.top,full.ranked.slice(0,3).map(x=>x.ref))
    assert.equal(row.local.hits,row.refs.length-row.local.missed.length)
  }
  assert.doesNotMatch(JSON.stringify(report), /"(reviewer|assisted|answer|confidence|elapsedMs|manual)":/)
})

test('archived model receipts and fallbacks use only paired denominators, rejecting bad input', async () => {
  const valid = await runHostedAssist('T004', async messages => ({
    role:'assistant', content:messages[0].content.split('\n').at(-1)
  }))
  const missing = await runHostedAssist('T002', async () => { throw new Error() })
  const r = autoBenchmark([valid,missing])
  assert.equal(r.assistance.model,1)
  assert.equal(r.assistance.fallback,1)
  assert.equal(r.assistance.includingFallback.cases,2)
  assert.equal(r.assistance.modelOnly.cases,1)
  assert.equal(r.rows.filter(x=>x.replay).length,2)
  assert.equal(autoBenchmark([missing]).assistance.modelOnly,null)
  assert.deepEqual(autoBenchmark([missing,valid]),r)
  assert.deepEqual(r.total,autoBenchmark().total)
  const trap = Object.defineProperty([],0,{get(){ assert.fail('getter invoked') }})
  for(const invalid of [null,{},trap,[valid,valid],[assistChange('T001')],[{...valid,caseId:'T005'}],
    [await runHostedAssist('K001', async () => null)],Array(55),new Proxy([], {})]) {
    assert.throws(()=>autoBenchmark(invalid),TypeError)
  }
})

test('physical ledger links have bounded credit, and dependent scope-only renewals are downweighted', () => {
  const next = structuredClone(base)
  const {uses,steps,equipment,compliance} = next.tables
  uses[0].amount='58'
  uses[2].amount='42'
  steps[0].residue='3'
  steps[1].residue='7'
  const scopes=lotScopes(next.tables)
  for(const r of equipment) r.scopeKey=scopes.steps[r.step]
  compliance[0].scopeKey=scopes.line
  const r=rankPair(base,next)
  const scores=Object.fromEntries(r.ranked.map(x=>[x.ref,x.linkScore]))
  assert.equal(r.status,'REVIEWABLE')
  assert.deepEqual(r.ranked.slice(0,2).map(x=>x.ref).sort(),['N1','N3'])
  assert.equal(scores.X1,25)
  assert.equal(scores.T1,27)
  assert.equal(scores.C1,-50)
  assert.equal(scores.J1,-50)
  const unsafe = structuredClone(next)
  unsafe.tables.compliance[0].state='rejected'
  const conflict=rankPair(base,unsafe)
  assert.deepEqual(conflict.blocks,['compliance.scope'])
  assert.equal(conflict.ranked[0].ref,'J1')
  assert.ok(conflict.ranked[0].linkScore>0)
})

test('CLI reports are reproducible and private files are never reflected in errors', t => {
  const root=mkdtempSync(join(tmpdir(),'tsi-auto-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const run=(name,...args)=>spawnSync(process.execPath,[fileURLToPath(new URL('../src/'+name+'-cli.mjs',import.meta.url)),...args],
    {encoding:'utf8',windowsHide:true})
  const file=join(root,'private-test.json')
  writeFileSync(file,'[{"id":"PRIVATE_INPUT"}]')
  const result=run('benchmark','--replay',file)
  assert.equal(result.status,2)
  assert.equal(result.stdout,'')
  assert.doesNotMatch(result.stderr,/PRIVATE_INPUT|private-test/)
  assert.equal(run('benchmark','--live').status,2)
  assert.deepEqual(JSON.parse(run('benchmark').stdout),autoBenchmark())
  const at=date=>run('knowledge','EQ-05','equipment','--as-of',date)
  assert.equal(JSON.parse(at('2026-12-12').stdout).matches[0].version,'1.0.0')
  assert.equal(JSON.parse(at('2026-12-13').stdout).matches[0].version,'1.1.0')
  assert.deepEqual(JSON.parse(at('2027-12-13').stdout).matches,[])
  assert.equal(at('2026-02-30').status,2)
})
