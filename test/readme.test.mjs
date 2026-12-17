// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { apply } from '../src/dsh/index.mjs'

const url = path => new URL('../' + path, import.meta.url)
const read = path => readFileSync(url(path), 'utf8')

test('README navigation and both TSILIANG wordmarks are available locally', () => {
  const readme = read('README.md')
  for (const target of ['https://www.tsiliang.com/', 'https://github.com/JunfeiXia/TSI-Chem-Harness',
    'https://gitcode.com/tsiliang/TSI-Chem-Harness']) assert.ok(readme.includes('href="' + target + '"'))
  assert.ok(readme.includes('](docs/getting-started.md)'))
  for (const path of ['README.md', '.github/README.md', 'docs/acceptance.md', 'docs/inspection.md', 'docs/master-data.md', 'docs/storage.md', 'docs/impact.md', 'docs/pilot.md', 'docs/getting-started.en.md', 'docs/getting-started.md', 'docs/examples.md', 'docs/framework.md', 'docs/projects.md', 'docs/lab.md']) {
    for (const [,link] of read(path).matchAll(/\]\(([^)]+)\)/g)) {
      if (!/^(https?:|#)/.test(link)) assert.ok(statSync(new URL(link, url(path))).isFile(), link)
    }
  }
  // Original file hashes from the v1.2 BW brand kit.
  for (const [background,hash] of Object.entries({
    white: '72c0376b9463c5f33b9e96b4e83eab841dbcc3a86f596b2d60017a324d26abbc',
    black: 'ba96a4866abd523a7135f269c47cedf9eea59af3533210ef2461edf06e11f5b7'
  })) {
    const path = 'docs/brand/tsiliang-wordmark-on-' + background + '-v1.2-BW.svg'
    assert.ok(readme.includes('"' + path + '"'))
    assert.equal(createHash('sha256').update(readFileSync(url(path))).digest('hex'),hash)
  }
})

test('both repository landing pages offer the other language and the same plugin walkthrough', () => {
  const version = JSON.parse(read('package.json')).version
  for (const [path, other, guide] of [
    ['README.md', '.github/README.md', 'docs/getting-started.md'],
    ['.github/README.md', '../README.md', '../docs/getting-started.en.md']
  ]) {
    const page = read(path)
    for (const text of ['href="' + other + '"', '](' + guide + ')', version, 'tsi_chem_pilot_review', 'IMP4', 'IMP5', 'docs/impact.md', 'docs/acceptance.md', 'docs/inspection.md', 'docs/master-data.md', 'npm run master', 'npm run inspection', 'npm run check:auto',
      'docs/storage.md', 'npm run storage', 'https://www.tsiliang.com/', 'https://github.com/JunfeiXia/TSI-Chem-Harness',
      'https://gitcode.com/tsiliang/TSI-Chem-Harness', 'PIL1', 'PIL2', 'PIL3',
      'dsh plugin --profile web add "$tgz" --offline --ignore-scripts',
      'dsh plugin --profile web list --depth 0']) assert.ok(page.includes(text), text)
    for (const [, link] of page.matchAll(/(?:href|src|srcset)="([^"]+)"/g)) {
      if (!link.startsWith('https:')) assert.ok(statSync(new URL(link, url(path))).isFile(), link)
    }
    const anchors = page.match(/^## (.+)$/gm).map(h => h.slice(3).toLowerCase().replaceAll(' ', '-'))
    for (const [, anchor] of page.matchAll(/\]\(#([^)]+)\)/g)) assert.ok(anchors.includes(anchor), anchor)
  }
})

test('public tool examples and walkthroughs match the installed tool contract', async () => {
  const tools = new Map()
  apply({tools:{register:tool => tools.set(tool.name,tool)}})
  const examples = new Map(Array.from(read('docs/examples.md').matchAll(/`(tsi_chem_\w+)` \| `(\{[^}]*\})`/g),
    ([,name,args]) => [name,JSON.parse(args)]))
  assert.deepEqual(new Set(examples.keys()),new Set([...tools.keys(),'tsi_chem_review_ord']))
  const signal = new AbortController().signal
  for (const [name,params] of examples) {
    if (name === 'tsi_chem_review_ord' && !tools.has(name)) continue
    assert.ok(tools.has(name),name)
    const r = await tools.get(name).execute(params,{signal})
    assert.equal(r.authorized,false,name)
    if (name === 'tsi_chem_pilot_impact') {
      assert.equal(r.caseId, 'IMP1')
      const changed = await tools.get(name).execute({caseId:'IMP4'}, {signal})
      const fixed = await tools.get(name).execute({caseId:'IMP5'}, {signal})
      assert.deepEqual(changed.directSteps, ['T2'])
      assert.deepEqual(changed.downstreamSteps, ['T3'])
      assert.equal(changed.gaps.opened, 4)
      assert.equal(fixed.gaps.resolved, 4)
    }
    if (name === 'tsi_chem_pilot_review') {
      assert.equal(r.status, 'REVIEWABLE')
      const changed = await tools.get(name).execute({caseId:'PIL2'},{signal})
      assert.equal(changed.status, 'NEEDS_REVIEW')
      assert.deepEqual(changed.unresolved.map(f => f.domain).sort(), ['compliance', 'equipment'])
    }
    if (name === 'tsi_chem_lab_handoff') {
      assert.equal(r.caseId,'LAB1')
      assert.equal(r.batches.length,5)
      assert.equal(r.target.unit,'%')
      assert.equal(r.comparison.status,'COMPARABLE')
      assert.equal(r.comparison.count,3)
      assert.equal(r.comparison.mean,'95')
      assert.deepEqual(r.handoff.pending,['LB3','LB4'])
      assert.equal(r.batches.find(b => b.id === 'LB3').outcome,'failed')
      assert.ok(r.batches.find(b => b.id === 'LB4').reasons.includes('method_version_mismatch'))
      const matched = await tools.get(name).execute({caseId:'LAB2'},{signal})
      assert.equal(matched.comparison.count,matched.batches.length)
      const few = await tools.get(name).execute({caseId:'LAB3'},{signal})
      assert.equal(few.comparison.status,'INSUFFICIENT')
      assert.equal(few.comparison.mean,null)
    }
    if (name === 'tsi_chem_project_snapshot') {
      assert.equal(r.projectId,'PJ1')
      assert.equal(r.version,2)
      assert.ok(r.changes.includes('request.line'))
      assert.equal(r.request.line,'L2')
      const third = await tools.get(name).execute({version:3},{signal})
      assert.ok(third.sources.some(s => s.id === 'SR4'))
      for (const snapshot of [r, third]) {
        assert.ok(snapshot.gaps.some(g => g.source === 'SR3' && g.reason === 'withdrawn'))
        assert.equal(snapshot.dossierStatus,'NEEDS_REVIEW')
      }
    }
    if (name === 'tsi_chem_rank_evidence') {
      assert.equal(r.caseId,'T038')
      assert.equal(r.status,'NEEDS_REVIEW')
      assert.equal(r.top[0].ref,'T2')
      assert.deepEqual(r.top[0].anchors,['C2','D2'])
    }
  }
})
