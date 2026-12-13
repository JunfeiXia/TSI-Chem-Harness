// SPDX-License-Identifier: Apache-2.0
'use strict'

const byId = id => document.getElementById(id)
const { version, catalog, reports, plans, diagrams, engineering, verification, revisions, batch, project, labs, pilots, pilotReasons, impacts,
  liveAssist, trial, knowledge, strategySnapshot, stressSnapshot, focusSnapshot, performanceSnapshot } = JSON.parse(byId('data').textContent)
const token = document.querySelector('meta[name=tsi-token]').content
const { targets } = catalog
const nav = { project: '研发项目', routes: '路线比较', plan: '多步规划', engineering: '联动评审', verification: '档案核查',
  versions: '版本对照', moc: '变更评审', batch: '批量验证', trial: '自动评测', knowledge: '知识库', lineage: '批次谱系', schedule: '设备排程', compliance: '合规评审', library: '证据库' }
const domains = { handoff: '工艺交接', equipment: '设备适配', compliance: '合规评审', lineage: '批次谱系', schedule: '设备排程' }
const labels = { REVIEWABLE: '可提审', NEEDS_REVIEW: '待复核', CONFLICT: '有冲突', PASS: '已覆盖', BLOCK: '有冲突', UNKNOWN: '待复核', CONDITIONAL: '部分覆盖' }
const reasons = { explicit_rejection: '存在明确否决记录', scope_changed: '原证据不覆盖新范围',
  receipt_only: '仅有回执', partial_volume: '设备容积仅部分覆盖', review_pending: '回收复核未完成' }
const modes = { balanced: '综合', cost: '成本', cycle: '周期', waste: '废物' }
const sites = { original: '原产线', transfer: '模拟换线' }
const kinds = { structure: '结构', experiment: '小试', process: '工艺', quality: '质量', equipment: '设备',
  compliance: '合规', material: '物料', planning: '排程', assessment: '指标', reference: '方法文献' }
const names = { BA: 'Benzyl acetate', EB: 'Ethyl benzoate', MS: 'Methyl salicylate', PA: '2-Phenylethyl acetate' }
const operations = { split: '分流', merge: '合批', rework: '返工', recover: '回收' }
const icons = {
  project: 'M3 6V4h7l2 3h9v13H3V6zM7 12h10M7 16h6',
  batch: 'M4 19h16M6 16v-4m6 4V5m6 11V8',
  trial: 'M6 4h12v16H6zM9 9h6m-6 5 2 2 4-4',
  knowledge: 'M4 4v16m5-14v14m4-16 6 16',
  moc: 'M5 4h14v17H5zM9 2v4h6V2zM8 13l3 3 5-6',
  versions: 'M7 3v13m0 0a2.5 2.5 0 1 0 .1 0M17 8v8m0 0a2.5 2.5 0 1 0 .1 0M17 3a2.5 2.5 0 1 0 .1 0M7 13c0-3 10 0 10-5',
  verification: 'M14 3H5v18h8M14 3v5h5l-5-5M8 8h2M8 12h3m7 6 3 3M19 15a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  engineering: 'M9 4H3v6h6zM3 14h6v6H3zM15 9h6v6h-6zM9 7h3v10H9m3-5h3M5 17h2M5 7h2',
  plan: 'M3 3h6v6H3zM3 15h6v6H3zM15 9h6v6h-6zM9 6h3v12H9m3-6h3',
  routes: 'M3 12h7c4 0 3-7 7-7h4m-4-3 4 3-4 3M9 12c5 0 3 7 8 7h4m-4-3 4 3-4 3',
  lineage: 'M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4m-6 4v-4h12v4',
  schedule: 'M3 3v18h18M7 6h8v2H7zm3 5h10v2H10zm-3 5h6v2H7z',
  compliance: 'M12 2 3.5 6v6c0 5 5 8.5 8.5 10 3.5-1.5 8.5-5 8.5-10V6zM8.5 12l2.4 2.4 4.6-5',
  library: 'M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1v14',
  export: 'M12 3v12m-5-5 5 5 5-5M3 15v5h18v-5',
  down: 'm6 9 6 6 6-6', next: 'm9 6 6 6-6 6',
  search: 'M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0Zm-2 5.5 5 5.5',
  zoom: 'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6', close: 'm6 6 12 12M6 18 18 6',
  pass: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM8 12l3 3 5-6',
  alert: 'M12 8v5m0 3v.2M12 2 1.5 21h21Z',
  copy: 'M9 9h12v12H9zM5 15H3V3h12v2', info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 16v-5m0-3v-.3',
  stack: 'm2 7 10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5',
  arrow: 'M3 12h18m-5-5 5 5-5 5', list: 'M8 5h13M8 12h13M8 19h13M3 5h.5M3 12h.5M3 19h.5'
}
const icon = (key, size = 17) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[key]}"/></svg>`
const logo = `<svg width="36" height="36" viewBox="0 0 40 40" fill="none" aria-hidden="true">
<path d="M20 4 34 12v16l-14 8-14-8V12z" fill="#007d73"/><path d="m6 12 14 8 14-8M20 20v16" stroke="#79ded1" stroke-width="2.5"/>
<path d="m13 16 7-4 7 4v8l-7 4-7-4z" stroke="white" stroke-width="2"/><circle cx="27" cy="16" r="3" fill="white"/><circle cx="13" cy="24" r="3" fill="white"/></svg>`
const esc = v => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
const formula = s => esc(s).replace(/\d+/g, n => '<sub>' + n + '</sub>')
const image = (m, alt = m.name) => `<img src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(m.svg)}" alt="${esc(alt)}">`
const tone = s => ['PASS', 'REVIEWABLE'].includes(s) ? 'good' : ['BLOCK', 'CONFLICT'].includes(s) ? 'bad' : 'pending'
const badge = s => `<span class="badge ${tone(s)}">${labels[s] ?? '待复核'}</span>`
const btn = (action, title, key) => `<button class="icon" data-act="${action}" title="${title}" aria-label="${title}">${icon(key)}</button>`
const segment = (action, items, active) => `<div class="seg">${Object.entries(items).map(([key, title]) =>
  `<button data-act="${action}/${key}" aria-pressed="${active === key}">${title}</button>`).join('')}</div>`
