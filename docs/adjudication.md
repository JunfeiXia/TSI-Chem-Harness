# P4.4 · 两位复核人独立标注与分歧仲裁

此流程用于评估只读检查的判断与证据定位。开始时可以没有参考结论。案例冻结、两份独立答卷、分歧仲裁和系统预测各自保存。代码中的示例和自动测试均为虚构演练，未获得独立专家的标注成绩。

## 协调人如何准备

1. 在受控工作区确认数据使用授权并脱敏。先按[事实模型](verification-model.md)核对输入结构与原件编号。不要把真实名称、工厂地址、配方、自由文本或生产档案提交到公开仓库。匿名编号、时间组合及资料内容仍可能让熟悉项目的人认出案例。
2. 在查看评测结果前固定样本、时间分界、关键冲突定义和预测版本。每个案例包含 `id`、`date`、`source`、`family`、`input` 五个字段。前四个字段用于协调与分组，`input` 只含脱敏事实。原件借助唯一的 `ref` 定位。
3. `date < cutoff` 列入开发组，其余列入留出组。同一来源或同一产品族不可跨组，比较前统一字符宽度与大小写。日期按有效的 `YYYY-MM-DD` 输入。重复案例编号、仅对象键顺序不同的重复证据、预期标签或不唯一的原件编号会被拒绝。改编号、改数组顺序或近似复本仍要由协调人排查。
4. 使用保密的随机种子生成两套独立编码。分别向复核人 A、B 提供各自的 `sheets.A`、`sheets.B` 与同一个 `digest`。每行仅含盲码 `code` 和 `input`。两人不得看到协调人映射、系统预测、对方答卷或历史结论。随机种子、`key`、预测及输出明细仅供协调人保管。

## 源码接口

在源码仓库的 Node.js 模块中导入 `tools/evaluation/adjudication.mjs`。下例使用一个虚构双步样本展示收卷过程。生产性评测应先由调用方核查真实输入的字段边界，并在独立工作区冻结预测。

```js
import { randomBytes } from 'node:crypto'
import { prepareReview, evaluateReview } from './tools/evaluation/adjudication.mjs'
import { verificationFixture } from './src/providers/verification.mjs'

const cases = [{ id: 'E1', date: '2026-03-01', source: 'SRC1', family: 'G1',
  input: verificationFixture() }]
const { key, sheets, digest } = prepareReview(cases, '2026-03-01', randomBytes(32).toString('hex'))
const A = { reviewer: 'R1', digest, answers: [
  { code: sheets.A[0].code, status: 'REVIEWABLE', critical: false, refs: ['R1', 'R2'] }
] }
const B = { reviewer: 'R2', digest, answers: [
  { code: sheets.B[0].code, status: 'NEEDS_REVIEW', critical: false, refs: ['R2'] }
] }
const predictions = [{ id: 'E1', status: 'REVIEWABLE', refs: ['R1', 'R2'] }]
const { disputes } = evaluateReview(key, { A, B })
const C = { reviewer: 'R3', digest, answers: [
  { code: disputes[0].code, status: 'REVIEWABLE', critical: false, refs: ['R1', 'R2'] }
] }
const { rows, scores } = evaluateReview(key, { A, B, C }, predictions)
```

## 复核与仲裁

- 每位复核人仅使用自己的盲码。匿名标识 `reviewer` 由英文字母开头，最多 24 位，仅含字母、数字、下划线和短横线。A、B、C 的标识忽略大小写后必须互异。每次传入当前的完整答卷集合。尚未交卷时省略角色或对应答案，不用占位标签。
- `REVIEWABLE` 表示可提交人工评审，`NEEDS_REVIEW` 表示资料还不足以确认，`CONFLICT` 表示存在明确冲突。只有冲突允许标记 `critical: true`。每份判断须引用至少一条本案原件，不能引用其他案例的编号、重复编号或虚构编号。预测可明确给出空数组表示未提供引用。
- 缺任一初审答卷为 `pending`。A、B 的状态、关键标记和引用集合均相同为 `agreed`，否则为 `disputed`。引用先后顺序不影响一致性。同一状态下选取的原件不同也保留分歧，防止自动合并掩盖证据差异。
- 只把 `disputes` 与 `digest` 提供给第三人 C。清单只含未仲裁的分歧案例、第三套独立编码和原始事实。C 不能回答一致或缺卷案例。仲裁后标记 `adjudicated`，允许 C 给出新的独立判断。`rows[].votes` 始终保留原判断。
- 评测时重算 `key` 的 SHA-256 并比对每份答卷的批次摘要。摘要覆盖事实、分组和编码，可检出误改。它不校验身份或证明对方看到的文件没有被替换。协调人应分开管理收发权限，核实原件、答卷、角色及封存时间，并另存预测和标注版本。

## 如何读分数

`scores.development` 与 `scores.holdout` 分开统计。未决、分歧及缺失预测不能计为命中，也不进入匹配率分母。

| 指标 | 口径 |
|---|---|
| `total`、`pending`、`disputed`、`agreed`、`adjudicated` | 组内总量及四种互斥状态 |
| `resolved`、`predicted`、`scored` | 已有最终判断数、已有预测数、两者同时具备的案例数 |
| `coverage`、`exact` | 覆盖率为 `scored / total`，空组返回 `null`。状态匹配率为 `exact / scored` |
| `conflictMisses`、`criticalMisses` | 冲突被报为待核或齐备的次数，以及其中关键冲突的次数 |
| `falsePasses`、`severeFalsePasses` | 待核或冲突被判齐备的次数，以及其中关键冲突的次数 |
| `falseRejections`、`needsReview` | 齐备被判冲突的次数，以及系统预测为待核的总次数 |
| `referenceHits`、`referenceTotal`、`referencePredicted` | 每案参考与预测引用交集数之和、参考引用总数、预测引用总数。后两者分别作为引用召回率与精确率分母 |

分歧判断保留完整引用集合。计算原件定位命中时，双方均排除通用的申请编号 `input.scope.ref`，避免仅引用申请就能命中。所有比率的分母为零时应报告「暂无可评样本」。命中原件编号仍需人工检查证据含义。应同时报告覆盖率与未决项，避免只在最容易取得一致的案例上展示匹配率。
