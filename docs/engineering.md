# P4.3 · 多步路线联动评审

如需核对批次分配、单步质量收支或杂质接收记录，请使用 [P4.4 独立档案核查](verification.md)。两个模块各用自己的演练档案，不会自动继承另一套样本的结论。

用同一个结构方案逐项核对供料、工艺交接、设备、合规和追溯。每份报告含 A、B、C 三条候选。所有项目记录都是虚构的，`REVIEWABLE` 只表示演练清单齐备，可以交给人复核。检查不会确认化学可行性、工程安全、法规适用性或生产授权。

## 从一个变更开始

在仓库根目录执行 `npm run workbench`，打开[乙酸苄酯 B 路线换供应商](http://127.0.0.1:4196/#engineering/BA/B/expand/supplier/original)。也可导出[离线工作台](workbench.md)，在「多步规划」选中 B 并进入「联动评审」。

1. 选「自制酸」「原产线」「换供应商」。酸的上游来料从 V1 换成 V2。B1 的供应资质、小试依据、中试投影、设备适配需要复核。B2 与 B3 本步资料齐备，但都受 B1 影响。点 B3 可对照本步与含上游两项结果。
2. 展开「整线、共享资源及合规」。整线顺序、共享能力、主体、风险材料和外送档案均需复核。B1 检验仍覆盖原设备与排期。本例共 9 项缺口，可查看岗位、动作和原件。
3. 选「供应商补证」。针对 V2 的新批次提供独立的原线交接、设备及合规档案。A、B 恢复可提审。选「模拟换线」，新配置、路径和排口超出原档案，三条候选均需复核。点「范围对照」查看申请与档案的差异。
4. 选「改规格」。该独立情景使用 V1 和 S2。自制边界下，小试质量区间符合要求，色谱面积区间与新规格无交集。即使换线后投影待核，小试冲突仍保留。再选「外购酸」，缺少对应外购样品，原自制样品不能用来否决新批次。
5. 选 C 查看两个酸输入位置。它们共用一份分配记录，各有独立的接收规格与中试投影。切换到外购后少一个上游步骤，步骤按操作和产物重新对应。出现次数不等于物料用量。

「导出报告」下载当前三条候选的完整 JSON。导航中的「路线比较」「批次谱系」「设备排程」「合规评审」「证据库」保留独立的 P2/P3 演练及原有评分。多步联动的合规项请从**联动评审页**进入。旧演练得分不参与本页的可提审判定。

## 宿主与核心

只读工具 `tsi_chem_review_engineering` 接受下列固定选项。示例调用参数为 `{"targetId":"BA","supply":"expand","change":"supplier","site":"original"}`。

| 参数 | 可选值 | 说明 |
|---|---|---|
| `targetId` | `BA`、`EB`、`MS`、`PA` | 必填，与[结构规划](planning.md)共用目标 |
| `supply` | `expand`、`buy-acid` | 默认自制酸，管控其上游来料。外购时直接管控酸 |
| `change` | `baseline`、`supplier`、`spec`、`requalified` | 默认基准。换供应商、改规格、供应商补证是可切换的独立快照，不累计编辑 |
| `site` | `original`、`transfer` | 默认原线，换线在同一虚构场地进行 |

工具只返回结果简表。每条路线展示至多 8 项缺口，超限时 BLOCK 优先。`remainingGaps` 是未展示数。摘要对应完整报告，简表无法独立重算摘要。需要全部原件时使用页面导出或本机核心。

```js
import { reviewEngineering } from 'tsi-chem-harness/core'

const report = reviewEngineering('BA', { change: 'supplier' })
const b = report.routes.find(r => r.id === 'B')
console.log(report.eligible, b.impact.changed)
console.table(b.steps.map(({ id, local, chain, upstream }) => ({ id, local, chain, upstream })))
console.table(b.gaps.map(({ id, step, status, reason, owner }) => ({ id, step, status, reason, owner })))
```

## 证据如何传递

- `planDigest` 对应 `planRoutes` 的结构计划。文献与可选 ORD 命中仅属于规划证据，不会改变交接或签批结论。`links` 按输入位置关联物质标识、批次、方法、上游工序和接收方。每个位置分别比较小试实测与中试投影，沿用[交接判据](scaleup.md)。mg 与面积百分比分列，均为虚构质控样品的读数。
- `assets` 按操作模板和产物标识绑定工序。直接使用变更来料的工序需重新核对适配，设备检验单独按资产和排期检查。整线、共享能力与合规使用各自的范围字段。`scope.historical` 保存原件适用范围，换线不改写旧结论。
- `local` 只汇总当前步骤。`upstream` 列出依赖链上本步未通过的祖先，`chain` 合并这些原因。`global` 单列整线及独立前提。所有检查均通过才进入 `eligible`，任一 BLOCK 为 CONFLICT，存在 UNKNOWN 或 CONDITIONAL 则至少待复核。全线检查的 `step` 为 `null`。不通过的检查都保留在 `gaps`，不因已有否决而停止后续检查。
- `findings[].refs` 在当前路线的 `records` 内定位。`impact` 比较同一目标与候选的步骤映射及分项状态。`reference` 通常是原线自制基准，补证时改用同一产线与供料边界下待补证的 V2 方案。`previousSource.ref` 指向参照方案的申请。状态未变不能证明原签批可沿用。
- `digest` 用 SHA-256 对去掉最外层摘要后的 JSON 按原字段顺序计算。路线摘要覆盖完整报告头（不含 `routes`、`eligible`、`digest`）及该路线去摘要后的 `route` 对象。摘要仅用于版本比对，不提供身份认证。

## 回归范围

`node --test test/engineering.test.mjs test/materials.test.mjs test/plant.test.mjs` 覆盖 4 个目标、2 种采购边界、4 个变更场景和 2 条产线。64 份报告共 192 个候选结果，24 个可提审、140 个待复核、28 个冲突。数量反映设计的测试矩阵，不能用于估计真实通过率。

原线自制基准的 C 路线分别保留 BA 装置否决、EB 风险材料仅有回执、MS 设备工作容积部分覆盖、PA 独立回收复核未结。PA 只引用[匿名台账](lineage.md)的回收前提，未将其当成结构路线的真实物流。超出适用范围的旧否决保留原件并转待核。

当前没有接入供应商、库存、真实设备台账或法定许可系统。未验证物料守恒、工艺窗口、热安全、整厂并发排程及现场可实施性。`synthetic: true`、`authorized: false` 始终保留。
