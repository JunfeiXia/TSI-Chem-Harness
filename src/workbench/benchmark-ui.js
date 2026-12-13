// SPDX-License-Identifier: Apache-2.0
let benchmarkFilter = ''
let benchmarkView = 'local'
const benchmarks = { local:trial, strategies:strategySnapshot, stress:stressSnapshot }
const benchNav = () => segment('bench',{local:'排序对照',strategies:'DeepSeek 策略',stress:'压力测试'},benchmarkView)
const benchStats = cells => `<div class="trial-stats">${cells.map(([label,value]) =>
  `<div><small>${label}</small><b>${value}</b></div>`).join('')}</div>`

function strategyPanel(s) {
  const names = { standard:'默认提示', cause:'原因优先', coverage:'跨领域覆盖' }
  const arms = Object.entries(s.arms)
  const baseline = s.arms.standard.includingFallback
  const valid = arms.reduce((n,[,a])=>n+a.model,0)
  const cards = arms.map(([id,a]) => {
    const result = a.includingFallback
    const raw = a.commonModel
    return `<article><div class="cap"><h3>${names[id]}</h3><small>回退 ${a.fallback} 次</small></div>
      <div class="bench-body">
        ${kv('通过校验',a.model+' / '+s.cases)}
        ${kv('模型首引命中',raw ? raw.rawHits+' / '+raw.relevant : '—')}
        ${kv('辅排前三条命中',result.after.hits+' / '+result.relevant)}
        ${kv('辅排前五条命中',result.after.five+' / '+result.relevant)}
        ${kv('前三条顺序变化',a.changed+' 例')}
      </div></article>`
  }).join('')
  return `<p class="trial-note">P4.11 实测快照 · deepseek-flash · 同一批公开虚构案例。查看页面不会请求模型。</p>
    ${benchStats([['案例',s.cases],['请求',s.requests],['通过校验',valid+' / '+s.requests],
      ['本地前三条命中',baseline.before.hits+' / '+baseline.relevant]])}
    <div class="bench-arms">${cards}</div>
    <article class="bench-body"><h3>如何比较</h3>
      <p>模型首引只比较三种策略都通过校验的 ${s.allModel} 例，按缺口和岗位建议的第一条引用去重，再取前三条。辅排统计全部 ${s.cases} 例，保留未通过校验时的本地回退。</p>
      <p>三种策略都没有提高本组前三条命中数。样本较小，结果不能外推到未公开档案。人工和模拟评估均留空。</p>
    </article>`
}

function stressPanel(s) {
  const rows = (title,values,names) => `<article><div class="cap"><h3>${title}</h3></div>
    <div class="bench-body">${Object.entries(values).map(([k,v]) => kv(names[k],v)).join('')}</div></article>`
  return `<p class="trial-note">P4.11 单进程运行快照 · 公开虚构样例组合。每组分别核对首次、重复和表内行序反转后的结果。</p>
    ${benchStats([['唯一组合',s.unique],['排序次数',s.rankCalls],['多领域未决',s.multiDomain],['多项阻断',s.multiBlock]])}
    <div class="bench-arms">
      ${rows('未决项涉及的案例',s.issues,kbDomains)}
      ${rows('场景覆盖',s.features,{unitConversion:'单位换算',splitDraw:'分笔领用',lotChange:'换批',lineChange:'换线',
        boundary:'边界值',expired:'过期',withdrawn:'撤回',missing:'缺件',duplicateProof:'重复证明'})}
      <article><div class="cap"><h3>本机性能</h3></div><div class="bench-body">
        ${kv('每秒组合数',s.casesPerSecond)}
        ${kv('单次 P50',s.firstRankMs.p50+' ms')}${kv('单次 P95',s.firstRankMs.p95+' ms')}
        ${kv('单次 P99',s.firstRankMs.p99+' ms')}${kv('进程峰值内存',(s.maxRSSKiB/1024).toFixed(1)+' MiB')}
      </div></article></div>
    <p class="trial-note">场景有重叠。此处验证一致性，不能据此估计排序准确率或并发容量。源码复算命令为 npm run stress -- ${s.cases}。</p>`
}

