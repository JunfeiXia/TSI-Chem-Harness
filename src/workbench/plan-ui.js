// SPDX-License-Identifier: Apache-2.0
// Render snapshots made by the same planner as the DSH tool. Neither a change
// in procurement assumptions nor a citation proves a process is feasible.
function currentPlan() { return plans[state.id][state.supply] }
function supplySwitch() {
  return `<span class="simulation">结构假设</span>${segment('supply',
    { expand: '展开上游', 'buy-acid': '假设外购酸' }, state.supply)}`
}
function findMol(id) {
  const m = currentPlan().molecules.find(m => m.id === id)
  return { ...m, svg: diagrams[id] }
}
function showIdentity(id) {
  const m = findMol(id)
  const common = currentPlan().shared.find(s => s.id === id)
  show(m.name, molecule(m, m.name) + (common ? hint('在路线 ' + common.routes.join('、') +
    ' 中共出现 ' + common.uses + ' 次。相同结构仍需独立核对规格、来源和批次。') : ''))
}
function ordButton() {
  const { loaded, rows } = currentPlan().ord
  return `<button class="link" data-act="ord">${icon('stack', 15)}ORD ${loaded ? rows + ' 条' : '未加载'} ${icon('next', 13)}</button>`
}
function external(url, title) {
  return `<a href="${esc(url)}" target="_blank" rel="noreferrer noopener">${esc(title)} ↗</a>`
}
function paperList(step) {
  const citations = step.citations.map(c => ({ ...currentPlan().references.find(f => f.id === c.id), match: c.match }))
  const exact = citations.filter(c => c.match === 'pair')
  const other = citations.filter(c => c.match === 'product')
  const article = c => `<article class="paper">
    <small>${esc(c.source)} · ${esc(c.year)}</small>
    ${c.observation === 'transformation' ? '' : `<div class="pending">${c.observation === 'overall' ? '只报告总转化，含中间过程' : '仅作为中间体出现'}</div>`}
    <h4>${external(c.url, c.title)}</h4>
    <p>${esc(c.summary)}</p><small>${esc(c.locator)}</small>
    </article>`
  return `<div class="evidence-label"><b>主底物与产物对应</b><span class="count">${exact.length} 篇</span></div>
    ${exact.map(article).join('') || hint('当前文献库未收录这一组底物到产物的直接报道。')}
    ${other.length ? `<details class="other"><summary>相同产物、不同底物 · ${other.length} 篇</summary>
      <p>仅供了解其他路径，不支持当前步骤。</p>${other.map(article).join('')}</details>` : ''}`
}
function ordStatus(step) {
  const { status, exact, productOnly, examples } = step.ord
  const message = {
    UNAVAILABLE: '未加载本机索引，未检索该步骤。', INCOMPLETE: '结构标识不完整，无法判定。',
    NO_MATCH: '该样本未收录此产物。其他来源仍需独立核查。',
    PRODUCT_ONLY: '仅产物相同，未找到完整反应物组合。',
    EXACT: '底物与产物相同的记录需再核对测量口径。'
  }[status]
  return `<div class="ordStatus"><div class="evidence-label"><b>公开反应记录</b>${ordButton()}</div>
    ${currentPlan().ord.loaded ? `<div class="stats"><span>结构对应 <b>${exact}</b></span><span>仅产物相同 <b>${productOnly}</b></span></div>` : ''}
    <p>${message}</p>${examples.map(e => `<button class="link" data-act="ord/${e.row}">#${e.row} · ${e.match === 'EXACT' ? '结构对应' : '仅产物'}</button>`).join('')}</div>`
}

