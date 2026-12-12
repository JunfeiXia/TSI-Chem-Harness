// SPDX-License-Identifier: Apache-2.0
const changeLabels = { baseline: '基准档案', supplier: '换供应商', spec: '改规格', requalified: '供应商补证' }
const checksByDomain = { supply: '供应来源', handoff: '工艺交接', equipment: '设备适配',
  compliance: '合规评审', lineage: '追溯与回收' }
const engineeringReasons = { ...reasons, verified: '供应商与批次证明匹配', contained: '两项区间均符合接收规格',
  ordered_path_verified: '设备顺序与产线一致', shared_covered: '共享能力覆盖', volume_covered: '需求区间已覆盖',
  inspection_covers_window: '检验覆盖排期', evidence_covers_scope: '档案覆盖当前范围',
  documented_exclusion: '有范围内的排除依据', bound: '输入、产物与设备已关联', source_changed: '来源与原档案不符',
  missing_lab_basis: '缺少本批次的小试依据', spec_changed: '质证规格与当前要求不符',
  pilot_snapshot_changed: '原中试投影未覆盖新申请或新规格', disjoint: '区间与接收规格无交集' }

function currentEngineering() {
  const { id, site, supply, change } = state
  const view = engineering.views[[id, site, supply, change].join('/')]
  const routes = view.routes.map(r => {
    const result = { ...r }
    for (const key of ['findings', 'gaps', 'records', 'links', 'assets']) {
      result[key] = r[key].map(i => engineering.rows[i])
    }
    return result
  })
  return { ...view, routes }
}
function selectedEngineering() { return currentEngineering().routes.find(r => r.id === state.route) }
function engineeringScope() {
  return segment('supply', { expand: '自制酸', 'buy-acid': '外购酸' }, state.supply) +
    segment('site', sites, state.site)
}
function legacyContext() {
  const view = currentEngineering()
  const r = view.routes.find(x => x.id === state.route)
  return `<div class="legacy-context"><span>本页与导出采用独立的中试演练，未计入多步路线及采购变更。</span>
    <button class="link" data-act="page/engineering">路线 ${r.id} 联动评审 · ${labels[r.status]} ${icon('arrow', 14)}</button></div>`
}

function engineeringPanel() {
  const view = currentEngineering()
  const r = view.routes.find(x => x.id === state.route)
  const { source, scope } = r
  const selected = r.steps.find(s => s.id === state.step) ?? r.steps.find(s => s.local !== 'REVIEWABLE') ?? r.steps.at(-1)
  const choose = view.routes.map(x => `<button data-act="route/${x.id}" aria-pressed="${x === r}">
    <b class="marker">${x.id}</b><strong>${esc(x.name)}</strong><span>${x.steps.length} 步</span>
    <small class="${tone(x.status)}">${labels[x.status]}${x.gaps.length ? ' · ' + x.gaps.length + ' 项' : ''}</small></button>`).join('')
  const flow = r.steps.map(s => `<button class="flow-step" data-act="step/${s.id}" aria-pressed="${s === selected}">
    <span><b>${s.id}</b> ${esc(s.name)}</span>${image(findMol(s.product))}
    <strong>${esc(findMol(s.product).name)}</strong>
    <small class="${tone(s.chain)}">${s.upstream.length ? '受 ' + s.upstream.join('、') + ' 影响' : s.local === 'REVIEWABLE' ? '本步已覆盖' : '本步' + labels[s.local]}</small>
  </button>`).join(icon('arrow', 22))
  const progress = Object.entries(checksByDomain).map(([domain, name]) => {
    const total = r.findings.filter(f => f.domain === domain).length
    const open = r.gaps.filter(f => f.domain === domain).length
    return `<button class="domain-check" data-act="audit/${domain}"><strong>${name}</strong>
      <small>${total - open} / ${total}</small>${badge(r.domains[domain] === 'REVIEWABLE' ? 'PASS' : r.domains[domain])}${icon('next', 15)}</button>`
  }).join('')
  const priority = r.gaps.find(f => f.status === 'BLOCK') || r.gaps[0]
  const prompt = priority ? `<div class="follow-up"><small>优先复核 · ${esc(priority.owner)}</small>
    <p>${esc(priority.action)}</p><button class="link" data-act="audit/gaps">查看 ${r.gaps.length} 项缺口 ${icon('arrow', 14)}</button></div>` :
    hint('虚构资料齐备，可提交人工评审。结构、工艺及设备均未实证验证。')
  return `<div class="choose-route">${choose}</div>
    <div class="engineering-grid">
      <div class="review-flow panel">
        <div class="cap"><h2>变更影响</h2>${segment('change', changeLabels, state.change)}</div>
        <div class="source-strip"><span>受控来料 &nbsp;<b>${esc(source.name)}</b></span>
          <span>供应商 <b>${esc(source.supplier)}</b></span><span>规格 <b>${esc(source.spec)}</b></span>
          <span>产线 <b>${esc(scope.configuration)}</b></span>
          <button class="link" data-act="impact">范围对照 ${icon('next', 14)}</button></div>
        <div class="step-flow">${flow}</div>
        ${stepBindings(r, selected)}
        <button data-act="audit/global" class="line-check"><span>整线、共享资源及合规</span>
          <span class="row">${badge(r.global === 'REVIEWABLE' ? 'PASS' : r.global)}${icon('next', 15)}</span></button>
      </div>
      <section class="panel assessment">
        <div class="cap"><h2>路线 ${r.id} · 联动评审</h2>${badge(r.status)}</div>
        <div class="progress-list">
          <div class="section-label">已覆盖 / 全部检查项</div>${progress}
          ${prompt}
          <button class="link" data-act="audit/all">${icon('list')} 全部 ${r.findings.length} 项及原件</button>
        </div>
      </section>
    </div>
    <div class="legacy-context"><span>当前可提审路线 &nbsp;<strong>${view.eligible.join('、') || '无'}</strong>　·　仅用于虚构交接演练</span>
      <button class="link" data-act="page/plan">${icon('plan', 15)} 返回多步规划</button></div>`
}

