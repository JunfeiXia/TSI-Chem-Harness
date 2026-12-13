// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import schema from '../providers/intake.json' with { type: 'json' }

const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
const hash = source => createHash('sha256').update(source).digest('base64')
const states = { verified: '已核验', pending: '待核验', rejected: '已否决', withdrawn: '已撤销' }
const labels = new Map(schema.sheets.map(({ key, columns }) => {
  const names = new Map(columns.map(c => [c.key, c.title]))
  names.set('hasReviewer', '复核人栏')
  if (key === 'scope') names.set('scopeKey', '整线范围摘要')
  if (key === 'steps') names.set('scopeKey', '工序范围摘要')
  return [key, names]
}))

function fields(table, row, other) {
  if (!row) return '<span class="empty">无此原件</span>'
  const names = labels.get(table)
  return Object.entries(row).map(([key, value]) => {
    const text = key === 'hasReviewer' ? (value ? '已填' : '未填')
      : key === 'state' && Object.hasOwn(states, value) ? states[value] : value ?? '未填'
    const tag = other && other[key] !== value ? 'mark' : 'span'
    return `<${tag}>${esc(names.get(key))} <b>${esc(text)}</b></${tag}>`
  }).join(' ')
}

function rowsFor(table, facts) {
  return facts.map(({ ref, before, after }) => {
    const same = JSON.stringify(before) === JSON.stringify(after)
    const event = !before ? '新增' : !after ? '移除' : same ? '' : '变更'
    const content = same ? `<td colspan="2">${fields(table, before)}</td>`
      : `<td>${fields(table, before, after)}</td><td>${fields(table, after, before)}</td>`
    return `<tr${same ? ' class="same"' : ''}><th scope="row">
      <label><input type="checkbox" name="ref" value="${esc(ref)}"> ${esc(ref)}</label><small>${event}</small>
    </th>${content}</tr>`
  }).join('')
}

function section({ key, title }, facts) {
  const rows = facts.filter(f => f.table === key)
  const changes = rows.filter(r => JSON.stringify(r.before) !== JSON.stringify(r.after)).length
  return `<section><h2>${esc(title)} <small>${rows.length} 条 · ${changes} 条变化</small></h2>
    ${rows.length ? `<table><thead><tr><th>引用</th><th>变更前</th><th>变更后</th></tr></thead>
    <tbody>${rowsFor(key, rows)}</tbody></table>` : '<p>两个版本均无记录</p>'}</section>`
}

const script = `'use strict'
const get = id => document.getElementById(id)
const form = get('review')
const feedback = get('feedback')
const refs = () => [...new Set([...form.querySelectorAll('input[name=ref]:checked')].map(c => c.value))].sort()
form.addEventListener('change', () => {
  const selected = refs()
  get('selected').textContent = selected.length ? '已选 ' + selected.length + ' 项 · ' + selected.join('、') : '尚未选择原件'
  feedback.textContent = ''
})
form.addEventListener('submit', event => {
  event.preventDefault()
  const chosen = refs()
  if (!chosen.length) {
    feedback.textContent = '请在左侧或上方勾选至少一份原件。'
    return
  }
  const code = get('code').textContent
  const answer = { code, reviewer: get('reviewer').value, status: form.elements.status.value, refs: chosen }
  const blob = new Blob([JSON.stringify(answer, null, 2) + '\\n'], { type: 'application/json' })
  const link = document.createElement('a')
  const url = URL.createObjectURL(blob)
  link.href = url
  link.download = 'review-' + code.slice(0, 16) + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
  feedback.textContent = '已请求下载，请核对文件并按指定渠道单独交回。'
})`

