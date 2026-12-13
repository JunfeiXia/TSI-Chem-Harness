// SPDX-License-Identifier: Apache-2.0
const kbDomains = { process:'工艺', equipment:'设备', material:'原料', quality:'质量', compliance:'合规' }
const kbKinds = { same:'沿用', removed:'已移除', added:'新增', changed:'修改' }
const kb = { view:'rank', id:'K055', index:0, card:'', query:'', domain:'', response:null, pending:false,
  revision:'current', path:0 }
const kbCards = new Map(knowledge.cards.map(c => [c.id, c]))
const kbRanking = () => kb.response ?? knowledge.examples[kb.id].ranking
const kbRef = r => esc(sheetIndex[r.table]?.title ?? r.table) + ' · ' + esc(r.ref)
const kbList = items => items.length ? items.map(x => `<li>${esc(x)}</li>`).join('') : '<li>无</li>'

function knowledgeBookmark(id) {
  if (kbCards.has(id)) Object.assign(kb,{ view:'cards', card:id, query:'', domain:'' })
  else Object.assign(kb,{ view:'rank', id:Object.hasOwn(knowledge.examples,id) ? id : 'K055', index:0,
    response:null, revision:'current', path:0 })
}

function kbAssociation(id = kb.id) {
  const { paths } = knowledge.examples[id]
  const index = knowledge.linkIndex
  const links = paths.links.map(key => {
    const link = index[key]
    return { ...link, reason:index[link.reason], from:index[link.from], to:index[link.to], keys:index[link.keys] }
  })
  return { ...paths, links }
}

const kbKeys = { lot:'批号', step:'工序', asset:'设备', supplier:'供方', spec:'规格', site:'场地', line:'产线',
  scopeKey:'工序摘要', lineScopeKey:'整线摘要' }
const kbExclusions = { scope_changed:'身份或范围不符', outside_window:'与申请期间无交集',
  ambiguous_records:'多份原件无法唯一归属', withdrawn:'已撤回', unverified_record:'待核验或缺少核验人',
  rejection_precedence:'同范围存在优先采纳的否决记录' }
const kbTrail = link => [link.from.ref, ...link.via, link.to.ref]

function kbReference(ref, short = false) {
  const r = kbRanking().ranked.find(item => item.ref === ref)
  if (r === kbRanking().ranked[kb.index]) return `<b aria-current="true">${esc(ref)}</b>`
  return `<button data-act="kb/ref:${esc(ref)}" aria-label="查看${kbRef(r)}">${short ? esc(ref) : kbRef(r)}</button>`
}

function kbEndpoint(node) {
  return `<div class="kb-endpoint"><strong>${kbDomains[node.domain]} · ${esc(node.ref)}</strong>
    ${badge(node.status)}<code>${esc(node.check)}</code>
    ${node.cards.map(id => `<button class="link" data-act="kb/open:${esc(id)}" title="${esc(kbCards.get(id).title)}">${esc(id)}</button>`).join('')}
  </div>`
}

function kbPaths(ref) {
  const { links, excluded } = kbAssociation()
  const relevant = links.filter(link => kbTrail(link).includes(ref))
  const current = relevant.filter(x => x.revision === 'current').length
  const choices = relevant.filter(x => x.revision === kb.revision)
  const skip = excluded.filter(x => x.ref === ref && x.revision === kb.revision)
  const past = kb.revision === 'historical'
  const link = choices[kb.path]
  const heading = `<div class="kb-path-head"><h3>跨领域关联</h3>
    ${segment('kb',{'revision:current':'当前 ' + current,'revision:historical':'历史 ' + (relevant.length-current)},'revision:' + kb.revision)}
  </div>`
  const note = past ? '<small>仅列出涉及变更的上版路径，供追溯，不作本版依据。</small>' : ''
  const exclusions = skip.map(x => `<p class="kb-excluded">${past ? '历史' : '当前'}排除 · ${esc(kbExclusions[x.reason])} · <code>${esc(x.check)}</code></p>`).join('')
  if (!link) return heading + note + (exclusions || `<p><small>${past ? '没有变更前的关联路径' : '未找到可唯一关联的跨领域路径'}</small></p>`)
  return heading + note + exclusions + `<div class="kb-path" data-revision="${kb.revision}">
    ${choices.length > 1 ? `<select id="kb-route" aria-label="选择跨领域路径">${choices.map((item,i) =>
      `<option value="${i}" ${i === kb.path ? 'selected' : ''}>${i+1} / ${choices.length} · ${kbDomains[item.from.domain]} → ${kbDomains[item.to.domain]} · ${esc(kbTrail(item).join(' → '))}</option>`).join('')}</select>` : ''}
    <div class="kb-links">${kbTrail(link).map(key => kbReference(key,true)).join(' → ')}
      <small>${past ? '上版路径' : link.changed ? '涉及变更' : '沿用'}</small></div>
    <p>${esc(link.reason)}</p>
    <div class="kb-keys">${Object.entries(link.keys).map(([key,v]) => `<span>${esc(kbKeys[key] ?? key)} <code>${esc(v)}</code></span>`).join('')}</div>
    ${kbEndpoint(link.from)}${kbEndpoint(link.to)}
  </div>`
}

