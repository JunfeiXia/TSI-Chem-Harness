// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto'
import { verifyFacts } from '../../src/core/verification.mjs'

// Only the facts and the code assigned to this reviewer reach the document.
// The coordinator's key, other roles and scoring code stay outside the page.
function originals({ scope, source, supply, compliance, steps }) {
  return [
    ['申请范围', scope], ['来源批次', source],
    ...(supply ?? []).map(record => ['供应资质', record]),
    ...(compliance ?? []).map(record => ['合规档案', record]),
    ...steps.flatMap(s => [[s.id + ' 工序', s], [s.id + ' 设备能力', s.capability], [s.id + ' 检验', s.inspection]])
  ].filter(([, record]) => record)
}

// This same check is embedded in the page for import and export. Validate
// every entry before replacing any in-memory work. Accept no notes or paths.
export function checkAnswers(packet, digest, sheets) {
  const shape = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj, k))
  if (!shape(packet, ['reviewer', 'digest', 'answers']) || packet.digest !== digest ||
      !Array.isArray(packet.answers) || packet.answers.length > sheets.length) throw new Error('答卷格式或批次不匹配。')
  if (typeof packet.reviewer !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,23}$/.test(packet.reviewer) ||
      ['unknown', 'null', 'undefined'].includes(packet.reviewer.toLowerCase())) throw new Error('请填写有效的匿名复核人编号。')
  const index = new Map(sheets.map(row => [row.code, row.input]))
  const seen = new Set()
  for (const answer of packet.answers) {
    if (!shape(answer, ['code', 'status', 'critical', 'refs']) || !index.has(answer.code) ||
        seen.has(answer.code)) throw new Error('答卷中有重复案例或未分配的盲码。')
    const { code, status, critical, refs } = answer
    const available = new Set(originals(index.get(code)).map(([, row]) => row.ref))
    if (!['REVIEWABLE', 'NEEDS_REVIEW', 'CONFLICT'].includes(status) || typeof critical !== 'boolean' ||
        (critical && status !== 'CONFLICT') || !Array.isArray(refs) || !refs.length ||
        new Set(refs).size !== refs.length || !refs.every(ref => available.has(ref))) {
      throw new Error('请核对判断、关键冲突标记和原件编号。')
    }
    seen.add(code)
  }
}

