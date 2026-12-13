// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import { opinionReasons } from '../core/change-control.mjs'
import schema from '../providers/intake.json' with { type: 'json' }

const roles = { research: '研发', process: '工艺', equipment: '设备', quality: '质量', ehs: 'EHS', procurement: '采购' }
const verdicts = { ACCEPT: '接受', REWORK: '退回补充', REJECT: '反对' }
const reasons = {
  SUPPORTED: '依据充分', MISSING: '缺少依据', SCOPE: '范围不符', CLARIFY: '需要澄清',
  CONTRADICTION: '证据矛盾', OBJECTION: '专业异议',
}
const statuses = { PASS: '已覆盖', UNKNOWN: '待核', CONDITIONAL: '部分覆盖', BLOCK: '冲突' }
const fields = { verified: '已核实', pending: '待核实', withdrawn: '已撤销', rejected: '已否决',
  synthetic: '虚构', deidentified: '脱敏' }
const topics = { step: '工序收支', allocation: '批次分配', source: '来料', qualification: '供应资质',
  fit: '设备能力', inspection: '设备检验', scope: '合规范围' }
const explanations = {
  source_verified: '来料已核实', scope_covered: '范围与期间已覆盖', scope_changed: '适用范围不符',
  balanced: '收支相等', allocated: '领用与可用量一致', contained: '实测在接收范围内',
  volume_covered: '容量覆盖需求', unverified_record: '记录未核实', explicit_rejection: '存在明确否决',
  ambiguous_records: '多份记录同时适用', missing_record: '缺少记录', outside_or_missing_window: '有效期不覆盖申请',
  incomplete_window: '仅覆盖部分时段', missing_capability: '缺少能力记录', invalid_volume_or_unit: '容积或单位无效',
  disjoint_volume: '容量与需求无交集', partial_volume: '容量仅部分覆盖', missing_origin: '缺少来源批次',
  missing_assay_or_limits: '缺少实测或接收限度', disjoint: '实测与接收区间无交集', partial_coverage: '区间部分重叠',
  different_method: '检测方法不同', different_material: '指定杂质不同', invalid_interval_or_unit: '区间或单位无效',
  zero_mass: '输入或产出为零', invalid_mass_or_unit: '质量或单位无效', unbalanced_step: '收支不平',
  overdrawn_lot: '累计领用超量', unverified_allocation: '领用未经核实', unaccounted_remainder: '余量去向待核',
}
const hash = text => createHash('sha256').update(text).digest('base64')
const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
const label = (map, value) => esc(Object.hasOwn(map, value) ? map[value] : value)
const validId = value => typeof value === 'string' && /^[A-Z]{1,4}[0-9]{1,8}$/.test(value)
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const check = ok => { if (!ok) throw new TypeError('岗位、任务或原件范围不符') }
const unique = values => [...new Set(values)].sort()

// Render each original once, regardless of the number of downstream tasks.
// Only schema fields are visible. Identities and authorization records stay out.
function original(row) {
  const spec = schema.sheets.find(s => s.columns.every(c =>
    c.optional || Object.hasOwn(row, c.key)))
  check(spec)
  const lines = spec.columns.filter(c => !['reviewer', 'authorizationRef'].includes(c.key)).map(c =>
    `<dt>${esc(c.title)}</dt><dd>${label(fields, row[c.key] ?? '未填')}</dd>`)
  if (Object.hasOwn(row, 'hasReviewer')) {
    lines.push(`<dt>复核人编号</dt><dd>${row.hasReviewer ? '已填' : '未填'}</dd>`)
  }
  return { title: spec.title, html: `<template id="record-${row.ref}"><h2>${esc(spec.title)} · ${row.ref}</h2>
    <dl>${lines.join('')}</dl></template>` }
}

function finding(f) {
  const [, kind] = f.id.split('.')
  const title = f.domain === 'impurity' ? '杂质交接' : label(topics, kind)
  return `<li><b class="${f.status === 'PASS' ? 'ok' : f.status === 'BLOCK' ? 'bad' : 'warn'}">${label(statuses, f.status)}</b>
    <span>${title} · ${label(explanations, f.reason)}
    <small>${esc(f.id)}　原件 ${esc(f.refs.join('、'))}</small></span></li>`
}

