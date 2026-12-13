// SPDX-License-Identifier: Apache-2.0
const impactNames = { IMP1: '换线缺证', IMP2: '跨厂冲突', IMP3: '冲突解除', IMP4: '更换供应商', IMP5: '补充凭据' }
const impactGaps = { opened: '新增', persistent: '持续', resolved: '解除', removed: '不再可比', clear: '无缺口' }
const impactEvidence = { invalidated: '失效', recheck: '待复核', refreshed: '已更新', inherited: '继承' }
const impactKinds = { request: '中试请求', lab: '小试快照', mapping: '工序映射', quality: '质量要求',
  plan: '排程', task: '任务', reservation: '预留', proof: '合规凭据',
  ...Object.fromEntries(revisions.sheets.map(s => [s.key, s.title])) }
const impactFields = { added: '新增', removed: '移除', id: '编号', site: '场地', line: '产线', version: '版本',
  asOf: '判定日', start: '开始', end: '结束', scale: '规模', hash: '哈希', spec: '目标规格', scope: '适用范围',
  process: '工艺', processVersion: '工艺版本', route: '路线', routeVersion: '路线版本', operator: '操作方',
  contractor: '受托方', dossier: '档案', labStep: '小试工序', ports: '端口', step: '工序', metric: '指标',
  analyte: '分析对象', method: '分析方法', methodVersion: '方法版本', basis: '基准', unit: '单位',
  min: '下限', max: '上限', asset: '设备', slots: '时隙', capacity: '容量', load: '负荷', state: '状态',
  item: '事项', applicability: '适用性', from: '生效日', until: '截止日', ref: '原件编号' }
const impactFilters = { domain: 'all', gap: 'all', disposition: 'all', step: 'all', kind: 'all', page: 0 }
const impactSelection = {}
function clearImpact(id = 'IMP1') {
  Object.assign(impactSelection, { id, local: null, pending: null, error: '', ...impactFilters })
}
clearImpact()

// Validate the display contract and internal links only. Reproducing decisions
// and digest checks requires access to the original project snapshots.
function isImpactReport(v) {
  const { id, text, hash, positive, optional, list, choice, shape, flags } = projectValidators()
  const { status, domains, check } = pilotValidators()
  const count = n => n === 0 || positive(n)
  const totals = labels => shape(Object.fromEntries(Object.keys(labels).map(k => [k, count])))
  const side = shape({ version: positive, hash, requestId: id, site: id, line: id, status, domains,
    lab: shape({ version: positive, hash }), dossier: shape({ id, version: positive, hash }), digest: hash })
  const changes = list(shape({ kind: choice(impactKinds), ref: text, fields: list(text, 128) }), 8192)
  const delta = shape({ id: text, domain: choice(pilotDomains), step: optional(id),
    before: optional(check), after: optional(check), gap: choice(impactGaps), disposition: choice(impactEvidence) })
  const steps = list(id, 64)
  if (!shape({ contract: s => s === 'tsi.pilot-impact/1', policy: s => s === 'synthetic-pilot-impact/1',
    ...flags, comparable: s => typeof s === 'boolean', before: side, after: side, changes,
    directSteps: steps, downstreamSteps: steps, affectedSteps: steps, checks: list(delta, 16384),
    gaps: totals(impactGaps), evidence: totals(impactEvidence), digest: hash })(v)) return false
  const agrees = (summary, key) => Object.entries(summary).every(([label, n]) =>
    v.checks.filter(c => c[key] === label).length === n)
  const affected = new Set([...v.directSteps, ...v.downstreamSteps])
  const distinct = ids => new Set(ids).size === ids.length
  return v.before.version < v.after.version && v.checks.length > 0 && distinct(v.checks.map(c => c.id)) &&
    distinct(v.affectedSteps) && affected.size === v.affectedSteps.length && v.affectedSteps.every(s => affected.has(s)) &&
    v.checks.every(c => (c.before || c.after) && (v.comparable || !c.before || !c.after) &&
      c.step === (c.after ?? c.before).step && [c.before, c.after].every(f => !f || f.domain === c.domain)) &&
    agrees(v.gaps, 'gap') && agrees(v.evidence, 'disposition')
}

function loadImpact(file) {
  return loadReviewFile(file, 'impact', impactSelection, isImpactReport, clearImpact, '影响分析')
}

function impactAction(action) {
  const [op, key] = action.split(':')
  if (projectSelection.linked && ['open','reset','case'].includes(op)) return
  const s = impactSelection
  const r = s.local ?? impacts[s.id]
  if (op === 'open') return byId('impact-file').click()
  if (op === 'export') {
    const name = 'TSI-impact-' + r.projectId + '-V' + r.before.version + '-V' + r.after.version + '.json'
    return saveRevisionFile(name, JSON.stringify(r), 'application/json')
  }
  const choices = { gap: impactGaps, disposition: impactEvidence, kind: impactKinds, domain: pilotDomains }
  if (op === 'reset') clearImpact()
  else if (op === 'case' && Object.hasOwn(impacts, key)) clearImpact(key)
  else if (op === 'clear') Object.assign(s, impactFilters)
  else if (op === 'step' && r.affectedSteps.includes(key)) s.step = s.step === key ? 'all' : key
  else if (op === 'page' && /^\d{1,4}$/.test(key)) s.page = Number(key)
  else if (Object.hasOwn(choices, op) && (key === 'all' || Object.hasOwn(choices[op], key))) {
    s[op] = op !== 'kind' && s[op] === key ? 'all' : key
  } else return
  if (!['kind', 'page'].includes(op)) s.page = 0
  render()
  if (op === 'page') return byId('impact-list')?.focus?.()
  const current = ['case', 'kind', 'reset'].includes(op) ?
    byId(op === 'reset' ? 'impact-case' : 'impact-' + op) : document.querySelector('button[data-act="impact/' + action + '"]')
  current?.focus?.({ preventScroll: true })
}