function runSheet() {
  const el = id => document.getElementById(id)
  const { digest, role, sheets } = JSON.parse(el('data').textContent)
  const select = el('case-select')
  const reviewer = el('reviewer')
  const clean = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const notice = message => { el('notice').textContent = message }
  if (!sheets.length) {
    el('workspace').hidden = el('actions').hidden = true
    notice('本轮没有分配给你的案例。')
    return
  }
  const fields = { site: '场地', line: '产线', process: '工艺', supplier: '供应商', spec: '规格', lot: '批号',
    asset: '设备', step: '工序', start: '起始', end: '结束', from: '有效期自', until: '至', reviewer: '签核人' }
  const missing = '未记录'
  const units = row => (row?.amount ?? row?.bounds?.join(' – ') ?? missing) + ' ' + (row?.unit ?? '')
  const assay = row => row ? [row.analyte ?? missing, row.method ?? missing, units(row)].join(' · ') : missing
  const material = x => (x?.lot ?? missing) + ' · ' + units(x)
  function describe(row) {
    const parts = Object.entries(fields).filter(([k]) => row[k] != null).map(([k, v]) => v + ' ' + row[k])
    if (row.state) parts.push('记录状态 ' + ({ verified: '已核验', pending: '待核验', rejected: '否决' })[row.state])
    if (row.withdrawn != null) parts.push(row.withdrawn ? '已撤回' : '未撤回')
    if (row.amount != null || row.bounds) parts.push(units(row))
    if (row.assay) parts.push('杂质 ' + assay(row.assay))
    const lines = [parts.join('　')]
    if (row.inputs) {
      for (const input of row.inputs) lines.push('输入 ' + material(input) + '　接收要求 ' + assay(input.accept))
      lines.push('输出 ' + material(row.output) + '　杂质 ' + assay(row.output?.assay))
      lines.push('余料 ' + units(row.residue) + '　容积需求 ' + units(row.demand))
    }
    return lines.map(line => '<p>' + clean(line) + '</p>').join('')
  }

  let drafts = new Map()
  let index = 0
  let dirty = false
  const current = () => sheets[index].code
  const complete = answer => Boolean(answer?.status && answer.refs.length)
  const finished = () => [...drafts.values()].filter(complete)
  function progress() {
    const count = finished().length
    el('count').textContent = count + ' / ' + sheets.length + ' 已完成'
    el('meter').value = count
    for (const [i, { code }] of sheets.entries()) {
      const answer = drafts.get(code)
      select.options[i].textContent = '案例 ' + (i + 1) + ' · ' + (complete(answer) ? '已完成' : answer ? '未填完' : '未作答')
    }
    el('critical').disabled = drafts.get(current())?.status !== 'CONFLICT'
    el('chosen').textContent = '已选 ' + (drafts.get(current())?.refs.length ?? 0) + ' 条'
    for (const button of document.querySelectorAll('[data-ref]')) {
      const checked = drafts.get(current())?.refs.includes(button.dataset.ref) ?? false
      button.setAttribute('aria-pressed', String(checked))
      button.textContent = (checked ? '已引用 ' : '引用 ') + button.dataset.ref
    }
  }

  function draw(next) {
    index = next
    select.selectedIndex = index
    el('previous').disabled = index === 0
    el('next').disabled = index === sheets.length - 1
    el('code').textContent = current()
    const answer = drafts.get(current())
    const records = originals(sheets[index].input)
    el('records').innerHTML = records.map(([title, row]) =>
      '<article><div class="line"><b>' + clean(title) + '</b><button data-ref="' + row.ref + '"></button></div>' +
      describe(row) + '<details><summary>查看原件</summary><pre>' + clean(JSON.stringify(row, null, 2)) +
      '</pre></details></article>').join('')
    el('refs').innerHTML = records.map(([title, row]) =>
      '<label><input type="checkbox" name="ref" value="' + row.ref + '"' +
      (answer?.refs.includes(row.ref) ? ' checked' : '') + '><b>' + row.ref + '</b> ' + clean(title) + '</label>').join('')
    for (const radio of document.getElementsByName('status')) radio.checked = radio.value === answer?.status
    el('critical').checked = answer?.critical ?? false
    progress()
  }
  function navigate(i) {
    notice('')
    draw(i)
    window.scrollTo(0, 0)
  }
  for (const row of sheets) select.add(new Option())
  el('meter').max = sheets.length
  select.onchange = () => navigate(select.selectedIndex)
  el('previous').onclick = () => navigate(index - 1)
  el('next').onclick = () => navigate(index + 1)
  el('answer').onclick = () => el('assessment').scrollIntoView()
  el('back').onclick = () => window.scrollTo(0, 0)
  el('records').onclick = event => {
    const ref = event.target.dataset.ref
    if (ref) document.querySelector('[name=ref][value="' + ref + '"]').click()
  }
  reviewer.oninput = () => { dirty = true; notice('') }
  el('assessment').onchange = () => {
    const status = document.querySelector('[name=status]:checked')?.value
    if (status !== 'CONFLICT') el('critical').checked = false
    const refs = [...document.querySelectorAll('[name=ref]:checked')].map(x => x.value)
    if (status || refs.length) drafts.set(current(), { code: current(), status, critical: el('critical').checked, refs })
    else drafts.delete(current())
    dirty = true
    notice('')
    progress()
  }
  el('clear').onclick = () => {
    drafts.delete(current())
    dirty = true
    draw(index)
    notice('本案已清空，导出时会跳过。')
  }
  el('export').onclick = () => {
    const packet = { reviewer: reviewer.value, digest, answers: finished() }
    try { checkAnswers(packet, digest, sheets) } catch (error) { notice(error.message); return }
    const partial = sheets.findIndex(x => drafts.has(x.code) && !complete(drafts.get(x.code)))
    if (partial >= 0) {
      navigate(partial)
      notice('案例 ' + (partial + 1) + ' 未填完。请选择判断并引用原件，或清空本案后再导出。')
      return
    }
    if (!packet.answers.length) { notice('请先完成至少一例。'); return }
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([JSON.stringify(packet, null, 2)], { type: 'application/json' }))
    link.download = 'answers-' + role + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 3000)
    dirty = false
    notice('已请求下载 ' + packet.answers.length + ' 份判断，未作答案例已跳过。请确认本地文件。')
  }
  el('restore').onclick = () => el('file').click()
  el('file').onchange = async event => {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file) return
    let packet
    try { packet = JSON.parse(await file.text()) } catch { notice('无法读取 JSON 答卷。'); return }
    try { checkAnswers(packet, digest, sheets) } catch (error) { notice(error.message); return }
    if (dirty && !confirm('恢复将替换当前未导出的内容，是否继续？')) return
    drafts = new Map(packet.answers.map(a => [a.code, a]))
    reviewer.value = packet.reviewer
    dirty = false
    draw(Math.max(0, sheets.findIndex(x => !drafts.has(x.code))))
    notice('已恢复 ' + drafts.size + ' 份判断。')
  }
  draw(0)
}

