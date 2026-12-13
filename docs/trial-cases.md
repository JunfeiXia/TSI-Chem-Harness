# P4.8 · 多工厂交叉试评案例

54 份虚构档案各有一份基线和一份变更稿，共 108 份标准输入。目的在于核对不同工序拓扑、工厂和设备体系下的证据判断及引用。每对输入属于同一档案，各对之间不共享版本历史。编号 T001–T054 在设计时一次打乱，顺序固定。档案号为 E501–E554。输入只描述匿名批次、账面质量、测量区间与凭据，不含具体物质、反应条件或生产配方。

**本页供协调人和开发者核对，含参考结论。** 正式试评时只向各席位发放对应的独立表单。不要同时分发本页、案例源码、计分报告或其他席位的记录。公开的虚构案例无法保证参与人此前没有见过答案。

## 交叉设计

三条路线、三个工厂和两套设备体系完全交叉，形成 18 个组合。每个组合各有一例可提审、一例待复核和一例冲突。每组还交错使用三个库存倍率，避免同组重复使用相同的基线数量。每条路线内，每个倍率下的三个预期状态各出现两次。

| 路线 | 领用拓扑 | 来料与领用 | 岗位任务 |
| --- | --- | --- | ---: |
| R1 | 两步串联。T1 的产出 G1 供 T2 全部领用。 | 3 批、4 笔 | 10 |
| R2 | 两步并行，共同领用 B1。两份产出 G1、G2 与第四批来料在 T3 合批。 | 4 批、7 笔 | 14 |
| R3 | T1 产出 G1，T2 和 T3 分领，产出的 G2 和 G3 再交给 T4 合批。 | 4 批、8 笔 | 18 |

- **工厂 S1、S2、S3** 采用不同的基线产线 L11、L22、L33，核查时段分别在 2027 年 2 月、5 月、8 月。三地的资产和供应商均用各自的匿名编号。
- **体系 A** 每步分配独立设备，容量区间以升记录。**体系 B** 首末两步引用同一台宽范围设备，其他步骤使用独立设备，能力按毫升登记。每一步的归一化能力区间都与体系 A 有差别。系统逐步核对设备凭据，复用资产不等于完成排程或清场验证。
- **变更内容** 包括新来源和新批号、资质覆盖期、跨步分配、复测方法、工序收支、设备换型与检验、产线变更、合规范围和复合问题。每案均有与预设关键原件相关的实质变化。

## 如何复现

在开源包根目录执行 `node --test test/trial-cases.test.mjs`。测试覆盖三组冻结摘要、交叉组合、工序依赖、设备差异、首次结果重放，以及 54 个临时变更依次换版后生成的 108 份双席位证据包。证据包校验只检查分发范围与引用可见性，不生成真人答卷。

[案例提供器](../src/providers/trial.mjs)的 `trialCases()` 每次返回独立副本。每项仅包含 `id`、`route`、`plant`、`system`、`before`、`after` 和 `expected`。前后两份输入采用 [tsi.intake/1](intake.md)。预设答案明确列出状态 `status`、阻断编号 `blocks`、全部未通过编号 `unresolved` 以及 1–3 份关键原件 `refs`。阻断项也包含在未通过项中。关键原件是为计分预先挑选的依据样本，不能替代完整证据链。

预期清单在首次执行复核引擎前逐例声明。构造虚构凭据时仅用 `lotScopes` 填写基线和明确新增的范围键。预期判断不读取复核、差异、评分或辅助提示输出。范围键生成与被测系统共用实现，此试评无法独立验证摘要算法。规则依据见[多批次核查](multilot.md)和[交接判据](verification-model.md)。

## 冻结记录

摘要均为按案例编号升序，以 `JSON.stringify` 生成紧凑 JSON 后按 UTF-8 计算的 SHA-256。输入摘要只移除每项 `expected`，答案摘要只保留 `{id, expected}`。文件换行、缩进及字段顺序均影响字节摘要。

| 首次比对前冻结内容 | SHA-256 |
| --- | --- |
| 全部案例 | `694e4d388a7ab2b61252e1d90a87304527243bdc044a8287a9ee48daba6624e6` |
| 仅输入与分组 | `e2ca150ee695e587cfc627e79d20252d642251ddbfcb48c5a4f325a4611c9391` |
| 仅编号与参考清单 | `443b71bfcb4b0b1f256432c16c9c10a17c38f565611ad214deb416580f15294c` |

首次比对时 54 份基线全部为 `REVIEWABLE`。目标的状态、阻断编号与未通过编号在 54 对中均与清单一致，无差异项，未改动预期。18 例可提审、18 例待复核、18 例冲突。累计 72 个未通过项，其中 29 个阻断。预设的 154 条关键原件引用不计入该次规则一致性结果。

