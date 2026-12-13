// SPDX-License-Identifier: Apache-2.0
let benchmarkFilter = ''
function benchmarkPage(root, data) {
  const groupLabels = { route:'路线', plant:'工厂', system:'设备体系', status:'判定' }
  const groupName = (field, key) => groupLabels[field] + ' · ' + (labels[key] ?? key)
  const percent = x => (x * 100).toFixed(1) + '%'
  const choices = Object.entries(data.groups).flatMap(([field,group]) =>
    Object.keys(group).map(key => [field + '/' + key, groupName(field,key)]))
  root.innerHTML = `<section class="trial-panel bench">
    <div class="trial-heading"><h2>证据排序对照</h2><span>本地自动评测</span>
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
      ${bar('P4.9',before[field],n,true)}${bar('P4.10',after[field],n,false)}</div>`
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
        <div class="bench-case bench-head"><small>案例</small><small>P4.9</small><small>P4.10</small><small>差值</small></div>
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
