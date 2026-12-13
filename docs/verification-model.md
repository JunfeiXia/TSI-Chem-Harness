# P4.4 · 多工序工程事实核查

适用于一份已做来源审查和脱敏的历史台账，核对同一条链上的质量、指定杂质、设备和范围证据。输入包含已记录的量和结论。程序不估算工艺参数、不推算下游杂质含量，也不判定实际许可或放行资格。

## 在本机复算

以下命令在源码仓库根目录运行。安装包中可以从 `tsi-chem-harness/core` 导入同名函数。

```sh
node --test test/verification.test.mjs
node --input-type=module -e "import { verificationDemo } from './src/index.mjs'; console.log(JSON.stringify(verificationDemo('V01').facts, null, 2))"
```

第二条命令打印完整的双步虚构样例。以下代码演示核查中间批的接收区间。

```js
import { verificationDemo, verifyFacts } from './src/index.mjs'

const { facts } = verificationDemo('V01')
facts.steps[0].output.assay.bounds = [2, 4]
const report = verifyFacts(facts)
console.log(report.status) // NEEDS_REVIEW
console.log(report.findings.find(f => f.id === 'impurity.T2.1'))
```

T1 的虚构中间批 B2 测得色谱面积区间为 2% 至 4%，T2 接收范围为 0% 至 3%，两者部分重叠。检查项 `impurity.T2.1` 返回 `CONDITIONAL`，引用 F1、R2、R1，可在同份输入的 `ref` 中回查申请、接收方及来源方。

仅向 `verifyFacts` 传入 `facts`。预计结论、标签、盲评编号、评分和授权信息均应留在外层。模型工具只能按公开案例编号调用演练。不要将未脱敏数据、企业原件、真实批号或授权凭据写入仓库。

## 输入边界

这是一个封闭的 JSON 对象。顶层键仅可为下表五项。申请和工序列表是结构必需项。缺证的记录可省略或写成 `null`，空的供应或合规列表也按缺证处理。已经提供的记录必须具备可定位的 `ref`。

| 字段 | 内容 |
|---|---|
| `scope` | `ref`、场地 `site`、产线 `line`、流程版本 `process`、供应商 `supplier`、起始批次 `lot`、规格版本 `spec`、起止日 `start` 和 `end`，全部必填 |
| `source` | 起始批次核验记录。包含 `supplier`、`spec` 和下文的产出批次字段 |
| `supply` | 供应核验记录数组。按 `supplier`、`lot`、`spec` 及有效期匹配 |
| `compliance` | 合规核验记录数组。按 `scope` 全部六项身份及有效期匹配。这里只核对一项已选定的综合审查结论，未逐条判断法规适用性 |
| `steps` | 2 至 16 步，按先后顺序列出。每步必须有唯一 `id`、`ref` 及 1 至 16 个输入位置 |

所有核验记录（含工序、能力与检验记录）都使用 `ref`、复核人代号 `reviewer`、`state`、`withdrawn` 四项字段。仅 `verified` 且有复核人、明确未撤回的记录能支持肯定结论。未核可用 `pending`，适用范围内有归属且未撤回的 `rejected` 保留否决。有效期采用 `from` 和 `until` 两端均包含的日期区间，范围重叠时有效否决优先。多个同时适用的认可结论需核实唯一性，程序不拼接时段。申请 `scope` 只提供本次核对范围。

| 步骤字段 | 约定 |
|---|---|
| `inputs[]` | 各位置含来源批号 `lot`、`amount`、`unit` 和杂质接收区间 `accept`。同一批次的多次使用均计入总分配 |
| `output` | 一个产出批次，含 `lot`、`amount`、`unit` 和该批次的实测杂质区间 `assay`。每个批号只能有一个来源。末步产物不再向下传递 |
| `residue` | 已记录的余料，含 `amount`、`unit`。无余料时明确填零。此模型不将余料重新计入库存 |
| `asset`、`demand` | 拟核设备代号和工作容积需求区间。区间用 `bounds` 和 `unit` |
| `capability` | 能力核验记录，含全部六项范围身份、设备 `asset`、工序 `step`、`bounds` 和 `unit`。只用同一份记录覆盖联合范围 |
| `inspection` | 检验记录，按 `site`、`line`、`asset`、有效期单独核对。变更供应商不自动使原线设备检验失效 |

代号由 1 至 4 个大写英文字母和 1 至 8 个数字组成。日期采用真实日历格式 `YYYY-MM-DD`。每组核验记录最多 16 项。输入质量和杂质读数可用非负整数或十进制字符串，整数部分至多 12 位，小数部分至多 6 位。未知键、非匿名格式、非法日期、重复原件号、重复来源批号或工序号按结构错误抛出 `TypeError`。格式约束不提供脱敏、签名或权限验证，录入方仍需检查对应的证据和授权。

## 各领域如何判定

- **质量收支**沿用[批次台账](lineage.md)的整数刻度。各笔均为同一口径的质量，用 mg、g 或 kg。每步输入合计应等于产出加余料，起始批和各中间批按批号跨步骤累计。已核实的分配小计超过已核实库存即有冲突，去向不全时待核。所有输入必须来自此前批次。此模型适用于一条起始批到一个末批的完整记账范围，不支持补录反应物、隐含损耗、干湿基互换或化学计量推算。
- **杂质传递**逐个位置核对来源 `assay` 与接收 `accept`。两者均含杂质代号 `analyte`、方法 `method`、`unit` 为 `%` 和闭区间 `bounds`。这里只支持指定单项杂质的色谱面积百分比，要求同一批次、同一杂质和同一方法。方法不一致报告接口冲突，不能解释成含量超标。完全包含、部分重叠和无交集沿用[交接判据](scaleup.md)。缺实测待核，不能以其他批次或投影填补。末批没有下游接收要求，不做终产品质量判定。
- **设备条件**以正整数 L 或 mL 比较需求和可用区间。检验有效期仅覆盖部分申请时段时保留部分覆盖，完全不相交时待核。历史记录范围不符时，不用旧能力区间判定当前设备冲突。
- **供应与合规**分别核对来源批次、供应证明和范围结论。旧范围的认可和否决都不能移植到新范围。局部核对仍保留，便于分辨失效范围。

`tsi.verification/1` 报告包含逐项 `findings`、分域 `domains` 和总状态 `status`。每条检查带 `step`、`reason` 和原件号列表 `refs`。任一 `BLOCK` 产生 `CONFLICT`，否则有 `UNKNOWN` 或 `CONDITIONAL` 时为 `NEEDS_REVIEW`，全部 `PASS` 时才是 `REVIEWABLE`。它只说明所给资料在模型内通过核对。报告始终为 `authorized: false`。
