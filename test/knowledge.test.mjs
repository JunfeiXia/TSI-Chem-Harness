// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs, { readFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { knowledgeCatalog, knowledgeFor, searchCards, searchKnowledge } from '../src/core/knowledge.mjs'
import { revisionState } from '../src/core/knowledge-policy.mjs'
import { fingerprint } from '../src/core/transfer.mjs'
import { reviewDossier } from '../src/intake.mjs'
import { challengeCases } from '../src/providers/challenge.mjs'
import example from '../src/providers/dossier-example.json' with { type: 'json' }
import schema from '../src/providers/intake.json' with { type: 'json' }
import { reviewLibrary } from '../src/providers/knowledge.mjs'
import { trialCases } from '../src/providers/trial.mjs'

const ids = cards => cards.map(c => c.id)
const domains = { balance: 'process', equipment: 'equipment', supply: 'material', impurity: 'quality', compliance: 'compliance' }
const finding = (id, reason) => ({ id, reason })

test('each project reference is traceable to an intake table and an existing rule', () => {
  const { digest, ...catalog } = knowledgeCatalog()
  assert.equal(catalog.contract, 'tsi.knowledge/1')
  assert.equal(catalog.synthetic, true)
  assert.equal(catalog.authorized, false)
  assert.equal(digest, fingerprint(catalog))
  assert.deepEqual(JSON.parse(JSON.stringify(catalog)), catalog)
  const { cards } = catalog
  const groups = Map.groupBy(cards, c => c.domain)
  assert.deepEqual(new Set(groups.keys()), new Set(Object.values(domains)))
  for (const group of groups.values()) {
    assert.ok(group.length >= 8)
    assert.equal(group.filter(c => c.when).length, 3)
  }
  assert.equal(new Set(ids(cards)).size, cards.length)
  assert.equal(new Set(cards.map(c => c.title)).size, cards.length)
  const titles = new Map(schema.sheets.map(s => [s.key, s.title]))
  const pairs = new Set()
  for (const card of cards) {
    assert.equal(card.version, card.when ? catalog.version : '1.1.0')
    assert.equal(card.status, 'reference')
    assert.equal(card.synthetic, true)
    assert.equal(card.authorized, false)
    assert.ok(card.steps.length >= 2 && card.tables.length > 0 && card.keywords.length > 0)
    assert.ok(card.tables.every(t => titles.has(t)))
    assert.deepEqual(card.originals, card.tables.map(t => titles.get(t)))
    for (const text of [card.title, card.summary, card.applies, ...card.steps, card.pitfall, card.limits]) {
      assert.ok(typeof text === 'string' && text.trim().length > 0)
    }
    assert.match(card.source, /^src\/core\/[a-z-]+\.mjs#[a-zA-Z]+$/)
    const [path, symbol] = card.source.split('#')
    const source = readFileSync(new URL('../' + path, import.meta.url), 'utf8')
    assert.ok(source.includes('function ' + symbol + '('), card.source)
    assert.ok(card.checks.length && card.reasons.length)
    for (const check of card.checks) {
      assert.equal(card.domain, domains[check.split('.')[0]])
      const id = check === 'compliance.scope' ? check : check + '.ABCD12345678'
      for (const reason of card.reasons) {
        const pair = check + ':' + reason
        if (card.when) {
          assert.ok(pairs.has(pair))
          const status = card.when[reason]
          assert.ok(['BLOCK', 'UNKNOWN', 'CONDITIONAL'].includes(status))
          const base = ids(knowledgeFor({ id, reason }))
          assert.equal(base.length, 1)
          assert.deepEqual(ids(knowledgeFor({ id, reason, status })), [...base, card.id])
          assert.deepEqual(ids(knowledgeFor({ id, reason, status: 'PASS' })), base)
          assert.deepEqual(ids(knowledgeFor({ id, reason, status }, { version: '1.1.0' })), base)
          continue
        }
        assert.ok(!pairs.has(pair), pair)
        pairs.add(pair)
        assert.deepEqual(ids(knowledgeFor({ id, reason })), [card.id])
      }
    }
  }
})

test('catalog, search and finding lookups never expose library state', () => {
  const original = knowledgeCatalog()
  const record = finding('balance.step.T1', 'balanced')
  for (const card of [knowledgeCatalog().cards[0], searchKnowledge()[0], knowledgeFor(record)[0]]) {
    card.title = 'changed'
    card.steps.pop()
    card.tables.push('unknown')
    card.reasons.length = 0
  }
  assert.deepEqual(knowledgeCatalog(), original)
  assert.deepEqual(searchKnowledge({ limit: 50 }), original.cards)
  assert.deepEqual(knowledgeFor(record), [original.cards[0]])
})

test('the fixed snapshot verifies the complete source set, field paths and all publication digests', () => {
  const catalog = knowledgeCatalog()
  assert.equal(catalog.asOf, '2026-12-13')
  assert.deepEqual(catalog, knowledgeCatalog({ asOf: '2026-12-13' }))
  assert.equal(catalog.version, '1.2.0')
  assert.equal(catalog.trust, 'synthetic_rule')
  assert.deepEqual(catalog.scope, { contract: schema.contract, kind: 'synthetic' })
  assert.deepEqual(catalog.sources.map(s => s.path), ['src/providers/intake.json', 'src/intake.mjs',
    'src/core/multilot.mjs', 'src/core/verification.mjs', 'src/core/handoff.mjs'])
  for (const { path, digest, verified } of catalog.sources) {
    const text = readFileSync(new URL('../' + path, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
    assert.equal(digest, createHash('sha256').update(text).digest('hex'))
    assert.equal(verified, true)
  }
  const editions = Map.groupBy(reviewLibrary().revisions, r => r.version)
  assert.equal(editions.size, 3)
  for (const [version, revisions] of editions) assert.equal(catalog.editions[version], fingerprint(revisions))
  const fields = new Set(schema.sheets.flatMap(s => s.columns.map(c => s.key + '.' + c.key)))
  const previous = knowledgeCatalog({ asOf: '2026-12-12' })
  for (const card of catalog.cards) {
    const { state, sourceVerified, sourceDigest, revisionDigest, ...revision } = card
    assert.equal(state, 'active')
    assert.equal(sourceVerified, true)
    assert.equal(sourceDigest, catalog.sources.find(s => s.path === card.source.split('#')[0]).digest)
    assert.equal(revisionDigest, fingerprint(revision))
    assert.equal(card.trust, catalog.trust)
    assert.deepEqual(card.scope, catalog.scope)
    assert.ok(card.fields.length > 0 && new Set(card.fields).size === card.fields.length)
    for (const field of card.fields) assert.ok(fields.has(field) && card.tables.includes(field.split('.')[0]))
    const old = previous.cards.find(c => c.id === card.id)
    if (card.when) {
      assert.equal(old, undefined)
      assert.equal(card.supersedes, null)
      assert.equal(card.validFrom, '2026-12-13')
      assert.deepEqual(Object.keys(card.when), card.reasons)
      continue
    }
    assert.equal(card.supersedes, old.version)
    assert.notEqual(card.revisionDigest, old.revisionDigest)
    assert.deepEqual(card.steps.slice(0, -1), old.steps)
  }
  assert.equal(new Set(catalog.cards.map(c => c.steps.at(-1))).size, catalog.cards.length)
  assert.deepEqual(ids(searchKnowledge({ query: 'uses.method' })), ['QA-02', 'QA-04', 'QA-07'])
  assert.deepEqual(ids(searchKnowledge({ query: 'inspections.until' })), ['EQ-05', 'COMP-08'])
})

test('P4.10 remains exactly reproducible and no new card is backdated', () => {
  const old = knowledgeCatalog({ version: '1.1.0' })
  const current = knowledgeCatalog({ version: '1.2.0' })
  assert.equal(old.digest, '48b1af8e650e379c09de81d52ae52b597da74c21ce85d3eca1e53d7ce63d0337')
  assert.equal(knowledgeCatalog({ asOf: '2026-12-12' }).digest,
    'd6f7db6e3670b4e72e5be9b2138877d1c0896ba9f05769c5e81faa8dcc0fa1c7')
  assert.deepEqual(old.cards, current.cards.slice(0, 26))
  assert.deepEqual(old.excluded, current.excluded)
  assert.deepEqual(searchKnowledge({ version: '1.1.0', limit: 50 }), old.cards)
  const before = knowledgeCatalog({ version: '1.2.0', asOf: '2026-12-12' })
  assert.equal(before.cards.length, 26)
  const future = before.excluded.filter(c => c.version === '1.2.0')
  assert.equal(future.length, 15)
  assert.ok(future.every(c => c.state === 'not_yet_effective'))
  for (const card of current.cards.slice(26)) {
    assert.deepEqual(searchKnowledge({ query: card.id, version: '1.1.0' }), [])
    assert.deepEqual(searchKnowledge({ query: card.id, asOf: '2026-12-12', version: '1.2.0' }), [])
  }
  assert.equal(current.cards.reduce((n, c) => n + c.fields.length, 0), 311)
  assert.equal(new Set(current.cards.flatMap(c => c.fields)).size, 73)
})

test('inclusive expiry and supersession govern listing, search and finding citations together', () => {
  const check = finding('equipment.inspection.T1', 'incomplete_window')
  const digests = new Set()
  for (const [asOf, version] of [['2026-11-30', null], ['2026-12-01', '1.0.0'], ['2026-12-12', '1.0.0'],
    ['2026-12-13', '1.1.0'], ['2027-12-12', '1.1.0'], ['2027-12-13', null]]) {
    const { digest, ...catalog } = knowledgeCatalog({ asOf })
    assert.equal(digest, fingerprint(catalog))
    assert.ok(!digests.has(digest))
    digests.add(digest)
    assert.equal(catalog.asOf, asOf)
    assert.equal(catalog.cards.length, version === '1.1.0' ? 41 : version ? 26 : 0)
    assert.equal(catalog.cards.length + catalog.excluded.length, asOf < '2026-12-13' ? 52 : 67)
    assert.equal(new Set(ids(catalog.cards)).size, catalog.cards.length)
    assert.ok(catalog.cards.every(c => c.version === (c.when ? '1.2.0' : version)))
    const expected = catalog.cards.filter(c => c.id === 'EQ-05')
    assert.deepEqual(knowledgeFor(check, { asOf }), expected)
    assert.deepEqual(searchKnowledge({ asOf, query: 'EQ-05' }), expected)
    for (const row of catalog.excluded) {
      if (asOf < row.validFrom) assert.equal(row.state, 'not_yet_effective')
      else if (row.version === '1.0.0') {
        assert.equal(row.state, 'superseded')
        assert.equal(row.supersededBy, '1.1.0')
      } else assert.equal(row.state, 'expired')
    }
  }
})

test('withdrawal starts on the specified day without reviving a superseded card', () => {
  const [old, current] = reviewLibrary().revisions
  current.withdrawnOn = '2026-12-17'
  assert.equal(revisionState(current, null, '2026-12-16'), 'active')
  assert.equal(revisionState(current, null, '2026-12-17'), 'withdrawn')
  assert.equal(revisionState(old, current, '2026-12-17'), 'superseded')
  for (const successor of [{ ...current, id: 'OTHER' }, { ...current, supersedes: null },
    { ...current, validFrom: old.validFrom }]) {
    assert.throws(() => revisionState(old, successor, '2026-12-13'), TypeError)
  }
  for (const invalid of [{ validFrom: '2026-02-29' }, { validUntil: '2026-01-01' }, { withdrawnOn: '2026-13-01' }]) {
    assert.throws(() => revisionState({ ...current, ...invalid }, null, '2026-12-13'), TypeError)
  }
})

test('specification changes propagate along the using branch while withdrawal checks stay attached to their own records', () => {
  const lookup = mutate => {
    const input = structuredClone(example)
    mutate(input.tables)
    const report = reviewDossier(input)
    const before = structuredClone(report)
    const links = Object.fromEntries(report.findings.filter(f => f.status !== 'PASS').map(f =>
      [f.id, ids(knowledgeFor(f))]))
    assert.deepEqual(report, before)
    return links
  }
  assert.deepEqual(lookup(t => { t.sources[1].spec = 'Q8' }), {
    'supply.qualification.X2': ['MAT-03', 'MAT-06'],
    'equipment.fit.T2': ['EQ-01', 'EQ-07'],
    'equipment.fit.T3': ['EQ-01', 'EQ-07'],
    'compliance.scope': ['COMP-01', 'COMP-06']
  })
  assert.deepEqual(lookup(t => { t.sources[2].state = 'withdrawn' }), {
    'supply.source.X3': ['MAT-01', 'MAT-07'],
    'impurity.N2': ['QA-01'], 'impurity.N7': ['QA-01'], 'balance.allocation.B3': ['PROC-04']
  })
  assert.deepEqual(lookup(t => { t.inspections[0].state = 'withdrawn' }),
    { 'equipment.inspection.T1': ['EQ-06', 'EQ-09'] })
  assert.deepEqual(lookup(t => { t.compliance[0].state = 'withdrawn' }),
    { 'compliance.scope': ['COMP-05', 'COMP-07'] })
  assert.deepEqual(lookup(t => { t.uses[0].method = 'M2' }), { 'impurity.N1': ['QA-04', 'QA-07'] })
  const extended = lookup(t => { t.scope[0].end = '2027-01-01' })
  assert.deepEqual(extended['compliance.scope'], ['COMP-02', 'COMP-08'])
  assert.deepEqual(extended['supply.qualification.X1'], ['MAT-04'])
  assert.deepEqual(extended['equipment.inspection.T1'], ['EQ-05'])
})

test('an unreadable or changed bundled source disables even otherwise active references', async t => {
  const read = fs.readFileSync
  const path = new URL('../src/core/verification.mjs', import.meta.url).href
  const scope = knowledgeCatalog().scope
  for (const mode of ['changed', 'missing', 'crlf']) {
    // Isolate module initialization without altering any source file on disk.
    const spy = t.mock.method(fs, 'readFileSync', (url, ...args) => {
      if (url?.href !== path) return read(url, ...args)
      if (mode === 'missing') throw Error('private diagnostics')
      const text = read(url, ...args)
      return mode === 'changed' ? text + ' ' : text.replace(/\r?\n/g, '\r\n')
    })
    syncBuiltinESMExports()
    try {
      const { catalogAt } = await import('../src/core/knowledge-policy.mjs?source=' + mode)
      const catalog = catalogAt('2026-12-13', scope)
      if (mode === 'crlf') assert.deepEqual(catalog, knowledgeCatalog())
      else {
        assert.deepEqual(catalog.cards, [])
        assert.equal(catalog.sources.filter(s => !s.verified).length, 1)
        assert.equal(catalog.excluded.filter(r => r.state === 'invalid_source').length, 41)
        assert.equal(catalog.excluded.filter(r => r.state === 'superseded').length, 26)
        assert.doesNotMatch(JSON.stringify(catalog), /private diagnostics/)
      }
    } finally {
      spy.mock.restore()
      syncBuiltinESMExports()
    }
  }
})

test('synthetic rules cannot serve deidentified records or accept policy overrides', () => {
  const scope = { contract: 'tsi.intake/1', kind: 'deidentified' }
  const check = finding('balance.step.T1', 'balanced')
  const catalog = knowledgeCatalog({ scope })
  assert.deepEqual(catalog.cards, [])
  assert.equal(catalog.excluded.filter(r => r.state === 'out_of_scope').length, 41)
  assert.deepEqual(searchKnowledge({ query: 'PROC-01', scope }), [])
  assert.deepEqual(knowledgeFor(check, { scope }), [])
  assert.deepEqual(knowledgeFor({ ...check, synthetic: false }), [])
  assert.deepEqual(knowledgeFor({ ...check, authorized: true }), [])
  const trap = () => assert.fail('executed caller code')
  for (const options of [null, { asOf: '2026-02-29' }, { asOf: '2026-12-13T00:00:00Z' }, { asOf: new Date(0) },
    { scope: { ...scope, kind: 'actual' } }, { scope: { ...scope, contract: 'unknown' } },
    { scope: { ...scope, path: 'secret' } }, { scope: new Proxy(scope, { ownKeys: trap }) },
    { version: '1.0.0' }, { version: '1.2' }, { version: null }, { version: ['1.1.0'] },
    { sourceVerified: true }, { trust: 'regulatory' }, { includeExpired: true }, { cards: [] },
    Object.defineProperty({}, 'asOf', { get: trap, enumerable: true })]) {
    assert.throws(() => knowledgeCatalog(options), TypeError)
    assert.throws(() => searchKnowledge(options), TypeError)
    assert.throws(() => knowledgeFor(check, options), TypeError)
  }
  const [card] = knowledgeCatalog().cards
  for (const change of [{ state: 'expired' }, { sourceVerified: false }, { scope }, { trust: 'external' }]) {
    assert.deepEqual(searchCards([{ ...card, ...change }]), [])
  }
})

test('literal bilingual search supports multiple terms, card IDs, check IDs and exact reasons', () => {
  for (const [query, expected] of [
    ['  ｅｑ－０２  ', 'EQ-02'], ['设备检验 有效期', 'EQ-05'], ['INSPECTION expiry', 'EQ-05'],
    ['equipment.fit.T3 partial_volume', 'EQ-02'], ['supply.qualification.X2 scope_changed', 'MAT-03'],
    ['供应资质 缺复核人', 'MAT-05'], ['分析方法', 'QA-04'], ['different_material', 'QA-03'],
    ['杂质交接 交接来源', 'QA-01'], ['lot allocation', 'PROC-03'], ['质量守恒', 'PROC-01'],
    ['合规 歧义', 'COMP-03'], ['compliance.scope explicit_rejection', 'COMP-04']
  ]) {
    assert.deepEqual(ids(searchKnowledge({ query, limit: 1 })), [expected], query)
  }
  const { cards } = knowledgeCatalog()
  for (const { id } of cards) assert.deepEqual(ids(searchKnowledge({ query: id })), [id])
  assert.deepEqual(searchKnowledge(), cards.slice(0, 10))
  assert.deepEqual(ids(searchKnowledge({ query: '供应资质 复核人', domain: 'material', limit: 2 })), ['MAT-03', 'MAT-05'])
  assert.deepEqual(searchKnowledge({ query: '  ', domain: 'equipment', limit: 2 }),
    cards.filter(c => c.domain === 'equipment').slice(0, 2))
  assert.deepEqual(searchKnowledge({ query: 'QA-04', domain: 'material' }), [])
  for (const query of ['.*', 'T001', 'K001', 'compliance.scope.X1', 'https://invalid.example', '<script>']) {
    assert.deepEqual(searchKnowledge({ query }), [])
  }
})

test('browser copy has the same ranking and no module dependencies', () => {
  const search = runInNewContext('(' + searchCards.toString() + ')')
  const { cards } = knowledgeCatalog()
  const before = structuredClone(cards)
  for (const options of [undefined, { query: 'scope_changed' }, { query: '检验', limit: 3 },
    { query: 'SCOPE', domain: 'compliance' }, { query: 'unknown term' }]) {
    assert.deepEqual(Array.from(search(cards, options)), searchKnowledge(options))
  }
  assert.deepEqual(cards, before)
})

test('search accepts only a bounded data query and ignores user-defined behavior', () => {
  const trap = () => assert.fail('executed caller code')
  for (const options of [null, [], 'QA-01', { domain: '__proto__' }, { domain: 'unknown' },
    { query: 1 }, { query: 'a'.repeat(121) }, { domain: null }, { limit: 0 }, { limit: 1.1 },
    { limit: 51 }, { limit: '1' }, { limit: Infinity }, { limit: NaN }, { path: 'test' },
    { toJSON: trap }, { [Symbol('x')]: 'x' }, Object.create({ query: '质量' }),
    Object.defineProperty({}, 'query', { get: trap, enumerable: true }), new Proxy({}, { ownKeys: trap })]) {
    assert.throws(() => searchKnowledge(options), TypeError)
  }
  assert.deepEqual(searchKnowledge(Object.freeze({ query: 'a'.repeat(120) })), [])
})

test('unknown IDs, incompatible reasons and malformed findings have no citation', () => {
  const trap = () => assert.fail('executed caller code')
  const fit = finding('equipment.fit.T1', 'scope_changed')
  for (const item of [null, undefined, [], 'T1', {}, { ...fit, domain: 'supply' },
    { ...fit, reason: 'not_a_reason' }, { ...fit, reason: 'incomplete_window' },
    Object.create(fit), new Proxy(fit, { getOwnPropertyDescriptor: trap }),
    Object.defineProperty({ ...fit }, 'id', { get: trap })]) assert.deepEqual(knowledgeFor(item), [])
  for (const id of ['supply', 'supply.qualification', 'equipment.fit.t1', 'equipment.fit.T123456789',
    'impurity.T1.1', 'equipment.fit.T1.extra', 'compliance.scope.T1', 'unknown.A1']) {
    assert.deepEqual(knowledgeFor({ ...fit, id }), [])
  }
  assert.deepEqual(ids(knowledgeFor({ ...fit, refs: ['QA-01'], caseId: 'K001' })), ['EQ-01'])
})

test('the same reason leads to a check-specific review, including current vetoes', () => {
  for (const [id, card] of [
    ['supply.source.X1', 'MAT-02'], ['supply.qualification.X1', 'MAT-05'], ['balance.step.T1', 'PROC-05'],
    ['equipment.fit.T1', 'EQ-03'], ['equipment.inspection.T1', 'EQ-06'], ['compliance.scope', 'COMP-04']
  ]) assert.deepEqual(ids(knowledgeFor(finding(id, 'explicit_rejection'))), [card])
})

test('replay all public T and K target findings, including passes, without using answer keys', () => {
  const pairs = new Set()
  const cited = new Set()
  let count = 0, followups = 0
  const fixtures = [...trialCases(), ...challengeCases()]
  assert.equal(fixtures.length, 126)
  for (const { after } of fixtures) {
    const report = reviewDossier(after)
    for (const item of report.findings) {
      const cards = knowledgeFor(item)
      assert.ok([1, 2].includes(cards.length), item.id + ' ' + item.reason)
      assert.equal(cards[0].version, '1.1.0')
      if (cards.length === 2) {
        assert.equal(cards[1].when[item.reason], item.status)
        followups++
      }
      for (const card of cards) {
        assert.equal(card.domain, domains[item.domain])
        cited.add(card.id)
      }
      pairs.add(item.id.replace(/\.[A-Z]+\d+$/, '') + ':' + item.reason)
      count++
    }
  }
  assert.equal(count, 3611)
  assert.equal(pairs.size, 45)
  assert.equal(cited.size, 38)
  assert.equal(followups, 94)
  assert.deepEqual(ids(knowledgeCatalog().cards).filter(id => !cited.has(id)), ['PROC-02', 'PROC-05', 'PROC-07'])
})

test('public E1 mutations cover zero mass, unverified steps and missing evidence beyond the fixed exercises', () => {
  for (const [mutate, id, reason, card] of [
    [t => { t.uses[0].amount = '0' }, 'balance.step.T1', 'zero_mass', 'PROC-02'],
    [t => { t.sources[0].amount = '0' }, 'balance.allocation.B1', 'zero_mass', 'PROC-02'],
    [t => { t.steps[0].state = 'pending' }, 'balance.step.T1', 'unverified_record', 'PROC-05'],
    [t => { t.steps[0].state = 'rejected' }, 'balance.step.T1', 'explicit_rejection', 'PROC-05'],
    [t => { t.steps[0].reviewer = null }, 'balance.allocation.B1', 'unverified_allocation', 'PROC-04'],
    [t => { t.equipment = [] }, 'equipment.fit.T1', 'missing_capability', 'EQ-01'],
    [t => { t.inspections[0].until = '2026-10-31' }, 'equipment.inspection.T1', 'outside_or_missing_window', 'EQ-05'],
    [t => { t.compliance = [] }, 'compliance.scope', 'missing_record', 'COMP-05']
  ]) {
    const input = structuredClone(example)
    mutate(input.tables)
    const item = reviewDossier(input).findings.find(f => f.id === id)
    assert.equal(item.reason, reason)
    assert.deepEqual(ids(knowledgeFor(item)), reason === 'unverified_allocation' ? [card, 'PROC-07'] : [card])
  }
})
