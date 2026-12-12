// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { planRoutes, planSupplies } from '../src/core/planner.mjs'
import catalog from '../src/providers/molecules.json' with { type: 'json' }
import upstream from '../src/providers/steps.json' with { type: 'json' }

test('all demo plans terminate at the existing target and preserve every immediate precursor', () => {
  const digests = new Set()
  for (const target of catalog.targets) for (const supply of planSupplies) {
    const { digest, ...report } = planRoutes(target.id, { supply })
    digests.add(digest)
    assert.equal(report.contract, 'tsi.plan/1')
    assert.equal(report.synthetic, true)
    assert.equal(report.authorized, false)
    assert.equal(report.target, target.inchiKey)
    assert.equal(report.targetId, target.id)
    assert.deepEqual(report.options, { supply })
    const full = supply === 'expand'
    assert.deepEqual(report.routes.map(r => r.depth), full ? [2, 3, 3] : [1, 2, 2])
    const molecules = new Map(report.molecules.map(m => [m.id, m]))
    assert.equal(molecules.size, report.molecules.length)
    for (const m of molecules.values()) {
      assert.ok(m.id === m.inchiKey && m.name && m.smiles && m.formula && m.mw > 0 && m.svg.startsWith('<svg'))
    }
    for (const r of report.routes) {
      const final = target.routes.find(item => item.id === r.id)
      assert.equal(r.name, final.name)
      assert.deepEqual(r.steps.at(-1).inputs, final.precursors.map(m => m.inchiKey))
      assert.equal(r.steps.at(-1).product, report.target)
      const produced = new Map()
      for (const step of r.steps) {
        assert.equal(step.status, 'HYPOTHESIS')
        assert.ok(step.template && step.name && !produced.has(step.product))
        assert.ok(step.inputs.every(input => molecules.has(input)))
        assert.deepEqual(step.dependsOn, [...new Set(step.inputs.map(i => produced.get(i)).filter(Boolean))])
        produced.set(step.product, step.id)
      }
      assert.equal(produced.has(report.acid), full)
      assert.equal(r.leaves.some(l => l.boundary === 'buy-acid'), !full)
    }
    assert.ok(!('ranking' in report))
    report.molecules = report.molecules.map(({ svg, ...m }) => m)
    assert.equal(createHash('sha256').update(JSON.stringify(report)).digest('hex'), digest)
  }
  assert.equal(digests.size, 8)
})

test('reverse trees preserve occurrence counts while repeated branches use one producing step', () => {
  for (const target of catalog.targets) for (const supply of planSupplies) {
    const { target: root, routes, shared, acid, molecules } = planRoutes(target.id, { supply })
    const usage = new Map()
    for (const r of routes) {
      const counts = new Map()
      function walk(node, path) {
        assert.ok(!path.includes(node.id))
        if (node.id !== root) {
          if (!usage.has(node.id)) usage.set(node.id, { routes: new Set(), uses: 0 })
          usage.get(node.id).routes.add(r.id)
          usage.get(node.id).uses++
        }
        const producer = r.steps.find(step => step.product === node.id)
        if (!producer) {
          assert.deepEqual(node.inputs, [])
          assert.equal(node.step, null)
          counts.set(node.id, (counts.get(node.id) ?? 0) + 1)
          return 0
        }
        assert.equal(node.step, producer.id)
        assert.deepEqual(node.inputs.map(n => n.id), producer.inputs)
        return 1 + Math.max(...node.inputs.map(input => walk(input, [...path, node.id])))
      }
      assert.equal(r.tree.id, root)
      assert.equal(walk(r.tree, []), r.depth)
      assert.deepEqual(counts, new Map(r.leaves.map(l => [l.id, l.uses])))
    }
    assert.deepEqual(new Set(molecules.map(m => m.id)), new Set([root, ...usage.keys()]))
    assert.equal(shared.length, [...usage.values()].filter(u => u.routes.size > 1).length)
    for (const item of shared) {
      assert.deepEqual(item.routes, [...usage.get(item.id).routes])
      assert.equal(item.uses, usage.get(item.id).uses)
    }
    const expanded = supply === 'expand'
    assert.deepEqual(shared.find(m => m.id === acid),
      { id: acid, kind: expanded ? 'intermediate' : 'input', routes: ['A', 'B', 'C'], uses: 4 })
    const c = routes.find(r => r.id === 'C')
    assert.deepEqual(c.steps.at(-2).inputs, [acid, acid])
    assert.deepEqual(c.steps.at(-2).dependsOn, expanded ? ['C1'] : [])
    assert.equal(c.steps.filter(s => s.product === acid).length, expanded ? 1 : 0)
    assert.ok(c.leaves.some(leaf => leaf.uses === 2))
  }
})

test('identity is shared across targets by structure and not just by molecular formula', () => {
  const [ba, eb, pa] = ['BA', 'EB', 'PA'].map(id => planRoutes(id))
  assert.equal(ba.acid, pa.acid)
  assert.notEqual(ba.acid, eb.acid)
  assert.notEqual(ba.target, eb.target)
  const product = p => p.molecules.find(m => m.id === p.target)
  assert.equal(product(ba).formula, product(eb).formula)
  assert.equal(ba.routes[0].steps[0].inputs[0], eb.routes[0].steps.at(-1).inputs[1])
})

test('mutating a returned plan cannot rewrite a later plan or its source catalogue', () => {
  const copy = planRoutes('MS')
  const expected = structuredClone(copy)
  copy.molecules[0].smiles = 'changed'
  copy.routes[0].steps[0].inputs.reverse()
  copy.routes[1].steps[0].inputs[0] = 'changed'
  copy.shared[0].routes.pop()
  assert.deepEqual(planRoutes('MS', { supply: 'expand' }), expected)
})

test('unexpected choices, executable getters and implicit fallbacks are rejected', () => {
  for (const id of [null, 1, {}, ['BA'], 'ba', 'unknown', 'constructor']) {
    assert.throws(() => planRoutes(id), RangeError)
  }
  for (const options of [null, true, [], new Date(), { supply: undefined }, { supply: ['expand'] },
    { supply: 'auto' }, { path: 'stub' }, { authorized: true }, { [Symbol()]: 'expand' },
    Object.create({ supply: 'expand' })]) assert.throws(() => planRoutes('BA', options))
  let read = false
  assert.throws(() => planRoutes('BA', { get supply() { read = true; return 'expand' } }))
  assert.equal(read, false)
})

test('corrupt upstream catalogues fail on cycles, unexpected depth and unavailable identities', () => {
  // Exercise catalogue failures without introducing a public graph injection API.
  const original = upstream.steps
  const ba = planRoutes('BA')
  const eb = planRoutes('EB')
  const edge = original.find(s => s.product === ba.acid)
  try {
    for (const [input, error] of [[ba.acid, /Cyclic/], [ba.target, /Cyclic/],
      [eb.acid, /depth/], ['absent', /Broken/]]) {
      upstream.steps = original.map(e => e === edge ? { ...e, inputs: [input] } : e)
      assert.throws(() => planRoutes('BA'), error)
    }
    upstream.steps = [...original, edge]
    assert.throws(() => planRoutes('BA'), /Broken/)
    upstream.steps = original.filter(e => e !== edge)
    assert.throws(() => planRoutes('BA'), /Missing/)
  } finally {
    upstream.steps = original
  }
  assert.deepEqual(planRoutes('BA'), ba)
})
