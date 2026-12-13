// SPDX-License-Identifier: Apache-2.0
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { demoInput } from '../../src/dossier.mjs'
import { lotScopes } from '../../src/core/multilot.mjs'
import { appendRevision } from '../../src/core/revisions.mjs'
import { changePacket, submitChange } from '../../src/core/change-store.mjs'
import { reviewRoles } from '../../src/core/review-scope.mjs'
import { buildDesk } from '../../src/core/desk.mjs'
import { renderDesk } from '../../src/workbench/desk.mjs'
import { renderOpinion } from '../../src/workbench/opinion.mjs'
import { renderBallot } from '../../src/workbench/ballot.mjs'

const scenarios = ['trial', 'rework', 'dispute', 'closed', 'stale', 'supplement', 'ready']
const write = (path, text) => writeFileSync(path, text, { flag: 'wx', mode: 0o600 })
const mkdir = path => mkdirSync(path, { mode: 0o700 })

// Re-key only the public synthetic fixture. An R1 record must stay tied
// to R1 after cloning, even when carried forward into R2 or R3.
function copies(dossierId) {
  const inputs = ['R1', 'R2', 'R3'].map(demoInput)
  const keys = new Map()
  for (const { tables } of inputs) {
    const before = lotScopes(tables)
    tables.scope[0].dossierId = dossierId
    const after = lotScopes(tables)
    keys.set(before.line, after.line)
    for (const step of tables.steps) keys.set(before.steps[step.ref], after.steps[step.ref])
  }
  for (const { tables } of inputs) {
    for (const record of [...tables.equipment, ...tables.compliance]) {
      if (!keys.has(record.scopeKey)) throw new Error('未知演练范围')
      record.scopeKey = keys.get(record.scopeKey)
    }
  }
  return inputs
}

function populate(store, scenario, n) {
  const dossierId = 'E' + n
  const inputs = copies(dossierId)
  const group = n % 2 ? '1' : '2'
  const team = { owner: 'O' + n, research: 'R' + group, process: 'P' + group, equipment: 'D' + group,
    quality: 'Q' + group, ehs: 'H' + group, procurement: 'S' + group,
    A: 'V' + group + '1', B: 'V' + group + '2', C: 'V' + group + '3' }
  let parent = null
  let state
  let notes = 0
  function save(version) {
    const { revision } = appendRevision(store, inputs[version - 1], parent)
    if (!revision.synthetic || revision.version !== version ||
        revision.status !== (version === 2 ? 'NEEDS_REVIEW' : 'REVIEWABLE')) throw new Error('演练档案状态不符')
    parent = revision.hash
    return parent
  }
  function send(command) {
    state = submitChange(store, dossierId, state?.head ?? null, command)
  }
  function collect() {
    for (const role of reviewRoles) {
      const items = state.tasks.filter(t => t.role === role && !t.opinion).map(t => ({
        task: t.id, digest: t.digest, verdict: t.unresolved.length ? 'REWORK' : 'ACCEPT',
        reason: t.unresolved.length ? 'MISSING' : 'SUPPORTED', refs: t.refs, noteRef: 'OP' + n + ++notes
      }))
      if (items.length) send({ type: 'opinion', binding: state.binding, role, reviewer: team[role], items })
    }
  }
  function vote(seat, accept) {
    const { code } = changePacket(store, dossierId, seat)
    send({ type: 'vote', answer: { code, reviewer: team[seat], status: accept ? 'REVIEWABLE' : 'NEEDS_REVIEW',
      refs: accept ? ['J2', 'Z4'] : ['X2', 'Z2'] } })
  }

  const from = save(1)
  save(2)
  if (['trial', 'closed', 'ready'].includes(scenario)) save(3)
  send({ type: 'open', id: 'M' + n, requestRef: 'REQ' + n, reason: 'SUPPLIER', from, to: parent, team })
  if (scenario === 'trial') return dossierId
  if (scenario === 'stale') {
    vote('A', false)
    save(3)
    return dossierId
  }
  if (state.after.version === 2) {
    collect()
    vote('A', false)
    vote('B', false)
    if (scenario === 'rework') return dossierId
    send({ type: 'advance', owner: team.owner, binding: state.binding, to: save(3), responseRef: 'FIX' + n })
  }
  vote('A', true)
  if (scenario === 'supplement') return dossierId
  collect()
  vote('B', scenario === 'ready')
  if (scenario === 'closed') {
    vote('C', true)
    send({ type: 'close', owner: team.owner, binding: state.binding, recordRef: 'END' + n })
  }
  return dossierId
}

function demo(out) {
  const store = join(out, 'store')
  const forms = join(out, 'forms')
  mkdir(out)
  mkdir(store)
  mkdir(forms)
  const ids = scenarios.map((scenario, i) => populate(store, scenario, i + 1))
  const desk = buildDesk(store, ids)
  for (const role of reviewRoles) write(join(forms, role + '.html'), renderOpinion(changePacket(store, 'E1', role)))
  for (const [seat, person] of [['A', 'V11'], ['B', 'V12']]) {
    write(join(forms, person + '.html'), renderBallot(changePacket(store, 'E1', seat)))
  }
  write(join(out, 'desk.html'), renderDesk(desk))
  write(join(out, 'README.md'), `# 多档案协作试用

本目录仅含虚构演练数据。E1 可独立试填，E2 至 E7 含程序模拟的评审或答卷。统计仅用于测试工作流。

1. 在浏览器打开 desk.html。选择“设备”和“仅待办”，再展开结果查看 E1 与 E6 的任务。
2. E1 尚未交卷。协调人分别发放 forms 目录中的六份岗位表和两份独立复核表。V11 与 V12 各自只接收同名文件，使用各自的匿名编号。避免向复核人共享整个目录。
3. 文件下载后，由协调人从开源包根目录执行下列 PowerShell 命令。将变量替换为实际演练目录和单份回收文件。提交前请先核对变更编号、目标版本和当前轮次。

    $demo = '../team-demo'
    $store = Join-Path $demo 'store'
    $answer = '../returned/answer.json'
    $state = node src/change-cli.mjs status $store E1 | ConvertFrom-Json
    $state | Select-Object id,round,after,stage,stale,head
    node src/change-cli.mjs submit $store E1 $state.head $answer

每次收卷前重新查看状态。原页面不会自动更新。使用新文件名导出下一份快照。

    node src/change-cli.mjs desk $store (Join-Path $demo 'updated.html') E1 E2 E3 E4 E5 E6 E7

E2 待整改，E3 补证后待仲裁，E4 已仲裁关闭，E5 版次过期，E6 补证后待复审，E7 待登记关闭。请按开源包 docs/desk.md 中的说明核对流程。store 包含协调人密钥、答卷和日志，须单独受控保存。
`)
  return { synthetic: true, authorized: false, ids, summary: desk.summary }
}

const args = process.argv.slice(2)
if (args.length !== 1 || !args[0].trim()) {
  console.error('node tools/evaluation/desk-demo.mjs NEW_DIR')
  process.exitCode = 2
} else {
  try {
    console.log(JSON.stringify(demo(args[0]), null, 2))
  } catch (error) {
    console.error(error.code === 'EEXIST' ? '目录或文件已存在，请选择新目录' : '演练未完成，请检查目录、权限及版本链')
    process.exitCode = 2
  }
}