首次比对结果按 `{id, before, status, blocks, unresolved}` 字段顺序记录，其中 `before` 是基线状态，两个编号数组均按字符串排序。记录数组的 SHA-256 为 `6f2bae30bb3ff6347c1a9579b6de1025f2b7d725991607152db3780b801be0d5`。摘要用于重放核对，不能提供外部时间戳或独立见证。规则与清单一致也无法证明辅助提示改善了真实评审。

<details>
<summary>查看首次逐例比对结果（含参考结论）</summary>

为便于核对，下表将未通过项分为阻断与其他未通过两列。两列合并去重排序后即为 `unresolved`。

| 案例 | 目标状态 | 阻断 | 其他未通过 |
| --- | --- | --- | --- |
| T001 | NEEDS_REVIEW | — | `equipment.inspection.T2`、`equipment.inspection.T3` |
| T002 | NEEDS_REVIEW | — | `impurity.N1` |
| T003 | CONFLICT | `balance.allocation.B1` | `supply.qualification.X3` |
| T004 | NEEDS_REVIEW | — | `compliance.scope`、`equipment.fit.T2`、`supply.qualification.X3` |
| T005 | CONFLICT | `impurity.N3`、`impurity.N5` | — |
| T006 | CONFLICT | `balance.allocation.G2` | — |
| T007 | NEEDS_REVIEW | — | `equipment.fit.T2`、`supply.qualification.X2` |
| T008 | CONFLICT | `compliance.scope`、`supply.qualification.X2` | — |
| T009 | NEEDS_REVIEW | — | `compliance.scope`、`equipment.inspection.T1` |
| T010 | CONFLICT | `supply.source.X3` | `balance.allocation.B3`、`impurity.N4` |
| T011 | REVIEWABLE | — | — |
| T012 | REVIEWABLE | — | — |
| T013 | CONFLICT | `equipment.fit.T2`、`equipment.inspection.T1` | — |
| T014 | NEEDS_REVIEW | — | `equipment.fit.T1` |
| T015 | NEEDS_REVIEW | — | `balance.allocation.B1`、`compliance.scope`、`impurity.N1`、`supply.source.X1` |
| T016 | CONFLICT | `equipment.fit.T2`、`equipment.inspection.T1` | — |
| T017 | REVIEWABLE | — | — |
| T018 | REVIEWABLE | — | — |
| T019 | REVIEWABLE | — | — |
| T020 | CONFLICT | `impurity.N1`、`supply.qualification.X3` | — |
| T021 | NEEDS_REVIEW | — | `compliance.scope`、`equipment.fit.T4` |
| T022 | CONFLICT | `compliance.scope`、`equipment.inspection.T4` | — |
| T023 | NEEDS_REVIEW | — | `equipment.fit.T2`、`equipment.inspection.T3` |
| T024 | NEEDS_REVIEW | — | `impurity.N1`、`supply.qualification.X1` |
| T025 | CONFLICT | `balance.step.T1` | — |
| T026 | REVIEWABLE | — | — |
| T027 | REVIEWABLE | — | — |
| T028 | CONFLICT | `impurity.N3` | — |
| T029 | CONFLICT | `balance.allocation.G3`、`balance.step.T4`、`supply.qualification.X1` | — |
| T030 | REVIEWABLE | — | — |
| T031 | REVIEWABLE | — | — |
| T032 | NEEDS_REVIEW | — | `equipment.fit.T1`、`equipment.fit.T4` |
| T033 | CONFLICT | `balance.allocation.G1`、`equipment.inspection.T4` | — |
| T034 | CONFLICT | `impurity.N1`、`impurity.N3` | — |
| T035 | REVIEWABLE | — | — |
| T036 | CONFLICT | `compliance.scope` | `equipment.inspection.T2` |
| T037 | REVIEWABLE | — | — |
| T038 | NEEDS_REVIEW | — | `compliance.scope`、`equipment.fit.T2`、`equipment.fit.T3`、`equipment.inspection.T2` |
| T039 | REVIEWABLE | — | — |
| T040 | NEEDS_REVIEW | — | `balance.allocation.G2`、`supply.qualification.X4` |
| T041 | CONFLICT | `impurity.N5` | `impurity.N6` |
| T042 | REVIEWABLE | — | — |
| T043 | REVIEWABLE | — | — |
| T044 | NEEDS_REVIEW | — | `balance.allocation.B1` |
| T045 | NEEDS_REVIEW | — | `compliance.scope`、`equipment.inspection.T2` |
| T046 | CONFLICT | `balance.allocation.B3` | — |
| T047 | CONFLICT | `equipment.fit.T3`、`equipment.fit.T4` | `compliance.scope` |
| T048 | NEEDS_REVIEW | — | `compliance.scope`、`supply.qualification.X3` |
| T049 | NEEDS_REVIEW | — | `impurity.N5` |
| T050 | REVIEWABLE | — | — |
| T051 | REVIEWABLE | — | — |
| T052 | NEEDS_REVIEW | — | `compliance.scope`、`supply.qualification.X2` |
| T053 | REVIEWABLE | — | — |
| T054 | REVIEWABLE | — | — |

</details>
