# 按任务查找工具和示例

[项目首页](../README.md) · [安装与上手](getting-started.md) · [框架现状](framework.md)

## DSH 工具速查

在已安装插件的配置中使用。参数是传给工具的 JSON，不需要把文件内容发给模型。工具名和参数以[插件注册代码](../src/dsh/index.mjs)及[证据工具](../src/dsh/evidence.mjs)为准。

| 任务 | 工具 | 可直接使用的参数 |
| --- | --- | --- |
| 中试资料核查 | `tsi_chem_review_demo` | `{"scenario":"transfer"}` |
| [工序交接](scaleup.md) | `tsi_chem_review_scaleup` | `{"scenario":"combined"}` |
| [批次与排程](lineage.md) | `tsi_chem_review_lineage` | `{"scenario":"overdraw"}` |
| [比较候选路线](workbench.md) | `tsi_chem_compare_routes` | `{"targetId":"BA","mode":"cycle","site":"original"}` |
| [多步规划](planning.md) | `tsi_chem_plan_routes` | `{"targetId":"BA","supply":"expand"}` |
| [换商后联动核查](engineering.md) | `tsi_chem_review_engineering` | `{"targetId":"BA","change":"supplier"}` |
| [多步工程档案](verification.md) | `tsi_chem_verify_dossier` | `{"caseId":"V10"}` |
| [档案版本对照](revisions.md) | `tsi_chem_compare_revisions` | `{"from":"R1","to":"R2"}` |
| [变更状态](change.md) | `tsi_chem_review_change` | `{"scenario":"dispute"}` |
| [变更复核建议](assistant.md) | `tsi_chem_assist_change` | `{"caseId":"K055"}` |
| [原件排序](focus.md) | `tsi_chem_rank_evidence` | `{"caseId":"T038"}` |
| [知识卡检索](knowledge.md) | `tsi_chem_search_knowledge` | `{"domain":"equipment","query":"EQ-05"}` |
| [项目快照](projects.md) | `tsi_chem_project_snapshot` | `{"version":2}` |
| [小试比较与研发交接](lab.md) | `tsi_chem_lab_handoff` | `{"caseId":"LAB1"}` |
| [中试工程联审](pilot.md) | `tsi_chem_pilot_review` | `{"caseId":"PIL1"}` |
| [中试变更影响](impact.md) | `tsi_chem_pilot_impact` | `{"caseId":"IMP1"}` |
| [选配 ORD 摘要](ord.md) | `tsi_chem_review_ord` | `{}` |

前三个工具使用各自的固定场景。路线工具提供四个目标，档案版本比较支持 R1 至 R5 中两个不同的版本。公开案例编号为 K001–K072、T001–T054、LAB1–LAB3、PIL1–PIL3 和 IMP1–IMP5。默认加载前 16 个工具，最后一个需要经校验的 ORD 摘要。

**换线、跨厂或换供应商后，哪些证据还能沿用？** 对照虚构项目 `PJ4` 的相邻版本。`IMP1` 展示换线后的缺证，`IMP2` 展示跨厂冲突，`IMP3` 展示冲突解除。在 `IMP4` 中，换供应商直接影响 `T2`（`directSteps`），沿物料关系影响 `T3`（`downstreamSteps`），独立工序 `T1` 不受影响。新增的 4 项缺口在 `IMP5` 补证后解除。用 `evidence` 核对沿用、更新、失效和待复核的数量。`issues` 保留缺口前后状态和证据编号。检查项消失（`removed`）不能计为已解决（`resolved`）。工具仅接受公开编号，自选版本请按[中试变更指南](impact.md)在本地比较。

**小试资料能否支持这次中试评审？** 先核对项目、场地、产线、小试和档案版本，再看 `domains` 中的工艺交接、设备、排程、质量、合规和供应结论。`PIL1` 材料可提审。`PIL2` 的设备证据待核，合规材料仅有回执。`PIL3` 的设备、排程、质量和合规均有冲突。通过 `unresolved` 查看原因和证据编号。工具仅读取三个公开摘要。自己的虚构项目请按[中试联审指南](pilot.md)在本地处理。

**哪几批小试能直接比较？** 在 `LAB1` 中核对 `target` 的检测方法、版本和计量基准。5 批中有 3 批可比，平均含量为 95%。`LB3` 失败，`LB4` 的方法版本不符，两批均保留在 `handoff.pending`。用 `LAB2` 查看全部可比的结果，再用 `LAB3` 查看样本不足时的 `INSUFFICIENT` 和空均值。工具只读三个公开摘要。自己的虚构路线和样品请用[本地小试指南](lab.md)处理。

