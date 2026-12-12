// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import test from 'node:test'
import { planRoutes } from '../src/core/planner.mjs'
import catalog from '../src/providers/molecules.json' with { type: 'json' }
import { findLiterature, literature, literatureFor } from '../src/providers/literature.mjs'

test('each bibliographic locator covers an actual edge in a built-in plan', () => {
  const seen = new Set()
  for (const target of catalog.targets) {
    const plan = planRoutes(target.id)
    const smiles = key => plan.molecules.find(m => m.id === key).smiles
    for (const route of plan.routes) {
      for (const step of route.steps) {
        const hits = findLiterature(step.inputs.map(smiles), smiles(step.product))
        const pairs = hits.filter(hit => hit.match === 'pair')
        for (const card of pairs) {
          seen.add(card.id)
          assert.equal(card.authorized, false)
          assert.equal(card.kind, 'literature')
          assert.equal(card.product, smiles(step.product))
          assert.deepEqual([...card.reactants].sort(), step.inputs.map(smiles).sort())
        }
        if (step.product === plan.target) {
          assert.deepEqual(pairs, literatureFor(target.id, route.id))
          assert.ok(pairs.every(c => c.scope === 'target'))
        } else {
          assert.ok(pairs.every(c => c.scope === 'upstream' && c.targetId === null && c.routeId === null))
        }
      }
    }
  }
  assert.equal(literature.length, 14)
  assert.equal(seen.size, literature.length)
  assert.equal(literature.filter(c => c.scope === 'target').length, 8)
  assert.equal(new Set(literature.map(c => c.doi)).size, 13)
  assert.deepEqual(literature.filter(c => c.observation !== 'transformation').map(c => [c.id, c.observation]),
    [['lit-EB-B', 'intermediate'], ['lit-salicylic-acid', 'overall']])
  for (const row of literature) {
    assert.match(row.doi, /^10\.\d+\/\S+$/)
    assert.equal(new URL(row.url).protocol, 'https:')
    for (const value of [row.title, row.source, row.locator, row.summary]) assert.ok(value.trim())
    assert.ok(Number.isInteger(row.year))
    assert.equal(Object.hasOwn(row, 'score'), false)
    assert.equal(Object.hasOwn(row, 'yield'), false)
  }
})

test('same product with a different donor is context only, including missing citations', () => {
  const [card] = literatureFor('BA', 'C')
  const reversed = [...card.reactants].reverse()
  const [match, ...others] = findLiterature(reversed, card.product)
  assert.equal(match.id, 'lit-BA-C')
  assert.equal(match.match, 'pair')
  assert.deepEqual(others.map(o => o.match), ['product', 'product'])
  assert.deepEqual(reversed, [...card.reactants].reverse())
  for (const query of [[...reversed, reversed[0]], [reversed[0]], [reversed[0], reversed[0]]]) {
    assert.ok(findLiterature(query, card.product).every(c => c.match === 'product'))
  }
  assert.deepEqual(findLiterature(reversed, 'C'), [])
  assert.deepEqual(literatureFor('MS', 'C'), [])
  const [ms] = literatureFor('MS', 'A')
  assert.deepEqual(findLiterature(['CCOC(=O)c1ccccc1O', 'CO'], ms.product).map(c => c.match), ['product'])
  assert.deepEqual(literatureFor(null, null), [])
  assert.equal(literatureFor('BA', 'B')[0].doi, literatureFor('PA', 'B')[0].doi)
  assert.notEqual(literatureFor('BA', 'B')[0].locator, literatureFor('PA', 'B')[0].locator)
})

test('invalid queries fail without changing citations or treating missing substrates as matches', () => {
  const [card] = literatureFor('EB', 'B')
  for (const values of [null, 'CCO', [], [undefined], [new String('CCO')], [' '], Array(1)]) {
    assert.throws(() => findLiterature(values, card.product), TypeError)
  }
  assert.throws(() => findLiterature(card.reactants, undefined), TypeError)
  assert.throws(() => { card.match = 'product' }, TypeError)
  assert.throws(() => card.reactants.reverse(), TypeError)
  assert.equal(findLiterature(card.reactants, card.product)[0].match, 'pair')
})
