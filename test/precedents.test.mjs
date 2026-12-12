// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { classifyPrecedent, loadPrecedents } from '../src/core/precedents.mjs'

test('match distinguishes product overlap, exact reactants, multiplicity and missing identity', () => {
  const row = { product: { smiles: 'CCO' }, reactants: ['C', 'O', 'C'] }
  assert.equal(classifyPrecedent(row, 'CCO', ['C', 'C', 'O']), 'EXACT')
  assert.equal(classifyPrecedent(row, 'CCO', ['C', 'O']), 'PRODUCT_ONLY')
  assert.equal(classifyPrecedent(row, 'CCO', ['C', 'O', 'O']), 'PRODUCT_ONLY')
  assert.equal(classifyPrecedent(row, 'COC', row.reactants), 'NO_MATCH')
  for (const reactants of [[], null, [null], [{}], [' '], Array(2)]) {
    assert.equal(classifyPrecedent(row, 'CCO', reactants), 'INCOMPLETE')
  }
  assert.equal(classifyPrecedent(row, { name: 'example' }, ['C']), 'INCOMPLETE')
  const product = { smiles: 'CCO', inchiKey: 'AAAAAAAAAAAAAA-BBBBBBBBBB-C' }
  const keyed = { ...row, product }
  assert.equal(classifyPrecedent(keyed, product.inchiKey, ['C']), 'INCOMPLETE')
  assert.equal(classifyPrecedent(keyed, { ...product, inchiKey: 'AAAAAAAAAAAAAA-BBBBBBBBBB-D' },
    row.reactants), 'INCOMPLETE')
})

test('unconfigured is distinct from zero hits and browse stays bounded', () => {
  const index = loadPrecedents()
  assert.equal(index.summary.loaded, false)
  assert.equal(index.summary.source, null)
  assert.deepEqual(index.browse(), { total: 0, rows: [] })
  assert.equal(index.match('CCO', ['O']).status, 'UNAVAILABLE')
  for (const args of [[{}], [null], ['a'.repeat(513)], ['abc\n'], ['', 0], ['', 13],
    ['', 1.1], ['', '5'], ['', 1, -1], ['', 1, 751]]) assert.throws(() => index.browse(...args))
})

test('only the exact index is accepted, errors disclose no local paths', t => {
  const dir = mkdtempSync(join(tmpdir(), 'tsi-ord-index-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'private-path')
  for (const path of ['relative.json', dir, file, {}, Buffer.from(file)]) {
    assert.throws(() => loadPrecedents(path), { message: 'Expected the verified local ORD index' })
  }
  for (const bytes of [Buffer.from('{}'), Buffer.alloc(400367), Buffer.alloc(400368)]) {
    writeFileSync(file, bytes)
    assert.throws(() => loadPrecedents(file), { message: 'Expected the verified local ORD index' })
  }
})

test('pinned ORD browse and exact replay retain original rows and measurement caveats', {
  skip: !process.env.TSI_ORD_INDEX && 'Optional local structural index not supplied'
}, () => {
  const index = loadPrecedents(process.env.TSI_ORD_INDEX)
  assert.equal(index.summary.loaded, true)
  assert.equal(index.summary.rows, 750)
  assert.equal(index.summary.authorized, false)
  assert.equal(index.summary.source.license, 'CC-BY-SA-4.0')
  assert.equal(index.browse('yield_zero').total, 134)
  assert.equal(index.browse('percentage_out_of_range').total, 6)
  assert.equal(index.browse('yield_zero').rows[0].measurements[0].value, 0)
  assert.equal(index.browse('', 12, 749).rows.length, 1)
  assert.equal(index.match('CCO', ['O']).status, 'NO_MATCH')
  assert.equal(index.match(null, []).status, 'INCOMPLETE')
  const [first] = index.browse(1).rows
  assert.equal(index.browse(first.reactionId).rows[0].row, 1)
  assert.ok(index.browse(first.product.inchiKey).total > 0)
  assert.ok(index.browse(first.product.smiles).total > 0)
  assert.equal(index.match(first.product, ['O']).status, 'PRODUCT_ONLY')
  assert.equal(index.match(first.product, first.reactants.slice(0, 1)).status, 'PRODUCT_ONLY')
  const records = index.match(first.product, first.reactants).rows
  records[0].issues.length = 0
  first.product.smiles = 'changed'
  assert.notEqual(index.browse(1).rows[0].product.smiles, 'changed')
  assert.ok(index.browse(1).rows[0].issues.length)
  let seen = 0, mixed = 0
  for (let offset = 0; offset < 750; offset += 12) {
    for (const row of index.browse('', 12, offset).rows) {
      assert.equal(row.row, ++seen)
      const result = index.match(row.product, row.reactants.reverse())
      assert.equal(result.status, 'EXACT')
      assert.equal(result.authorized, false)
      assert.ok(result.exact > 0 && result.rows.length <= 6)
      assert.equal(result.rows[0].match, 'EXACT')
      if (result.productOnly) mixed++
    }
  }
  assert.equal(seen, 750)
  assert.ok(mixed > 0)
})
