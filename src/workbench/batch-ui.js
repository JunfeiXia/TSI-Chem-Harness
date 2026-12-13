// SPDX-License-Identifier: Apache-2.0
const batchGroups = { supplier: '供应商', equipment: '设备', line: '产线', compound: '复合变更' }
const batchSlices = { all: '全部', dev: '开发组', holdout: '留出组' }
const batchStates = { REVIEWABLE: '可提审', NEEDS_REVIEW: '待复核', CONFLICT: '有冲突' }
const selection47 = { id: 'K055', split: 'all', batchGroup: '', batchStatus: '' }
const responses = new Map()
let waitingFor = ''
function batchBookmark(id) {
  Object.assign(selection47, { id: Object.hasOwn(batch.cases, id) ? id : 'K055',
    split: 'all', batchGroup: '', batchStatus: '' })
}
const selectedMetrics = () => batch.card.splits[selection47.split] ?? batch.card.total
const selectedRows = () => batch.card.rows.filter(r =>
  (selection47.split === 'all' || r.split === selection47.split) &&
  (!selection47.batchGroup || r.group === selection47.batchGroup) &&
  (!selection47.batchStatus || r.actual.status === selection47.batchStatus))
function batchFilter(key, value) {
  selection47[key] = value
  const visible = selectedRows()
  if (!visible.some(r => r.id === selection47.id)) selection47.id = visible[0]?.id ?? ''
  render()
}
function batchNumbers() {
  const m = selectedMetrics()
  const cards = [['逐项一致',m.exact], ['冲突漏报',m.missedConflicts], ['齐备误报',m.falseAlarm],
    ['错误沿用',m.wrongCarry], ['模拟分歧',m.scriptedDisputes]]
  return `<div class="batch-counts panel">${cards.map(([label, {count,total,rate}]) =>
    `<button data-act="batch/metrics"><small>${label} ${icon('info',13)}</small>
    <span><strong>${count}</strong> / ${total}</span><small>${rate === null ? '—' : (100*rate).toFixed(1)+'%'}</small></button>`).join('')}</div>`
}
function batchMetrics() {
  const m = selectedMetrics()
  const measure = x => x.count + ' / ' + x.total
  const codes = Object.keys(batchStates)
  const matrix = codes.map(key => `<tr><th>${batchStates[key]}</th>${codes.map(k =>
    '<td>' + m.matrix[key][k] + '</td>').join('')}</tr>`).join('')
  show(batchSlices[selection47.split] + ' · 评估口径',
    hint('行是参考标签，列是程序判断。顶部指标只随开发组或留出组切换，列表筛选不改变分母。') +
    `<table class="batch-matrix"><thead><tr><th>预期 / 实际</th>${Object.values(batchStates).map(s =>
      '<th>' + s + '</th>').join('')}</tr></thead><tbody>${matrix}</tbody></table>` +
    kv('状态、阻断、未决和重审任务均一致',measure(m.exact)) +
    kv('未识别冲突 / 冲突案例',measure(m.missedConflicts)) +
    kv('漏掉的阻断项 / 应阻断项',measure(m.missedBlocks)) +
    kv('错误提审 / 资料不足或冲突',measure(m.falseClear)) +
    kv('错误拦下 / 可提审案例',measure(m.falseAlarm)) +
    kv('错误沿用 / 应重审任务',measure(m.wrongCarry)) +
    kv('多余重审 / 可沿用任务',measure(m.extraReview)) +
    kv('脚本分歧 / 双卷齐备',measure(m.scriptedDisputes)) +
    kv('仅引用不同',m.citationOnly) + kv('未收齐模拟答卷',m.missingPairs) +
    hint('分歧来自固定脚本，用于核对分母和分流。没有真人标注。留出案例同属 E1，不能据此估计现场准确率。') +
    '<h3>首轮复核</h3>' + hint('首轮 71/72 一致。K013 的检测方法不一致按已有交接规则应判为接口冲突。修订了参考标签，程序判断未变。') +
    kv('首轮案例摘要',batch.initial.suiteDigest) + kv('修订后摘要',batch.card.suiteDigest) +
    kv('程序结果摘要',batch.card.predictionDigest))
}
function batchPanel() {
  const visible = selectedRows()
  const filter = (key, label, choices) => `<select id="${key}" aria-label="${label}"><option value="">${label}</option>${
    Object.entries(choices).map(([v,n]) => `<option value="${v}" ${selection47[key]===v?'selected':''}>${n}</option>`).join('')}</select>`
  const rows = visible.map(({id,title,group,actual}) =>
    `<button class="batch-row" data-act="batch/${id}" aria-pressed="${id===selection47.id}">
      <span><b>${id}</b><small>${batchGroups[group]}</small></span>
      <span>${esc(title)}</span>${badge(actual.status)}</button>`).join('')
  return `<section class="batch"><div class="scope"><div class="row"><h2>批量验证</h2>
    ${segment('batch',batchSlices,selection47.split)}</div>
    <div class="row"><button class="link" data-act="batch/metrics">指标与首轮差异 ${icon('next',14)}</button>
    ${token ? '<a class="primary" href="/desk" target="_blank" rel="noopener">打开协作台 ↗</a>' :
      '<button class="primary" data-act="batch/desk">下载离线协作台</button>'}</div></div>
    ${batchNumbers()}
    <div class="batch-columns"><section class="panel batch-cases"><div class="cap">
      <h2>虚构案例 · ${visible.length}</h2><div class="row">${filter('batchGroup','全部类型',batchGroups)}
      ${filter('batchStatus','全部状态',batchStates)}</div></div>
      <div class="batch-items">${rows || hint('此组合没有案例，请更改筛选条件。')}</div></section>
      <section class="panel batch-detail">${visible.length ? batchDetail() : hint('未选中案例。')}</section></div>
    <p class="hint">指标按分组计算。首轮 71/72 一致，修订 K013 参考标签后重新计分。分歧数据由脚本模拟，协作台单独统计实际收卷。</p></section>`
}
function batchDetail() {
  const id = selection47.id
  const row = batch.card.rows.find(r => r.id === id)
  const value = responses.get(id) ?? batch.cases[id].brief
  const source = value.source === 'model' ? 'DeepSeek · 已核对引用' :
    value.source === 'fallback' ? '模型未通过校验 · 本机回退' : '本机规则 · 未请求模型'
  const actions = value.actions.map((a,i) => `<button class="brief-row" data-act="batch/action:${i}">
    <b>${reviewNames[a.role]}</b><span>${esc(a.action)}</span>${icon('next',15)}</button>`).join('')
  const gaps = value.gaps.map((g,i) => `<button class="brief-row" data-act="batch/gap:${i}">
    ${badge(g.status)}<span>${esc(g.explanation)}<small>${esc(g.id)}</small></span>${icon('next',15)}</button>`).join('')
  return `<div class="cap"><div><small>${id} · ${batchGroups[row.group]} · ${batchSlices[row.split]}</small>
    <h2>${esc(row.title)}</h2></div>${badge(value.status)}</div>
    <div class="brief"><div class="brief-summary"><div class="row"><strong>评审辅助</strong><small>${source}</small></div>
      <p>${esc(value.summary)}</p><p>${esc(value.impact)}</p>
      <div class="row"><button class="link" data-act="batch/change">字段变化 ${icon('next',14)}</button>
      <button class="link" data-act="kb/case:${id}">证据排序 ${icon('next',14)}</button>
      <button class="link" data-act="batch/compare">核对预期 ${icon('next',14)}</button>
      <button class="link" data-act="batch/assist">${waitingFor===id?'查询中…':'DeepSeek 辅助'}</button></div></div>
    <h3>待核依据 · ${value.gaps.length}</h3>${gaps || hint('当前检查均已覆盖，仍需复审受影响的岗位任务。')}
    <h3>岗位建议 · ${value.actions.length}</h3>${actions}
    <div class="brief-bottom"><small>建议不改变判定、意见或审批状态。</small>
      <button class="link" data-act="batch/save">${icon('export',15)} 导出本例</button></div>
    </div>`
}
function explainAssist(id) {
  const intro = hint('模型只对公开虚构案例中的检查和证据作优先级选择。程序核验每项引用，拒绝漏项、未知原件与审批字段。')
  const text = liveAssist
    ? `<p>仅发送 ${id} 的公开变更摘要和引用编号，不发送原件、盲卷或岗位意见。一次请求可能计费，每次启动最多 4 次。</p>
      <button class="primary" data-act="batch/send:${id}" ${waitingFor?'disabled':''}>${waitingFor?'已有请求处理中':'发送本例摘要'}</button>`
    : `<p>本页默认离线。要对本例使用模型，请在已配置 DEEPSEEK_API_KEY 的终端运行</p>
      <pre>npm run assist -- ${id} --live</pre><p>要启用工作台逐次确认，可用以下命令启动本机服务。模型请求可能计费。</p>
      <pre>npm run workbench -- --assist</pre>`
  show('DeepSeek 评审辅助',intro+text)
}
async function requestAssist(id) {
  if (!token || !liveAssist || waitingFor || !Object.hasOwn(batch.cases,id)) return
  waitingFor = id
  dialog.close()
  render()
  try {
    const res = await fetch('/api/assist',{method:'POST',headers:{'Content-Type':'application/json','X-TSI-Token':token},
      body:JSON.stringify(id)})
    const data = await res.json()
    if (!res.ok || data.caseId !== id || data.basisDigest !== batch.cases[id].brief.basisDigest) {
      return toast(data.error === 'limit' ? '本次服务的请求额度已用完' : '未能取得本例辅助结果')
    }
    responses.set(id,data)
    toast(id + (data.source === 'model' ? ' 已核对模型引用' : ' 已回退到本机建议'))
  } catch { toast('请求未完成，保留原判定。') }
  finally {
    waitingFor = ''
    if (state.page === 'batch' && selection47.id === id) byId('main').querySelector('.batch-detail').innerHTML = batchDetail()
  }
}
function batchAction(key) {
  if (key === 'export') return saveRevisionFile('TSI-scorecard.json',JSON.stringify(batch.card,null,2),'application/json')
  if (key === 'desk') return saveRevisionFile('TSI-desk.html',batch.desk,'text/html')
  if (key === 'metrics') return batchMetrics()
  if (Object.hasOwn(batchSlices,key)) return batchFilter('split',key)
  if (Object.hasOwn(batch.cases,key)) {
    selection47.id = key
    const main = byId('main')
    for (const button of main.querySelectorAll('.batch-row')) button.setAttribute('aria-pressed',button.dataset.act==='batch/'+key)
    const detail = main.querySelector('.batch-detail')
    detail.innerHTML = batchDetail()
    if (window.innerWidth <= 960) detail.scrollIntoView({block:'start'})
    return
  }
  const id = selection47.id
  if (!Object.hasOwn(batch.cases,id)) return
  const sample = batch.cases[id]
  const data = responses.get(id) ?? sample.brief
  const [cmd,index] = key.split(':')
  if (cmd === 'save') return saveRevisionFile('TSI-brief-'+id+'.json',JSON.stringify(data,null,2),'application/json')
  if (cmd === 'assist') return explainAssist(id)
  if (cmd === 'send' && index === id && dialog.open) return requestAssist(id)
  if (cmd === 'change') return show(id+' · 变更前后',versionChanges(sample))
  if (cmd === 'compare') {
    const result = batch.card.rows.find(r=>r.id===id)
    const pair = (name,field) => kv(name+' · 预期',result.expected[field].join('、')||'无')+
      kv(name+' · 实际',result.actual[field].join('、')||'无')
    return show(id+' · '+(result.exact?'逐项一致':'存在偏差'),
      kv('状态 · 预期 / 实际',labels[result.expected.status]+' / '+labels[result.actual.status])+
      pair('阻断','blocks')+pair('未决','unresolved')+pair('重审','recheck')+
      kv('报告摘要',result.actual.digest)+kv('辅助依据',data.basisDigest))
  }
  if (!/^\d+$/.test(index)) return
  const item = cmd === 'gap' ? data.gaps[index] : cmd === 'action' ? data.actions[index] : null
  if (!item) return
  show(id+' · '+(item.id ?? reviewNames[item.role]),hint(esc(item.explanation ?? item.action))+
    (item.tasks ? kv('任务',item.tasks.join('、'))+kv('检查',item.checks.join('、')):'')+
    '<h3>本次原件</h3>'+originals(sample,item.refs))
}