function impactPath(r) {
  const side = (label, v) => `<div class="im-side">
    <small>${label} · V${v.version}　${esc(v.requestId)}</small>
    <div class="row"><b>${esc(v.site)} / ${esc(v.line)}</b>${badge(v.status)}</div>
    <small>小试 V${v.lab.version}　档案 ${esc(v.dossier.id)} v${v.dossier.version}</small></div>`
  const stamps = v => `<div><h3>项目 V${v.version}</h3>${kv('项目快照', v.hash)}${kv('小试快照', v.lab.hash)}
    ${kv('工程档案', v.dossier.hash)}${kv('联审报告', v.digest)}</div>`
  const steps = (label, ids) => `<div class="row"><small>${label}</small>${ids.map(id =>
    `<button data-act="impact/step:${esc(id)}" aria-pressed="${impactSelection.step === id}">${esc(id)}</button>`).join('') || '—'}</div>`
  const store = impactSelection.local ? 'STORE' : '../impact-demo/store'
  const pair = esc(r.projectId) + ' ' + r.before.version + ' ' + r.after.version
  return `<section class="panel">
    <div class="im-path">${side('变更前', r.before)}${icon('arrow', 21)}${side('变更后', r.after)}
      <div class="im-steps">${steps('直接影响', r.directSteps)}${steps('下游影响', r.downstreamSteps)}</div>
    </div>
    <details class="pj-audit"><summary>版本摘要与完整交接包</summary>
      <p>${impactSelection.local ? '用原项目库路径替换 STORE。' : '用新目录创建一次公开项目库。'}请使用未占用的输出文件名。</p>
      ${impactSelection.local ? '' : '<code>npm run project -- impact-demo ../impact-demo</code>'}
      <code>npm run project -- bundle ${store} ${pair} OUT.json</code>
      <div class="im-pair">${stamps(r.before)}${stamps(r.after)}</div>${kv('影响报告', r.digest)}
    </details></section>`
}

function impactDomains(r) {
  const tiles = Object.entries(pilotDomains).map(([key, label]) => {
    const before = r.before.domains[key], after = r.after.domains[key]
    return `<button class="panel" data-act="impact/domain:${key}" aria-pressed="${impactSelection.domain === key}">
      <b>${label}</b><span class="row"><span class="${tone(before)}">${labels[before]}</span>
      ${icon('arrow', 14)}<strong class="${tone(after)}">${labels[after]}</strong></span></button>`
  })
  return `<section class="im-domains" aria-label="按联审领域筛选">${tiles.join('')}</section>`
}

function impactSelect(key, label, names, counts) {
  const options = Object.entries(names).map(([id, text]) =>
    `<option value="${id}" ${impactSelection[key] === id ? 'selected' : ''}>${esc(text)} · ${counts[id]}</option>`)
  return `<select id="impact-${key}" aria-label="${label}"><option value="all">${label} · 全部</option>${options.join('')}</select>`
}

function impactChanges(r) {
  const kind = impactSelection.kind
  const counts = {}, options = {}
  for (const c of r.changes) {
    counts[c.kind] = (counts[c.kind] ?? 0) + 1
    options[c.kind] = impactKinds[c.kind]
  }
  const filter = impactSelect('kind', '来源', options, counts)
  // Keep changed facts visible above automatically rebound scope hashes.
  const rebound = c => c.fields.every(k => k === 'scope' || k === 'scopeKey')
  const rows = r.changes.filter(c => kind === 'all' || c.kind === kind).sort((a, b) => rebound(a) - rebound(b))
  const items = rows.map(c => {
    const fields = c.fields.map(k => sheetIndex[c.kind]?.columns.find(col => col.key === k)?.title ??
      (Object.hasOwn(impactFields, k) ? impactFields[k] : k))
    return `<article><div class="row"><b>${esc(impactKinds[c.kind])}</b><small>${esc(c.ref)}</small></div>
      <p>${esc(fields.join('、'))}</p></article>`
  })
  return `<section class="panel im-changes">${cap('变更明细 · ' + r.changes.length, filter)}
    <div>${items.join('') || hint('没有字段变化。')}</div></section>`
}

function impactCounters(key, title, names, counts) {
  return `<div class="row im-counter"><small>${title}</small>${Object.entries(names).map(([k, name]) =>
    `<button data-act="impact/${key}:${k}" aria-pressed="${impactSelection[key] === k}">
      ${name}<b>${counts[k]}</b></button>`).join('')}</div>`
}