// Merge equal siblings in the drawing only. The tree in the downloaded
// report retains every occurrence, while steps track each dependency once.
function planTree(path, selected) {
  const nodes = [], edges = []
  let leaves = 0
  function visit(tree, level, copies) {
    const groups = new Map()
    for (const input of tree.inputs) {
      const key = input.id + '/' + input.step
      if (!groups.has(key)) groups.set(key, { input, count: 0 })
      groups.get(key).count++
    }
    const children = [...groups.values()].map(g => visit(g.input, level + 1, g.count))
    const y = children.length ? (children[0].y + children.at(-1).y) / 2 : leaves++ * 162 + 90
    const node = { tree, y, x: (path.depth - level) * 196 + 98, copies }
    nodes.push(node)
    for (const child of children) edges.push([child, node])
    return node
  }
  visit(path.tree, 0, 1)
  const width = 196 * (path.depth + 1)
  const height = 162 * leaves + 18
  const pct = x => (x / width * 100) + '%'
  const paths = edges.map(([child, parent]) => {
    const x = child.x + 75, u = parent.x - 80, half = (x + u) / 2
    const color = parent.tree.step === selected.id ? '#008575' : '#88a2ac'
    return `<path d="M${x} ${child.y} C${half + 14} ${child.y} ${half - 14} ${parent.y} ${u} ${parent.y}" stroke="${color}" vector-effect="non-scaling-stroke"/>
      <path d="M${u - 5} ${parent.y - 4}l6 4-6 4" stroke="${color}"/>`
  }).join('')
  const cards = nodes.map(({ tree, y, x, copies }) => {
    const m = findMol(tree.id)
    const step = path.steps.find(s => s.id === tree.step)
    const material = tree.boundary === 'buy-acid' ? '假设外购' : '起始结构'
    const label = step ? step.id + ' · ' + step.name : material
    const action = step ? 'step/' + step.id : 'identity/' + m.id
    return `<button data-act="${action}" style="--x:${pct(x)};--y:${100 * y / height}%;--w:${pct(150)}"
      class="tree-node ${step ? 'built' : ''}" aria-pressed="${step === selected}">
      <small>${label}</small>${image(m)}<strong>${m.name}${copies > 1 ? ' × ' + copies : ''}</strong></button>`
  }).join('')
  return `<div class="scroll dots tree-scroll"><div class="branch" style="--wide:${height}px;--tall:${(path.depth + 1) * 136}px;--compact:${14200 / height}%">
    <svg class="horizontal" width="100%" height="100%" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" fill="none" stroke-width="1.7">${paths}</svg>
    <svg class="vertical" width="100%" height="100%" viewBox="0 0 ${height} ${width}" preserveAspectRatio="none" fill="none" stroke-width="1.7"><g transform="matrix(0 1 1 0 0 0)">${paths}</g></svg>
    ${cards}</div></div>`
}
function planning() {
  const plan = currentPlan()
  const path = plan.routes.find(p => p.id === route.id)
  const selected = path.steps.find(s => s.id === state.step) || path.steps.at(-1)
  const acid = plan.shared.find(s => s.id === plan.acid)
  const acidName = findMol(plan.acid).name
  const shared = plan.shared.map(s => `<button class="shared" data-act="identity/${s.id}">
    <strong>${findMol(s.id).name}</strong><small>${s.kind === 'intermediate' ? '中间体' : '原料'} · ${s.routes.join(' / ')} · ${s.uses} 次</small></button>`).join('')
  const choose = plan.routes.map(r => `<button data-act="route/${r.id}" aria-pressed="${r.id === path.id}">
    <b class="marker">${r.id}</b><strong>${r.name}</strong><span>${r.steps.length} 步</span>
    <small>文献对应 ${r.coverage.paperPairs} / ${r.steps.length} 步</small></button>`).join('')
  const steps = path.steps.map(s => `<button data-act="step/${s.id}" aria-pressed="${s === selected}">
    <b>${s.id}</b> ${s.name}</button>`).join(icon('arrow', 15))
  const identity = id => `<button class="link" data-act="identity/${id}">${findMol(id).name}</button>`
  return `<div class="choose-route">${choose}</div>
    <div class="grid plan-grid"><div class="plan-column">
    <section class="panel"><div class="cap"><div class="row"><h2>多步路线树</h2><span class="tag">路线 ${route.id}</span></div>
      <button class="link" data-act="page/engineering">联动评审 ${icon('arrow', 15)}</button></div>
    ${planTree(path, selected)}
    <div class="sequence"><small>合成顺序</small>${steps}</div></section>
    <section class="panel shared-box"><h2>跨路线共用结构</h2>
      <p>${acidName}在 ${acid.routes.length} 条路线中共出现 ${acid.uses} 次。${state.supply === 'expand'
        ? '同一路线内相同的上游步骤只列一次。' : '已在酸处停止展开，尚未核对供应来源。'}次数表示结构引用，不代表用量或库存。</p>
      <div class="chips">${shared}</div></section>
    </div>
    <aside class="panel step-review">${cap('步骤证据', '<span class="tag">' + selected.id + ' · ' + selected.name + '</span>')}
      <div class="body"><div class="equation">${selected.inputs.map(identity).join(' + ')}${icon('arrow', 17)}${identity(selected.product)}</div>
      ${paperList(selected)}${ordStatus(selected)}
      <p class="limit">文献和反应记录只核对结构对应关系。整条路线未经实验、设备或放大验证。</p></div>
    </aside></div>
    <div class="legacy-context"><span>来源、交接、设备和合规请进入联动评审逐项核对。</span>
      <button class="link" data-act="page/routes">对照独立中试演练 ${icon('arrow', 15)}</button></div>`
}

