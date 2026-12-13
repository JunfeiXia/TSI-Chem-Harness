// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'

const roles = { owner: '申请人', research: '研发', process: '工艺', equipment: '设备',
  quality: '质量', ehs: 'EHS', procurement: '采购' }
const stages = { REVIEW: '评审中', REWORK: '待整改', DISPUTE: '待仲裁', READY: '待关闭', STALE: '已过期', CLOSED: '已关闭' }
const reasons = { SUPPLIER: '供应变更', PROCESS: '工艺变更', EQUIPMENT: '设备变更', ALLOCATION: '批次分配',
  LINE: '产线变更', EVIDENCE: '补充依据' }
const areas = { balance: '物料收支', supply: '供应', impurity: '杂质交接', equipment: '设备', compliance: '合规' }
const independent = { PENDING: '未交齐', DISPUTED: '待仲裁', ALIGNED: '已一致', ADJUDICATED: '已仲裁' }
const disposition = { NEW: '新增', RETAINED: '沿用', RECHECK: '复审', CHANGED: '范围变化' }
const verdict = { ACCEPT: '已接受', REWORK: '已退补', REJECT: '有异议' }
const actions = { REVIEW: '填写意见', CLOSE: '登记关闭', REMEDIATE: '整改补证' }
const events = { open: '申请', advance: '补证', close: '关闭' }
const esc = v => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
const label = (map, key) => Object.hasOwn(map, key) ? map[key] : '待核对'
const hash = text => createHash('sha256').update(text).digest('base64')
const option = ([value, title]) => `<option value="${esc(value)}">${esc(title)}</option>`
const options = map => Object.entries(map).map(option).join('')

function assignment({ role, reviewer, step, action, verdict: decision, disposition: state, unresolved, areas: topics }, inactive) {
  const owner = role === 'owner'
  const result = decision ? label(verdict, decision) : inactive ? '已停用' : owner ? '跟踪中' : '未填'
  const issues = unresolved ? esc(unresolved) + ' 项' : '无'
  return `<tr data-entry data-role="${esc(role)}" data-person="${esc(reviewer)}" data-todo="${action ? '1' : '0'}">
    <th scope="row">${label(roles, role)}<small>${esc(role)}</small></th>
    <td data-label="责任人"><code>${esc(reviewer)}</code></td>
    <td data-label="范围">${owner ? '整案' : esc(step ?? '全局')} ${owner ? '' : `<small>${label(disposition, state)}</small>`}</td>
    <td data-label="进度">${action ? `<strong>${label(actions, action)}</strong>` : result}</td>
    <td data-label="未决">${issues} ${topics?.length ? `<small>${topics.map(a => label(areas, a)).join('、')}</small>` : ''}</td>
  </tr>`
}

function trail(items) {
  if (!items.length) return '<p>该快照未附申请和补证记录。</p>'
  return `<ol>${items.map(e => {
    const path = e.from && e.from !== e.to ? 'R' + esc(e.from) + ' → ' : ''
    const effect = e.type === 'advance'
      ? `<span>沿用 ${esc(e.retained)}　重审 ${esc(e.recheck)}　移除 ${esc(e.removed)}</span>` : ''
    return `<li><b>${esc(e.id)} · 第 ${esc(e.round)} 轮</b><span>${label(events, e.type)}单 <code>${esc(e.ref)}</code></span>
      <span>${path}R${esc(e.to)}</span>${effect}</li>`
  }).join('')}</ol>`
}

