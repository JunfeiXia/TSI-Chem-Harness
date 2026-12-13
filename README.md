# TSI Chem Harness

面向有机合成与精细化工研发的 DeepSeek Harness 只读插件。`0.1.0-alpha.16` 默认提供十二种工具，配置 ORD 摘要后共十三种。

- **[P4.12 设备与来料原件定位](docs/focus.md)** 通过[跨领域路径](docs/knowledge-links.md)追溯来料、工序、设备和范围证明，在[工作台](http://127.0.0.1:4196/#knowledge/K001)对照当前与历史档案。180 对新编虚构档案的前三条命中从 369/488 升至 371/488，首条持平。新增 DeepSeek 辅排保护和[串并行性能基准](docs/performance.md)。

- **[P4.11 多领域证据排序](docs/multidomain.md)** 在 150 对新编未公开虚构档案上，前三条关键原件覆盖从 264/329 到 274/329。[压力测试](docs/stress.md)覆盖 4,096 组组合变更。[DeepSeek 三策略对照](docs/strategies.md)仅使用公开练习，合并后未超过本地排序。默认离线，人工和模拟评审均留空。

- **[自动评测与关联排序](docs/automatic.md)** 通过 `npm run benchmark` 比较同一批公开原件的两版排序。查看首条、前三条和前五条的覆盖情况，按工厂、路线和设备体系分析差异。人工和模拟评审指标留空。

- **[证据排序与独立验证](docs/ranking.md)** 用 `npm run rank -- K055` 查看建议先读的原件、变更依据和全部阻断项。[五领域知识库](docs/knowledge.md)提供 41 张审查卡。可用[离线评测工具](docs/ranking-eval.md)单独封存预测、复算并量化关键原件覆盖。

- **[历史独立试评工具](docs/trial.md)** 保留旧版命令与档案供单独使用。自动评测直接读取[公开虚构案例](docs/trial-cases.md)，无须表单、人员或回收结果。

- **[批量验证与量化评估](docs/batch.md)** 用 [72 个虚构案例](docs/challenge.md)检查换商、设备、产线和复合变更。核对冲突漏报、齐备误报、旧意见沿用和岗位重审，按责任人查看[评审协作台](docs/desk.md)。[DeepSeek 评审辅助](docs/assistant.md)仅能为公开案例选择优先核对的事项和依据，默认使用本机规则。

- **[工程变更与独立复核](docs/change.md)** 指派[六个岗位](docs/review-scope.md)，逐项绑定档案版本与原件。补证后核对哪些意见能沿用，分别发放[独立盲卷](docs/independent.md)，处理分歧并登记关闭。工作台提供六个虚构场景，正式留痕仅由本机命令完成。

- **[工程档案导入与版本对照](docs/intake.md)** 从 [Excel 模板](templates/template.xlsx)、[虚构样例](templates/example.xlsx)或 [JSON](src/providers/dossier-example.json)导入，核查多来源分领和合批。按版本比较原件、受影响工序、整线范围与未决事项。

- **[工程档案核查与独立评审](docs/verification.md)** 核对多步物料收支、杂质交接、设备能力和范围证据。「档案核查」与对应 DSH 工具共享 16 份虚构档案。源码附有离线双人复核、分歧仲裁和[对话验证](docs/dialogue.md)工具。

- **[多步路线联动评审](docs/engineering.md)** 从实际选中的结构假设逐步检查虚构的来料、交接、设备及合规档案。对比自制与外购、换供应商、改规格、补证和换线，追踪一个缺口如何影响下游工序。

- **[多步规划与逐步证据](docs/planning.md)** 展开四个目标的上游假设，检查跨路线共用的中间体。切换外购边界，逐步核对主底物、产物、文献与可选的本机 ORD 索引。

- **[化学结构与路线比较工作台](docs/workbench.md)** 从四个酯的单步前体假设出发，联查交接、设备、合规、批次与排程。按偏好重排候选，追溯原始演练记录。可选 RDKit 和 OPSIN 在本机解析输入。

- **[批次谱系与排程](docs/lineage.md)** 从中试末批追踪分流、合批、返工和回收。核对每批可用量和总分配量、证据范围、工序先后、设备独占与共用资源峰值。

- **[小试到中试的工艺交接](docs/scaleup.md)** 使用三步虚构路线和六个案例，分别核查批次交接、设备及共享资源、合规材料。输出逐段状态、证据引用、责任岗位和复核动作。

- **中试资料演示**使用四份虚构记录，检查换线或更改条件后哪些证据需要重查。`REVIEWABLE` 仅表示示例清单已齐，可提交人工评审。演示标识为 `synthetic: true`。
- **[ORD 公开数据审查](docs/ord.md)** 使用可选的离线读取器核对一份固定的公开 Parquet 文件，生成逐行证据和问题清单。宿主显式配置后，可以用 `tsi_chem_review_ord` 查看经校验的摘要，标识为 `synthetic: false`。

所有工具均返回 `authorized: false`。模型无法指定文件、执行读取脚本或下达设备指令。不得据此作出试验、安全、合规或设备使用决定。

## 打开 P4 工作台

在源码仓库使用 Node.js 24.9 或更新版本运行 `npm run workbench`，打开 [http://127.0.0.1:4196/](http://127.0.0.1:4196/)。也可运行 `npm run workbench -- --export workbench.html`，在浏览器直接打开新生成的离线文件。

打开[自动评测](http://127.0.0.1:4196/#trial)，从任一案例进入证据排序和知识检索。`npm run benchmark -- --replay FILE` 可对公开 T 系列的既有模型回执做配对分析。默认不联网，不收卷。

从[批量验证 K055](http://127.0.0.1:4196/#batch/K055)查看复合变更。点击「指标与首轮差异」核对 K013 的标签修订，点击具体缺口追查原件。`npm run batch -- ../checks-47` 在新目录生成两次计分、案例清单和协作台。`npm run assist -- K055` 与 DSH 工具 `tsi_chem_assist_change` 的 `{"caseId":"K055"}` 返回相同本机建议。需要模型时按[显式启用步骤](docs/batch.md)逐例确认。

先看[换商前后 R1 → R2](http://127.0.0.1:4196/#versions/R1/R2)。T2 直接使用变更批次，T3 接收其产物。再比较 R2 → R3 的四份补证和 R3 → R4 的跨步超领。「对比两个文件」支持本机 Excel 与 JSON 混合预览。正式[留版与差异报告](docs/revisions.md)由本机命令生成。

在[变更评审的补证场景](http://127.0.0.1:4196/#moc/supplement)点开设备 T1 和 T2 的意见，对照保留与重审的依据。切换「复核分歧」和「仲裁关闭」，观察独立复核与申请人登记如何影响变更状态。

在「多步规划」选中路线 B，分别点击三个步骤查看论文出处。切换「假设外购酸」后对照步骤变化。需要接入实际公开记录时，按[本机索引说明](docs/planning.md)单独配置。

进入[联动评审的换商案例](http://127.0.0.1:4196/#engineering/BA/B/expand/supplier/original)，查看 B1 的变更怎样影响 B2、B3，切换「供应商补证」后再「模拟换线」。在该页导出完整检查及原件。DSH 工具 `tsi_chem_review_engineering` 提供同一报告的简表。

回到「路线比较」，试选乙酸苄酯的路线 C，展开合规冲突和原始记录。改用「周期」偏好，再选择「模拟换线」，对照排名变化和证据失效范围。四个内置案例均可离线使用。自由输入的结构检索需要[另行配置本机引擎](docs/workbench.md)。工作台独立运行，不依赖模型或宿主。

在[档案核查 V10](http://127.0.0.1:4196/#verification/V10)对照工序收支与跨步批次分配。模型工具 `tsi_chem_verify_dossier` 只接收固定 `caseId`。如需准备独立评测，请先阅读[本机操作与脱敏范围](docs/verification.md)。

## 离线运行

使用 Node.js 24.9 或更新版本和 npm。在仓库根目录执行以下命令。Excel 导入和完整测试还需本机 Python 3 标准库。内置演练和 JSON 导入只需 Node.js。

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run check
npm run change -- demo ../moc-demo
npm run change -- report ../moc-demo/trial/store E1 ../moc-demo/trial/status.html
npm run dossier -- demo ../dossier-demo
npm run dossier -- check templates/example.xlsx
npm run lineage -- overdraw
npm run evaluate
npm run verify -- demo ../review-demo
npm run dialogue
npm run scaleup -- combined
npm run scaleup -- transfer --json
npm run demo -- transfer
```

`npm run lineage -- overdraw` 展示单步账目平衡、全流程重复分配的情景。`npm run evaluate` 在源码仓库中运行 [40 个公开虚构回放](docs/lineage.md)。`verify` 示例在全新目录生成独立阅卷页与脚本答卷，`dialogue` 默认离线回放。两项均未使用真人标签。

`npm run scaleup -- combined` 展示分析方法冲突、资源并发超额和明确否决同时存在时的十项缺口。查看完整[六个情景与判定规则](docs/scaleup.md)。以下是保留的 `npm run demo` 单项演示。

| 情景 | 汇总状态 | 重点查看 |
|---|---|---|
| `baseline` | `REVIEWABLE` | 八项示例记录覆盖指定范围，交接质量区间可换算 |
| `transfer` | `NEEDS_REVIEW` | 换线、改路径和去向后，排放、设备适配、检验和共享资源四项待复核 |
| `conflict` | `CONFLICT` | 存在否决记录和相态冲突，同时保留未核实项 |
| `unknown` | `NEEDS_REVIEW` | 适用性未确认、检验时段覆盖不全、预测不能当成实测 |

## 在 DeepSeek Harness 中试用

已在 Node.js 24.20.0、DSH `0.2.2-rc.5` 的隔离配置中验证本地包安装、配置解析和最小工具服务调用。宿主及其包管理器需自行安装，首次配置可能需要准备依赖缓存。使用专用测试配置，以下 PowerShell 命令会将插件安装至该配置。

```powershell
$pkg = (npm pack --ignore-scripts --json | ConvertFrom-Json).filename
$tgz = (Resolve-Path -LiteralPath $pkg).Path
dsh plugin --profile tsi-sandbox add --offline --ignore-scripts $tgz
dsh --profile tsi-sandbox --dump-config
```

变更评审使用 `tsi_chem_review_change` 和 `{"scenario":"dispute"}`。模型仅能查看内置脚本演练摘要，无法读取用户意见、生成盲卷或关闭变更。

档案对照使用 `tsi_chem_compare_revisions` 和 `{"from":"R1","to":"R2"}`。只可选择两个不同的内置版本 R1 至 R5。模型无法读取用户文件、检查本地版本库或追加版本。

多步规划使用 `tsi_chem_plan_routes` 和 `{"targetId":"BA","supply":"expand"}`。报告包含带重复项的路线树、去重后的有序步骤、共享结构与逐步证据。未配置 ORD 索引时保留未加载状态。

路线比较使用 `tsi_chem_compare_routes` 和 `{"targetId":"BA","mode":"cycle","site":"original"}`。宿主返回缺口与证据索引。工作台可导出完整报告。

在测试配置中调用 `tsi_chem_review_lineage`，参数形如 `{"scenario":"combined"}`。也可调用 `tsi_chem_review_scaleup` 和 `tsi_chem_review_demo`。工具返回逐项原因、证据引用、责任角色、阶段结果与输入摘要。命令行查看配置可以确认装载清单，实际调用还依赖宿主服务。已用隔离的 DSH 模型服务和 `deepseek-flash` 实测五道[固定对话题](docs/dialogue.md)，核对了选工具、参数和结构化结论。尚未验证开放式问答或 DSH 自带的 Web、TUI 全流程。

## 开发与许可

- [核心契约和演进计划](docs/architecture.md)说明了证据范围、交接判定与已知限制。
- [源码](src/index.mjs)提供可复用的核心接口。DSH 只负责展示与调用，新增规则写入核心，并补上[回归测试](test/scaleup.test.mjs)。
- 新增文件或依赖时先核对来源、授权、输入输出权限，更新[发布清单](scripts/check-distribution.mjs)。请勿提交真实配方、原始记录、访问令牌、受限文献、模型权重或第三方数据集。
- 原创代码、文档及虚构样例采用 [Apache-2.0](LICENSE)。外部项目与数据见[第三方来源说明](THIRD_PARTY.md)。
