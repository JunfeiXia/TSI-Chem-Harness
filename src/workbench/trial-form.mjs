// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import schema from '../providers/intake.json' with { type: 'json' }

const hash = value => createHash('sha256').update(value).digest('base64')
const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
const states = { verified: '已核验', pending: '待核验', rejected: '已否决', withdrawn: '已撤销' }
const topics = { supply: '供应与资质', balance: '物料收支', impurity: '杂质交接', equipment: '设备适配', compliance: '合规范围' }
const roles = { research: '研发', process: '工艺', equipment: '设备', quality: '质量', ehs: 'EHS', procurement: '采购' }
const allowed = new Set(['site', 'line', 'process', 'start', 'end', 'supplier', 'lot', 'spec', 'amount', 'unit',
  'analyte', 'method', 'low', 'high', 'source', 'from', 'until', 'seq', 'asset', 'residue',
  'min', 'max', 'volumeUnit', 'step', 'state', 'scopeKey'])
const headings = new Map(schema.sheets.map(({ key, columns }) => {
  const labels = new Map(columns.filter(c => allowed.has(c.key)).map(c => [c.key, c.title]))
  if (key === 'scope') labels.set('scopeKey', '整线范围摘要')
  if (key === 'steps') labels.set('scopeKey', '工序范围摘要')
  labels.set('hasReviewer', '复核人栏')
  return [key, labels]
}))

function check(valid) {
  if (!valid) throw new TypeError('独立试评材料不完整或引用不符')
}
function text(value) {
  check(typeof value === 'string' && value.trim())
  return esc(value)
}

// Render a positive list of fields instead of embedding the packet or
// serializing assessment metadata, even inside hidden markup.
function project(table, row) {
  if (row === null) return null
  check(row && typeof row === 'object')
  const fields = {}
  for (const [key, title] of headings.get(table)) {
    if (!Object.hasOwn(row, key)) continue
    const value = row[key]
    check(value === null || ['number', 'string', 'boolean'].includes(typeof value))
    fields[title] = key === 'hasReviewer' ? (value ? '已填' : '未填') :
      key === 'state' && Object.hasOwn(states, value) ? states[value] : value ?? '未填'
  }
  check(Object.keys(fields).length)
  return fields
}

function values(row, other) {
  if (!row) return '无此原件'
  return Object.entries(row).map(([name, value]) => {
    const tag = other && other[name] !== value ? 'mark' : 'span'
    return `<${tag}>${esc(name)} <b>${esc(value)}</b></${tag}>`
  }).join(' ')
}

function evidence(facts) {
  return schema.sheets.map(({ key, title }) => {
    const rows = facts.filter(f => f.table === key).map(item => {
      const { ref } = item
      const before = project(key, item.before)
      const after = project(key, item.after)
      const same = JSON.stringify(before) === JSON.stringify(after)
      const event = !before ? '新增' : !after ? '移除' : same ? '' : '变更'
      const cells = same ? `<td colspan="2" data-side="前后一致">${values(before)}</td>`
        : `<td data-side="变更前">${values(before, after)}</td><td data-side="变更后">${values(after, before)}</td>`
      return `<tr id="trial-ref-${ref}"><th scope="row"><label><input type="checkbox" name="ref" value="${ref}">${ref}</label>
        <small>${event}</small></th>${cells}</tr>`
    })
    return `<section class="card"><h3>${esc(title)} <small>${rows.length} 条原件</small></h3>
      ${rows.length ? `<table><thead><tr><th scope="col">引用</th><th scope="col">变更前</th><th scope="col">变更后</th></tr></thead>
      <tbody>${rows.join('')}</tbody></table>` : '<p>两个版本均无记录。</p>'}</section>`
  }).join('')
}

function checklist(checks) {
  const groups = Map.groupBy(checks.toSorted((a, b) => (a.id > b.id) - (a.id < b.id)), q => q.id.split('.')[0])
  return Array.from(groups, ([domain, items]) => {
    const title = Object.hasOwn(topics, domain) ? topics[domain] : '其他检查'
    const rows = items.map(({ id, label }) => `<div class="item" id="trial-check-${id}">
      <div><b>${text(label)}</b><code>${id}</code></div>
      <label><input type="checkbox" name="unresolved" value="${id}" aria-label="未决 ${id}">未决</label>
      <label><input type="checkbox" name="block" value="${id}" aria-label="阻断 ${id}">阻断</label>
    </div>`)
    return `<section class="card"><h3>${title} <small>${items.length} 项</small></h3>${rows.join('')}</section>`
  }).join('')
}