function impactCheck(c, first) {
  const f = c.after ?? c.before
  const finding = (label, item) => item ? `<div><small>${label}</small>${badge(item.status)}
    <p><b>${pilotReason(item)}</b></p>
    <p>${esc(item.owner)} · ${esc(item.action)}</p>
    <small>原件　${esc(item.refs.join('、') || '无引用')}</small>
    <small>${esc(item.id)} · ${esc(item.reason)}</small></div>` :
    `<div><small>${label}</small><p>此版本无对应检查</p></div>`
  const tone = c.gap === 'opened' || c.disposition === 'invalidated' ? 'bad' :
    c.gap === 'resolved' ? 'good' : c.gap === 'clear' ? '' : 'pending'
  return `<details class="im-check" ${first ? 'open' : ''}>
    <summary><span><small>${pilotDomains[c.domain]} · ${pilotSubject(f)}</small><b>${pilotReason(f)}</b></span>
      <span class="${tone}">${impactGaps[c.gap]}</span>
      <span>${impactEvidence[c.disposition]}</span>${icon('down', 15)}</summary>
    <div class="im-pair">${finding('变更前', c.before)}${finding('变更后', c.after)}</div>
    <small class="im-id">对照编号　${esc(c.id)}</small>
  </details>`
}

function impactChecks(r) {
  const s = impactSelection
  const priority = { opened: 0, persistent: 1, removed: 2, resolved: 3, clear: 4 }
  const rows = r.checks.filter(c => (s.domain === 'all' || c.domain === s.domain) &&
    (s.gap === 'all' || c.gap === s.gap) && (s.disposition === 'all' || c.disposition === s.disposition) &&
    (s.step === 'all' || c.before?.step === s.step || c.after?.step === s.step))
    .sort((a, b) => priority[a.gap] - priority[b.gap])
  const size = 20
  const pages = Math.ceil(rows.length / size)
  const page = Math.max(0, Math.min(s.page, pages - 1))
  const pager = pages <= 1 ? '' : `<div class="row im-pager">
    <button class="link" data-act="impact/page:${page - 1}" ${page ? '' : 'disabled'}>上一页</button>
    <small>${page + 1} / ${pages}</small>
    <button class="link" data-act="impact/page:${page + 1}" ${page + 1 < pages ? '' : 'disabled'}>下一页</button></div>`
  const list = rows.slice(page * size, (page + 1) * size).map((c, i) => impactCheck(c, i === 0))
  return `<section class="panel im-checks">
    ${cap('逐项追溯 · ' + rows.length + ' / ' + r.checks.length,
      '<button class="link" data-act="impact/clear">清除筛选</button>')}
    <div class="im-filter">
      ${impactCounters('gap', '缺口', impactGaps, r.gaps)}
      ${impactCounters('disposition', '依据', impactEvidence, r.evidence)}
      <small>计数为两版对照总数，点选可组合筛选。${s.domain === 'all' ? '' : pilotDomains[s.domain]} ${s.step === 'all' ? '' : '工序 ' + esc(s.step)}</small>
    </div>
    <div id="impact-list" tabindex="-1">${list.join('') || hint('没有符合当前筛选的检查项。')}</div>${pager}
  </section>`
}

function impactPanel() {
  const { id, local, error } = impactSelection
  const r = local ?? impacts[id]
  const options = Object.keys(impacts).map(k => `<option ${id === k ? 'selected' : ''} value="${k}">${k} · ${impactNames[k]}</option>`)
  return `<div class="scope"><div>
      <div class="row"><button class="link" data-act="page/pilot">中试工程联审</button>${icon('next', 14)}
        <h1>变更影响分析</h1></div>
      <p class="hint">项目 ${esc(r.projectId)}　V${r.before.version} → V${r.after.version}　${r.affectedSteps.length} 道工序受影响</p>
    </div>
    ${projectSelection.linked ? '' : `<div class="pj-upload"><div class="row">
      ${local ? '<button class="link" data-act="impact/reset">清除并返回示例</button>'
        : `<select id="impact-case" aria-label="公开变更示例">${options.join('')}</select>`}
      <button class="search" data-act="impact/open">${icon('project', 15)}打开影响报告</button>
      <input hidden id="impact-file" type="file" accept=".json,application/json"></div>
      <small>${local ? '本地文件' : '公开示例'} · CLI 影响分析 JSON 仅读取，不上传，离页清除</small></div>`}</div>
    ${error ? `<p role="alert" class="bad">${error}</p>` : ''}
    ${local && !projectSelection.linked ? '<p class="pj-warning">本地文件 · 未验证摘要、证据和结论，请用 CLI 从原项目快照重新生成。</p>' : ''}
    ${r.comparable ? '' : '<p class="pj-warning">两版范围不再可比，分别列出各版检查。旧版缺口不会自动算作已解除。</p>'}
    ${impactPath(r)}${impactDomains(r)}
    <div class="im-grid">${impactChanges(r)}${impactChecks(r)}</div>`
}