const hint = s => `<p class="hint">${s}</p>`
const links = [
  { title: 'The Open Reaction Database', source: 'Kearnes 等 · JACS · 2021', ref: '10.1021/jacs.1c09820', summary: '参考反应记录的组织方式。示例中不包含 ORD 原始反应。' },
  { title: 'Chemical Name to Structure: OPSIN, an Open Source Solution', source: 'Lowe 等 · JCIM · 2011', ref: '10.1021/ci100384d', summary: '英文化学名称解析的方法来源。名称与结构需要交叉核对。' }
].map(row => ({ ...row, kind: 'reference' }))

const state = { page: 'routes', id: 'BA', site: 'original', mode: 'balanced', route: 'A', lot: 'F', task: 'E2', kind: 'all', filter: '', supply: 'expand', change: 'baseline', step: null, caseId: 'V02' }
const dialog = byId('drawer')
let target, route, report, exercise, scheme, lookup, timer
function load() {
  const { id, site, mode } = state
  target = targets.find(t => t.id === id)
  const { header, routes, modes: views, exercises } = reports[id][site]
  const { scores, options, weights, ranking, digest } = views[mode]
  report = { ...header, options, weights, routes: routes.map(r => ({ ...r, score: scores[r.id] })), ranking, digest }
  route = report.routes.find(r => r.id === state.route)
  scheme = target.routes.find(r => r.id === state.route)
  exercise = exercises[state.route]
}
function toast(text) {
  clearTimeout(timer)
  byId('toast').hidden = false
  byId('toast').textContent = text
  timer = setTimeout(() => { byId('toast').hidden = true }, 2400)
}
function show(title, content, wide = false) {
  dialog.classList.toggle('wide', wide)
  dialog.innerHTML = `<div class="cap"><h2 id="dialog-title">${esc(title)}</h2>${btn('close', '关闭', 'close')}</div><div class="body">${content}</div>`
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
}
function render() {
  load()
  byId('header').innerHTML = `<div class="wrap bar"><div class="brand">${logo}TSI Chem</div>
    <nav>${Object.entries(nav).map(([k, v]) => `<button data-act="page/${k}" aria-current="${(['lab','pilot','impact'].includes(state.page) ? 'project' : state.page) === k}">${icon(k)}${v}</button>`).join('')}</nav>
    <div class="row"><small class="local"><i></i>${token ? '本机服务' : '离线版'}</small><button class="dark" data-act="export">${icon('export')}${({ project: '导出项目视图', lab: '导出交接材料', pilot: '导出联审报告', impact: '导出影响报告' })[state.page] ?? '导出报告'}</button></div></div>`
  const extra = state.page === 'routes' ? '' : `<select aria-label="当前路线" id="routeSelect">${report.routes.map(r => `<option value="${r.id}" ${r === route ? 'selected' : ''}>路线 ${r.id} · ${r.name}</option>`).join('')}</select>`
  byId('main').innerHTML = (projectSelection.linked ? linkedBar() : '') + (
    state.page === 'project' ? `<div class="wrap project">${projectPanel()}</div>` :
    state.page === 'lab' ? `<div class="wrap lab">${labPanel()}</div>` :
    state.page === 'pilot' ? `<div class="wrap pilot">${pilotPanel()}</div>` :
    state.page === 'impact' ? `<div class="wrap impact">${impactPanel()}</div>` :
    state.page === 'knowledge' ? `<div class="wrap">${knowledgePage()}</div>` :
    state.page === 'trial' ? '<div class="wrap" id="trial-app"></div>' :
    state.page === 'batch' ? `<div class="wrap">${batchPanel()}</div>` :
    state.page === 'moc' ? `<div class="wrap">${changePanel()}</div>` :
    state.page === 'versions' ? `<div class="wrap">${versionsPanel()}</div>` :
    state.page === 'verification' ? `<div class="wrap">${verificationPanel()}</div>` : `<div class="wrap">
    <div class="scope"><div class="compound"><button data-act="search" class="name">${target.name} ${icon('down', 20)}</button>
      <span class="meta">${formula(target.formula)} &nbsp; · &nbsp; ${target.mw.toFixed(2)} g/mol</span>
      <button class="search" data-act="search">${icon('search', 15)}结构检索</button></div>
      <div class="options">${state.page === 'plan' ? supplySwitch() : state.page === 'engineering' ? engineeringScope() : extra + '<span class="simulation">虚构演练</span>' + segment('site', sites, state.site)}</div></div>
      ${['plan', 'engineering'].includes(state.page) ? '' : legacyContext()}
      ${({ routes: home, plan: planning, engineering: engineeringPanel, compliance, library, lineage, schedule })[state.page]()}
    </div>`)
  if (state.page === 'trial') benchmarkPage(byId('trial-app'), trial)
  const current = byId('header').querySelector?.('nav [aria-current=true]')
  if (current) current.parentElement.scrollLeft = current.offsetLeft - current.parentElement.clientWidth / 2
  if (state.page === 'batch') {
    const active = byId('main').querySelector?.('.batch-row[aria-pressed=true]')
    if (active) active.parentElement.scrollTop = active.offsetTop - active.clientHeight
  }
  const notice = state.page === 'impact'
    ? '按虚构项目的历史快照对照，不自动改写原报告，也不授予中试或生产权限。'
    : state.page === 'pilot'
    ? '仅核对虚构工程材料，不授予中试或生产权限。'
    : state.page === 'lab'
    ? '虚构小试数据仅供研发交接。材料汇编不授予中试或生产权限。'
    : state.page === 'project'
    ? '项目快照仅供回查虚构记录。工作台不写入项目库，也不授予试验或生产权限。'
    : state.page === 'versions'
    ? '档案对照仅核查所填记录。原件真实性、授权与现场条件须由责任人复核。'
    : '结构为模板假设，交接、设备与合规记录均为虚构，仅供评审演练，不构成试验或生产授权。'
  byId('footer').innerHTML = `<div class="wrap"><span>${notice}</span><span>TSI Chem Harness · ${version}</span></div>`
}