const css = `
:root{font:14px/1.6 "Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#152e38;background:#f4f7f8;--green:#007b6c;--line:#dfe7e9}
*{box-sizing:border-box}
body,h1,h2,p{margin:0}
[hidden]{display:none!important}
header{background:white;border-bottom:1px solid var(--line)}
.wrap{width:min(1340px,94%);margin:auto}
.line,.row{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.line{justify-content:space-between}
.top{padding:15px 0}
.brand{font-size:20px;font-weight:700}
.brand svg{height:34px;width:34px}
small,footer,p{font-size:13px;color:#536b78;overflow-wrap:anywhere}
h1{font-size:23px}h2{font-size:17px}
button,select,input{font:inherit;accent-color:var(--green);color:inherit;min-width:0}
button,select,input[type=text]{padding:7px 12px;background:white;border:1px solid #ccdadd;border-radius:8px;font-size:13px}
button,select,label,summary{cursor:pointer}
button:hover{border-color:var(--green)}
button:disabled{opacity:.45;cursor:default}
button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible{outline:2px solid var(--green);outline-offset:3px}
#export{background:#193641;border-color:#193641;color:white}
#reviewer{width:148px}
.tag{color:#875416;background:#fff5e2;border:1px solid #f1e1be;padding:4px 9px;font-size:12px;border-radius:6px}
.nav{padding:8px 0 18px}
progress{width:118px;height:10px;accent-color:var(--green)}
.panels{display:grid;grid-template-columns:minmax(0,1.8fr) minmax(345px,1fr);gap:20px;align-items:start}
section,aside{background:white;border:1px solid var(--line);border-radius:14px;min-width:0}
aside{position:sticky;top:15px;padding:20px;max-height:calc(100vh - 30px);overflow:auto}
.cap,article{border-bottom:1px solid var(--line);padding:16px 22px}
article:last-child{border:0}
article p{margin:5px 0}
article button{font-weight:600;border:1px solid #c6e3de;padding:2px 9px;color:var(--green)}
article button[aria-pressed=true]{background:#e2f5f0;border-color:var(--green)}
summary{font-size:12px;color:var(--green);width:fit-content}
pre{font:12px/1.55 Consolas,monospace;background:#f4f7f8;padding:10px;white-space:pre-wrap;overflow-wrap:anywhere}
.choices{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:14px 0 10px}
#refs{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:10px 0 16px}
aside label{display:flex;gap:5px;align-items:center;font-size:13px;overflow-wrap:anywhere;padding:7px;border:1px solid var(--line);border-radius:7px}
aside label:has(input:checked){color:var(--green);border-color:var(--green);background:#eefaf7}
.choices label{justify-content:center;padding:9px 1px}
label.flag{border:none;padding:0 0 9px}
label.flag:has(input:disabled){color:#778994}
.refs-head{border-top:1px solid var(--line);margin-top:14px;padding-top:16px}
#answer,#back{display:none}
#notice{font-weight:600;color:#925600;min-height:1.6em;margin-top:6px}
#notice:empty{min-height:0}
footer{padding:16px 0 26px}
@media(max-width:920px){.panels{grid-template-columns:100%}aside{position:static;max-height:none}.top{gap:10px}.cap,article,aside{padding:14px}#answer,#back{display:block}#back{margin-top:12px}}
@media(max-width:550px){.row,.line{gap:8px}.top .row{width:100%}#reviewer{flex:1;width:110px}h1{font-size:20px}.brand{font-size:18px}.nav .row{width:100%;justify-content:space-between}.choices label,#refs label{font-size:12px;gap:3px}button,select,input[type=text]{padding:7px 8px}.panels{gap:12px}#case-select{flex:1}progress{width:72px}}
`