function card(item) {
  const { owner, dossierId, id, stage, tasks, progress: p, history } = item
  const inactive = ['CLOSED', 'STALE'].includes(stage)
  const applicant = { role: 'owner', reviewer: owner, action: item.ownerAction, unresolved: p.unresolved }
  const queue = [applicant, ...tasks]
  const hint = stage === 'STALE' ? '已存在较新档案。请协调人逐版核对，当前版停止收卷。'
    : stage === 'CLOSED' ? '本申请已关闭，仅保留历史记录。'
    : item.independent === 'DISPUTED' ? '独立复核存在分歧。由协调人单独发放仲裁表。'
    : stage === 'READY' ? '请申请人核对当前链头和关闭凭据。'
    : '如需填写意见，请协调人按下列岗位代码生成当前轮表单。'
  const keys = [dossierId, id, label(reasons, item.reason), ...history.flatMap(e => [e.id, e.ref])].join(' ')
  return `<details data-case="${esc(dossierId)}" data-stage="${esc(stage)}" data-keywords="${esc(keys)}">
    <summary>
      <span class="name"><b>${esc(dossierId)} · ${esc(id)}</b> ${label(reasons, item.reason)}
        <small>${item.synthetic ? '虚构演练' : '脱敏资料'}　申请人 ${esc(owner)} · 第 ${esc(item.round)} 轮</small></span>
      <span class="phase">${label(stages, stage)}</span>
      <span class="pair">R${esc(item.from)} → R${esc(item.to)}<small>独立复核${label(independent, item.independent)}</small></span>
      <span class="meter">已接受 ${esc(p.accepted)} / ${esc(p.total)}
        <progress aria-label="岗位接受进度" value="${esc(p.accepted)}" max="${esc(p.total)}"></progress></span>
      <span class="pending" data-count>待办 ${queue.filter(t => t.action).length}</span>
    </summary>
    <div class="body">
      <p class="message">${hint}</p>
      <h3>岗位与责任人</h3>
      <p>整案已有 ${esc(p.submitted)} 份任务意见，含沿用 ${esc(p.retained)} 份。未决检查 ${esc(p.unresolved)} 项，同一项可由多个岗位复核。</p>
      <table><thead><tr><th>岗位</th><th>责任人</th><th>范围</th><th>进度与待办</th><th>未决检查</th></tr></thead>
      <tbody>${queue.map(t => assignment(t, inactive)).join('')}</tbody></table>
      <h3>档案变更与补证记录</h3>${trail(history)}
      <div class="commands">核对最新状态 <code>npm run change -- status STORE ${esc(dossierId)}</code>
      ${tasks.some(t => t.action) ? `<br>生成岗位表 <code>npm run change -- form STORE ${esc(dossierId)} ROLE OUT.html</code>` : ''}
      </div>
    </div>
  </details>`
}

const script = `'use strict'
const get = key => document.getElementById('desk-' + key)
const cards = [...document.querySelectorAll('[data-case]')].map(node => ({
  node, count: node.querySelector('[data-count]'),
  entries: [...node.querySelectorAll('[data-entry]')].map(row =>
    ({ row, search: (node.dataset.keywords + ' ' + row.textContent).toLowerCase() }))
}))
function visible() { return cards.filter(c => !c.node.hidden) }
function toggleLabel() {
  const shown = visible()
  get('expand').disabled = !shown.length
  get('expand').textContent = shown.length && shown.every(c => c.node.open) ? '收起结果' : '展开结果'
}
function filter() {
  const tokens = get('search').value.trim().toLowerCase().split(/\\s+/)
  const role = get('role').value
  const person = get('person').value
  const stage = get('stage').value
  let count = 0
  for (const { node, entries, count: counter } of cards) {
    let matched = 0
    let pending = 0
    for (const { row, search } of entries) {
      const data = row.dataset
      const todo = data.todo === '1'
      row.hidden = Boolean((role && data.role !== role) || (person && data.person !== person) ||
        (get('pending').checked && !todo) || !tokens.every(q => search.includes(q)))
      if (!row.hidden) {
        matched++
        if (todo) pending++
      }
    }
    node.hidden = !matched || Boolean(stage && stage !== node.dataset.stage)
    if (!node.hidden) count += pending
    counter.textContent = '待办 ' + pending
  }
  const shown = visible().length
  get('empty').hidden = shown > 0
  get('count').textContent = shown + ' 份变更 · ' + count + ' 项匹配待办'
  get('criteria').textContent = ['role', 'person', 'stage'].map(k => get(k).selectedOptions[0].textContent)
    .concat(get('pending').checked ? '仅待办' : '全部进度', get('search').value.trim()).filter(Boolean).join(' / ')
  toggleLabel()
}
get('filters').addEventListener('input', filter)
get('filters').addEventListener('change', filter)
get('filters').addEventListener('submit', e => e.preventDefault())
get('reset').addEventListener('click', () => { get('filters').reset(); filter() })
get('expand').addEventListener('click', () => {
  const shown = visible()
  const state = !shown.every(c => c.node.open)
  for (const c of shown) c.node.open = state
  toggleLabel()
})
for (const c of cards) c.node.addEventListener('toggle', toggleLabel)
let collapsed
window.addEventListener('beforeprint', () => {
  collapsed = visible().filter(c => !c.node.open)
  for (const c of collapsed) c.node.open = true
})
window.addEventListener('afterprint', () => {
  for (const c of collapsed || []) c.node.open = false
  collapsed = null
})
get('print').addEventListener('click', () => window.print())
filter()`

