// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

// The app and the offline coordinator view share one renderer. Only
// aggregate reports reach this boundary, never a store or a ballot.
export function trialApp(root, data) {
  const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
  const pct = x => x == null ? '—' : (x * 100).toFixed(1) + '%'
  const ratio = x => x.count + ' / ' + x.total
  const labels = { R1: '两步串联', R2: '并行合批', R3: '分流再合批', S1: '工厂 1', S2: '工厂 2', S3: '工厂 3',
    A: '独立设备', B: '首末共用', REVIEWABLE: '可提审', NEEDS_REVIEW: '待复核', CONFLICT: '有冲突',
    local: '本机规则', model: '模型建议', fallback: '本机回退' }
  const lead = data.mode === 'scripted' ? '脚本校验' : data.mode === 'proxy' ? '模拟评审 · 非真人' : '独立收卷'
  const title = data.armMode === 'local' ? '本机提示' : 'DeepSeek 辅助'
  const note = data.mode === 'scripted'
    ? '两组注入相同错误和用时，预期差值为零。此页只验证计分逻辑，没有真人答卷，也没有调用模型。'
    : data.mode === 'proxy' ? '评审由模拟代理完成，不代表真人表现。用时不纳入比较。'
      : '仅统计本批匿名答卷。时间由本地页面记录，身份和计时须由协调人复核。'
  const a = data.assistance
  const metrics = [['规则与清单一致', ratio(data.engine)], ['已收答卷', ratio(data.returned)],
    ['四卷齐备', ratio(data.paired)], ['模型采用 / 回退', a.model + ' / ' + a.fallback]]
  const groups = { route: '路线', plant: '工厂', system: '设备体系', source: '提示来源', status: '参考状态' }
  const choices = data.groups ? Object.entries(groups).map(([key, name]) =>
    '<optgroup label="' + name + '">' + Object.keys(data.groups[key]).map(v =>
      '<option value="' + esc(key + '/' + v) + '">' + esc(labels[v]) + '</option>').join('') + '</optgroup>').join('') : ''
  root.innerHTML = '<section class="trial-panel"><div class="trial-heading"><h2>独立试评</h2><span>' + lead +
    '</span><small>每案 4 人 · 无提示 2 份 · ' + title + ' 2 份</small></div><p class="trial-note">' + note +
    '</p><div class="trial-stats">' + metrics.map(([k,v]) => '<div><small>' + k +
      '</small><b>' + esc(v) + '</b></div>').join('') + '</div><div class="trial-layout">' +
    '<article><div class="trial-head"><h3>配对结果</h3><select id="trial-slice" aria-label="试评分层"><option value="">全部案例</option>' +
    choices + '</select></div><div id="trial-results"></div></article><article><div class="trial-head"><h3>案例核对</h3>' +
    '<small id="trial-size"></small></div><div id="trial-list"></div></article></div>' +
    '<details class="trial-guide"><summary>计分口径与独立试评步骤</summary>' +
    '<p>每案先比较两组各自逐项一致的答卷数。状态、阻断和未决全部相符才计为一致。引用另计，关键原件清单并未穷举所有合理依据。组内一致只表示同组两卷选择相同，不能代替正确性。</p>' +
    '<p>差值按辅助组减无提示组计算。遗漏、误报和耗时越低越好。用时差先按每案每组两人取均值，再跨案例取中位数。分母为零显示为横线。主分析保留模型回退案例。</p>' +
    '<p>用 npm run trial -- init ../round --pilot 建立本机提示小样。使用完整模型回执数组替代 --pilot 可固定模型建议。只分发对应评审人的单独表单。收卷后在本机生成新的报告。公开演练不能估计生产风险。</p>' +
    '<p>清单摘要 <code>' + esc(data.suiteDigest) + '</code></p><p>报告摘要 <code>' + esc(data.digest) +
    '</code></p></details></section>'
  const find = key => root.querySelector('#trial-' + key)
  function display() {
    const [field, key] = find('slice').value.split('/')
    const result = field ? data.groups[field][key] : data.outcome
    const rows = data.rows.filter(r => !field || (field === 'status' ? r.expected.status : r[field]) === key)
    find('size').textContent = rows.length + ' 例'
    find('list').innerHTML = rows.map(r => '<details><summary><b>' + esc(r.id) + '</b><span>' +
      esc([labels[r.route], r.plant, labels[r.system]].join(' · ')) + '</span><i class="ts-' + esc(r.actual.status) + '">' +
      esc(labels[r.actual.status]) + '</i></summary><div><p>' + esc(labels[r.source]) + ' · ' +
      (r.matched ? '与清单相符' : '存在偏差') + ' · 已收 ' + esc(r.received.manual + r.received.assisted) +
      ' / 4</p><p>参考阻断　' + esc(r.expected.blocks.join('、') || '无') + '</p><p>实际阻断　' +
      esc(r.actual.blocks.join('、') || '无') + '</p><p>参考未决　' + esc(r.expected.unresolved.join('、') || '无') +
      '</p><p>实际未决　' + esc(r.actual.unresolved.join('、') || '无') + '</p><p>关键原件　' +
      esc(r.expected.refs.join('、')) + '</p><p>提示首引　' + esc(r.priority.shown.join('、')) +
      '</p></div></details>').join('')
    if (!result) {
      find('results').innerHTML = '<div class="trial-pending"><h3>等待独立答卷</h3><p>本批还有 ' +
        (data.returned.total - data.returned.count) + ' 份未交。全部收齐后再比较两组，缺卷不计为零分。</p></div>'
      return
    }
    const delta = result.delta
    const rowsToShow = [
      ['exact', '逐项一致'], ['status', '状态正确'], ['missedBlocks', '遗漏阻断'], ['missed', '遗漏未决'],
      ['falseClear', '错误提审'], ['falseAlarm', '齐备误报'], ['keyCoverage', '关键原件覆盖'],
      ['keyShare', '引用中关键原件占比'], ['agreement', '组内判定一致'], ['citationAgreement', '组内引用一致'],
      ['overconfidentErrors', '高信心答错']
    ]
    const renderRate = item => '<span><b>' + pct(item.rate) + '</b><small>' + esc(ratio(item)) + '</small></span>'
    const seconds = ms => ms == null ? '—' : (ms / 1000).toFixed(1) + ' s'
    const signed = (v, unit, scale) => v == null ? '—' : (v > 0 ? '+' : '') + (scale * v).toFixed(1) + unit
    find('results').innerHTML = '<div class="trial-wins"><span>逐项一致卷数</span><b>增加 ' + delta.improved +
      '</b><b>相同 ' + delta.tied + '</b><b>减少 ' + delta.worsened + '</b></div>' +
      '<div class="trial-result"><span>指标</span><span>无提示</span><span>' + title + '</span><span>差值</span></div>' +
      rowsToShow.map(([k, label]) => {
        const left = result.manual[k]
        const right = result.assisted[k]
        const diff = left.rate === null || right.rate === null ? null : right.rate - left.rate
        return '<div class="trial-result"><span>' + label + '</span>' + renderRate(left) + renderRate(right) +
          '<span>' + signed(diff, ' pp', 100) + '</span></div>'
      }).join('') + '<div class="trial-result"><span>用时中位数</span><span>' + seconds(result.manual.medianMs) +
      '</span><span>' + seconds(result.assisted.medianMs) + '</span><span>' + signed(delta.medianPairedMs, ' s', .001) +
      '</span></div><p class="trial-foot">pp 为百分点，差值按辅助减无提示计算。时间差按案例配对。</p>'
  }
  find('slice').addEventListener('change', display)
  display()
}

export function renderTrialReport(data) {
  const css = readFileSync(new URL('./trial.css', import.meta.url), 'utf8')
  const script = '(' + trialApp.toString() + ')(document.querySelector("main"),' +
    JSON.stringify(data).replaceAll('<', '\\u003c') + ')'
  const hash = createHash('sha256').update(script.replaceAll('\r\n', '\n')).digest('base64')
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'sha256-' +
    hash + '\'; base-uri \'none\'; form-action \'none\'"><title>TSI Chem · 独立试评</title>' +
    '<style>body{font:14px/1.52 "Segoe UI","Microsoft YaHei",sans-serif;background:#f4f7f8;color:#152e38;margin:0}main{width:min(1400px,93%);margin:auto}</style>' +
    '<style>' + css + '</style></head><body><main></main><script>' + script + '</script></body></html>'
}