**如何追踪项目变更？** 将 `version` 依次设为整数 `1`、`2`、`3`，读取虚构项目 `PJ1` 的三份公开摘要。第 2 版切换到 `L2` 线，`changes` 中包含 `request.line`。第 3 版补交 `SR4`，`gaps` 中仍保留 `SR3` 的撤回记录，档案状态仍为 `NEEDS_REVIEW`。自己的项目请用[本地项目命令](projects.md)查看。

## 工作台路线

运行 `npm run workbench` 后打开任一入口。使用离线 HTML 时选择同名页面和案例。

| 入口 | 操作 | 观察结果 |
| --- | --- | --- |
| [中试变更影响](http://127.0.0.1:4196/#impact/IMP1) | 从换线切换到换供应商，再查看补证 | 直接变化如何影响下游工序，哪些证据需要重核 |
| [中试工程联审](http://127.0.0.1:4196/#pilot/PIL1) | 核对小试依据和目标产线，逐项查看工程证据 | 哪些检查仍缺资料，哪些记录存在冲突 |
| [小试比较](http://127.0.0.1:4196/#lab/LAB1) | 打开分支合并路线，核对失败批次和方法版本不符的记录 | 哪些独立批次参与比较，交接时还需说明什么 |
| [项目快照](http://127.0.0.1:4196/#project/2) | 查看 PJ1 第 2 版，切换到第 3 版核对补证 | 换线后哪些来源已撤回，哪些研发活动仍有记录 |
| [多步规划](http://127.0.0.1:4196/#plan/BA/B/expand) | 选择路线 B，检查三个步骤的证据，再切换外购边界 | 规划步骤和上游依据如何改变 |
| [工程联动](http://127.0.0.1:4196/#engineering/BA/B/expand/supplier/original) | 从更换供应商切换到补证，再模拟换线 | B1 的变化如何影响 B2、B3 |
| [档案核查](http://127.0.0.1:4196/#verification/V10) | 对照各工序和全程领用 | 单步平衡仍可能跨步超领 |
| [版本对照](http://127.0.0.1:4196/#versions/R1/R2) | 依次比较换商、补证、超领和换线 | 哪几份原件和下游工序受到影响 |
| [变更评审](http://127.0.0.1:4196/#moc/supplement) | 查看 T1、T2 既有意见的适用范围 | 哪些可沿用，哪些需要重核 |
| [批量案例](http://127.0.0.1:4196/#batch/K055) | 从复合变更进入具体缺口 | 查找原件和责任岗位 |
| [证据追踪](http://127.0.0.1:4196/#knowledge/K001) | 从 X2 跟随领用批号到工序和设备 | 区分当前路径、历史路径和排除原因 |
| [自动评测](http://127.0.0.1:4196/#trial) | 按路线、工厂、设备体系或状态筛选 | 两版排序差异和模型、压力、性能快照 |

## 本地命令

在源码仓库根目录运行。下列命令读取内置示例或版本化知识卡，不会发起模型请求。

```sh
npm run demo -- transfer
npm run scaleup -- combined
npm run lineage -- overdraw
npm run project -- lab LAB1
npm run project -- pilot PIL1
npm run project -- impact-case IMP1
npm run rank -- T038
npm run knowledge -- EQ-05 equipment
npm run benchmark
npm run strategies -- --focus --snapshot
```

`demo` 支持 `baseline`、`transfer`、`conflict` 和 `unknown`。`baseline` 返回 `REVIEWABLE`，`conflict` 返回 `CONFLICT`，其余两项为 `NEEDS_REVIEW`。对照[六个交接场景](scaleup.md)查看多步评审与分项原因。

- **导入与留版**　[Excel 和 JSON](intake.md) · [多批领用](multilot.md) · [版本比较](revisions.md) · [核查模型](verification-model.md)
- **补证与变更**　[岗位分工](review-scope.md) · [协作台](desk.md) · [独立复核](independent.md) · [分歧处理](adjudication.md)
- **排序与评测**　[原件排序](ranking.md) · [关联排序](automatic.md) · [多领域排序](multidomain.md) · [跨领域路径](knowledge-links.md) · [离线计分](ranking-eval.md) · [性能基准](performance.md)
- **演练与历史记录**　[批量验证](batch.md) · [K 案例](challenge.md) · [T 案例](trial-cases.md) · [对话验证](dialogue.md) · [旧版三策略对照](strategies.md) · [历史试评工具](trial.md)

当前自动评测不需要人工或模拟人工答卷，两类指标留空。模型辅助仅支持内置公开演练。查看[使用条件和回退规则](focus.md)后再决定是否单独启用。
