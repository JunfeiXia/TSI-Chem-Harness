// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { Script } from 'node:vm'
import { compileMasterData } from 'tsi-chem-harness/master-data'
import { masterExample } from '../src/master-example.mjs'
import { renderMasterReport } from '../src/workbench/master-report.mjs'

const hash = (value, encoding) => createHash('sha256').update(value).digest(encoding)
const unsafe = '</script><img src="https://example.invalid"><script>alert(1)</script>'

function sample() {
  const { changed } = masterExample()
  changed.records.find(r => r.kind === 'project' && r.tenant === 'O3').name = unsafe
  return compileMasterData(changed)
}

test('standalone export pins style and script hashes and preserves hostile labels as text', () => {
  const report = sample()
  const html = renderMasterReport(report)
  assert.deepEqual(JSON.parse(html.match(/id="data">([\s\S]*?)<\/script>/)[1]), report)
  assert.doesNotMatch(html, /<img |<script src=|\.innerHTML|\.outerHTML|document\.write|fetch\(/i)
  assert.equal(html.match(/<script>/g).length, 1)
  for (const tag of ['style', 'script']) {
    const text = html.split('<' + tag + '>')[1].split('</' + tag + '>')[0]
    assert.ok(html.includes(tag + "-src 'sha256-" + hash(text, 'base64') + "'"))
  }
  assert.match(html, /connect-src 'none'/)
})

test('export rejects a changed digest, production inputs or non-empty evaluations', () => {
  const changed = structuredClone(sample())
  changed.entities.pop()
  assert.throws(() => renderMasterReport(changed))
  let touched = false
  assert.throws(() => renderMasterReport({ get digest() { touched = true } }))
  assert.equal(touched, false)
  for (const value of [{ authorized: true }, { synthetic: false }, { humanEvaluation: 0 }, { simulatedReview: {} }]) {
    const { digest, ...body } = { ...sample(), ...value }
    assert.throws(() => renderMasterReport({ ...body, digest: hash(JSON.stringify(body), 'hex') }))
  }
})

// Exercise the actual embedded script without an external browser dependency.
function open(report) {
  class Element {
    children = []
    value = ''
    textContent = ''
    append(...args) { this.children.push(...args) }
    replaceChildren(...args) { this.children = args }
    setAttribute(key, value) { this[key] = value }
    get lastChild() { return this.children.at(-1) }
    insertBefore(item, other) { this.children.splice(this.children.indexOf(other), 0, item) }
    getBoundingClientRect() { return { top: 1 } }
    add(option) { this.append(option) }
    focus() {}
    get text() { return this.textContent + this.children.map(item => item.text).join('') }
    find(cls) { return this.className === cls ? this : this.children.map(item => item.find(cls)).find(Boolean) }
  }
  const html = renderMasterReport(report)
  const page = Object.fromEntries([...html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => [id, new Element()]))
  page.data.textContent = html.match(/id="data">([\s\S]*?)<\/script>/)[1]
  const document = { getElementById: id => page[id], createElement: () => new Element() }
  new Script(html.match(/<script>([\s\S]*?)<\/script>/)[1]).runInNewContext({ document, Option: Element, window: { innerWidth: 1200 } })
  return page
}

test('viewer follows a dependency, returns to the original object and separates unmapped records', () => {
  const page = open(sample())
  page.kind.value = 'project'
  page.kind.onchange()
  assert.ok(page.detail.text.includes(unsafe))
  assert.match(page.detail.text, /UPSTREAM_PENDING/)
  page.detail.find('node').onclick()
  assert.match(page.detail.text, /O3\/equipment\/A1/)
  page.detail.find('row trail').children[0].onclick()
  assert.ok(page.detail.text.includes(unsafe))
  page.metrics.children[3].onclick()
  assert.match(page.detail.text, /UNMAPPED/)
  assert.equal(page.detail.find('graph'), undefined)
  assert.equal(page.results.children.length, 1)
})

test('paging, filters and aliases distinguish disputed and normalized records in different tenants', () => {
  const page = open(sample())
  assert.match(page.detail.text, /WITHDRAWN/)
  page.results.find('pages').lastChild.onclick()
  assert.equal(page.results.find('pages').text.includes('2 / 4'), true)
  page.search.value = 'lab-7'
  page.search.oninput()
  assert.equal(page.results.children.length, 2)
  assert.match(page.detail.text, /QUANTITY_CONFLICT/)
  assert.match(page.detail.text, /1250 mL/)
  page.tenant.value = 'O8'
  page.tenant.onchange()
  assert.equal(page.results.children.length, 1)
  assert.match(page.detail.text, /O8\/material\/M1/)
  assert.match(page.detail.text, /1.25 kg → 1250 g/)
  page.state.value = 'NEEDS_REVIEW'
  page.state.onchange()
  assert.match(page.detail.text, /没有匹配/)
  assert.equal(page.detail.find('graph'), undefined)
})