function suggestions(brief, refs, ids) {
  if (brief == null) return ''
  const links = list => {
    check(Array.isArray(list) && list.every(ref => refs.has(ref)))
    return list.map(ref => `<a href="#trial-ref-${ref}">${ref}</a>`).join(' ')
  }
  const gaps = brief.gaps.map(gap => {
    check(ids.has(gap.id))
    return `<li><a href="#trial-check-${gap.id}"><code>${gap.id}</code></a>
      <p>${text(gap.explanation)}</p><div class="links">${links(gap.refs)}</div></li>`
  })
  const actions = brief.actions.map(a => {
    check(Object.hasOwn(roles, a.role))
    return `<li><b>${roles[a.role]}</b><p>${text(a.action)}</p><div class="links">${links(a.refs)}</div></li>`
  })
  return `<section class="card notes" id="trial-brief"><h3>复核参考</h3>
    <p>${text(brief.summary)}</p><p>${text(brief.impact)}</p>
    ${gaps.length ? `<h4>建议核对</h4><ul>${gaps.join('')}</ul>` : ''}
    ${actions.length ? `<h4>岗位建议</h4><ul>${actions.join('')}</ul>` : ''}
    <small>点击编号可定位原件或检查项。请结合原件自行判断。</small></section>`
}

const script = `'use strict'
const get = key => document.getElementById('trial-' + key)
const form = get('sheet')
const feedback = get('feedback')
const fields = name => [...form.querySelectorAll('input[name=' + name + ']')]
const chosen = name => [...new Set(fields(name).filter(c => c.checked).map(c => c.value))].sort()
const refs = new Set(fields('ref').map(c => c.value))
const checks = new Set(fields('unresolved').map(c => c.value))
const pad = n => String(n).padStart(2, '0')
let started = null
let interval
let saved
function tick() {
  const elapsed = Math.max(1, Math.round(performance.now() - started))
  const seconds = Math.floor(elapsed / 1000)
  get('timer').textContent = pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60)
  return elapsed
}
get('start').addEventListener('click', () => {
  if (started !== null) return
  form.reset()
  started = performance.now()
  get('cover').hidden = true
  form.hidden = false
  tick()
  interval = setInterval(tick, 1000)
  get('title').focus()
})
function update(event) {
  if (started === null || saved) return
  const input = event.target
  if (input.name === 'block' && input.checked) {
    fields('unresolved').find(c => c.value === input.value).checked = true
  }
  if (input.name === 'unresolved' && !input.checked) {
    fields('block').find(c => c.value === input.value).checked = false
  }
  const selected = chosen('ref')
  get('selected').textContent = selected.length ? selected.join('、') : '尚未引用'
  get('refs').textContent = selected.length
  get('issues').textContent = chosen('unresolved').length
  get('blocks').textContent = chosen('block').length
  feedback.textContent = ''
}
form.addEventListener('change', update)
function invalid(message) {
  feedback.textContent = message
  feedback.focus()
}
function download(answer) {
  const blob = new Blob([JSON.stringify(answer, null, 2) + '\\n'], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'trial-' + answer.code.slice(0, 16) + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
form.addEventListener('submit', event => {
  event.preventDefault()
  if (started === null) return
  if (saved) return download(saved)
  const reviewer = get('reviewer').value
  const cited = chosen('ref')
  const unresolved = chosen('unresolved')
  const blocks = chosen('block')
  const status = form.elements.status.value
  const confidence = Number(form.elements.confidence.value)
  if (!cited.length || !cited.every(id => refs.has(id))) return invalid('请在原件对照中勾选至少一份依据。')
  if (!unresolved.every(id => checks.has(id)) || !blocks.every(id => unresolved.includes(id))) {
    return invalid('请核对检查编号，阻断项必须同时标为未决。')
  }
  if (!/^[A-Z]{1,4}[0-9]{1,8}$/.test(reviewer)) return invalid('请填写分配的匿名编号。')
  if (!status) return invalid('请手动选择整体结论，即使没有未决项也需选择。')
  if (status !== (blocks.length ? 'CONFLICT' : unresolved.length ? 'NEEDS_REVIEW' : 'REVIEWABLE')) {
    return invalid('整体结论与勾选的未决、阻断项不一致，请核对。')
  }
  if (!Number.isInteger(confidence) || confidence < 1 || confidence > 5) return invalid('请选择本次判断的信心程度。')
  const answer = { code: get('code').textContent, reviewer, status, blocks, unresolved, refs: cited, elapsedMs: tick(), confidence }
  download(answer)
  saved = answer
  clearInterval(interval)
  for (const input of form.querySelectorAll('input')) input.disabled = true
  get('download').textContent = '再次下载同一份答卷'
  feedback.textContent = '计时已结束，答卷已锁定。请核对下载文件并单独交回。'
})`