function card(task, records, findings) {
  const checks = unique(task.checks).map(id => findings.get(id))
  check(checks.length && checks.every(f => f && Object.hasOwn(statuses, f.status)))
  const open = checks.filter(f => f.status !== 'PASS')
  const refs = unique(task.refs)
  check(refs.length && refs.every(r => records.has(r)) &&
    JSON.stringify(refs) === JSON.stringify(unique(checks.flatMap(f => f.refs))) &&
    JSON.stringify(unique(task.unresolved)) === JSON.stringify(open.map(f => f.id)))
  const options = Object.entries(verdicts).filter(([key]) => key !== 'ACCEPT' || !open.length)
  return `<section data-task="${task.id}" data-digest="${task.digest}" data-open="${open.length}">
    <div class="heading"><h2>${task.step ? '工序 ' + task.step : '全局核查'} <small>${task.id}</small></h2>
    <span class="progress">待填写</span></div>
    <div class="grid"><div><h3>核查依据 · ${checks.length} 项</h3>
    ${open.length ? `<p class="warn">${open.length} 项未决，须退回补充或提出反对。</p>
      <ul>${open.map(finding).join('')}</ul>` : '<p class="ok">本任务没有未决检查。请核对原件后作出判断。</p>'}
    ${open.length < checks.length ? `<details><summary>查看已覆盖的 ${checks.length - open.length} 项</summary>
      <ul>${checks.filter(f => f.status === 'PASS').map(finding).join('')}</ul></details>` : ''}
    <fieldset><legend>勾选引用的原件 <small class="count">已选 0 / ${refs.length}</small></legend>
    <div class="refs">${refs.map(ref => `<div><label><input type="checkbox" name="ref" value="${ref}"> ${ref}</label>
      <button type="button" data-record="${ref}" aria-label="查看${records.get(ref).title} ${ref}">${records.get(ref).title} ↗</button></div>`).join('')}</div>
    </fieldset></div>
    <div class="answer"><h3>填写岗位意见</h3>
    <label>结论<select required name="verdict"><option value="">请选择结论</option>
    ${options.map(([value, text]) => `<option value="${value}">${text}</option>`).join('')}</select></label>
    <label>理由<select required name="reason" disabled><option value="">请先选择结论</option></select></label>
    <label>意见单号<input name="noteRef" type="text" required pattern="[A-Z]{1,4}[0-9]{1,8}" maxlength="12" spellcheck="false"></label>
    <small>1 至 4 位大写字母，后接 1 至 8 位数字。</small>
    <details><summary>任务摘要</summary><code>${task.digest}</code></details></div></div></section>`
}

