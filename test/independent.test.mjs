// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Script } from 'node:vm'
import { reviewDossier } from '../src/intake.mjs'
import { demoInput } from '../src/dossier.mjs'
import { makeBallot, validateBallot } from '../src/core/independent.mjs'
import { renderBallot } from '../src/workbench/ballot.mjs'

const before = reviewDossier(demoInput('R1'))
const after = reviewDossier(demoInput('R2'))
const binding = 'a'.repeat(64)
const secret = 'b'.repeat(64)
const make = (seat = 'A') => makeBallot(before, after, binding, seat, secret)
const sheet = make()
const response = { code: sheet.code, reviewer: 'R17', status: 'NEEDS_REVIEW', refs: ['Z2', 'X2'] }

test('sealed E1 evidence is identical across seats, yet codes bind the seat, pair, round and key', () => {
  const b = make('B')
  const c = make('C')
  assert.deepEqual(Object.keys(sheet), ['code', 'facts'])
  assert.deepEqual(sheet, make())
  assert.deepEqual(sheet.facts, b.facts)
  assert.deepEqual(sheet.facts, c.facts)
  const codes = [
    sheet, b, c, makeBallot(after, before, binding, 'A', secret),
    makeBallot(before, after, 'c'.repeat(64), 'A', secret),
    makeBallot(before, after, binding, 'A', 'd'.repeat(64)),
    makeBallot(before, reviewDossier(demoInput('R3')), binding, 'A', secret)
  ].map(s => s.code)
  assert.equal(new Set(codes).size, codes.length)
  assert.ok(codes.every(code => /^[0-9a-f]{64}$/.test(code)))
  for (const item of [sheet, sheet.facts, sheet.facts[0], sheet.facts[0].after]) assert.ok(Object.isFrozen(item))
  assert.equal(sheet.facts.length, 24)
  const find = id => sheet.facts.find(f => f.ref === id)
  assert.equal(find('X2').before.lot, 'B2')
  assert.equal(find('X2').after.lot, 'B7')
  assert.equal(find('T1').before.scopeKey, find('T1').after.scopeKey)
  assert.equal(find('T2').before.scopeKey, find('C2').before.scopeKey)
  assert.notEqual(find('T2').after.scopeKey, find('C2').after.scopeKey)
  assert.equal(find('F1').after.scopeKey, after.scopes.line)
})

test('source withdrawals and reviewer presence remain visible, identities and assessment output never do', () => {
  function input(revised) {
    const input = demoInput('R1')
    Object.assign(input.tables.scope[0], { kind: 'deidentified', authorizationRef: 'AUTH789' })
    Object.assign(input.tables.supply[0], { state: revised ? 'withdrawn' : 'verified', reviewer: revised ? null : 'PR99' })
    return reviewDossier(input)
  }
  const bundle = makeBallot(input(false), input(true), binding, 'B', secret)
  const row = bundle.facts.find(r => r.ref === 'Z1')
  assert.equal(row.before.hasReviewer, true)
  assert.equal(row.after.hasReviewer, false)
  assert.equal(row.after.state, 'withdrawn')
  const text = JSON.stringify(bundle)
  assert.doesNotMatch(text, /"reviewer"|"kind"|dossierId|authorizationRef|binding|secret|seat|digest|findings|status|reason|domains/)
  assert.doesNotMatch(text, /E1|AUTH789|PR99|U1|PASS|BLOCK|UNKNOWN|CONFLICT|NEEDS_REVIEW|REVIEWABLE/)
  const html = renderBallot(bundle)
  assert.match(html, /已撤销/)
  assert.doesNotMatch(html, /AUTH789|PR99|U1|PASS|BLOCK|UNKNOWN|explicit_rejection/)
  for (const privateValue of [secret, binding, before.digest, after.digest]) {
    assert.ok(!text.includes(privateValue) && !html.includes(privateValue))
  }
})

test('unverified, incompatible and stale dossiers cannot quietly substitute for the frozen pair', () => {
  for (const args of [['A', 'A', secret], [binding, 'a', secret], [binding, 'A', secret.toUpperCase()]]) {
    assert.throws(() => makeBallot(before, after, ...args), TypeError)
  }
  const stale = structuredClone(after)
  stale.tables.sources[0].amount = '90'
  const different = demoInput('R2')
  different.tables.scope[0].dossierId = 'E2'
  for (const other of [stale, { ...after, authorized: true }, reviewDossier(different)]) {
    assert.throws(() => makeBallot(before, other, binding, 'A', secret), TypeError)
  }
  const withAuth = auth => {
    const d = demoInput('R2')
    Object.assign(d.tables.scope[0], { kind: 'deidentified', authorizationRef: auth })
    return reviewDossier(d)
  }
  assert.throws(() => makeBallot(before, withAuth('H1'), binding, 'A', secret), TypeError)
  assert.throws(() => makeBallot(withAuth('H1'), withAuth('H2'), binding, 'A', secret), TypeError)
})