const css = `
*{box-sizing:border-box}
body{margin:0;background:#f2f6f7;color:#162e3c;font:15px/1.65 system-ui,"Microsoft YaHei",sans-serif}
main{max-width:1360px;margin:auto;padding:28px}
header{border-top:4px solid #086c64;padding:18px 0}
header strong,small{color:#116b65}
h1,h2,p{margin:0}
h1{font-size:26px;margin:4px 0}
p,small,code{color:#466170}
code{font-size:13px;overflow-wrap:anywhere}
form{display:grid;grid-template-columns:minmax(0,1fr) 300px;align-items:start;gap:20px}
section,aside{border:1px solid #cfdddf;background:white;border-radius:10px;padding:18px;margin-bottom:14px}
h2{font-size:17px;margin-bottom:10px}
h2 small{font-weight:400;font-size:13px;margin-left:8px}
table{border-collapse:collapse;width:100%;table-layout:fixed;text-align:left;font-size:14px}
th,td{padding:10px 8px;vertical-align:top;border-bottom:1px solid #dce6e8;overflow-wrap:anywhere}
thead th{background:#e9f1f3;font-weight:600}
th:first-child{width:8em}
td+td{border-left:1px solid #dce6e8}
td span,td mark{display:inline-block;max-width:100%;padding:1px 5px;color:#48606b}
td mark{color:#0c4f5f;background:#dff1f7;border-radius:3px}
b{color:#193544;font-weight:600}
th small{display:block;color:#19687d}
aside{position:sticky;top:12px;max-height:calc(100vh - 24px);overflow:auto}
label{cursor:pointer;display:block}
input,button{font:inherit;accent-color:#06675f}
input[type=text],button{width:100%;padding:9px;border:1px solid #869ea6;border-radius:6px}
input[type=text]{margin:6px 0 3px}
fieldset{margin:14px 0;padding:10px;border:1px solid #cddee0;border-radius:6px}
fieldset label{padding:4px 0}
#selected,#feedback{font-size:14px;overflow-wrap:anywhere}
#selected{max-height:100px;overflow:auto}
button{background:#076861;color:white;font-weight:600;border:none;cursor:pointer;margin:12px 0 6px}
button:hover{background:#064d49}
#feedback{color:#704404}
:focus-visible{outline:3px solid #397aaa;outline-offset:2px}
@media(max-width:960px){main{padding:16px}form{display:block}aside{position:static;max-height:none}}
@media(max-width:600px){main{padding:10px}section{padding:10px}th,td{padding:6px 3px}th:first-child{width:5.5em}
table{font-size:13px}td span,td mark{display:block;padding:2px}}
@media print{body{background:white;font-size:10pt}main,section{padding:2px}form{display:block}aside{display:none}
section{border:none}tr,h2{break-inside:avoid}table{font-size:9pt}}`

export function renderBallot(sheet) {
  if (typeof sheet?.code !== 'string' || !/^[a-f0-9]{64}$/.test(sheet.code) ||
      !Array.isArray(sheet.facts) || !sheet.facts.length) throw new TypeError('无效的独立复核表')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'none'; style-src 'sha256-${hash(css)}'; script-src 'sha256-${hash(script)}'; base-uri 'none'; form-action 'none'">
<title>工程变更独立复核</title><style>${css}</style></head><body><main>
<header><strong>TSI Chem　/　离线复核</strong>
<h1>工程变更独立复核</h1><p>盲码　<code id="code">${sheet.code}</code></p>
<p>请独立核对前后记录，勾选支撑结论的原件。相同记录合并显示，浅蓝底表示字段变化。复核状态来自原件。</p>
</header>
<noscript>离线下载答卷需要启用 JavaScript。</noscript>
<form id="review" autocomplete="off">
<div>${schema.sheets.map(s => section(s, sheet.facts)).join('')}</div>
<aside><h2>填写答卷</h2>
<label for="reviewer">我的匿名编号</label>
<input id="reviewer" type="text" required pattern="[A-Z]{1,4}[0-9]{1,8}" maxlength="12" aria-describedby="hint" spellcheck="false">
<small id="hint">1 至 4 位大写字母，后接 1 至 8 位数字。</small>
<fieldset><legend>本次结论</legend>
<label><input type="radio" name="status" value="REVIEWABLE" required> 可提审</label>
<label><input type="radio" name="status" value="NEEDS_REVIEW"> 待复核</label>
<label><input type="radio" name="status" value="CONFLICT"> 有冲突</label>
</fieldset>
<p id="selected" aria-live="polite">尚未选择原件</p>
<button type="submit">下载答卷 JSON</button>
<p id="feedback" role="status"></p>
<small>本页只在本机处理。关闭前请保存答卷，单独交回。结论不构成试验、设备使用或生产授权。</small>
</aside></form></main><script>${script}</script></body></html>`
}