// Static executable content. Packet data stays in escaped markup, not script.
const script = `'use strict'
const choices = ${JSON.stringify(opinionReasons)}
const reasons = ${JSON.stringify(reasons)}
const get = id => document.getElementById(id)
const form = get('opinion')
const feedback = get('feedback')
const sections = [...form.querySelectorAll('[data-task]')]
const dialog = get('original')
const fields = sections.map(section => {
  const verdict = section.querySelector('[name=verdict]')
  const reason = section.querySelector('[name=reason]')
  const note = section.querySelector('[name=noteRef]')
  const boxes = [...section.querySelectorAll('[name=ref]')]
  verdict.addEventListener('change', () => {
    const options = Object.hasOwn(choices, verdict.value) ? choices[verdict.value] : []
    reason.disabled = !options.length
    reason.replaceChildren(new Option(options.length ? '请选择理由' : '请先选择结论', ''),
      ...options.map(key => new Option(reasons[key], key)))
  })
  return { section, verdict, reason, note, boxes }
})
function read({section, verdict, reason, note, boxes}) {
  const {task, digest, open} = section.dataset
  const refs = [...new Set(boxes.filter(b => b.checked).map(b => b.value))].sort()
  section.querySelector('.count').textContent = '已选 ' + refs.length + ' / ' + boxes.length
  const invalid = !Object.hasOwn(choices, verdict.value) || (open !== '0' && verdict.value === 'ACCEPT') ? verdict
    : !choices[verdict.value].includes(reason.value) ? reason
    : !/^[A-Z]{1,4}[0-9]{1,8}$/.test(note.value) ? note : !refs.length ? boxes[0] : null
  section.querySelector('.progress').textContent = invalid ? '待填写' : '已填写'
  return {invalid, item: {task, digest, verdict: verdict.value, reason: reason.value, refs, noteRef: note.value}}
}
function update() {
  feedback.textContent = ''
  const list = fields.map(read)
  get('progress').textContent = '已填写 ' + list.filter(x => !x.invalid).length + ' / ' + fields.length
  return list
}
form.addEventListener('click', event => {
  const ref = event.target.dataset.record
  if (!ref) return
  get('content').replaceChildren(get('record-' + ref).content.cloneNode(true))
  dialog.showModal()
})
get('close').addEventListener('click', () => dialog.close())
form.addEventListener('input', update)
form.addEventListener('change', update)
form.addEventListener('submit', event => {
  event.preventDefault()
  const list = update()
  const missing = list.find(x => x.invalid)
  if (missing) {
    feedback.textContent = missing.item.task + ' · 请填写结论、理由、有效意见单号，并至少引用一份原件。'
    missing.invalid.focus()
    return
  }
  const {binding, reviewer, role} = form.dataset
  const value = {type:'opinion', binding, reviewer, role, items:list.map(x => x.item)}
  const blob = new Blob([JSON.stringify(value, null, 2) + '\\n'], {type:'application/json'})
  const link = document.createElement('a')
  const url = URL.createObjectURL(blob)
  link.href = url
  link.download = 'opinion-' + role + '-' + binding.slice(0, 16) + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
  feedback.textContent = '已请求下载，请核对文件后单独交回。'
})`

const css = `
*{box-sizing:border-box}
body{margin:0;background:#f0f5f5;color:#193844;font:15px/1.55 system-ui,"Microsoft YaHei",sans-serif}
main{max-width:1130px;margin:auto;padding:24px;overflow-wrap:anywhere}
header{border-top:4px solid #08756d;padding:16px 0}header strong,.ok,summary{color:#08675e}
h1,h2,h3,p,ul{margin:0}h1{font-size:25px;margin:5px 0}h2{font-size:19px}h3{font-size:15px;margin-bottom:6px}
p{margin:5px 0}small,code{display:block;font-size:13px;color:#4e6872}
code{overflow-wrap:anywhere}h2 small,legend small{display:inline;margin-left:6px;font-weight:400}
details{margin:10px 0}summary,label,button,select{cursor:pointer}
button,input,select{font:inherit;accent-color:#08675e}button{border:0;background:none;color:#075e68}
section,footer,dialog{border:1px solid #cddcde;background:white;border-radius:10px;padding:18px;margin-bottom:15px}
.heading,footer{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.heading{padding-bottom:12px;margin-bottom:16px;border-bottom:1px solid #d8e4e7}
.progress{background:#e8f2f2;color:#206160;border-radius:6px;padding:3px 10px;font-size:13px}
.grid{display:grid;grid-template-columns:minmax(0,1fr) 310px;gap:20px}
.answer{align-self:start;padding:15px;background:#f1f7f7;border-radius:6px}
.answer label{display:block;margin-top:10px}
input[type=text],select{display:block;width:100%;padding:8px;margin:4px 0;border:1px solid #91aab1;border-radius:5px;background:white}
select:disabled{background:#eef1f2}ul{list-style:none;padding:0;max-height:270px;overflow:auto}
li{display:grid;grid-template-columns:5em minmax(0,1fr);padding:9px 0;border-bottom:1px solid #e3e9ea}
.bad{color:#a32c26}.warn,#feedback{color:#8d4b08}
fieldset{min-width:0;padding:0;border:none;margin:14px 0 0}legend{font-weight:600;padding:0}
.refs{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,174px),1fr));gap:6px;max-height:240px;overflow:auto;padding:5px}
.refs div{display:flex;align-items:center;border:1px solid #d7e4e6;border-radius:5px}
.refs label{flex:1;padding:7px 3px}.refs button{font-size:13px;padding:9px 5px}.refs button:hover{text-decoration:underline}
footer{position:sticky;bottom:8px;box-shadow:0 -6px 16px #162e3c0d}#feedback{font-size:14px;flex:1}
#download,#close{padding:9px 16px;background:#08675e;color:white;border-radius:6px;font-weight:600}
dialog{color:inherit;width:min(460px,93vw);max-height:90vh;margin:auto}dialog::backdrop{background:#17333f73}
dl{display:grid;grid-template-columns:40% minmax(0,1fr);overflow-wrap:anywhere}dt,dd{margin:0;padding:5px;border-bottom:1px solid #dce6e8}
dt{color:#4e6872}dd{font-weight:600}:focus-visible{outline:3px solid #3784af;outline-offset:1px}
@media(max-width:800px){main{padding:10px}.grid{grid-template-columns:100%}section,footer{padding:12px}
#feedback:not(:empty){order:3;flex-basis:100%}#download{padding:8px 10px}footer{bottom:0}}
@media print{main,section{padding:0}section{border:none}ul,.refs{max-height:none;overflow:visible}
footer{position:static}#download{display:none}.answer,li{break-inside:avoid}}`