const css = `
:root{font-family:system-ui,"Microsoft YaHei",sans-serif;color:#193440;background:#f0f5f5;line-height:1.65;scroll-padding-top:95px}
*{box-sizing:border-box}
[hidden]{display:none!important}
body,h1,h2,h3,h4,p,ul{margin:0}
body{font-size:15px}
p,small,code{color:#49616b}
small{font-size:13px}
code{font:13px/1.6 Consolas,monospace;overflow-wrap:anywhere}
button,input{font:inherit;accent-color:#006b60}
button,input[type=text]{border:1px solid #88a3aa;border-radius:7px;padding:10px 16px}
button{background:#07675f;border-color:#07675f;color:white;font-weight:600;cursor:pointer}
button:hover{background:#05564f}
input[type=checkbox],input[type=radio]{width:17px;height:17px;margin:0 7px 0 0;vertical-align:middle;flex-shrink:0}
label{cursor:pointer}
:focus-visible{outline:3px solid #3f81a6;outline-offset:3px}
#trial-title:focus{outline:none}
#trial-cover{width:min(760px,100%);padding:24px;margin:clamp(10px,7vh,112px) auto}
.intro,.card{background:white;border:1px solid #cddedf;border-radius:12px;padding:20px;overflow-wrap:anywhere}
.intro{border-top:5px solid #09685e;padding:clamp(20px,4vw,42px);box-shadow:0 14px 40px #1d4e5910}
.brand{color:#08675f;font-weight:650;font-size:14px}
h1{font-size:clamp(24px,3.5vw,32px);line-height:1.4}
.intro h1{margin:8px 0}
.guide{margin:22px 0;padding:0;list-style:none}
.guide li{display:grid;grid-template-columns:34px 1fr;align-items:center;gap:13px;padding:15px 0;border-top:1px solid #e1e9eb}
.guide span{background:#e8f4f2;color:#0b655c;text-align:center;border-radius:8px;padding:4px}
.intro button{display:block;width:100%;min-height:48px;margin:12px 0}
.top{position:sticky;top:0;z-index:5;background:#153e46;color:white}
nav,.workspace{max-width:1460px;margin:auto;padding:16px 28px}
nav{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
nav b{font-size:16px}
nav div{display:flex;gap:24px}
nav a{color:white;text-decoration:none}
nav a:hover{text-decoration:underline}
nav span{color:#d4eceb}
#trial-timer{font:600 19px/1.3 Consolas,monospace;letter-spacing:.03em;color:white}
.workspace{display:grid;grid-template-columns:minmax(0,1fr) minmax(295px,28%);gap:24px;padding-top:24px;align-items:start}
main{grid-column:1;grid-row:1;min-width:0}
aside{grid-column:2;grid-row:1;position:sticky;top:82px;max-height:calc(100vh - 100px);overflow:auto;scrollbar-gutter:stable}
.card{margin:0 0 14px}
h2{font-size:22px;line-height:1.4;margin-bottom:6px}
h2:not(:first-child){margin-top:28px}
h3{font-size:17px;margin-bottom:12px}
h3 small{font-weight:400;margin-left:8px}
h4{margin:18px 0 6px}
main>p{margin:0 0 15px}
table{border-collapse:collapse;width:100%;table-layout:fixed;text-align:left;font-size:14px}
th,td{padding:11px 7px;vertical-align:top;border-bottom:1px solid #dce8eb}
thead{background:#edf4f5}
th:first-child{width:8em}
th label,.item label{display:flex;align-items:center;min-height:32px}
th small{color:#1d6972;font-weight:500}
td+td{border-left:1px solid #dce8eb}
td span,td mark{display:inline-block;max-width:100%;padding:2px 5px;color:#49606b}
td mark{background:#e2f3fb;color:#21546a;border-radius:4px}
td b{color:#183540;font-weight:600}
:target:not(section){outline:2px solid #3d94a5;outline-offset:-2px}
.item{display:grid;grid-template-columns:minmax(0,1fr) 80px 80px;gap:10px;border-top:1px solid #dce8eb;padding:11px 0}
.item code{display:block}
.item b{font-weight:550}
.item label:hover,th label:hover{color:#00665a}
.counts{display:grid;grid-template-columns:repeat(3,1fr);background:#eaf4f3;border-radius:8px;text-align:center;padding:9px 0;gap:4px;color:#30565c}
.counts b{display:block;color:#095f57;font-size:21px}
#trial-selected{margin:12px 0;max-height:100px;overflow:auto;font-size:14px}
a{color:#00695f;text-underline-offset:3px}
.notes p{font-size:14px;margin-bottom:9px}
ul{padding:0;list-style:none}
.notes li{border-top:1px solid #d8e5e6;padding:10px 0}
.notes code{color:#075f58}
.links a{display:inline-block;background:#edf5f4;padding:2px 6px;font:13px/1.6 Consolas,monospace;margin:2px 0;border-radius:4px}
#trial-response{margin-top:24px}
#trial-reviewer{display:block;margin:6px 0;width:min(100%,370px)}
fieldset{min-width:0;margin:18px 0;border:1px solid #c7d9dc;border-radius:7px;padding:13px}
legend{padding:0 6px;font-weight:650}
fieldset label{display:flex;align-items:center;padding:7px}
fieldset small{margin-left:14px}
.confidence{display:flex;align-items:center;justify-content:space-between;gap:4px;max-width:440px}
#trial-download{width:100%;margin-top:16px}
#trial-feedback{font-weight:550;color:#7c470c;margin-top:8px}
footer{margin:12px 0 32px}
@media(max-width:1000px){
nav,.workspace{padding:14px}
.workspace{grid-template-columns:minmax(0,1fr) 280px;gap:12px}
.card{padding:14px}
th:first-child{width:6em}}
@media(max-width:820px){
.workspace{display:flex;flex-direction:column;gap:0}
aside,main{position:static;width:100%;max-height:none;overflow:visible}
aside .card{margin-bottom:12px}
.notes{max-height:46vh;overflow:auto}
#trial-selected{margin:6px 0}}
@media(max-width:600px){
body{font-size:14px}
nav{padding:10px 13px;gap:8px}
nav div{order:3;justify-content:space-between;width:100%;gap:6px}
nav b{font-size:15px}
#trial-cover{padding:14px;margin:10px auto}
.workspace{padding:12px}
table,tbody,tr,td,th{display:block}
thead{display:none}
th:first-child{width:100%;display:flex;align-items:center;gap:10px;background:#edf4f5}
th,td{padding:7px 5px}
td+td{border-left:none}
td:before{content:attr(data-side);display:block;color:#456873;padding-left:5px;font-size:13px}
.item{grid-template-columns:1fr 1fr;gap:5px}
.item div{grid-column:1/-1}
.item label{padding:5px 0}
fieldset{padding:8px}
fieldset small{margin-left:8px}
.confidence label{padding:7px 3px}
.confidence input{margin-right:4px}}`