function kbReview(r) {
  const [left,right] = knowledge.examples[kb.id].originals[r.ref]
  const before = r.kind === 'same' ? right : left
  const sheet = sheetIndex[r.table]
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(right ?? {})])]
  const fields = keys.map(k => {
    const a = before?.[k], b = right?.[k]
    const title = sheet?.columns.find(c => c.key === k)?.title ?? k
    const value = v => v == null ? '—' : Array.isArray(v) ? esc(v.join('、')) : esc(v)
    return `<div class="kb-field${JSON.stringify(a) !== JSON.stringify(b) ? ' kb-diff' : ''}" role="row">
      <span role="rowheader">${esc(title)}</span><code role="cell">${value(a)}</code><code role="cell">${value(b)}</code></div>`
  }).join('')
  return `<div class="kb-detail">
    <small>${kbRanking().source === 'model' ? '辅助排序' : 'P4.12'} 第 ${kb.index+1} 位 · P4.11 第 ${kbRanking().prior.indexOf(r.ref)+1} 位 · ${kbDomains[r.domain]} · ${kbKinds[r.kind]}${right ? '' : '，仅供追溯上版'}</small>
    <h2>${kbRef(r)}</h2>
    <ul class="kb-insight">${kbList(r.reasons)}</ul>
    <small>排序调整 · 重点核对 ${r.focusScore > 0 ? '+' : ''}${r.focusScore} 分${r.linkScore ? ` · 变更关联 ${r.linkScore > 0 ? '+' : ''}${r.linkScore} 分` : ''}${r.diversityPenalty ? ` · 跨领域 −${r.diversityPenalty} 分` : ''}</small>
    ${r.anchors.length ? `<div class="kb-links kb-anchors"><strong>对照原件</strong>
      ${r.anchors.map(ref => kbReference(ref)).join('')}
      <small>可能记录冲突，仅供核对，不能证明已覆盖。</small></div>` : ''}
    ${kbPaths(r.ref)}
    <h3>关联审查卡</h3>
    <div class="kb-links">${r.cards.map(id => `<button data-act="kb/open:${id}">${esc(kbCards.get(id).title)} ${icon('next',13)}</button>`).join('') || '无直接匹配'}</div>
    <h3>档案字段对照</h3>
    <div role="table" aria-label="档案字段对照">
      <div class="kb-field" role="row"><small role="columnheader">字段</small><small role="columnheader">变更前</small><small role="columnheader">变更后</small></div>${fields}
    </div>
    <details><summary>检查项 · 直接关联 ${r.direct.length} / 全部 ${r.checks.length}</summary>
      <ul>${kbList(r.checks.map(id => (r.direct.includes(id) ? '直接 · ' : '背景 · ') + id))}</ul>
    </details>
  </div>`
}

function kbRanks() {
  const report = kbRanking()
  const { ranked, source } = report
  const name = source === 'model' ? 'DeepSeek 辅排' : source === 'fallback' ? '已回退到本地' : '本地排序'
  const options = Object.keys(knowledge.examples).map(id =>
    `<option ${id === kb.id ? 'selected' : ''} value="${id}">${id} · ${labels[knowledge.examples[id].ranking.status]}</option>`).join('')
  return `<div class="kb-tools">
    <select id="knowledge-case" aria-label="公开虚构案例">${options}</select>${badge(report.status)}
    <button class="link" data-act="kb/checks">阻断 ${report.blocks.length} · 未决共 ${report.unresolved.length}</button>
    <button class="link" data-act="kb/compare">对照原顺序 ${icon('next',14)}</button>
    <button class="link" data-act="kb/links-export">导出案例关联 ${icon('export',14)}</button>
    ${liveAssist && token ? `<button class="primary" data-act="kb/model" ${kb.pending ? 'disabled' : ''}>${kb.pending ? '请求中…' : '请求 DeepSeek 辅排'}</button>` : ''}
    ${kb.response ? '<button class="link" data-act="kb/local">恢复本地排序</button>' : ''}
  </div>
  ${source === 'fallback' && report.failure === 'prefix_changed'
    ? hint('辅助排序改变了本地首条或前三条的原件集合，已完整保留 P4.12 本地排序。') : ''}
  <div class="kb-grid">
    <section class="panel">
      <div class="cap"><h2>${name}</h2><small>${ranked.length} 份原件</small></div>
      <div class="kb-scroll">${ranked.map((r,i) => `<button data-act="kb/pick:${i}" data-ref="${esc(r.ref)}" aria-pressed="${i === kb.index}">
        <b class="kb-num">${String(i+1).padStart(2,'0')}</b><span>${kbRef(r)}
        <small>${kbKinds[r.kind]} · ${r.direct.length} 项直接关联</small></span>
        <small>${r.score} 分</small></button>`).join('')}</div>
    </section>
    <section class="panel" id="kb-review">${kbReview(ranked[kb.index])}</section>
  </div>
  ${hint('前三位为建议先读原件。分值仅用于当次排序，不代表置信度。无论排序如何，须逐项复核全部阻断与未决项。')}`
}