function benchmarkPage(root, data) {
  if (benchmarkView !== 'local') {
    const panel = benchmarkView === 'stress' ? stressPanel(stressSnapshot) : strategyPanel(strategySnapshot)
    root.innerHTML = `<section class="trial-panel bench">
      <div class="trial-heading"><h2>自动评测</h2>${benchNav()}</div>${panel}</section>`
    return
  }
  const groupLabels = { route:'路线', plant:'工厂', system:'设备体系', status:'判定' }
  const groupName = (field, key) => groupLabels[field] + ' · ' + (labels[key] ?? key)
  const percent = x => (x * 100).toFixed(1) + '%'
  const choices = Object.entries(data.groups).flatMap(([field,group]) =>
    Object.keys(group).map(key => [field + '/' + key, groupName(field,key)]))
  root.innerHTML = `<section class="trial-panel bench">
    <div class="trial-heading"><h2>自动评测</h2>${benchNav()}
      <select id="bench-filter" aria-label="评测分组"><option value="">全部公开案例</option>
        ${choices.map(([id,name])=>`<option value="${id}" ${id===benchmarkFilter?'selected':''}>${esc(name)}</option>`).join('')}
      </select></div>
    <p class="trial-note">在同一组公开虚构档案上比较两版排序。人工与模拟评审留空。导出含全部组别。</p>
    <div id="bench-score"></div></section>`
  function display() {
    const [key, group] = benchmarkFilter.split('/')
    const score = key ? data.groups[key][group] : data.total
    const rows = data.rows.filter(row => !key || row[key] === group)
    const {before,after,relevant,cases} = score
    const stats = [['前三条覆盖',percent(after.recallAt3)],['首条命中',after.first+' / '+cases],
      ['判定及检查一致',score.exact+' / '+cases],['遗漏阻断',score.missedBlocks]]
    const bar = (name,hits,n,old) => `<div class="bench-line"><small>${name}</small>
      <div><i class="${old?'prev':''}" style="width:${percent(hits/n)}"></i></div><b>${hits}/${n}</b></div>`
    const comparison = (name,field,n) => `<div class="bench-chart"><h3>${name}</h3>
      ${bar('P4.10',before[field],n,true)}${bar('P4.11',after[field],n,false)}</div>`
    const priority = r => r.top.map(ref=>`<span class="${r.matched.includes(ref)?'found':''}">${esc(ref)}</span>`).join('')
    const layout = r => {
      const delta = r.local.hits - r.prior.hits
      const list = x => priority({top:x.top,matched:r.refs})
      return `<div class="bench-case"><button data-act="kb/case:${r.id}" class="link">${r.id} ${icon('next',13)}</button>
        <div>${list(r.prior)}</div><div>${list(r.local)}</div>
        <strong class="${delta < 0?'down':''}">${delta>0?'+':''}${delta}</strong></div>`
    }
    root.querySelector('#bench-score').innerHTML = `<div class="trial-stats">${stats.map(([k,v])=>
      `<div><small>${k}</small><b>${v}</b></div>`).join('')}</div>
      <div class="trial-layout"><article>
        <div class="cap"><h3>等量原件对照</h3><small>${cases} 个案例</small></div>
        ${comparison('前三条覆盖的关键原件','hits',relevant)}
        ${comparison('首条命中的案例','first',cases)}
        ${comparison('前五条覆盖的关键原件','five',relevant)}
        <p class="bench-tip">每案对照同一份参考清单。统计来自开发样例，不能替代未公开档案的独立验证。</p>
      </article><article>
        <div class="cap"><h3>逐案核对</h3><small>改善 ${score.improved} · 持平 ${score.tied} · 下降 ${score.declined}</small></div>
        <div class="bench-case bench-head"><small>案例</small><small>P4.10</small><small>P4.11</small><small>差值</small></div>
        <div class="bench-list">${rows.map(layout).join('')}</div>
        <p class="bench-tip">绿色表示命中参考原件。点击案例编号查看原件和排序依据。</p>
      </article></div>`
  }
  root.querySelector('#bench-filter').addEventListener('change', e => {
    benchmarkFilter = e.target.value
    display()
  })
  display()
}