function stepBindings(r, s) {
  const assets = r.assets.find(a => a.step === s.id)
  const inputs = r.links.filter(l => l.to === s.id).map(l => {
    const lab = r.findings.find(f => f.id === 'handoff.lab.' + l.id)
    const pilot = r.findings.find(f => f.id === 'handoff.pilot.' + l.id)
    return `<button class="handoff-line" data-act="evidence/${l.id}">
      <span>${l.position} · ${esc(l.name)} <small>${l.from ?? '外部批次'}</small></span>
      <span class="${tone(lab.status)}">小试${labels[lab.status]}</span>
      <span class="${tone(pilot.status)}">中试${labels[pilot.status]}</span>${icon('next', 15)}</button>`
  }).join('')
  return `<div class="step-bindings"><div class="row"><h2>${s.id} · 工艺交接</h2>
    <button class="link" data-act="audit/${s.id}">本步检查 ${icon('arrow', 14)}</button></div>
    <div class="asset-name">${icon('schedule', 15)} <code>${esc(assets.asset)}</code>
      <small>本步${s.local === 'REVIEWABLE' ? '已覆盖' : labels[s.local]} · 含上游${s.chain === 'REVIEWABLE' ? '已覆盖' : labels[s.chain]}</small></div>
    ${inputs}</div>`
}