function reaction() {
  const node = (mol, key) => `<button class="mol ${key === 2 ? 'product' : ''}" data-act="mol/${key}">
    ${image(mol)}<strong>${mol.name}</strong><span>${formula(mol.formula)}</span></button>`
  return `<div class="reaction">${node(scheme.precursors[0], 0)}<span class="plus">+</span>${node(scheme.precursors[1], 1)}
    <span class="reaction-arrow"><svg viewBox="0 0 70 24" aria-label="指向目标"><path d="M2 12H66m-10-8 10 8-10 8" fill="none" stroke="currentColor" stroke-width="2"/></svg></span>${node(target, 2)}</div>`
}
function home() {
  return `<div class="grid home"><section class="panel schematic">
    <div class="cap"><div class="row"><span class="tag">路线 ${route.id}</span><h2>${route.name}</h2><small>单步结构假设</small></div>
    <div class="row"><button class="link" data-act="page/plan">${icon('plan', 15)}多步规划</button>${btn('zoom', '放大结构', 'zoom')}</div></div>
    ${reaction()}
    <div class="smiles"><small>目标 SMILES</small><code>${esc(target.smiles)}</code>${btn('copy', '复制目标 SMILES', 'copy')}<button class="link" data-act="mol/2">结构详情 ${icon('next', 14)}</button></div>
    </section>${comparison()}${summary()}</div>`
}
function comparison() {
  const rows = report.routes.slice().sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
  const weights = report.weights
  return `<section class="panel compare"><div class="cap"><div class="row"><h2>演练指标比较</h2><span class="count">${rows.length}</span></div>
    <div class="row"><small>评估偏好</small>${segment('mode', modes, state.mode)}</div></div>
    <div class="scroll"><table><thead><tr><th>候选路线</th>${Object.entries(weights).map(([k, w]) =>
      `<th>${modes[k]} <small>${Math.round(w * 100)}%</small></th>`).join('')}<th>比较分</th><th>评审状态</th></tr></thead>
    <tbody>${rows.map(r => `<tr data-act="route/${r.id}" class="${r === route ? 'selected' : ''}">
      <td><button aria-pressed="${r === route}" data-act="route/${r.id}"><b class="marker">${r.id}</b>${r.name}</button></td>
      ${Object.keys(weights).map(k => `<td>${r.metrics[k]}</td>`).join('')}
      <td>${r.score === null ? '<small>不参与</small>' : `<div class="score"><b>${r.score.toFixed(1)}</b><meter value="${r.score}" min="0" max="100"></meter></div>`}</td>
      <td>${badge(r.status === 'REVIEWABLE' ? 'PASS' : r.status)}</td></tr>`).join('')}</tbody></table></div>
    <div class="note">${icon('info', 15)}${report.ranking.length ? '三项均为虚构指数，越低越好。比较分越高，越符合当前偏好。' : '换线后所有候选都需要补证，已暂停排序。'}
      <button class="link" data-act="weights">评分说明</button></div></section>`
}
function summary() {
  const n = route.findings.length
  const pass = n - route.gaps.length
  return `<section class="panel review"><div class="cap"><h2>独立中试演练</h2>${badge(route.status === 'REVIEWABLE' ? 'PASS' : route.status)}</div>
    <div class="overview"><div class="ring" style="--pct:${pass / n * 100}%;--ring:var(--${tone(route.status)})">
    <div><b>${pass}</b><small>/ ${n}</small></div></div>
    <div><small>路线 ${route.id} · 已覆盖检查项</small><h3>${pass === n ? '演练资料齐备' : '需复核 ' + route.gaps.length + ' 项'}</h3>
    <button class="link" data-act="domain/all">查看全部检查 ${icon('arrow', 15)}</button></div></div>
    <div class="section-label">分项核查</div>
    <div class="checks">${Object.entries(domains).map(([key, name]) => {
      const status = route.domains[key]
      const issues = route.gaps.filter(g => g.domain === key)
      return `<button data-act="domain/${key}"><span class="${tone(status)}">${icon(issues.length ? 'alert' : 'pass', 18)}</span>
        ${name}<small>${issues.length ? issues.length + ' 项需复核' : '已覆盖'}</small>${icon('next', 15)}</button>`
    }).join('')}</div>
    <div class="next"><strong>${route.gaps.length ? '优先复核' : '下一步'}</strong><p>${route.gaps.length
      ? route.gaps[0].owner + ' · ' + route.gaps[0].action : '由工艺、设备与合规负责人复核原始依据，确认演练范围。'}</p></div>
    <button class="primary block" data-act="${route.gaps.length ? 'domain/gaps' : 'page/library'}">${icon(route.gaps.length ? 'list' : 'library')}${route.gaps.length ? '查看缺口清单' : '查看路线证据'} ${icon('arrow', 16)}</button></section>`
}