function kbResults() {
  const found = searchKnowledgeCards(knowledge.cards, { query:kb.query, domain:kb.domain, limit:50 })
  if (!found.length) return '<div class="panel kb-detail">未找到匹配的审查卡。请减少关键词，或切换到全部领域。</div>'
  const c = found.find(x => x.id === kb.card) ?? found[0]
  kb.card = c.id
  return `<section class="panel"><div class="cap"><h2>审查卡</h2><small>${found.length} / ${knowledge.cards.length}</small></div>
    <div class="kb-scroll">${found.map(x => `<button data-act="kb/card:${x.id}" aria-pressed="${x === c}">
      <span><small>${kbDomains[x.domain]} · ${x.id}${x.when ? ' · 专项' : ''}</small>${esc(x.title)}</span>${icon('next',15)}</button>`).join('')}</div></section>
    <section class="panel kb-detail">
      <small>${kbDomains[c.domain]} / ${c.id} · v${c.version}</small>
      <h2>${esc(c.title)}</h2><p>${esc(c.summary)}</p>
      <div class="kb-validity"><strong>虚构规则 · 来源已核验</strong>
        <span>${esc(c.validFrom)} 至 ${esc(c.validUntil)}</span></div>
      <h3>何时使用</h3><p>${esc(c.applies)}</p>
      <h3>核对步骤</h3><ol class="kb-insight">${kbList(c.steps)}</ol>
      <h3>原件</h3><p>${esc(c.originals.join('、'))}</p>
      <h3>关键字段</h3><p>${c.fields.map(path => {
        const [table, key] = path.split('.')
        const sheet = sheetIndex[table]
        return esc((sheet?.title ?? table) + ' · ' + (sheet?.columns.find(col => col.key === key)?.title ?? key))
      }).join('、')}</p>
      <h3>常见误判</h3><p>${esc(c.pitfall)}</p>
      <h3>适用边界</h3><p>${esc(c.limits)}</p>
      <details><summary>规则来源与匹配条件</summary>
        <p>${esc(c.source)}</p><p>${esc(c.checks.join('、'))}</p><p>${esc(c.reasons.join('、'))}</p>
        ${kv('快照日期',knowledge.asOf)}${kv('适用范围','仅虚构档案 · ' + c.scope.contract)}
        ${kv('替代版本',c.supersedes ?? '首次发布')}${kv('来源摘要',c.sourceDigest)}${kv('本版摘要',c.revisionDigest)}
      </details>
    </section>`
}