function checkTitle(f, r) {
  const [, type, ...key] = f.id.split('.')
  const link = r.links.find(l => l.id === key.join('.'))
  const title = { lab: '小试实测', pilot: '中试投影', line: '整线顺序', shared: '共享资源', fit: '技术适配',
    inspection: '检验覆盖', operator: '主体与活动', installation: '装置', risk: '风险材料', discharge: '排口',
    offsiteWaste: '外送废物', binding: '输入与设备映射', review: '独立回收复核' }[type]
  return [f.step ?? '全线', title ?? '供应资质', link ? link.position + ' · ' + link.name :
    f.domain === 'supply' ? r.links.find(l => l.id === f.id.slice(7))?.name : null].filter(Boolean).join(' / ')
}
function originals(r, refs) {
  return [...new Set(refs)].map(ref => {
    const row = r.records.find(x => x.ref === ref)
    return `<details class="raw-evidence"><summary>${esc(ref)}</summary><pre>${esc(JSON.stringify(row, null, 2))}</pre></details>`
  }).join('')
}
function engineeringAudit(value) {
  const r = selectedEngineering()
  const rows = value === 'all' ? r.findings : value === 'gaps' ? r.gaps :
    r.findings.filter(f => value === 'global' ? f.step === null : f.domain === value || f.step === value)
  const priority = { BLOCK: 0, UNKNOWN: 1, CONDITIONAL: 2, PASS: 3 }
  const body = rows.toSorted((a, b) => priority[a.status] - priority[b.status]).map(f =>
    `<section class="audit-record"><div class="row"><strong>${esc(checkTitle(f, r))}</strong>${badge(f.status)}</div>
      <p>${esc(engineeringReasons[f.reason] ?? f.reason)}</p>
      <p>${esc(f.owner)} · ${esc(f.action)}</p>${originals(r, f.refs)}</section>`).join('')
  show('路线 ' + r.id + ' · ' + (checksByDomain[value] ?? ({ all: '全部检查', gaps: '待处理事项', global: '全线检查' }[value] ?? value)),
    hint('共 ' + rows.length + ' 项。展开编号查看当前情景所引用的虚构原件。') + body)
}
function engineeringEvidence(value) {
  const r = selectedEngineering()
  const l = r.links.find(link => link.id === value)
  const get = kind => r.records.find(x => x.kind === kind && l.refs.includes(x.ref))
  const spec = get('acceptance')
  const intervals = item => item.mass.bounds.join('–') + ' mg ／ ' + item.area.bounds.join('–') + '%'
  show(l.id + ' · ' + l.name, kv('来源', l.from ?? get('allocation').supplier) +
    kv('小试批号', l.labLot) + kv('中试批号', l.lot) + kv('质控方法', l.method) +
    hint('以下为档案中的虚构样品质控区间。先列组分质量，再列色谱面积。旧档案可能不覆盖当前批次。') +
    kv('档案来源', get('lab').supplier ?? '内部批次') + kv('档案小试批号', get('lab').labLot) +
    kv('档案小试实测', intervals(get('lab').output)) + kv('档案中试批号', get('projection').projected.mass.batch) +
    kv('档案中试投影', intervals(get('projection').projected)) +
    kv('接收规格 ' + l.spec, spec.mass.join('–') + ' mg ／ ' + spec.area.join('–') + '%') +
    r.findings.filter(f => f.id.endsWith('.' + l.id) && f.domain === 'handoff').map(f =>
      kv(f.id.includes('.lab.') ? '小试复核' : '中试复核', engineeringReasons[f.reason] ?? f.reason)).join('') +
    originals(r, l.refs))
}
function engineeringImpact() {
  const r = selectedEngineering()
  const { previousSource: before, pairs, removed, changed } = r.impact
  const source = s => [s.name, s.supplier, s.spec].join(' · ')
  const scope = r.scope
  const reference = state.change === 'requalified' ? '同一来源边界与产线下，供应商尚未补证的方案' : '原线自制酸的基准方案'
  const dimensions = { site: '场地', process: '路线', inventory: '物料范围', configuration: '配置', path: '路径',
    outlet: '排口', schedule: '排程', envelope: '工艺窗口' }
  show('路线 ' + r.id + ' · 范围对照', hint('变化参照为' + reference + '。') +
    kv('参照来料', source(before)) + kv('当前来料', source(r.source)) + kv('当前批次', r.source.lot) +
    kv('步骤对应', pairs.map(p => (p.previous ?? '新增') + ' → ' + p.step).join('，')) +
    kv('移出步骤', removed.map(s => s.id + ' ' + s.name).join('、') || '无') +
    (changed.length ? changed.map(c => kv(checksByDomain[c.domain], labels[c.from] + ' → ' + labels[c.to])).join('') :
      hint('分项状态未改变，仍需按当前范围逐项核对。')) +
    hint('下方单独比较证据档案与本次申请。供应商补证采用该供应商的新档案。') +
    Object.entries(dimensions).map(([key, title]) =>
      kv(title, [...new Set([scope.historical[key], scope[key]])].join(' → '))).join('') +
    kv('报告摘要', r.digest))
}