const css = `
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:#f2f5f6;color:#183340;font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif}
main{max-width:1240px;margin:0 auto;padding:32px}
header,.results,.brand{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.brand{color:#086a62;font-weight:650;font-size:13px;letter-spacing:.05em}
h1,h2,h3,p{margin:0}
h1{font-size:clamp(25px,3vw,32px);margin:8px 0 3px}
h2{font-size:17px}
h3{font-size:16px;margin:20px 0 5px}
code{font: .95em/1.5 Consolas,monospace;overflow-wrap:anywhere}
small,p,.commands,footer{color:#506973}
small{font-size:13px;display:block}
button,select,input{font:inherit;color:inherit;border-radius:7px;padding:8px 10px;background:white;border:1px solid #9cb1b7}
button,select,summary{cursor:pointer}
button:hover{border-color:#086a62;background:#eef8f7;color:#06544e}
button:disabled{opacity:.55;cursor:default}
:focus-visible{outline:3px solid #297eaf;outline-offset:3px}
#desk-print{background:#0a685f;color:white;border:1px solid #0a685f;padding-inline:18px}
.metrics{display:grid;grid-template-columns:repeat(5,1fr);margin:22px 0 8px;border-radius:12px;background:#143e46;color:#d5e8ea;overflow:hidden}
.metrics div{padding:18px 22px;border-right:1px solid #ffffff29}
.metrics b{display:block;color:white;font-weight:600;font-size:27px;font-variant-numeric:tabular-nums}
.metrics small{color:#c8e4e4}
form{margin:20px 0 18px;display:grid;grid-template-columns:2fr repeat(3,1fr) max-content max-content;
  align-items:end;gap:12px;padding:16px;background:white;border:1px solid #d3e0e3;border-radius:12px}
label{font-size:14px;color:#405d69;min-width:0}
input[type=search],select{display:block;margin-top:5px;width:100%;height:42px;color:#193946}
input[type=checkbox]{accent-color:#09675f;width:16px;height:16px;margin:0}
.tick{cursor:pointer;display:flex;align-items:center;gap:6px;padding-block:10px}
.results{margin-bottom:12px}
#desk-criteria{display:none}
#desk-empty{text-align:center;padding:40px 0}
details{background:white;border-radius:10px;border:1px solid #d0dfe2;margin-bottom:10px}
summary{display:grid;grid-template-columns:minmax(230px,2fr) 94px 1fr 1fr 78px 18px;align-items:center;gap:14px;padding:16px 20px;list-style:none}
summary::-webkit-details-marker{display:none}
summary:after{content:"";width:8px;height:8px;transform:rotate(45deg);border-right:2px solid #52737a;border-bottom:2px solid #52737a}
details[open] summary:after{transform:rotate(225deg)}
summary:hover{background:#f8fbfb}
summary small{margin-top:3px}
.name b{font-size:16px;margin-right:6px}
.phase{background:#e0f3ee;color:#075d54;justify-self:start;padding:3px 10px;border-radius:5px;font-size:14px}
[data-stage=STALE] .phase,[data-stage=CLOSED] .phase{background:#ebeff1;color:#4d626e}
[data-stage=REWORK] .phase,[data-stage=DISPUTE] .phase{background:#fff1d9;color:#895209}
progress{display:block;width:100%;max-width:145px;height:8px;margin-top:6px;accent-color:#096c62}
.pending{text-align:right}
.body{padding:0 20px 20px}
.message{padding:11px 14px;background:#edf5f7;color:#224859;border-left:3px solid #437d8d}
table{width:100%;border-collapse:collapse;text-align:left;margin-top:10px;font-size:14px;table-layout:fixed}
th,td{border-bottom:1px solid #dce6e9;padding:9px 12px;overflow-wrap:anywhere}
thead{background:#edf3f4}
td strong{color:#04635b}
ol{list-style:none;padding:0;margin:8px 0}
li{display:flex;gap:8px 24px;flex-wrap:wrap;padding:7px 0;border-top:1px solid #dce6e9}
.commands{margin-top:16px;padding:12px 16px;background:#f4f7f8;font-size:14px}
footer{font-size:13px;margin-top:20px}
@media screen and (max-width:940px){
main{padding:18px}.metrics div{padding:13px 10px}.metrics b{font-size:22px}
form{grid-template-columns:2fr 1fr 1fr}.tick{justify-self:center}
summary{grid-template-columns:1.8fr 75px 1fr 1fr 65px 12px;gap:6px;padding:14px}}
@media screen and (max-width:720px){
body{font-size:14px}main{padding:12px}.metrics{grid-template-columns:repeat(3,1fr)}.metrics div{border-bottom:1px solid #ffffff29}
.metrics div:last-child{grid-column:span 2}.metrics small{font-size:12px}
form{grid-template-columns:1fr 1fr;gap:10px;padding:12px}
summary{grid-template-columns:1fr auto 14px;gap:9px}.name{grid-column:1/3}.phase{grid-row:2;grid-column:2}
summary:after{grid-row:1;grid-column:3}.meter{grid-column:1}.pending{grid-column:2}
.body{padding:0 12px 12px}table,tbody{display:block}thead{display:none}
tr{display:grid;grid-template-columns:1fr 1fr;border-top:1px solid #d3dfe1;padding:8px 0}
th,td{border:0;padding:4px 0}th{grid-column:span 2}th small{display:inline;margin-left:8px}
td:before{content:attr(data-label);color:#546e78;margin-right:6px}
li{gap:4px 12px}}
@page{size:A4;margin:13mm}
@media print{
body{background:white;font-size:10pt}main{padding:0}form,button,.commands,summary:after{display:none!important}
.metrics{display:flex;background:white;color:#183340;margin:8px 0}
.metrics div{flex:1;padding:3px}.metrics b,.metrics small{color:#183340}.metrics b{font-size:14pt}
#desk-criteria{display:block}.body{padding:8px}summary{display:flex;flex-wrap:wrap;padding:6px;break-after:avoid}
h3{break-after:avoid}table{font-size:9pt}tr,li{break-inside:avoid}th,td{padding:4px}
}`