let latestOrd
function showOrd(initial) {
  const { loaded, source, rows } = currentPlan().ord
  if (!loaded) {
    show('ORD 公开反应记录', `<p>当前未加载经过校验的本地索引，所有步骤的 ORD 结果均为「未加载」。</p>
    ${hint('离线 HTML 不含第三方数据。在源码仓库中按 docs/planning.md 生成并配置本机索引，重启服务后即可查询。')}`)
    return
  }
  show('ORD 公开反应记录 · ' + rows + ' 条', `<p class="disclaimer">独立浏览公开样本，不会把检索结果附到当前路线。</p>
    <form id="ordSearch" class="filters"><input id="ordQuery" type="search" maxlength="512" aria-label="检索公开记录"
      autocomplete="off" placeholder="原始行号、反应 ID、InChIKey 或规范 SMILES 片段" value="${esc(initial ?? '')}">
      <button class="primary" type="submit">${icon('search', 15)}检索</button></form>
    <div class="ord-filters"><button data-act="ordFilter/all">全部</button>
      <button data-act="ordFilter/yield_zero">零收率记录</button>
      <button data-act="ordFilter/percentage_out_of_range">百分数越界</button></div>
    <div id="ordResults" aria-live="polite"></div>
    <div class="credit"><p>${esc(source.credit)} · ${external(source.terms, source.license)}</p>
    <p>已在本机规范化分子结构，保留行号、测量和质量标记。${external(source.file, '原始文件')} · ${external(source.projectPaper, 'ORD 论文')} · ${external(source.databaseDoi, '数据引用')}</p>
    <p>${esc(source.relatedStudy)}</p></div>`, true)
  return fetchOrd(0)
}
function filterOrd(value) {
  byId('ordQuery').value = value === 'all' ? '' : value
  return fetchOrd(0)
}
function ordRow(row, expanded) {
  const code = mol => `<div class="structure-code"><code>${esc(mol.smiles)}</code><small>${esc(mol.inchiKey)}</small></div>`
  const values = row.measurements.map(m => esc(m.kind) + ' ' +
    (m.value == null ? '未记录' : esc(m.value) + esc(m.unit))).join(' / ') || '未记录'
  const outlier = row.issues.includes('percentage_out_of_range')
  return `<details class="ord-record" ${expanded ? 'open' : ''}>
    <summary><span class="row-index">#${row.row}</span><code>${esc(row.product.inchiKey)}</code>
    <strong class="${outlier ? 'bad' : ''}">${values}</strong></summary>
    <section>${kv('反应 ID', row.reactionId)}
      <h4>原始反应物 · ${row.reactants.length}</h4>${row.reactants.map(code).join('')}
      <h4>目标产物</h4>${code(row.product)}
      <p>以本条记录为查询，在样本内有 ${row.exact} 条结构对应记录（含本条），另有 ${row.productOnly} 条仅产物相同。</p>
      <p class="pending">${outlier ? '百分数越界，保留原值。' : ''}收率方法与分离口径未明确，不能直接用于路线排序。</p>
      <code>${esc(row.issues.join(' · '))}</code></section>
    </details>`
}
async function fetchOrd(offset) {
  const current = latestOrd = Symbol()
  const result = byId('ordResults')
  const query = byId('ordQuery').value.trim()
  result.textContent = '正在查询本地索引…'
  try {
    const response = await fetch('/api/precedents', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-TSI-Token': token },
      body: JSON.stringify([query, offset])
    })
    const data = await response.json()
    if (latestOrd !== current) return
    if (!response.ok) {
      result.textContent = response.status === 403 ? '本机服务已刷新，请重新打开页面。' : '无法查询，请核对输入和本机索引。'
      return
    }
    const { rows, total } = data
    const end = offset + rows.length
    result.innerHTML = rows.length ? `<div class="pager"><span>${offset + 1}–${end} / ${total} 条</span>
      <div class="row"><button class="link" data-act="ordPage/${offset - 6}" ${offset === 0 ? 'disabled' : ''}>上一页</button>
      <button class="link" data-act="ordPage/${end}" ${end >= total ? 'disabled' : ''}>下一页</button></div></div>
      ${rows.map(r => ordRow(r, total === 1)).join('')}` : hint('在该样本中没有找到相关记录。')
  } catch {
    if (latestOrd === current) result.textContent = '本机服务不可用。'
  }
}