function cap(title, right = '') {
  return `<div class="cap"><h2>${title}</h2>${right}</div>`
}
function kv(key, value) {
  return `<div class="kv"><small>${key}</small><span>${esc(value)}</span></div>`
}
function context(card) {
  return `<button class="link" data-act="card/${card.id}">${icon('library', 15)}${card.title} ${icon('next', 14)}</button>`
}
function linked(kind) { return context(route.evidence.find(e => e.kind === kind)) }
function rows(list) {
  return list.slice().sort((a, b) => Number(a.status === 'PASS') - Number(b.status === 'PASS')).map(f => `<article class="finding">
    <div class="row">${badge(f.status)}<strong>${reasons[f.reason] || f.owner}</strong></div>
    <p>${f.status === 'PASS' ? '已核对的要求' : f.owner} · ${f.action}</p>
    <code>${f.id} / ${f.reason}</code>
    ${f.refs.map(ref => context(route.evidence.find(e => e.ref === ref))).join('')}
    <details><summary>原始记录 · ${f.sourceRefs.length}</summary>${refs(f.sourceRefs)}</details>
    </article>`).join('')
}
function refs(list) {
  return list.map(v => `<details class="ref"><summary><code>${esc(v)}</code></summary>
    <pre>${esc(JSON.stringify(exercise.records[v], null, 2))}</pre></details>`).join('')
}
function compliance() {
  const { scope } = exercise
  return `<div class="grid"><section class="panel">${cap('合规评审', badge(route.domains.compliance))}
    <div class="body">${rows(route.findings.filter(f => f.domain === 'compliance'))}</div></section>
    <aside class="panel">${cap('本次评审范围')}<div class="body">
    ${kv('场地', scope.site)}${kv('产线配置', scope.configuration)}${kv('路径', scope.path)}${kv('排口', scope.outlet)}
    ${kv('排程版本', scope.schedule)}${kv('起止', scope.start + ' — ' + scope.end)}
    ${hint('每项记录限定在指定范围。变更配置后需重新查证，原始记录保持不变。')}
    ${linked('compliance')}<button data-act="domain/gaps" class="dark block">跨领域缺口 · ${route.gaps.length}</button></div></aside></div>`
}
function library() {
  return `<section class="panel">${cap('路线证据与方法文献', '<div class="row"><button class="link" data-act="page/plan">步骤文献</button>' + ordButton() + '</div>')}
    <div class="body"><div class="filters">
    <input aria-label="搜索证据" id="filter" placeholder="搜索记录、编号、批次或方法…" type="search" value="${esc(state.filter)}">
    <select aria-label="证据类别" id="kind">${Object.entries({ all: '全部类别', ...kinds }).map(([k, v]) =>
      `<option value="${k}" ${state.kind === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
    <div id="cards">${cards()}</div>${hint('方法文献仅用于说明数据组织和解析方法，不作为示例反应的实验证据。')}</div></section>`
}
function cards() {
  const q = state.filter.trim().toLowerCase()
  const matches = [...route.evidence, ...links].filter(c =>
    (state.kind === 'all' || state.kind === c.kind) &&
    JSON.stringify([c, c.sourceRefs?.map(ref => exercise.records[ref])]).toLowerCase().includes(q))
  return matches.map(c => `<button class="card" data-act="card/${c.id ?? links.indexOf(c)}">
    <div class="row"><span class="tag">${kinds[c.kind]}</span><small>${c.source}</small></div><h3>${c.title}</h3>
    <p>${esc(c.summary)}</p><div class="row"><code>${c.ref}</code>${icon('arrow')}</div></button>`).join('') ||
    '<p>未找到相关记录。<button class="link" data-act="clear">清除筛选</button></p>'
}
function cardDetail(id) {
  const card = route.evidence.find(c => c.id === id) ?? links[id]
  const related = route.findings.filter(f => f.refs.includes(card.ref))
  const details = card.id ? `${kv('来源版本', card.version)}${kv('证据编号', card.ref)}
    ${refs(card.sourceRefs)}<h3>关联检查 · ${related.length}</h3>${rows(related)}` :
    `${kv('DOI', card.ref)}${hint('方法参考，不参与评分。打开出版方页面需要联网。')}
     <a href="https://doi.org/${card.ref}" target="_blank" rel="noreferrer">查看出版方记录 ↗</a>`
  show(card.title, `<small>${card.source}</small><p>${esc(card.summary)}</p>${details}`)
}

// The P3 exercise has a fixed topology. Quantities, edges and review states
// are read from the selected ledger, never inferred from chemical structures.
function lineage() {
  const { sources, events } = exercise
  const lots = [...sources, ...events.flatMap(e => e.outputs)]
  const pos = { 'P-03': [8, 152], EXT: [165, 10], A: [165, 111], B: [165, 230],
    C: [320, 66], D: [320, 230], R: [475, 184], W: [475, 296], F: [630, 105] }
  const selected = lots.find(l => l.lot === state.lot)
  const produced = events.find(e => e.outputs.includes(selected))
  const used = events.filter(e => e.inputs.some(i => i.lot === state.lot))
  const review = (produced || selected).review
  const edges = events.flatMap(e => e.inputs.flatMap(i => e.outputs.map(o => {
    const [x, y] = pos[i.lot], [u, v] = pos[o.lot]
    const mid = (x + 106 + u) / 2
    return `<path d="M${x + 106} ${y + 32} C${mid} ${y + 32},${mid} ${v + 32},${u - 5} ${v + 32}" stroke="${[i.lot, o.lot].includes(state.lot) ? '#00897b' : '#aabbbb'}" marker-end="url(#tip)"/>`
  }))).join('')
  const nodes = lots.map(l => {
    const [left, top] = pos[l.lot]
    const origin = events.find(e => e.outputs.includes(l))
    const kind = l.disposition === 'residue' ? '余料' : origin ? operations[origin.kind] : '来源'
    return `<button style="left:${left}px;top:${top}px" data-act="lot/${l.lot}" aria-pressed="${l === selected}"><b>${l.lot} · ${kind}</b><small>${l.amount} ${l.unit}</small></button>`
  }).join('')
  return `<div class="grid"><section class="panel">${cap('批次谱系', badge(route.domains.lineage))}
    <div class="scroll dots"><div class="graph"><svg width="748" height="390" fill="none" stroke-width="1.6">
      <defs><marker id="tip" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10Z" fill="#789894"/></marker></defs>
      ${edges}</svg>${nodes}</div></div>
    <div class="note">${icon('info')}虚构组分 DEMO-X · 选择批次追溯上下游。${linked('material')}</div></section>
    <aside class="panel">${cap('批次 ' + selected.lot)}<div class="body">
    ${kv('数量', selected.amount + ' ' + selected.unit)}${kv('基准 / 方法', selected.basis + ' / ' + selected.method)}
    ${kv('来源', produced ? produced.id + ' · ' + operations[produced.kind] : '初始投入')}
    ${kv('上游', produced?.inputs.map(i => i.lot + ' · ' + i.amount + i.unit).join(' / ') || '—')}
    ${kv('分配至', used.map(e => e.id + ' → ' + e.outputs.map(o => o.lot).join(' + ')).join(' / ') || '无后续分配')}
    ${kv('原记录', review.ref + ' · ' + review.state)}${hint('原记录状态适用于原范围。范围变更请同时查看谱系核查。')}
    <button class="primary block" data-act="domain/lineage">查看谱系核查</button></div></aside></div>`
}
function schedule() {
  const { plan, events } = exercise
  const slots = Array.from({ length: plan.slots }, (_, i) => i + 1)
  const name = t => t.event + ' · ' + operations[events.find(e => e.id === t.event).kind]
  const task = plan.tasks.find(t => t.event === state.task)
  const tasks = plan.tasks.map(t => `<div class="slot"><strong>${name(t)}</strong>
    <button style="grid-column:${t.start + 1}/${t.end + 2}" data-act="task/${t.event}" aria-pressed="${task === t}">${t.asset}</button></div>`).join('')
  const usage = slots.map(i => [...plan.tasks, ...plan.reservations].reduce((a, t) =>
    a + (t.start <= i && t.end >= i ? t.load : 0), 0))
  return `<div class="grid"><section class="panel">${cap('设备排程', badge(route.domains.schedule))}
    <div class="scroll"><div class="gantt"><div class="slot"><small>虚构时隙</small>${slots.map(i => '<small>T' + i + '</small>').join('')}</div>
    ${tasks}<div class="slot load"><strong>共享负荷</strong>${usage.map(v =>
      `<div class="${v >= plan.capacity ? 'pending' : ''}">${v}<i style="height:${v * 5}px"></i></div>`).join('')}</div></div></div>
    <div class="note">峰值 ${Math.max(...usage)} / ${plan.capacity}，已计入外部预占。${linked('planning')}</div></section>
    <aside class="panel">${cap(name(task))}<div class="body">${kv('资产', task.asset)}
    ${kv('占用时隙', 'T' + task.start + ' — T' + task.end)}${kv('任务负荷', task.load)}
    ${kv('共享容量', plan.capacity)}${kv('外部预占', plan.reservations.map(t => 'T' + t.start + ' – T' + t.end + ' · ' + t.load).join(' / '))}
    ${hint('虚构负荷只用于检查时隙与资源冲突。排程与工艺设备适配分别核查。')}
    ${linked('equipment')}<button class="primary block" data-act="domain/schedule">查看排程核查</button></div></aside></div>`
}

function molecule(mol, name) {
  return `<div class="focus dots">${image(mol, name)}</div>
    ${kv('分子式', mol.formula)}${kv('平均摩尔质量', mol.mw + ' g/mol')}
    ${kv('SMILES', mol.smiles)}${kv('InChIKey', mol.inchiKey)}`
}
function matches(list, similarities, exact) {
  return list.slice().sort((a, b) => similarities[b.id] - similarities[a.id]).map(m =>
    `<button data-act="target/${m.id}" class="hit">${image(m)}
      <div><strong>${m.name}</strong><small>${names[m.id]} · ${formula(m.formula)}</small></div>
      <span>${exact === m.id ? '结构一致' : similarities[m.id].toFixed(3)}</span>${icon('next', 15)}</button>`).join('') || hint('目录中未找到匹配项。')
}
function search() {
  lookup = null
  show('结构检索', `<form id="lookup"><div class="filters"><select aria-label="检索方式" id="inputType">
    <option value="catalog">目录</option>${token ? '<option value="smiles">SMILES</option><option value="name">英文名称</option>' : ''}</select>
    <input type="search" aria-label="检索内容" id="q" autocomplete="off" spellcheck="false">
    <button type="submit" class="primary">检索</button></div></form>
    <div id="results" aria-live="polite"></div>${hint('相似度采用 Morgan 指纹与 Tanimoto 系数。选择一项将打开对应的内置案例，无法将近邻的证据移用于查询结构。')}
    ${token ? '' : hint('离线文件仅检索四个内置样例。在源码仓库运行 npm run workbench 可连接本机解析引擎。')}`)
  resetSearch()
}
function filterTargets() {
  const term = byId('q').value.trim()
  const list = targets.filter(m => [m.name, names[m.id], m.inchiKey, m.formula].some(s =>
    s.toLowerCase().includes(term.toLowerCase())) || m.smiles.includes(term))
  byId('results').innerHTML = hint('相对于当前目标 · ' + target.name) + matches(list, target.similarities, target.id)
}
function resetSearch() {
  lookup = null
  const key = byId('inputType').value
  const q = byId('q')
  q.value = ''
  q.placeholder = { catalog: '名称、分子式、SMILES 或 InChIKey', smiles: target.smiles, name: names[target.id] }[key]
  q.focus()
  if (key === 'catalog') filterTargets()
  else byId('results').innerHTML = hint('使用本机 ' + (key === 'smiles' ? 'RDKit' : 'OPSIN 和 RDKit') + ' 解析，查询不写入演练报告。')
}
const errors = {
  invalid_smiles: 'SMILES 无效。', invalid_name: '请输入单个英文名称。', unresolved_name: 'OPSIN 无法解析此名称。',
  unsupported_structure: '当前不支持此结构。', unsupported_depiction: '无法绘制此结构。',
  opsin_unavailable: '本机 OPSIN 不可用，请检查 TSI_OPSIN_JAR。', java_unavailable: '本机 Java 不可用。',
  opsin_unverified: 'OPSIN 文件校验未通过。', engine_unavailable: '本机引擎不可用，请检查 Python 和 RDKit。',
  engine_timeout: '解析超时。', busy: '引擎忙，请稍后重试。', forbidden: '服务已刷新，请重新打开页面。'
}
async function match(event) {
  event.preventDefault()
  const key = byId('inputType').value
  if (key === 'catalog') return filterTargets()
  const value = byId('q').value.trim()
  const results = byId('results')
  if (!value) return byId('q').focus()
  const current = lookup = Symbol()
  results.textContent = '本机解析中…'
  try {
    const response = await fetch('/api/match', { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-TSI-Token': token },
      body: JSON.stringify({ [key]: value }) })
    const data = await response.json()
    if (current !== lookup) return
    if (!response.ok) {
      results.textContent = errors[data.error] || '无法解析，请检查输入。'
      return
    }
    results.innerHTML = molecule(data.query, '查询结构') +
      hint('RDKit ' + esc(data.rdkitVersion) + (data.exactId ? ' · 已匹配目录结构' : ' · 目录无相同结构，以下仅为相似样例。')) +
      matches(targets, data.similarities, data.exactId)
  } catch { if (current === lookup) results.textContent = '无法连接本机解析服务。' }
}
function download() {
  if (state.page === 'lab') return labAction('export')
  if (state.page === 'pilot') return pilotAction('export')
  if (state.page === 'impact') return impactAction('export')
  if (state.page === 'project') return projectAction('export')
  if (state.page === 'knowledge') return knowledgeAction('export')
  if (state.page === 'trial') {
    const name = benchmarkView === 'local' ? 'automatic' : benchmarkView
    return saveRevisionFile('TSI-' + name + '.json',JSON.stringify(benchmarks[benchmarkView],null,2),'application/json')
  }
  if (state.page === 'batch') return batchAction('export')
  if (state.page === 'moc') return exportChange()
  if (state.page === 'versions') return downloadRevision()
  const isEngineering = state.page === 'engineering'
  const isPlan = state.page === 'plan'
  const isVerification = state.page === 'verification'
  const selected = isVerification ? verification[state.caseId] : isEngineering ? currentEngineering() : isPlan ? currentPlan() : report
  const blob = new Blob([JSON.stringify(selected, null, 2)], { type: 'application/json' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  const parameters = isEngineering ? ['engineering', state.supply, state.change, state.site] :
    isPlan ? ['plan', state.supply] : [state.site, state.mode]
  link.download = ['TSI', ...(isVerification ? ['verification', state.caseId] : [state.id, ...parameters])].join('-') + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 5000)
  if (isVerification) return toast('已导出虚构档案与核查结果 · JSON')
  toast(isEngineering ? '已导出三条路线的联动评审与虚构原件 · JSON' : isPlan ? '已导出多步结构假设与证据索引 · JSON' : '已导出三条候选路线的评审记录 · JSON')
}
function openDomain(key) {
  const list = key === 'all' ? route.findings : key === 'gaps' ? route.gaps : route.findings.filter(f => f.domain === key)
  const title = domains[key] ?? (key === 'all' ? '检查明细' : '缺口清单')
  show(title + ' · ' + list.length, hint(target.name + ' · 路线 ' + route.id + ' · ' + sites[state.site]) +
    (rows(list) || '<p>当前范围内未发现未覆盖项，仍需人工评审。</p>'))
}
async function act(action) {
  const [key, value] = action.split('/')
  switch (key) {
    case 'export': return download()
    case 'close': return dialog.close()
    case 'copy':
      try { await navigator.clipboard.writeText(target.smiles); toast('已复制目标 SMILES') }
      catch { show('复制目标 SMILES', `<input readonly id="copy" value="${esc(target.smiles)}">`); byId('copy').select() }
      return
    case 'zoom': return show('路线 ' + route.id + ' · ' + route.name, reaction() + hint('单步结构假设，未展示副产物、计量或操作条件。'), true)
    case 'domain': return openDomain(value)
    case 'ord': return showOrd(value)
    case 'ordPage': return fetchOrd(Number(value))
    case 'ordFilter': return filterOrd(value)
    case 'identity': return showIdentity(value)
    case 'step': state.step = value; break
    case 'change': state.change = value; break
    case 'audit': return engineeringAudit(value)
    case 'versions': return revisionAction(value)
    case 'project': return projectAction(value)
    case 'lab': return labAction(value)
    case 'pilot': return pilotAction(value)
    case 'moc': return changeAction(value)
    case 'batch': return batchAction(value)
    case 'kb': return knowledgeAction(value)
    case 'bench': if (Object.hasOwn(benchmarks,value)) benchmarkView = value; break
    case 'case': if (Object.hasOwn(verification, value)) state.caseId = value; break
    case 'proof': return showVerificationProof(value)
    case 'evidence': return engineeringEvidence(value)
    case 'impact': return value ? impactAction(value) : engineeringImpact()
    case 'supply': state.supply = value; state.step = null; break
    case 'card': return cardDetail(value)
    case 'weights': return show('评分说明', `<p>仅对五个领域检查全部覆盖的候选排序。未覆盖或存在冲突时保留原始指标，比较分为空。</p>
      <div class="next">比较分 = 100 − 成本、周期、废物三项指数的加权和</div>
      ${Object.entries(report.weights).map(([k, v]) => kv(modes[k] + '权重', (v * 100).toFixed(0) + '%')).join('')}
      ${hint('指数为虚构的 0 至 100 无量纲数值，不能用于推断实际成本、工时、产率或废物数量。')}${linked('assessment')}`)
    case 'mol': {
      const m = [...scheme.precursors, target][+value]
      return show(m.name, molecule(m, m.name) + hint('由 RDKit ' + catalog.rdkitVersion + ' 生成。单步结构假设未做实验验证。') + linked('structure'))
    }
    case 'search': return search()
    case 'target':
      dialog.close()
      Object.assign(state, { id: value, filter: '', kind: 'all', route: 'A', step: null,
        page: ['plan', 'engineering'].includes(state.page) ? state.page : 'routes' })
      break
    case 'page':
      if (projectSelection.linked) {
        if (!['project','lab','pilot','impact'].includes(value)) clearProjectReports()
      } else {
        if (state.page === 'lab') clearLab()
        if (state.page === 'pilot') clearPilot()
        if (state.page === 'impact') clearImpact()
        if (state.page === 'project' && value !== 'project') clearProject()
      }
      if (state.page === 'versions') clearComparison()
      state.page = value
      if (value === 'library') Object.assign(state, { filter: '', kind: 'all' })
      break
    case 'clear': Object.assign(state, { filter: '', kind: 'all' }); break
    case 'route': state.route = value; state.step = null; break
    case 'site': case 'mode': case 'task': case 'lot': state[key] = value; break
    default: return
  }
  const scroller = document.querySelector('.scroll')
  const left = scroller?.scrollLeft
  render()
  if (scroller && ['step', 'task', 'lot', 'site', 'mode'].includes(key)) document.querySelector('.scroll').scrollLeft = left
  if (['page', 'target', 'route'].includes(key)) window.scrollTo(0, 0)
  const next = document.querySelector('button[data-act="' + action + '"]')
  if (next?.tagName === 'BUTTON') next.focus({ preventScroll: true })
}
document.addEventListener('click', event => {
  const button = event.target.closest('[data-act]')
  if (button) act(button.dataset.act)
  if (event.target === dialog) {
    const box = dialog.getBoundingClientRect()
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close()
  }
})
document.addEventListener('change', event => {
  const { id, value } = event.target
  if (id === 'lab-file') return loadLab(event.target.files[0])
  if (id === 'pilot-file') return loadPilot(event.target.files[0])
  if (id === 'pilot-case') return pilotAction('case:' + value)
  if (id === 'impact-file') return loadImpact(event.target.files[0])
  if (['impact-case','impact-kind'].includes(id)) return impactAction(id.slice(7) + ':' + value)
  if (id === 'lab-case' || id === 'lab-sample' || id === 'lab-step') return labAction(id.slice(4) + ':' + value)
  if (id === 'project-file') return loadProject(event.target.files[0])
  if (id === 'project-reports') return loadLinkedReports(event.target.files)
  if (id === 'project-base' || id === 'project-version') return projectSelect(id, value)
  if (id === 'batchGroup' || id === 'batchStatus') batchFilter(id, value)
  if (id === 'knowledge-case') knowledgeAction('case:' + value)
  if (id === 'routeSelect') act('route/' + value)
  if (id === 'beforeRevision' || id === 'afterRevision') pickRevision(id, value)
  if (id === 'inputType') resetSearch()
  if (id === 'kind') { state.kind = value; byId('cards').innerHTML = cards() }
})
document.addEventListener('input', event => {
  if (event.target.id === 'ordQuery') {
    latestOrd = null
    byId('ordResults').textContent = '按回车或点击检索，查看新查询的结果。'
  }
  if (event.target.id === 'filter') { state.filter = event.target.value; byId('cards').innerHTML = cards() }
  if (event.target.id === 'q') {
    lookup = null
    if (byId('inputType').value === 'catalog') filterTargets()
    else byId('results').textContent = ''
  }
})
document.addEventListener('submit', event => {
  if (event.target.id !== 'ordSearch') return match(event)
  event.preventDefault()
  fetchOrd(0)
})
// Bookmarks select built-in views only. Search text and ORD record queries
// stay out of addresses, referrers and exported reports.
function openBookmark() {
  const [page, id, key, supply, change, site] = location.hash.slice(1).split('/')
  if (page === 'impact') {
    state.page = page
    if (Object.hasOwn(impacts, id)) clearImpact(id)
    return
  }
  if (page === 'pilot') {
    state.page = page
    if (Object.hasOwn(pilots, id)) clearPilot(id)
    return
  }
  if (page === 'lab') {
    state.page = page
    if (Object.hasOwn(labs, id)) labSelection.id = id
    return
  }
  if (page === 'project') {
    state.page = page
    if (/^[1-9]\d{0,3}$/.test(id) && project.snapshots[Number(id) - 1]) {
      projectSelection.current = Number(id) - 1
    }
    return
  }
  if (page === 'knowledge') {
    state.page = page
    knowledgeBookmark(id)
    return
  }
  if (page === 'trial') {
    state.page = page
    return
  }
  if (page === 'batch') {
    state.page = page
    batchBookmark(id)
    return
  }
  if (page === 'moc') {
    state.page = page
    changeKey = Object.hasOwn(revisions.requests, id) ? id : 'supplier'
    return
  }
  if (page === 'versions') {
    state.page = page
    if (Object.hasOwn(revisions.comparisons, id + '/' + key)) {
      selection.before = id
      selection.after = key
    }
    return
  }
  if (page === 'verification') {
    state.page = page
    state.caseId = Object.hasOwn(verification, id) ? id : 'V02'
    return
  }
  if (!['plan', 'engineering'].includes(page)) return
  state.page = page
  if (page === 'engineering') {
    state.change = Object.hasOwn(changeLabels, change) ? change : 'baseline'
    state.site = Object.hasOwn(sites, site) ? site : 'original'
  }
  if (Object.hasOwn(plans, id)) state.id = id
  if (['A', 'B', 'C'].includes(key)) state.route = key
  if (Object.hasOwn(plans[state.id], supply)) state.supply = supply
  state.step = null
}
// A browser may retain a page in its back/forward cache. Drop both local
// results and in-flight reads before the page can be restored.
window.addEventListener('pagehide', () => {
  if (![projectSelection, labSelection, pilotSelection, impactSelection].some(view => view.local || view.pending)) return
  clearProjectReports()
  render()
})
window.addEventListener('hashchange', () => {
  if (dialog.open) dialog.close()
  clearProjectReports()
  clearComparison()
  state.page = 'routes'
  openBookmark()
  render()
})
