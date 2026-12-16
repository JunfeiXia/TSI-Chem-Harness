// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { plainData } from '../core/project-fields.mjs'

const hash = (value, type = 'hex') => createHash('sha256').update(value).digest(type)
const logo = readFileSync(new URL('../../docs/brand/tsiliang-wordmark-on-white-v1.2-BW.svg', import.meta.url), 'utf8')

// The viewer follows the compiled edges. It never infers an identity from a
// display name, re-ranks sources or resolves a conflict in the browser.
function viewer() {
  const $ = id => document.getElementById(id)
  const report = JSON.parse($('data').textContent)
  const { entities, unresolved, counts } = report
  const kinds = { organization: '组织', site: '工厂', line: '产线', equipment: '设备',
    material: '物料', supplier: '供应商', project: '项目', inspection: '检验证明' }
  const states = { READY: '已统一', NEEDS_REVIEW: '待核', UNRESOLVED: '映射待核' }
  const roles = { PRIMARY: '主来源', SUPPORT: '辅助来源', HISTORY: '非当前版', BLOCKED: '未采用' }
  const reasons = {
    UNMAPPED: '没有可用的身份映射', AMBIGUOUS_MAPPING: '同一来源编号对应多个主键',
    REMAPPED_CODE: '来源编号曾改指其他主键', INACTIVE_MAPPING: '映射在判定日无效',
    NO_RECORD: '缺少来源记录', NOT_EFFECTIVE: '记录尚未生效', EXPIRED: '记录已过期',
    WITHDRAWN: '记录已撤回', VERSION_CONFLICT: '同一版次的记录内容不一致',
    MISSING_NAME: '缺少名称', NAME_CONFLICT: '来源名称存在冲突',
    INVALID_AMOUNT: '每包装数量无效', INVALID_UNIT: '计量单位无效',
    QUANTITY_CONFLICT: '来源数量或单位不一致', UNEXPECTED_QUANTITY: '该类别不应填报数量',
    UNRESOLVED_LINK: '关联对象未能唯一定位', LINK_CONFLICT: '来源之间的关联不一致',
    INVALID_RELATION: '关联类型或数量不符合规则', SITE_MISMATCH: '关联对象的工厂不一致',
    INSPECTION_MISMATCH: '检验证明与引用对象不一致', UPSTREAM_PENDING: '上游对象仍有待核项'
  }
  const label = (map, key) => Object.hasOwn(map, key) ? map[key] : key
  const kind = r => label(kinds, r.kind)
  const index = new Map(entities.map(row => [row.key, row]))
  const rows = [...entities.filter(r => r.status === 'NEEDS_REVIEW'), ...entities.filter(r => r.status === 'READY'),
    ...unresolved.map(r => ({ ...r, status: 'UNRESOLVED' }))]
  const sourceId = s => [s.system, s.space, s.code].join(' / ')
  const title = r => r.name || r.id || r.code
  const locator = r => r.key || sourceId(r)
  const searchable = rows.map(r => [locator(r), title(r), kind(r), r.tenant, ...(r.candidates ?? []),
    ...(r.status !== 'UNRESOLVED' ? (r.mappings ?? []).map(sourceId) : []),
    ...(r.sources ?? []).flatMap(s => [sourceId(s), s.name]),
    ...r.issues.flatMap(code => [code, label(reasons, code)])].join(' ').toLowerCase())
  const size = 8
  let page = 0, matches = [], origin, trail = [], allLevels = false
  const el = (tag, cls = '', text) => {
    const node = document.createElement(tag)
    if (cls) node.className = cls
    if (text != null) node.textContent = text
    return node
  }
  const button = (text, action, cls = '') => {
    const b = el('button', cls, text)
    b.type = 'button'
    b.onclick = action
    return b
  }
  const tag = r => el('span', 'tag ' + (r.status === 'READY' ? 'good' : 'pending'), label(states, r.status))
  const pair = (key, value) => {
    const line = el('div', 'pair')
    line.append(el('small', '', key), el('code', '', value ?? '—'))
    return line
  }
  const fmt = n => n.toLocaleString('zh-CN')
  const amount = r => [r.amount, r.unit].filter(v => v != null).join(' ') || '—'

  // Limit DOM nodes for both the main results and high fan-out lineage.
  function paginate(block, items, limit, draw, onPage, current = 0) {
    const last = Math.max(0, Math.ceil(items.length / limit) - 1)
    const start = current * limit
    const nav = el('div', 'pages')
    for (const [text, delta] of [['上一页', -1], ['下一页', 1]]) {
      const b = button(text, () => onPage(current + delta))
      b.disabled = current + delta < 0 || current + delta > last
      nav.append(b)
    }
    nav.insertBefore(el('small', '', (current + 1) + ' / ' + (last + 1)), nav.lastChild)
    block.replaceChildren(...items.slice(start, start + limit).map(draw))
    if (last) block.append(nav)
  }

  function ledger(caption, items, render) {
    const detail = el('details', 'ledger')
    detail.append(el('summary', '', caption + ' · ' + fmt(items.length)))
    const list = el('div')
    const show = n => paginate(list, items, 5, render, show, n)
    show(0)
    detail.append(list)
    return detail
  }

  function sources(row) {
    const section = el('section', 'sources')
    section.append(el('h3', '', '来源对照 · ' + fmt(row.sources.length)))
    const list = el('div')
    const draw = s => {
      const detail = el('details')
      const head = el('summary')
      const who = el('div', 'origin')
      who.append(el('strong', '', sourceId(s)), el('small', '', 'V' + s.version + ' · ' + s.from + ' 至 ' + s.until))
      const value = el('div')
      value.append(el('span', '', s.name || '名称缺失'))
      if (s.amount != null || s.unit != null) {
        const normalized = s.role === 'PRIMARY' && row.amount != null ? ' → ' + amount(row) : ''
        value.append(el('small', '', amount(s) + normalized))
      }
      head.append(el('span', 'role ' + s.role, label(roles, s.role)), who, value)
      detail.append(head, pair('记录状态', s.state), pair('记录摘要', s.digest), pair('映射摘要', s.mappingDigest))
      if (s.links?.length) detail.append(pair('来源引用', s.links.map(x => kind(x) + ' ' + sourceId(x)).join('、')))
      if (s.resolved?.length) detail.append(pair('已定位主键', s.resolved.join('、')))
      return detail
    }
    const show = n => paginate(list, row.sources, 5, draw, show, n)
    show(0)
    section.append(row.sources.length ? list : el('p', 'empty', '此对象没有来源记录。'))
    return section
  }

  // Breadth-first discovery visits a shared ancestor once, at minimum depth.
  function relatives(row, field) {
    const seen = new Set([row.key])
    const queue = [{ row, depth: 0 }]
    for (const node of queue) {
      if (!allLevels && node.depth) break
      for (const key of node.row[field]) {
        if (seen.has(key) || !index.has(key)) continue
        seen.add(key)
        queue.push({ row: index.get(key), depth: node.depth + 1 })
      }
    }
    return queue.slice(1)
  }

  function graph(row) {
    const section = el('section', 'lineage')
    const head = el('div', 'row')
    const toggle = button(allLevels ? '仅看直接关联' : '展开全部层级', () => {
      allLevels = !allLevels
      section.replaceWith(graph(row))
      $('levels').focus({ preventScroll: true })
    }, 'bare')
    toggle.id = 'levels'
    toggle.setAttribute('aria-pressed', String(allLevels))
    head.append(el('h3', '', allLevels ? '数据血缘 · 全部层级' : '数据血缘 · 直接关联'), toggle)
    const grid = el('div', 'graph')
    for (const [field, caption] of [['links', '上游依据'], ['dependents', '下游引用']]) {
      const group = el('div', field)
      const nodes = relatives(row, field)
      group.append(el('small', 'caption', caption + ' · ' + fmt(nodes.length)))
      const list = el('div')
      const draw = ({ row: next, depth }) => {
        const jump = button('', () => {
          trail.push(next)
          showDetail(true)
        }, 'node')
        const desc = el('span', '', title(next))
        desc.append(el('small', '', kind(next) + ' / ' + next.id + (allLevels ? ' · 第 ' + depth + ' 层' : '')))
        if (next.status !== 'READY') desc.append(el('small', 'issue', '待核'))
        jump.append(desc, el('b', '', '›'))
        return jump
      }
      const show = n => paginate(list, nodes, 3, draw, show, n)
      show(0)
      group.append(nodes.length ? list : el('p', 'empty', '暂无关联'))
      grid.append(group)
      if (field === 'links') {
        const focus = el('div', 'focus')
        focus.append(el('small', '', '当前' + kind(row)), el('strong', '', title(row)))
        if (row.name) focus.append(el('code', '', row.id))
        grid.append(el('span', 'arrow', '→'), focus, el('span', 'arrow', '→'))
      }
    }
    section.append(head, grid)
    return section
  }

  function showDetail(focus = false) {
    const panel = $('detail')
    const r = trail.at(-1) ?? origin
    panel.replaceChildren()
    if (!r) {
      panel.append(el('p', 'empty', '没有匹配的对象。请更改搜索条件或清除筛选。'))
      return
    }
    const header = el('div', 'row crumb')
    header.append(el('strong', '', r.tenant + ' / ' + kind(r)), tag(r))
    if (trail.length) {
      const nav = el('div', 'row trail')
      nav.append(button('‹ 返回上一级', () => { trail.pop(); showDetail(true) }, 'bare'),
        button('回到起点 · ' + title(origin), () => { trail = []; showDetail(true) }, 'bare'))
      panel.append(nav)
    }
    const name = el('h2', '', title(r))
    const id = el('code', '', locator(r))
    panel.append(header, name, id)
    if (r.unit != null || r.amount != null) panel.append(pair('每包装数量', amount(r)))
    if (r.issues.length) {
      const flags = el('ul', 'issues')
      for (const issue of r.issues) {
        const li = el('li', '', label(reasons, issue))
        li.append(el('code', '', issue))
        flags.append(li)
      }
      panel.append(flags)
    }
    if (r.status === 'UNRESOLVED') {
      panel.append(pair('来源系统', r.system), pair('编码空间', r.space), pair('来源编号', r.code),
        el('p', 'note', '请核对来源编号、映射范围和生效时间。身份未确认时不能按名称建立血缘。'))
      for (const [key, text] of [['candidates', '候选编号'], ['mappings', '映射摘要'], ['records', '记录摘要']]) {
        if (r[key]?.length) panel.append(ledger(text, r[key], v => el('code', '', v)))
      }
    } else {
      panel.append(graph(r), sources(r))
      if (r.mappings?.length) panel.append(ledger('编码映射', r.mappings, m => {
        const target = el('div')
        target.append(pair('来源编号', sourceId(m)), pair('有效期', m.from + ' 至 ' + m.until), pair('映射摘要', m.digest))
        return target
      }))
    }
    panel.append(button('↑ 回到列表', () => {
      $('catalog').focus({ preventScroll: true })
      $('catalog').scrollIntoView()
    }, 'mobile bare'))
    if (focus) {
      panel.focus({ preventScroll: true })
      if (window.innerWidth <= 960 || panel.getBoundingClientRect().top < 0) panel.scrollIntoView()
    }
  }

  function display(n) {
    page = n
    origin = matches[page * size]
    trail = []
    const draw = r => {
      const b = button('', () => {
        origin = r
        trail = []
        for (const row of $('results').querySelectorAll('.record')) row.setAttribute('aria-pressed', String(row === b))
        showDetail(true)
      }, 'record')
      b.setAttribute('aria-pressed', String(origin === r))
      const caption = el('div')
      caption.append(el('strong', '', title(r)), el('small', '', r.tenant + ' · ' + kind(r) + ' · ' + (r.id || sourceId(r))))
      b.append(caption, tag(r))
      return b
    }
    paginate($('results'), matches, size, draw, display, page)
    if (!matches.length) $('results').append(el('p', 'empty', '没有匹配结果'))
    showDetail()
  }

  function filter() {
    const query = $('search').value.trim().toLowerCase()
    const state = $('state').value
    matches = rows.filter((r, i) => (!$('tenant').value || r.tenant === $('tenant').value) &&
      (!$('kind').value || r.kind === $('kind').value) &&
      (state ? r.status === state : r.status !== 'UNRESOLVED') && (!query || searchable[i].includes(query)))
    $('count').textContent = '匹配 ' + fmt(matches.length) + ' 项'
    for (const b of $('metrics').children) b.setAttribute('aria-pressed', String(b.value === state))
    display(0)
  }
  function clear(state = '') {
    for (const id of ['tenant', 'kind', 'search']) $(id).value = ''
    $('state').value = state
    filter()
  }

  for (const [state, label, count] of [['', '主数据对象', counts.entities],
    ['READY', '已统一', counts.ready], ['NEEDS_REVIEW', '待核对象', counts.pending],
    ['UNRESOLVED', '映射待核', unresolved.length]]) {
    const b = button('', () => clear(state))
    b.value = state
    b.append(el('span', '', label), el('strong', '', fmt(count)))
    $('metrics').append(b)
  }
  for (const tenant of [...new Set(rows.map(r => r.tenant))].sort()) $('tenant').add(new Option(tenant, tenant))
  for (const [key, name] of Object.entries(kinds)) $('kind').add(new Option(name + ' · ' + fmt(counts.byKind[key] ?? 0), key))
  for (const [key, name] of Object.entries(states)) $('state').add(new Option(name, key))
  for (const id of ['tenant', 'kind', 'state']) $(id).onchange = filter
  $('search').oninput = filter
  $('reset').onclick = () => clear()
  $('as-of').textContent = '判定日 ' + report.asOf
  $('totals').textContent = '来源记录 ' + fmt(counts.records) + ' 条　映射 ' + fmt(counts.mappings) +
    ' 条　重复记录 ' + fmt(counts.duplicates) + ' 条'
  $('digests').append(pair('报告摘要', report.digest), pair('输入摘要', report.inputDigest))
  clear(entities.length ? '' : 'UNRESOLVED')
}