const cover = `<section id="trial-cover"><div class="intro">
<div class="brand">TSI Chem　/　离线试评</div>
<h1>工程变更独立复核</h1>
<p>本次只评一份材料。请独立作答，准备好匿名编号后再开始。</p>
<ol class="guide">
<li><span>01</span><div><b>对照原件</b><p>核对变更前后事实，勾选支撑判断的原件。</p></div></li>
<li><span>02</span><div><b>逐项检查</b><p>标出所有未决项，并在其中标出有明确冲突的阻断项。</p></div></li>
<li><span>03</span><div><b>填写结论</b><p>选择整体结论和信心程度，在本机下载答卷。</p></div></li>
</ol>
<p>开始后即显示材料并连续计时，不可暂停。请勿刷新或关闭页面。</p>
<button type="button" id="trial-start">开始计时并查看材料</button>
<small>本页不联网，不自动提交答卷。离线填写需要启用 JavaScript。</small>
</div></section>`

const response = `<section id="trial-response" class="card"><h2>03　填写结论</h2>
<label for="trial-reviewer">我的匿名编号</label>
<input id="trial-reviewer" type="text" pattern="[A-Z]{1,4}[0-9]{1,8}" required maxlength="12" aria-describedby="trial-id-help" spellcheck="false">
<small id="trial-id-help">1 至 4 个大写英文字母，后接 1 至 8 位数字。</small>
<fieldset><legend>整体结论</legend>
<label><input type="radio" name="status" value="REVIEWABLE" required>可提审<small>无未决项</small></label>
<label><input type="radio" name="status" value="NEEDS_REVIEW">待复核<small>有未决项，无阻断项</small></label>
<label><input type="radio" name="status" value="CONFLICT">有冲突<small>至少一项阻断</small></label>
</fieldset>
<fieldset><legend>对本次判断的信心</legend>
<div class="confidence">${[1, 2, 3, 4, 5].map(value =>
    `<label><input type="radio" name="confidence" value="${value}" required>${value}</label>`).join('')}</div>
<small>1 表示很低，5 表示很高。</small></fieldset>
<p>下载将结束计时并锁定本页答卷。请确认所选原件、检查项和结论。</p>
<button type="submit" id="trial-download">结束计时并下载答卷 JSON</button>
<p id="trial-feedback" role="status" tabindex="-1"></p>
</section>`

