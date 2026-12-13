// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Script } from 'node:vm'
import { changeDemo, demoTeam } from '../src/change.mjs'
import { demoInput } from '../src/dossier.mjs'
import { appendRevision } from '../src/core/revisions.mjs'
import { changePacket, readChange, submitChange } from '../src/core/change-store.mjs'
import { buildDesk, projectDesk } from '../src/core/desk.mjs'
import { renderDesk } from '../src/workbench/desk.mjs'

function store(t) {
  const root = mkdtempSync(join(tmpdir(), 'tsi-desk-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}
function start(root, dossierId) {
  let parent = null
  let current
  const save = version => {
    const input = demoInput(version)
    input.tables.scope[0].dossierId = dossierId
    parent = appendRevision(root, input, parent).revision.hash
    return parent
  }
  function send(cmd) { current = submitChange(root, dossierId, current?.head ?? null, cmd) }
  send({ type: 'open', id: 'M1', requestRef: 'REQ1', reason: 'SUPPLIER',
    from: save('R1'), to: save('R2'), team: demoTeam })
  function vote(seat, refs = ['X2']) {
    const { code } = changePacket(root, dossierId, seat)
    send({ type: 'vote', answer: { code, reviewer: demoTeam[seat], status: 'NEEDS_REVIEW', refs } })
  }
  return { vote, save, advance: () => send({ type: 'advance', owner: demoTeam.owner, binding: current.binding,
    to: save('R3'), responseRef: 'FIX1' }) }
}

const snapshot = root => readdirSync(root, { recursive: true }).sort().map(name => {
  const path = join(root, name)
  return [name, statSync(path).isDirectory() ? null : readFileSync(path, 'utf8')]
})
const demo = (id, kind) => ({ ...changeDemo(kind), dossierId: id })

test('same request number in two dossiers: real round history counts pairs once, retains disputes and excludes missing votes', t => {
  const root = store(t)
  const first = start(root, 'E1')
  const next = start(root, 'E2')
  first.vote('A')
  next.vote('B')
  const incomplete = buildDesk(root, ['E1', 'E2'])
  assert.deepEqual(incomplete.summary.independent, { completed: 0, disputed: 0, rate: null })
  assert.match(renderDesk(incomplete), /分歧率<b>无数据/)
  first.vote('B', ['X2', 'Z2'])
  assert.deepEqual(buildDesk(root, ['E1']).summary.independent, { completed: 1, disputed: 1, rate: 1 })
  first.vote('C')
  first.advance()
  first.vote('A')
  first.vote('B')
  const original = snapshot(root)
  const desk = buildDesk(root, ['E1', 'E2'])
  assert.deepEqual(desk, projectDesk(['E1', 'E2'].map(id => readChange(root, id))))
  assert.deepEqual(desk.summary.independent, { completed: 2, disputed: 1, rate: 0.5 })
  assert.deepEqual(desk.cases[0].history.map(e => [e.id, e.ref, e.from, e.to]),
    [['M1', 'REQ1', 1, 2], ['M1', 'FIX1', 2, 3]])
  assert.match(renderDesk(desk), /FIX1[\s\S]*R2 → R3/)
  assert.deepEqual(desk.cases.map(c => [c.from, c.to]), [[1, 3], [1, 2]])
  assert.deepEqual(snapshot(root), original)
  next.vote('A')
  assert.deepEqual(buildDesk(root, ['E1', 'E2']).summary.independent, { completed: 3, disputed: 1, rate: 1 / 3 })
  next.save('R3')
  const stale = buildDesk(root, ['E2'])
  assert.equal(stale.cases[0].stage, 'STALE')
  assert.equal(stale.summary.stale, 1)
  assert.deepEqual(stale.todos, [])
})

test('outstanding tasks belong to the assigned reviewer or applicant, never a closed or replaced version', () => {
  const reports = [demo('E1', 'supplier'), demo('E2', 'supplement'), demo('E3', 'closed'),
    { ...demo('E4', 'line'), stale: true }, { ...demo('E5', 'closed'), stage: 'READY', closed: null, canClose: true }]
  const desk = projectDesk(reports)
  assert.equal(desk.summary.active, 3)
  assert.equal(desk.summary.stale, 1)
  assert.equal(desk.summary.closed, 1)
  assert.equal(desk.summary.todos, 8)
  assert.deepEqual(desk.todos.filter(t => t.role === 'owner').map(t => [t.dossierId, t.action, t.reviewer]),
    [['E1', 'REMEDIATE', demoTeam.owner], ['E5', 'CLOSE', demoTeam.owner]])
  assert.ok(desk.todos.every(t => t.reviewer === demoTeam[t.role] && !['E3', 'E4'].includes(t.dossierId)))
  assert.deepEqual(desk.cases[1].progress, { total: 14, accepted: 8, submitted: 8, retained: 8, unresolved: 0 })
  const review = projectDesk([demo('E1', 'line')])
  assert.equal(review.todos.length, 15)
  assert.deepEqual(new Set(review.todos.map(t => t.role)),
    new Set(['owner', 'quality', 'process', 'research', 'equipment', 'ehs', 'procurement']))
  assert.ok(review.cases[0].tasks.some(t => t.role === 'process' && t.areas.includes('balance')))
})

test('controlled projection rejects duplicate, missing or unsafe records without writing or serializing private fields', t => {
  const root = store(t)
  const from = start(root, 'E1')
  from.vote('A')
  from.vote('B')
  const original = snapshot(root)
  for (const ids of [[], ['E1', 'E1'], ['E1', 'E2'], ['../E1'], 'E1']) assert.throws(() => buildDesk(root, ids))
  assert.deepEqual(snapshot(root), original)
  const report = readChange(root, 'E1')
  assert.throws(() => projectDesk([{ ...report, authorized: true }]))
  assert.throws(() => projectDesk([{ ...report, owner: '<script>' }]))
  const secret = 'HIDDEN456'
  report.authorizationRef = secret
  report.audit.at(-1).decisions[0].refs.push(secret)
  report.tasks[0].refs.push(secret)
  const desk = projectDesk([report])
  const text = JSON.stringify(desk) + renderDesk(desk)
  for (const privateField of [secret, report.head, report.binding, report.after.hash, 'V11', 'V12', 'Z2',
    '"refs"', '"decisions"', 'NEEDS_REVIEW', 'authorizationRef', 'secret', 'supply.qualification']) {
    assert.ok(!text.includes(privateField), privateField)
  }
})

test('printable HTML is offline, hashed, escaped and usable without remote resources', () => {
  const desk = projectDesk([demo('E1', 'line')])
  desk.cases[0].owner = '"><script>attack()</script>'
  const html = renderDesk(desk)
  assert.match(html, /&lt;script&gt;/)
  assert.match(html, /default-src 'none'; connect-src 'none'/)
  assert.match(html, /@media print/)
  assert.match(html, /form STORE E1 ROLE OUT.html/)
  assert.doesNotMatch(html, /<[^>]+(?: src=| href=| on\w+=)|unsafe-inline|fetch\(|localStorage|sessionStorage|innerHTML/i)
  for (const tag of ['style', 'script']) {
    const source = html.split('<' + tag + '>')[1].split('</' + tag + '>')[0]
    const hash = createHash('sha256').update(source).digest('base64')
    assert.ok(html.includes(tag + "-src 'sha256-" + hash + "'"))
  }
  assert.throws(() => renderDesk({ ...desk, authorized: true }))
})

test('embedded script intersects role, person and phase on a single task and restores disclosure after print', () => {
  const html = renderDesk(projectDesk([demo('E1', 'line'), demo('E2', 'closed')]))
  const script = new Script(html.match(/<script>([\s\S]*?)<\/script>/)[1])
  function element(props = {}) {
    return { selectedOptions: [{ textContent: '' }], value: '', addEventListener(type, fn) { this[type] = fn }, ...props }
  }
  const controls = Object.fromEntries([...html.matchAll(/id="desk-([a-z]+)"/g)].map(([, k]) => [k, element()]))
  controls.filters.reset = () => {
    for (const control of Object.values(controls)) Object.assign(control, { value: '', checked: false })
  }
  const cards = [...html.matchAll(/<details data-case="(.*?)" data-stage="(.*?)" data-keywords="(.*?)">([\s\S]*?)<\/details>/g)]
    .map(([, id, stage, keywords, body]) => {
      const rows = [...body.matchAll(/<tr data-entry data-role="(.*?)" data-person="(.*?)" data-todo="(.)">([\s\S]*?)<\/tr>/g)]
        .map(([, role, person, todo, text]) => ({ dataset: { role, person, todo }, textContent: text.replace(/<[^>]*>/g, '') }))
      return element({ dataset: { id, stage, keywords }, open: false, rows, querySelector: () => ({}), querySelectorAll: () => rows })
    })
  const document = { getElementById: key => controls[key.slice(5)], querySelectorAll: () => cards }
  const window = element()
  script.runInNewContext({ document, window })
  assert.equal(controls.count.textContent, '2 份变更 · 15 项匹配待办')
  controls.role.value = 'equipment'
  controls.person.value = demoTeam.process
  controls.filters.input()
  assert.equal(controls.empty.hidden, false)
  controls.person.value = demoTeam.equipment
  controls.pending.checked = true
  controls.stage.value = 'REWORK'
  controls.search.value = 'e1 t2'
  controls.filters.input()
  assert.equal(controls.count.textContent, '1 份变更 · 1 项匹配待办')
  assert.deepEqual(cards.map(c => c.hidden), [false, true])
  assert.equal(cards[0].rows.filter(r => !r.hidden).length, 1)
  window.beforeprint()
  assert.deepEqual(cards.map(c => c.open), [true, false])
  window.afterprint()
  assert.deepEqual(cards.map(c => c.open), [false, false])
  controls.reset.click()
  controls.expand.click()
  assert.deepEqual(cards.map(c => c.open && !c.hidden), [true, true])
})