const css = `
:root {--ink:#152f39;--teal:#086f63;--soft:#e5f4ef;--muted:#566c76;--edge:#dbe5e7;--bg:#f4f7f8;--orange:#955308;
  color:var(--ink);background:var(--bg);font:14px/1.55 "Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
* {box-sizing:border-box;min-width:0}
body,h1,h2,h3,p,ul {margin:0}
body {overflow-wrap:anywhere}
button,input,select {color:inherit;font:inherit;background:white;border:1px solid var(--edge);padding:7px 10px;border-radius:7px}
button,select,summary {cursor:pointer}
button:hover:not(:disabled),summary:hover {color:var(--teal);background:var(--soft)}
button:disabled {opacity:.45;cursor:default}
button:focus-visible,select:focus,input:focus,summary:focus-visible {outline:2px solid #108575;outline-offset:2px}
[tabindex="-1"]:focus {outline:none}
small,.note,footer,.muted {color:var(--muted);font-size:13px}
code {font:13px/1.6 Consolas,monospace;color:var(--muted);overflow-wrap:anywhere}
button {overflow-wrap:anywhere}
main,.brand {max-width:1360px;margin:auto;padding:0 3%}
header {background:white;border-bottom:1px solid var(--edge)}
.brand,.row,.pages,.record,.node,.pair {display:flex;align-items:center;justify-content:space-between;gap:10px}
.brand {min-height:58px;flex-wrap:wrap;padding-block:12px}
.brand svg {width:126px;height:auto}
.brand b {color:var(--muted);border-left:1px solid var(--edge);padding-left:12px;font-size:12px;letter-spacing:.1em}
.brand small,.good,.role {color:var(--teal)}
.intro {padding:22px 0 17px;flex-wrap:wrap}
h1 {font-size:28px;letter-spacing:-.02em}
h2 {font-size:23px;line-height:1.35;margin:8px 0 3px}
h3 {font-size:16px}
#metrics {display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
#metrics button {display:flex;align-items:center;justify-content:space-between;gap:6px;padding:12px 17px;border-radius:11px}
#metrics strong {font-size:25px;font-weight:650}
#metrics button[value="READY"] strong {color:var(--teal)}
#metrics button[value="NEEDS_REVIEW"] strong,#metrics button[value="UNRESOLVED"] strong {color:var(--orange)}
#metrics button[aria-pressed=true],#metrics button[aria-pressed=true] strong {background:#103f43;color:white}
.layout {display:grid;grid-template-columns:minmax(310px,32%) minmax(0,1fr);align-items:start;gap:16px;margin:16px 0}
#catalog,article {background:white;border:1px solid var(--edge);border-radius:13px;scroll-margin-top:8px}
#catalog {padding:14px}
.filters {display:grid;grid-template-columns:1fr 1fr;gap:8px}
input {grid-column:1/-1;width:100%}
#state {grid-column:1/2}
.bare {color:var(--teal);font-size:13px;font-weight:600;border:0;padding:6px 8px}
#count {margin:12px 2px 5px;display:block}
.record,.node {display:flex;width:100%;text-align:left;padding:10px}
.record {border:1px solid transparent;border-block-end-color:#edf1f2}
.record[aria-pressed=true] {background:#eaf6f3;border-color:#82bdb1}
.record strong,.record small {display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pages {justify-content:center;margin:12px 0 0;gap:8px;flex-wrap:wrap}
.pages button {padding:4px 7px;font-size:12px}
.tag,.role {border-radius:5px;flex:none;font-size:12px;font-weight:600;text-align:center;padding:3px 7px}
.good,.role {background:var(--soft)}
.pending,.role.BLOCKED {color:var(--orange);background:#fff2da}
.role.HISTORY {color:var(--muted);background:var(--bg)}
article {padding:22px 24px}
.crumb {font-size:13px;color:var(--teal)}
.trail {border-bottom:1px solid var(--edge);padding-bottom:8px;margin-bottom:14px;flex-wrap:wrap}
.trail button {text-align:left}
.pair {justify-content:start;align-items:baseline;margin-top:6px}
.pair small {flex:0 0 80px}
.issues {padding:8px 14px;list-style:none;color:#7e4808;background:#fff6e6;border-left:3px solid #dc972d;border-radius:6px;margin-top:13px}
.issues li {display:flex;flex-wrap:wrap;gap:2px 12px;align-items:baseline;justify-content:space-between}
.issues code,.issue {color:var(--orange);font-size:12px}
section {border-top:1px solid var(--edge);margin-top:18px;padding-top:14px}
.graph {display:grid;grid-template-columns:1fr 22px .75fr 22px 1fr;gap:6px;align-items:center;margin-top:10px}
.caption,.node small,.focus small,.focus code,.focus strong,summary small {display:block}
.caption {padding-bottom:4px}
.node {padding:7px 10px;font-weight:600;margin-bottom:5px}
.node small {font-weight:400;font-size:12px}
.node b,.arrow {font-size:21px;color:var(--teal);text-align:center}
.focus {border-radius:10px;padding:14px 10px;text-align:center;color:white;background:#103f43}
.focus strong {margin:4px 0}
.focus code,.focus small {color:#c3e9e1;font-size:12px}
.empty {text-align:center;padding:16px 8px;border-radius:8px;color:var(--muted);background:var(--bg)}
.note {margin-top:15px}
.ledger {border-top:1px solid var(--edge);margin-top:12px;padding-top:10px}
.ledger summary {font-weight:600}
.ledger>div>code,.ledger>div>div:not(.pages) {display:block;padding:8px 0;border-bottom:1px solid var(--edge)}
.sources h3 {margin-bottom:8px}
.sources details {border-top:1px solid var(--edge)}
.sources details[open] {padding-bottom:12px}
.sources summary {display:grid;align-items:center;grid-template-columns:66px 1.3fr 1fr 16px;gap:10px;padding:10px 0}
.sources summary:after {content:'+';color:var(--teal);font-size:17px}
.sources details[open] summary:after {content:'−'}
.sources small {font-size:12px}
footer {padding-bottom:30px}
#digests {margin-top:8px}
#digests summary {display:inline-block;text-decoration:underline;text-underline-offset:3px}
.mobile {display:none}
@media(max-width:960px) {
  .layout {grid-template-columns:1fr}
  .mobile {display:block;margin:16px auto 0}
  #metrics button {padding:10px;flex-wrap:wrap}
  .filters {grid-template-columns:repeat(3,1fr) auto}
  #state {grid-column:auto}
}
@media(max-width:680px) {
  main {padding:0 12px}
  .brand {padding:10px 14px}
  .brand svg {width:98px}
  .intro {padding-block:15px;gap:2px}
  h1 {font-size:23px}
  h2 {font-size:20px}
  #metrics,.filters {grid-template-columns:1fr 1fr;gap:6px}
  #metrics button {font-size:13px;padding:9px 10px}
  #metrics strong {font-size:19px}
  article {padding:16px}
  .layout {margin-block:10px;gap:10px}
  .graph {grid-template-columns:1fr}
  .arrow {rotate:90deg;justify-self:center;line-height:1}
  .sources summary {grid-template-columns:62px 1fr 13px;gap:5px 8px}
  .sources summary div:last-child {grid-column:2/3}
  .sources summary:after {grid-column:3;grid-row:1}
  .pair small {flex-basis:63px}
}
@media print {
  #catalog,.bare,.pages,.trail {display:none}
  .layout {display:block}
  body {background:white}
  article,header {border:0}
  section,details {break-inside:avoid}
}`