function knowledgePage() {
  return `<section class="kb">
    <div class="scope"><h2>评审知识库</h2>${segment('kb',{rank:'证据排序',cards:'知识检索'},kb.view)}
      <small>公开虚构练习 · 仅供复核，不作放行依据</small></div>
    ${kb.view === 'rank' ? kbRanks() : `<div class="kb-tools">
      <input id="kb-query" maxlength="120" value="${esc(kb.query)}" aria-label="知识检索" placeholder="关键词、检查项或卡号">
      <select id="kb-domain" aria-label="知识领域"><option value="">全部领域</option>
        ${Object.entries(kbDomains).map(([k,v]) => `<option value="${k}" ${kb.domain === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <button class="link" data-act="kb/reset">清空</button>
      <button class="link" data-act="kb/rank">返回 ${kb.id} 原件</button>
    </div><div class="kb-grid" id="kb-results">${kbResults()}</div>`}
  </section>`
}

function kbSelect() {
  const selected = document.querySelector('.kb-scroll [aria-pressed=true]')
  if (selected) selected.parentNode.scrollTop = selected.offsetTop - selected.parentNode.clientHeight / 3
}

document.addEventListener('input', e => {
  if (!['kb-query','kb-domain'].includes(e.target.id)) return
  kb[e.target.id === 'kb-query' ? 'query' : 'domain'] = e.target.value
  kb.card = ''
  byId('kb-results').innerHTML = kbResults()
})

document.addEventListener('change', e => {
  if (e.target.id === 'kb-route') knowledgeAction('path:' + e.target.value)
})

async function kbModel() {
  if (kb.pending || !token || !liveAssist) return
  const id = kb.id
  const local = knowledge.examples[id].ranking
  if (!confirm('仅发送公开练习 ' + id + ' 的评审摘要给 DeepSeek，可能产生费用。继续吗？')) return
  kb.pending = true
  render()
  try {
    const res = await fetch('/api/rank',{ method:'POST', headers:{'Content-Type':'application/json','X-TSI-Token':token},
      body:JSON.stringify(id) })
    if (!res.ok) throw new Error()
    const result = await res.json()
    if (result.caseId !== id || result.authorized !== false || result.afterDigest !== local.afterDigest ||
        result.beforeDigest !== local.beforeDigest || result.knowledgeDigest !== knowledge.digest) throw new Error()
    if (kb.id === id) {
      Object.assign(kb,{response:result,index:0,revision:'current',path:0})
    }
  } catch {
    if (kb.id === id) {
      Object.assign(kb,{response:null,index:0,revision:'current',path:0})
      toast('辅助请求未完成，保留本地排序')
    }
  } finally {
    kb.pending = false
    if (state.page === 'knowledge') render()
  }
}

function knowledgeAction(action) {
  const [op, arg] = action.split(':')
  const r = kbRanking()
  switch (op) {
    case 'case': state.page = 'knowledge'; knowledgeBookmark(arg); break
    case 'cards': case 'rank': kb.view = op; break
    case 'pick': Object.assign(kb,{index:Number(arg),revision:'current',path:0}); break
    case 'ref': {
      const index = r.ranked.findIndex(x => x.ref === arg)
      if (index < 0) return
      const links = kbAssociation().links.filter(x => x.revision === kb.revision)
      const choices = ref => links.filter(link => kbTrail(link).includes(ref))
      const selected = choices(r.ranked[kb.index].ref)[kb.path]
      const path = choices(arg).indexOf(selected)
      // Keep the exact trail when following a step. A separate ranking
      // anchor may be a conflicting record outside this trail.
      if (path < 0) kb.revision = 'current'
      Object.assign(kb,{index,path:Math.max(0,path)})
      break
    }
    case 'revision': Object.assign(kb,{revision:arg,path:0}); break
    case 'path': kb.path = Number(arg); break
    case 'open': knowledgeBookmark(arg); break
    case 'card': kb.card = arg; break
    case 'reset': Object.assign(kb,{query:'',domain:'',card:''}); break
    case 'local': Object.assign(kb,{response:null,index:0,revision:'current',path:0}); break
    case 'model': return kbModel()
    case 'checks': return show(kb.id + ' · 全部待核对项',
      `<h3>阻断</h3><ul>${kbList(r.blocks)}</ul><h3>其他未决</h3><ul>${kbList(r.unresolved.filter(id => !r.blocks.includes(id)))}</ul>`)
    case 'compare': return show(kb.id + ' · 前三条原件',
      kv('P4.8 本地提示',r.baseline.slice(0,3).join('、') || '无') +
      kv('P4.11 本地排序',r.prior.slice(0,3).join('、')) +
      kv('P4.12 本地排序',knowledge.examples[kb.id].ranking.ranked.slice(0,3).map(x=>x.ref).join('、')) +
      (kb.response ? kv('当前辅助结果',r.ranked.slice(0,3).map(x=>x.ref).join('、')) : '') +
      kv('上版',r.beforeDigest) + kv('本版',r.afterDigest) + kv('知识库',r.knowledgeDigest))
    case 'links-export': return saveRevisionFile('TSI-knowledge-links-' + kb.id + '.json',
      JSON.stringify(kbAssociation(),null,2),'application/json')
    case 'export': {
      const data = kb.view === 'rank' ? r : (({examples,linkIndex,...catalog}) => catalog)(knowledge)
      return saveRevisionFile('TSI-' + (kb.view === 'rank' ? 'rank-' + kb.id : 'knowledge') + '.json',
        JSON.stringify(data,null,2),'application/json')
    }
    default: return
  }
  render()
  kbSelect()
  if (op === 'ref' || op === 'pick' || op === 'open' || op === 'rank') {
    const title = document.querySelector('.kb-detail h2')
    if (title) {
      title.tabIndex = -1
      title.focus({preventScroll:true})
      title.scrollIntoView({block:'nearest'})
    }
  } else if (op === 'path' || op === 'revision') {
    const selector = op === 'path' ? '#kb-route' : '.kb-path-head [aria-pressed=true]'
    document.querySelector(selector)?.focus({preventScroll:true})
  }
}