test('references may cite either side and normalize in a new array, without rewriting the answer', () => {
  const input = demoInput('R2')
  input.tables.compliance[0].ref = 'J7'
  const checked = makeBallot(before, reviewDossier(input), binding, 'A', secret)
  const old = checked.facts.find(f => f.ref === 'J1')
  const current = checked.facts.find(f => f.ref === 'J7')
  assert.equal(old.after, null)
  assert.equal(current.before, null)
  const html = renderBallot(checked)
  assert.match(html, /移除/)
  assert.match(html, /新增/)
  for (const status of ['REVIEWABLE', 'NEEDS_REVIEW', 'CONFLICT']) {
    const answer = { ...response, code: checked.code, status, refs: ['J7', 'J1'] }
    assert.deepEqual(validateBallot(checked, answer), { ...answer, refs: ['J1', 'J7'] })
    assert.deepEqual(answer.refs, ['J7', 'J1'])
  }
})

test('strict answer schema rejects invalid identities, duplicate evidence, overposting and stale codes', () => {
  const extra = Object.assign(['X2'], { private: true })
  const getter = Object.defineProperty({ ...response }, 'reviewer', { get() { assert.fail('unexpected property access') } })
  const wrong = [
    null, [], {}, getter, Object.create(response), { ...response, [Symbol()]: 1 },
    ...[null, 'x1', 'R', 'R123456789', 'ABCDX9', ' R2', 'R2 ', 2].map(reviewer => ({ ...response, reviewer })),
    ...[null, [], [null], ['Z2', 'Z2'], ['X2', 'NONE8'], ['U1'], ['E1'], ['X2', , 'Z2'], extra, 'X2']
      .map(refs => ({ ...response, refs })),
    { ...response, code: make('C').code }, { ...response, code: sheet.code + '0' },
    { ...response, seat: 'A' }, { ...response, status: 'PASS' }, { ...response, status: ['CONFLICT'] }
  ]
  for (const answer of wrong) assert.throws(() => validateBallot(sheet, answer), TypeError)
  assert.throws(() => validateBallot(make('B'), response), TypeError)
})

test('offline HTML has no pre-selected conclusion or network access and restricts scripts and styles by hash', () => {
  const html = renderBallot(sheet)
  assert.equal(renderBallot(make('C')).replaceAll(make('C').code, sheet.code), html)
  assert.doesNotMatch(html, /<[^>]+(?: src=| href=| checked\b| on\w+=)|unsafe-inline|fetch\(|localStorage|sessionStorage/i)
  assert.match(html, /default-src 'none'; connect-src 'none'/)
  assert.match(html, /form-action 'none'/)
  for (const tag of ['style', 'script']) {
    const source = html.split('<' + tag + '>')[1].split('</' + tag + '>')[0]
    const hash = createHash('sha256').update(source).digest('base64')
    assert.ok(html.includes(tag + "-src 'sha256-" + hash + "'"))
  }
  const fake = structuredClone(sheet)
  fake.facts[0].after.line = '</td><script>alert(1)</script>'
  assert.match(renderBallot(fake), /&lt;script&gt;/)
  assert.throws(() => renderBallot({ ...fake, code: '<img>' }), TypeError)
})

test('the actual offline form script produces a round-trip answer only after evidence selection', async () => {
  const html = renderBallot(sheet)
  const script = new Script(html.match(/<script>([\s\S]*?)<\/script>/)[1])
  const selected = []
  const events = {}
  const elements = {
    review: {
      elements: { status: { value: response.status } },
      addEventListener: (name, listener) => { events[name] = listener },
      querySelectorAll: () => selected
    },
    code: { textContent: sheet.code }, reviewer: { value: response.reviewer }, selected: {}, feedback: {}
  }
  let file
  let clicks = 0
  const link = { click() { clicks++ } }
  const document = { getElementById: key => elements[key], createElement: () => link }
  const URL = { createObjectURL(blob) { file = blob; return 'blob:local' }, revokeObjectURL() {} }
  script.runInNewContext({ document, Blob, URL, setTimeout: fn => fn() })
  const submit = () => events.submit({ preventDefault() {} })
  submit()
  assert.equal(clicks, 0)
  selected.push({ value: 'Z2' }, { value: 'X2' })
  events.change()
  assert.match(elements.selected.textContent, /X2、Z2/)
  submit()
  assert.equal(clicks, 1)
  assert.equal(link.href, 'blob:local')
  assert.match(link.download, /^review-[a-f0-9]{16}\.json$/)
  const answer = JSON.parse(await file.text())
  assert.deepEqual(answer, { ...response, refs: ['X2', 'Z2'] })
  assert.deepEqual(validateBallot(sheet, answer), answer)
})