export function renderMasterReport(report) {
  plainData(report)
  const { digest, ...body } = report
  if (body.contract !== 'tsi.master-report/1' || body.synthetic !== true || body.authorized !== false ||
      body.humanEvaluation !== null || body.simulatedReview !== null || !Array.isArray(body.entities) ||
      !Array.isArray(body.unresolved) || hash(JSON.stringify(body)) !== digest) {
    throw new TypeError('仅可查看摘要一致的虚构主数据核对报告')
  }
  const data = JSON.stringify({ ...body, digest }).replaceAll('<', '\\u003c')
  const script = '(' + viewer.toString().replaceAll('\r\n', '\n') + ')()'
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'none'; style-src 'sha256-${hash(css, 'base64')}'; script-src 'sha256-${hash(script, 'base64')}'; base-uri 'none'; form-action 'none'">
<title>主数据与血缘追踪 · TSI Chem Harness</title><style>${css}</style></head><body>
<header><div class="brand"><div class="row">${logo}<b>CHEM HARNESS</b></div><small>虚构数据　·　离线只读</small></div></header>
<main>
<div class="intro row"><div><h1>主数据与血缘追踪</h1><small id="totals"></small></div><span class="muted" id="as-of"></span></div>
<nav id="metrics" aria-label="全量统计，选择后重置筛选"></nav>
<noscript>启用 JavaScript 后可查找对象和追溯来源。</noscript>
<div class="layout">
<aside id="catalog" aria-label="对象列表" tabindex="-1">
<div class="filters">
<input type="search" id="search" aria-label="搜索名称、主键、来源编号或问题" placeholder="搜索名称、主键、来源编号或问题" autocomplete="off">
<select id="tenant" aria-label="组织"><option value="">全部组织</option></select>
<select id="kind" aria-label="类别及全量主数据数量"><option value="">全部类别</option></select>
<select id="state" aria-label="状态"><option value="">全部主数据</option></select>
<button type="button" class="bare" id="reset">清除筛选</button>
</div>
<small id="count" role="status"></small>
<div id="results"></div>
</aside>
<article id="detail" aria-label="对象详情" tabindex="-1"></article>
</div>
<footer>主数据对象按主键计数。映射待核项单独按来源编号和范围列示。顶部统计覆盖整份报告，筛选不会移除文件内的其他记录。<br>
此页只用于材料核对，不授权生产。人工及模拟评估留空。
<details id="digests"><summary>查看报告与输入摘要</summary></details>
</footer>
</main>
<script type="application/json" id="data">${data}</script><script>${script}</script></body></html>`
}
