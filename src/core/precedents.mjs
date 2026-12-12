// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { isAbsolute } from 'node:path'

// The separate index is never an npm asset. This pin covers both the original
// data and its exact projection by tools/ord/index_reactions.py.
const digest = 'ecef4908742fc08d11bdf1d9bdf033758f0985c6d02432b5c812fc6508284e38'
const size = 400367
const key = /^[A-Z]{14}-[A-Z]{10}-[A-Z]$/

function readIndex(path) {
  if (typeof path !== 'string' || !isAbsolute(path) || !lstatSync(path).isFile()) return
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size !== size) return
    const buffer = Buffer.alloc(size + 1)
    if (readSync(fd, buffer) !== size) return
    const data = buffer.subarray(0, size)
    if (createHash('sha256').update(data).digest('hex') !== digest) return
    const index = JSON.parse(data.toString('utf8'))
    if (index.contract === 'tsi.ord.index/1' && index.rows?.length === 750 &&
        index.authorized === false && index.synthetic === false) return index
  } finally {
    closeSync(fd)
  }
}

// Inputs must already be canonical isomeric SMILES. InChIKey alone, names,
// similarity and reactant subsets cannot establish structural identity.
function code(molecule, identities) {
  const smiles = typeof molecule === 'string' ? molecule : molecule?.smiles
  if (typeof smiles !== 'string' || !/^[!-~]{1,512}$/.test(smiles) || key.test(smiles)) return
  if (typeof molecule === 'object' && Object.hasOwn(molecule, 'inchiKey')) {
    const value = molecule.inchiKey
    if (typeof value !== 'string' || !key.test(value) ||
        (identities.has(smiles) && identities.get(smiles) !== value)) return
    identities.set(smiles, value)
  }
  return smiles
}

function signature(product, reactants, identities) {
  if (!Array.isArray(reactants) || reactants.length < 1 || reactants.length > 32) return
  const target = code(product, identities)
  const inputs = Array.from(reactants, r => code(r, identities))
  if (target && inputs.every(Boolean)) return { target, inputs: JSON.stringify(inputs.sort()) }
}

// Pure comparison for one reviewed record. No filesystem or similarity fallback.
export function classifyPrecedent(row, product, reactants) {
  const identities = new Map()
  const actual = signature(row?.product, row?.reactants, identities)
  const query = signature(product, reactants, identities)
  if (!actual || !query) return 'INCOMPLETE'
  if (actual.target !== query.target) return 'NO_MATCH'
  return actual.inputs === query.inputs ? 'EXACT' : 'PRODUCT_ONLY'
}

function search(query) {
  if (Number.isSafeInteger(query)) query = String(query)
  if (typeof query !== 'string' || query.length > 512 || /[\u0000-\u001f]/.test(query)) {
    throw new TypeError('Expected a short ORD query')
  }
  const q = query.trim()
  if (!q) return () => true
  if (/^\d+$/.test(q)) return r => r.row === Number(q)
  const lower = q.toLowerCase()
  const upper = q.toUpperCase()
  return r => r.reactionId.includes(lower) || r.issues.includes(lower) ||
    [r.product, ...r.reactants].some(m => m.smiles.includes(q) ||
      (upper.length >= 8 && m.inchiKey.includes(upper)))
}

// Only trusted host configuration selects a file. The returned closures expose
// bounded copies and never give browser queries or DSH a path argument.
export function loadPrecedents(path) {
  let index
  if (path !== undefined && path !== null && path !== '') {
    try {
      index = readIndex(path)
    } catch {
      // Do not leak private paths via native filesystem errors.
    }
    if (!index) throw new Error('Expected the verified local ORD index')
  }
  const rows = index?.rows ?? []
  const summary = Object.freeze({ loaded: !!index, rows: rows.length, authorized: false,
    source: index ? Object.freeze(index.source) : null })
  const products = new Map()
  const identities = new Map()
  for (const row of rows) {
    const product = row.product.smiles
    if (!products.has(product)) products.set(product, [])
    products.get(product).push(row)
    for (const m of [row.product, ...row.reactants]) identities.set(m.smiles, m.inchiKey)
  }

  function match(product, reactants) {
    const answer = { status: 'UNAVAILABLE', exact: 0, productOnly: 0, rows: [], authorized: false }
    if (!index) return answer
    const query = signature(product, reactants, new Map(identities))
    if (!query) return { ...answer, status: 'INCOMPLETE' }
    const exact = [], other = []
    for (const row of products.get(query.target) ?? []) {
      const status = classifyPrecedent(row, product, reactants)
      if (status === 'INCOMPLETE') return { ...answer, status }
      const group = status === 'EXACT' ? exact : other
      group.push({ ...row, match: status })
    }
    return {
      status: exact.length ? 'EXACT' : other.length ? 'PRODUCT_ONLY' : 'NO_MATCH',
      exact: exact.length, productOnly: other.length, authorized: false,
      rows: structuredClone([...exact, ...other].slice(0, 6))
    }
  }

  function browse(query = '', limit = 6, offset = 0) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 12 ||
        !Number.isSafeInteger(offset) || offset < 0 || offset > 750) {
      throw new RangeError('Invalid ORD page')
    }
    const matches = rows.filter(search(query))
    return { total: matches.length, rows: structuredClone(matches.slice(offset, offset + limit)) }
  }

  return Object.freeze({ summary, match, browse })
}