export function buildSheet(role, digest, sheets, synthetic) {
  if (!['A', 'B', 'C'].includes(role) || typeof synthetic !== 'boolean' || typeof digest !== 'string' ||
      !/^[0-9a-f]{64}$/.test(digest) || !Array.isArray(sheets)) throw new TypeError('Invalid review header')
  const seen = new Set()
  const assigned = []
  for (const row of sheets) {
    const code = row && Object.getOwnPropertyDescriptor(row, 'code')?.value
    if (typeof code !== 'string' || Reflect.ownKeys(row).length !== 2 ||
        !/^T-[0-9a-f]{24}$/.test(code) || seen.has(code)) throw new TypeError('Invalid review sheet')
    const input = Object.getOwnPropertyDescriptor(row, 'input')?.value
    verifyFacts(input)
    seen.add(code)
    assigned.push({ code, input })
  }
  const data = JSON.stringify({ role, digest, sheets: assigned, synthetic }).replaceAll('<', '\\u003c')
  const script = [originals, checkAnswers, runSheet].map(fn => fn.toString()).join('\n').replaceAll('\r\n', '\n') +
    '\nrunSheet()'
  const scriptHash = createHash('sha256').update(script).digest('base64')
  const title = role === 'C' ? '独立仲裁' : '独立复核 ' + role
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>TSI Chem · ${title}</title><style>${css}</style></head>
<body><header><div class="wrap top line"><div class="row brand">
<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M20 4 34 12v16l-14 8-14-8V12z" fill="#007d73"/><path d="m6 12 14 8 14-8M20 20v16" stroke="#79ded1" stroke-width="2.5" fill="none"/><circle cx="20" cy="20" r="4" fill="white"/></svg>
TSI Chem <small>${title}</small><span class="tag">${synthetic ? '虚构演练' : '受控资料'} · 离线</span></div>
<div class="row" id="actions"><input id="reviewer" type="text" autocomplete="off" maxlength="24" placeholder="匿名复核人编号" aria-label="匿名复核人编号">
<input id="file" type="file" accept=".json" hidden><button id="restore" data-act="restore">恢复答卷</button>
<button id="export" data-act="export">导出答卷</button></div></div></header>
<main class="wrap"><p id="notice" role="status"></p><div id="workspace">
<div class="line nav"><div class="row"><h1>工艺资料复核</h1><progress id="meter" aria-label="完成进度"></progress><small id="count"></small></div>
<div class="row"><button id="previous">上一例</button><select id="case-select" aria-label="切换案例"></select><button id="next">下一例</button></div></div>
<div class="panels"><section><div class="line cap"><h2>原件与范围</h2><button id="answer">填写判断 ↓</button><small id="code"></small></div><div id="records"></div></section>
<aside id="assessment"><div class="line"><h2>本案判断</h2><button id="clear">清空本案</button></div>
<div class="choices"><label><input type="radio" name="status" value="REVIEWABLE">可提审</label>
<label><input type="radio" name="status" value="NEEDS_REVIEW">待复核</label>
<label><input type="radio" name="status" value="CONFLICT">有冲突</label></div>
<label class="flag"><input type="checkbox" id="critical">标记为关键冲突</label>
<p>资料齐备可提交人工评审，依据不足选待复核，存在明确矛盾选有冲突。关键冲突依据事先约定的标准判定。</p>
<div class="line refs-head"><b>引用原件 · 至少一条</b><small id="chosen"></small></div><div id="refs"></div>
<p>请使用字母开头的匿名编号，最多 24 位，可含数字、短横线和下划线。可分批导出，留空的案例会跳过。</p>
<p>本页不自动保存。关闭前请导出，继续作答时用原答卷恢复。请勿将资料或答卷发送至外部。</p><button id="back">返回顶部切换案例或导出 ↑</button></aside></div></div>
<footer>批次摘要　${digest}<br>仅供独立核查，不构成试验、设备或生产授权。</footer></main>
<script id="data" type="application/json">${data}</script><script>${script}</script></body></html>`
}