export function renderDesk(desk) {
  if (desk?.contract !== 'tsi.change-desk/1' || desk.authorized !== false) throw new TypeError('需要只读协作台数据')
  const { cases, summary: s } = desk
  const people = new Set(cases.flatMap(c => [c.owner, ...c.tasks.map(t => t.reviewer)]))
  const stats = s.independent
  const rate = stats.rate === null ? '无数据' : (100 * stats.rate).toFixed(1) + '%'
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'none'; style-src 'sha256-${hash(css)}'; script-src 'sha256-${hash(script)}'; base-uri 'none'; form-action 'none'">
<title>工程变更协作台</title><style>${css}</style></head><body><main>
<div class="brand"><span>TSI Chem　/　工程档案</span><span>本机快照 · 只读</span></div>
<header><div><h1>工程变更协作台</h1><p>按岗位和责任人核对当前进度，展开变更查看补证记录。</p></div>
<button id="desk-print">打印筛选结果</button></header>
<section class="metrics" aria-label="全部档案汇总">
<div>进行中<b>${esc(s.active)}</b><small>共 ${esc(s.cases)} 份档案</small></div>
<div>岗位与申请人待办<b>${esc(s.todos)}</b><small>按任务计数</small></div>
<div>已过期<b>${esc(s.stale)}</b><small>另有 ${esc(s.closed)} 份已关闭</small></div>
<div>双人交齐<b>${esc(stats.completed)} 轮</b><small>分歧 ${esc(stats.disputed)} 轮</small></div>
<div>分歧率<b>${rate}</b><small>含已仲裁轮次</small></div></section>
<small>上方统计覆盖全部档案。分歧率按两份独立答卷均已收到的轮次计算。</small>
<form id="desk-filters" autocomplete="off">
<label>检索<input type="search" id="desk-search" placeholder="档案、变更、工序或补证单"></label>
<label>岗位<select id="desk-role"><option value="">全部岗位</option>${options(roles)}</select></label>
<label>责任人<select id="desk-person"><option value="">全部责任人</option>${[...people].sort().map(v => option([v, v])).join('')}</select></label>
<label>阶段<select id="desk-stage"><option value="">全部阶段</option>${options(stages)}</select></label>
<label class="tick"><input type="checkbox" id="desk-pending">仅待办</label>
<button type="button" id="desk-reset">清除筛选</button></form>
<div class="results"><h2 id="desk-count" aria-live="polite">${esc(s.cases)} 份变更 · ${esc(s.todos)} 项匹配待办</h2>
<button id="desk-expand">展开结果</button></div><p id="desk-criteria"></p>
<noscript>启用 JavaScript 后可检索、筛选和展开全部结果。</noscript>
<p id="desk-empty" hidden>没有匹配的任务。请调整岗位、责任人或清除筛选。</p>
${cases.map(card).join('')}
<footer>此页不联网或收卷。筛选只改变显示内容，文件仍含全部档案的任务摘要。请在受控范围内保管。办理前核对最新状态，替换 STORE、ROLE 与 OUT.html 后在本机运行相应命令。任何状态均不构成生产授权。</footer>
</main><script>${script}</script></body></html>`
}
