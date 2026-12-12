// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import {
  compareRoutes, loadPrecedents, planRoutes, planSupplies, reviewPlan, targetIds,
} from '../src/index.mjs'
import { buildPage } from '../src/workbench/page.mjs'

const content = page => JSON.parse(page.match(/id="data">([\s\S]*?)<\/script>/)[1])
const hash = obj => createHash('sha256').update(JSON.stringify(obj)).digest('hex')

test('all eight plans preserve the original multiset and expose only step-specific references', () => {
  const { plans, diagrams } = content(buildPage())
  const unique = new Map()
  const papers = new Set()
  let count = 0
  for (const id of targetIds) for (const supply of planSupplies) {
    const options = { supply }
    const report = reviewPlan(id, options)
    const { digest, ...body } = report
    assert.equal(digest, hash(body))
    assert.equal(report.planDigest, planRoutes(id, options).digest)
    assert.equal(report.authorized, false)
    assert.equal(report.synthetic, true)
    assert.deepEqual(plans[id][supply], report)
    assert.equal(report.ord.loaded, false)
    for (const m of report.molecules) {
      assert.match(diagrams[m.id], /^<svg /)
      assert.equal(Object.hasOwn(m, 'svg'), false)
    }
    const molecules = new Map(report.molecules.map(m => [m.id, m.smiles]))
    for (const route of report.routes) {
      const root = route.steps.at(-1)
      const single = compareRoutes(id).routes.find(r => r.id === route.id)
      assert.deepEqual(root.inputs.map(m => molecules.get(m)), single.precursors.map(m => m.smiles))
      assert.equal(root.product, report.target)
      assert.equal(route.coverage.ordExact, null)
      assert.equal(Object.hasOwn(route, 'score'), false)
      for (const step of route.steps) {
        count++
        assert.equal(step.status, 'HYPOTHESIS')
        assert.equal(step.ord.status, 'UNAVAILABLE')
        const substrates = step.inputs.map(m => molecules.get(m)).sort()
        const key = JSON.stringify([step.product, substrates])
        for (const citation of step.citations) {
          const paper = report.references.find(r => r.id === citation.id)
          assert.equal(paper.product, molecules.get(step.product))
          assert.equal(paper.authorized, false)
          const same = JSON.stringify([...paper.reactants].sort()) === JSON.stringify(substrates)
          assert.equal(citation.match, same ? 'pair' : 'product')
          papers.add(paper.doi)
        }
        if (unique.has(key)) assert.deepEqual(step.citations, unique.get(key))
        unique.set(key, step.citations)
      }
    }
  }
  assert.equal(count, 52)
  assert.equal(unique.size, 21)
  assert.equal(papers.size, 13)
  assert.equal([...unique.values()].filter(refs => refs.some(c => c.match === 'pair')).length, 14)
  assert.equal([...unique.values()].filter(refs => refs.length === 0).length, 3)
})

test('matching rows do not become synthetic approvals or leak raw source fields', () => {
  const seen = []
  const index = { summary: { loaded: true, rows: 1 }, match(product, inputs) {
    seen.push(inputs.map(m => m.inchiKey))
    return { status: 'EXACT', exact: 1, productOnly: 0, rows: [
      { row: 1, match: 'EXACT', measurements: ['hidden'] }
    ] }
  } }
  const full = reviewPlan('BA', {}, index)
  assert.equal(full.authorized, false)
  assert.ok(seen.some(ids => ids.length === 2 && ids[0] === full.acid && ids[1] === full.acid))
  for (const r of full.routes) {
    assert.equal(r.coverage.ordExact, r.steps.length)
    for (const step of r.steps) {
      assert.equal(step.status, 'HYPOTHESIS')
      assert.deepEqual(step.ord.examples, [{ row: 1, match: 'EXACT' }])
    }
  }
  assert.throws(() => buildPage('', index), /Offline export/)
})

test('a verified index changes only evidence and never enters offline files', {
  skip: !process.env.TSI_ORD_INDEX && 'Set TSI_ORD_INDEX to enable local ORD integration',
}, () => {
  const index = loadPrecedents(process.env.TSI_ORD_INDEX)
  const online = content(buildPage('example', index))
  const offline = content(buildPage())
  assert.equal(JSON.stringify(offline).includes(index.summary.source.datasetId), false)
  for (const id of targetIds) for (const supply of planSupplies) {
    const view = online.plans[id][supply]
    assert.deepEqual(view, reviewPlan(id, { supply }, index))
    assert.equal(view.ord.rows, 750)
    assert.equal(view.ord.source.license, 'CC-BY-SA-4.0')
    assert.equal(view.planDigest, offline.plans[id][supply].planDigest)
    assert.notEqual(view.digest, offline.plans[id][supply].digest)
    assert.ok(view.routes.every(r => r.coverage.ordExact === 0 &&
      r.steps.every(s => s.ord.status === 'NO_MATCH')))
  }
})
