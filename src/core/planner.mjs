// SPDX-License-Identifier: Apache-2.0
import catalog from '../providers/molecules.json' with { type: 'json' }
import upstream from '../providers/steps.json' with { type: 'json' }
import { fingerprint } from './transfer.mjs'

export const planSupplies = Object.freeze(['expand', 'buy-acid'])

function supplyOf(options) {
  if (!options || typeof options !== 'object' ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(options)) ||
      Reflect.ownKeys(options).some(k => k !== 'supply')) throw new TypeError('Expected only supply')
  const field = Object.getOwnPropertyDescriptor(options, 'supply')
  if (!field) return 'expand'
  if (!planSupplies.includes(field.value)) throw new RangeError('Unknown supply policy')
  return field.value
}

function moleculeIndex() {
  const index = new Map()
  function register({ name, formula, smiles, mw, inchiKey, svg }) {
    const previous = index.get(inchiKey)
    if (!inchiKey || !smiles || (previous && previous.smiles !== smiles)) {
      throw new Error('Ambiguous structure identity')
    }
    index.set(inchiKey, { id: inchiKey, name, formula, smiles, mw, inchiKey, svg })
  }
  for (const t of catalog.targets) {
    register(t)
    for (const r of t.routes) r.precursors.forEach(register)
  }
  upstream.molecules.forEach(register)
  return index
}

// The tree represents all occurrences, while each production step occurs
// only once in the dependency graph. Counts are not material quantities.
function expandRoute(route, target, stop, edges, used) {
  const { id, name } = route
  const final = { product: target, inputs: route.precursors.map(m => m.inchiKey),
    name, template: 'ester-' + id }
  const steps = []
  const produced = new Map()
  const leaves = new Map()
  const path = new Set()

  function visit(key) {
    if (path.has(key)) throw new Error('Cyclic precursor graph')
    const edge = key === target ? final : edges.get(key)
    const make = edge && key !== stop
    if (key !== target) {
      if (!used.has(key)) used.set(key, { id: key, kind: make ? 'intermediate' : 'input', routes: [], uses: 0 })
      const item = used.get(key)
      if (!item.routes.includes(id)) item.routes.push(id)
      item.uses++
    }
    if (!make) {
      const boundary = key === stop ? 'buy-acid' : 'catalog'
      if (!leaves.has(key)) leaves.set(key, { id: key, boundary, uses: 0 })
      leaves.get(key).uses++
      return { id: key, step: null, inputs: [], boundary }
    }
    if (path.size >= 3) throw new Error('Unexpected precursor depth')
    path.add(key)
    const inputs = edge.inputs.map(visit)
    path.delete(key)
    if (!produced.has(key)) {
      const step = {
        id: id + (steps.length + 1), name: edge.name, template: edge.template,
        inputs: [...edge.inputs], product: key,
        dependsOn: [...new Set(inputs.map(n => n.step).filter(Boolean))],
        status: 'HYPOTHESIS'
      }
      produced.set(key, step.id)
      steps.push(step)
    }
    return { id: key, step: produced.get(key), inputs }
  }

  const tree = visit(target)
  const height = node => node.step ? 1 + Math.max(...node.inputs.map(height)) : 0
  return { id, name, depth: height(tree), steps, leaves: [...leaves.values()], tree }
}

export function planRoutes(targetId, options = {}) {
  const source = catalog.targets.find(t => t.id === targetId)
  if (!source) throw new RangeError('Unknown target')
  const supply = supplyOf(options)
  const index = moleculeIndex()
  const edges = new Map()
  for (const step of upstream.steps) {
    if (!index.has(step.product) || !step.inputs.length || step.inputs.some(id => !index.has(id)) ||
        edges.has(step.product)) throw new Error('Broken precursor catalogue')
    edges.set(step.product, step)
  }
  const target = source.inchiKey
  const acid = source.routes.find(r => r.id === 'A').precursors[0].inchiKey
  const stop = supply === 'buy-acid' ? acid : null
  const used = new Map()
  const routes = source.routes.map(r => {
    const donor = r.precursors[0].inchiKey
    if (!edges.has(donor)) throw new Error('Missing donor transition')
    return expandRoute(r, target, stop, edges, used)
  })
  const shared = [...used.values()].filter(item => item.routes.length > 1)
  const molecules = [target, ...used.keys()].map(key => index.get(key))
  const report = { contract: 'tsi.plan/1', targetId, options: { supply }, synthetic: true,
    authorized: false, target, acid, shared, routes, molecules }
  // DSH may omit drawings while preserving the complete structural digest.
  const digest = fingerprint({ ...report, molecules: molecules.map(({ svg, ...m }) => m) })
  return { ...report, digest }
}