export function renderTrialForm(packet) {
  const { code, facts, checks, brief } = packet ?? {}
  check(typeof code === 'string' && /^[0-9a-f]{64}$/.test(code) && Array.isArray(facts) && facts.length &&
    Array.isArray(checks) && checks.length)
  const refs = new Set()
  for (const item of facts) {
    check(headings.has(item.table) && typeof item.ref === 'string' && /^[A-Z]{1,4}[0-9]{1,8}$/.test(item.ref) &&
      (item.before || item.after) && !refs.has(item.ref))
    refs.add(item.ref)
  }
  const ids = new Set()
  for (const item of checks) {
    check(typeof item.id === 'string' && /^[a-zA-Z][a-zA-Z0-9._-]{0,127}$/.test(item.id) && !ids.has(item.id))
    ids.add(item.id)
  }
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'none'; style-src 'sha256-${hash(css)}'; script-src 'sha256-${hash(script)}'; base-uri 'none'; form-action 'none'">
<title>工程变更独立复核</title><style>${css}</style></head><body>
${cover}
<form id="trial-sheet" autocomplete="off" hidden novalidate>
<header class="top"><nav><b id="trial-title" tabindex="-1">工程变更独立复核</b>
<div><a href="#trial-evidence">原件对照</a><a href="#trial-checks">检查清单</a><a href="#trial-response">填写结论</a></div>
<span>已用时　<time id="trial-timer">00:00</time></span></nav></header>
<div class="workspace">
<aside>
<section class="card"><h3>我的选择</h3>
<div class="counts"><span>原件<b id="trial-refs">0</b></span><span>未决<b id="trial-issues">0</b></span><span>阻断<b id="trial-blocks">0</b></span></div>
<p id="trial-selected" aria-live="polite">尚未引用</p>
<a href="#trial-response">前往填写结论</a>
</section>
${suggestions(brief, refs, ids)}
</aside>
<main>
<h2 id="trial-evidence">01　原件对照</h2>
<p>至少勾选一份原件。相同记录合并显示，浅蓝底标出字段变化。核验状态和复核人栏均来自原件。</p>
${evidence(facts)}
<h2 id="trial-checks">02　检查清单</h2>
<p>逐项核对。存在缺口或矛盾时勾选“未决”，明确冲突时再选“阻断”。阻断项同时计入未决项。其余项目留空。</p>
${checklist(checks)}
${response}
<footer><small>盲码　<code id="trial-code">${code}</code><br>请单独交回答卷。复核意见不构成试验、设备使用或生产授权。</small></footer>
</main></div></form>
<script>${script}</script></body></html>`
}