export function renderOpinion(packet) {
  const { id, dossierId, binding, role, reviewer, from, to, tasks, records, findings } = packet ?? {}
  check([id, dossierId, reviewer].every(validId) && digest(binding) && typeof role === 'string' && Object.hasOwn(roles, role) &&
    Number.isSafeInteger(from) && Number.isSafeInteger(to) && from > 0 && to > from &&
    Array.isArray(tasks) && tasks.length && Array.isArray(records) && Array.isArray(findings))
  const taskIds = new Set()
  for (const t of tasks) {
    check(t.role === role && (['ehs', 'procurement'].includes(role) ? t.step === null : validId(t.step)) &&
      t.id === role + '.' + (t.step ?? 'all') && !taskIds.has(t.id) && digest(t.digest) && !t.opinion &&
      Array.isArray(t.checks) && Array.isArray(t.unresolved) && Array.isArray(t.refs) && t.refs.every(validId))
    taskIds.add(t.id)
  }
  const allowed = new Set(tasks.flatMap(t => t.refs))
  const rows = new Map()
  for (const row of records) if (allowed.has(row.ref)) {
    check(!rows.has(row.ref))
    rows.set(row.ref, original(row))
  }
  const index = new Map(findings.map(f => [f.id, f]))
  check(index.size === findings.length)
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'none'; style-src 'sha256-${hash(css)}'; script-src 'sha256-${hash(script)}'; base-uri 'none'; form-action 'none'">
<title>${roles[role]} · 岗位评审意见</title><style>${css}</style></head><body><main>
<header><strong>TSI Chem　/　工程变更 · ${id}</strong>
<h1>${roles[role]}评审意见</h1><p>档案 ${dossierId}　版本 ${from} → ${to}　复核人 ${reviewer}　待填 ${tasks.length} 项</p>
<p>请核对目标版本的检查结果。点击原件名称查看内容，勾选编号作为依据。每项须填写意见单号。</p>
<details><summary>本轮绑定摘要</summary><code>${binding}</code></details>
<small>仅在本机填写，关闭前请下载意见。岗位评审不构成试验、设备使用或生产授权。</small></header>
<noscript>离线填写和下载需要启用 JavaScript。</noscript>
<form id="opinion" data-binding="${binding}" data-reviewer="${reviewer}" data-role="${role}" autocomplete="off" novalidate>
${tasks.map(t => card(t, rows, index)).join('')}
<footer><b id="progress">已填写 0 / ${tasks.length}</b><span id="feedback" role="status"></span>
<button id="download" type="submit">下载意见 JSON</button></footer></form>
<dialog id="original" aria-label="原件详情"><div id="content"></div><button id="close" type="button">关闭</button></dialog>
${[...rows.values()].map(row => row.html).join('')}</main><script>${script}</script></body></html>`
}
