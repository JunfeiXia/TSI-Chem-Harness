# 核心契约与评审范围

先读[框架现状与下一阶段建议](framework.md)，了解哪些检查可以共同运行、哪些仍限于各自的样例。下文记录各模块的实现契约与版次。

[P6.2 跨系统主数据](master-data.md)通过 `tsi-chem-harness/master-data` 接收分区或扁平的虚构记录。身份映射先于属性归并，依赖按组织、厂线、设备、物料、证明及项目关系构建。`tsi.master-report/1` 同时保留候选来源、未映射项和双向查询所需的边。报告只按输入重建核验。命令行可与 P5 已回放的中试快照核对六条关系。主数据模块自身不访问文件、网络或企业读权入口。

[P6.1 设备检验证明](inspection.md)由宿主显式引入 `tsi-chem-harness/inspection`。外部读权与项目历史分开，读取前后按同一主体、项目快照、设备和计划时间核验授权。返回 `tsi.inspection-check/1`，每次审计以 `tsi.inspection-event/1` 追加。DSH、离库核验和核心总入口没有反向依赖。记录不改变 P5 的联审状态。

[P5 整体验收与存储评估](acceptance.md)记录项目链、文件适配器与纯数据核验入口之间的依赖边界。`projectReports` 一次回放得到四份关联报告，`auditProjectStore` 检查项目链及引用的档案版本。集成方可单独从 `tsi-chem-harness/replay` 导入 `verifyTransferPackage`。

[P5.4 变更影响分析](impact.md)从同一项目中按时间顺序选取两个中试版本，生成 `tsi.pilot-impact/1`。`synthetic-pilot-impact/1` 对照请求、交接依据、排程与工程档案。分别沿两版物料关系追踪直接及下游工序，避免把两版的边拼接成不存在的路径。`checks` 同时保留缺口变化和依据状态。不可比的两版分开列出检查。DSH 的 `tsi.impact-brief/1` 只提供公开案例摘要。

[交接包](../src/core/transfer-package.mjs)采用 `tsi.transfer-package/1`，包含截至目标版的项目历史和清单、区间内所引小试交接、首尾影响报告及相邻中试版本的变化。`verifyTransferPackage` 重放包内记录并对照重建结果，返回 `tsi.transfer-verification/1`。未提供独立可信的预期摘要时，`pinned` 为 `false`。校验范围限于包内记录，未包含的档案版次无法核实。包内可含来源原文，须按原资料保管。

[P5.3 中试工程联审](pilot.md)使用 `tsi.project/3`。同一项目中的中试请求按版本和哈希引用小试快照与工程档案。`synthetic-pilot-review/1` 汇总工艺交接、设备、排程、质量、合规和供应六个领域，逐项保留检查编号、工序、状态、原因、原件引用、岗位和复核动作。项目快照内保存 `pilotReview`，导出 `tsi.pilot-review/1` 时附上所属项目版本和哈希。DSH 的 `tsi.pilot-brief/1` 只提供公开示例摘要与未解决项。

三种项目输入共用 `tsi.project-snapshot/1` 版本链。旧版输入仍按原契约读取。仅将阶段设为 `pilot` 不会触发联审，需提交含 `pilot` 明细的新版请求。工作台只读本地导出的报告，摘要和业务结论需回到原项目库复核。

[P5.2 小试比较](lab.md)使用 `tsi.project/2`，在同一项目链保存自定义路线图、目标口径、试验批、样品与读数。保存和回放均执行 `synthetic-lab/1`，验证 `labDigest`。交接报告 `tsi.lab-handoff/1` 与 DSH 公开摘要 `tsi.lab-brief/1` 共用同一份比较结果。命令行可导出指定版，浏览器只读取报告。

[P5.1 项目快照](projects.md)把一个 `tsi.project/1` 请求、活动和来源原文与指定的 `tsi.revision/1` 档案版本共同保存。项目链以 `tsi.project-snapshot/1` 追加，工作台和 DSH 使用去掉原文和档案表的摘要。旧版 `tsi.intake/1` 工程导入契约保持独立。项目层仅接收虚构输入。

[P4.12 原件定位](focus.md)先用明确外键定位工序及来料凭据。[跨领域关联](knowledge-links.md)独立按版次构建，路径可追溯到两侧检查与原件。工作台和 CLI 比较模型候选与本地首条、前三条名单，不一致则恢复本地全序。[性能基准](performance.md)分开验证结果一致性和同机性能。

[P4.11 多领域排序](multidomain.md)在档案判定后运行，保留完整的上一版顺序和所有原件。工程知识库按版本、领域和检查条件选择卡片。[压力测试](stress.md)独立核对组合变更的判定与排序稳定性。[模型策略](strategies.md)只接收固定公开输入，工作台只读汇总。

[P4.10 自动评测](automatic.md)使用同一份公开参考逐案比较两版原件顺序。`tsi.auto-benchmark/1` 和 `tsi.scorecard/2` 均将人工与模拟评审字段留空。独立集仅由离线工具执行，与公开回归及回执回放分开。

[P4.9 排序](ranking.md)复用核查、版本差异和助手上下文，在判定完成后生成 `tsi.ranking/1`。原件通过检查编号和原因关联到[知识目录](knowledge.md)，排序与目录各自有版本和摘要。公开编号支持可选回执，未公开虚构档案只用本地 `rankPair`。独立预测、计分和逐题审计在[源码工具](ranking-eval.md)中执行。工作台、DSH 和模型均无测试集读取入口。

**实验性接口**

[P4.8 独立试评](trial.md)使用 `trialReview` 从冻结输入打开变更，不带历史意见或参考答案。`openTrial` 将四人交叉分组、提示摘要和随机密钥绑定为 `tsi.trial/1`。原件投影与盲码沿用 P4.6。`submitTrial` 验证回收 JSON 并独占落盘，`trialReport` 重建表单范围并校验收卷完整性。`tsi.trial-report/1` 只含分层统计、公开参考、提示首引和收卷进度。模型无权读取答卷或写入评审库。脚本与模拟代理使用分开的批次，均不能向人工批次提交。

[P4.7 批量验证](batch.md)对 72 个分支重放变更事件，由 `caseReview` 生成无预期标签的报告，`scoreBatch` 将实际结果与[参考清单](challenge.md)按编号对齐，输出 `tsi.scorecard/2`。[协作台](desk.md)从多个变更回放提取待办和已收齐轮次，不分发原始答卷。[助手](assistant.md)只读取公开案例，模型最多改变核查顺序和引用选择，无权追加事件或改写结论。

[P4.6 工程变更](change.md)从两个已留版快照创建 `tsi.change/1`。专业意见绑定任务范围，独立答卷绑定整轮，关闭还要核对最新档案。`submitChange` 按预期变更链头追加 `tsi.change-event/1`，与档案追加共享同一档案写锁。`readChange` 回放事件并返回协调人视图。`changePacket` 按岗位或独立席位分别出卷。日志包含敏感答卷和盲码密钥，必须与可分发的单张表单隔离。

[岗位分工](review-scope.md)覆盖每条检查，保持上游与共同领用关系。[独立复核](independent.md)仅提供前后事实，两人结论或引用不一致才发给第三人。P4.4 独立标注继续用于评价检查程序。此处的意见服务于具体变更，不回填成评测真值。工作台和 DSH 只读回放内置虚构档案，摘要契约为 `tsi.change-summary/1`。

[P4.5 标准导入](intake.md)从 Excel 和 JSON 读取同一份 `tsi.intake/1` 契约。输入先校验字段、批号、拓扑和授权范围。发生结构错误时中止，有效的事实即使存在缺口或冲突也可按原状留存。[多批次核查](multilot.md)独立计算凭据覆盖、逐步收支与累计分配，输出 `tsi.dossier/1`。

[版本库](revisions.md)仅由本机调用方指定目录并显式提交。每份 `tsi.revision/1` 绑定前版哈希、引擎版本与事实快照。`tsi.revision-diff/1` 分别遍历前后两张领用关系图，保留消失的关系、仍未解决的冲突和范围变化。本机工作台可临时比较两个输入文件，离线页与 DSH 只能选择内置演练。商用接入方可复用核心判断，身份、授权、加密保管和签章另行实现。

[P4.4 工程档案与独立评审](verification.md)把事实核对和验证结论分开。`verifyFacts` 通过封闭的 `tsi.verification/1` 数据模型检查批次与工序，固定演练由工作台与 DSH 共享。脱敏数据、冻结预测和复核映射仅由本机源码工具处理。两名复核人分别看到各自的盲码与事实，第三人只看到分歧案例的事实。对话评测只允许公开题目和三个受限工具，不接收任何阅卷资料。

[P4.3 联动评审](engineering.md)的 `tsi.engineering/1` 将 `tsi.plan/1` 中的输入位置、依赖和产品结构绑定到虚构批次与工位。核心逐项复用质量区间、设备、合规与独立回收检查。步骤自身、上游影响、整线前提分别保留。变更只更新申请范围，补证选择另一份档案。工具使用受限简表，离线页与本机服务使用同一完整快照。该契约独立于原比较分和 ORD 内容。

[P4.2 多步规划](planning.md)使用 `tsi.plan/1` 和 `tsi.plan-review/1`。结构图保留物料重数，依赖图按同一候选中的产物去重。文献按规范化的主要底物多重集和产物匹配，固定 ORD 样本独立验证，不将单步证据自动提升为路线或中试结论。

[P4 化学工作台](workbench.md)使用 `tsi.molecules/1` 目录和 `tsi.routes/1` 比较报告。离线生成的结构由固定 ID 选择，工艺资料来自独立演练。比较核心重用 P2、P3 的评审结果，只有五个领域均可提审才计算偏好分。DSH 返回简表，浏览器预载各组合的结果，二者共用同一核心。自由检索只返回分子标识与近邻，不会创建或替换路线档案。

[P3 批次谱系](lineage.md)采用 `tsi.lineage/1` 和 `synthetic-lineage/1`。它重新核查 P2 快照，从该计划的末批开始审核后续的单组分网络及独立资源池。评测工具与参考标签只随源码提供，宿主不加载答案或用户指定文件。

新版 [P2 三步交接](scaleup.md)采用 `tsi.scaleup/1` 与 `synthetic-pilot/1`，分别记录小试、放大评估和中试计划。复用相同的区间比较与状态汇总。下文的单项演示使用原协议 `tsi.review/1` 与策略 `pilot-dossier/1`。

## 边界

DSH 的 [Cordis 入口](../src/dsh/index.mjs)默认注册 P4.2 多步规划、P4 路线比较、P3、P2 和原单项演示。后者与 `npm run demo` 调用同一个 [createHarness](../src/index.mjs)。可信应用在装配时提供同步 `{ id, version, contract, load(key) }`，加载一份资料快照。评审函数不请求外部服务、不读取系统时间、不写入任何记录。宿主、适配器与调用者各自承担访问控制，包本身没有隔离外部代码的能力。

公开反应记录通过独立的 [ORD 读取器](ord.md)生成 `tsi.ord.records/1` 和 `tsi.ord.summary/1`。后者可供可选的 ORD 工具显示。原始反应、模型预测和虚构中试包分开处理，单步公开实验不代表厂内批次、设备资质或阶段决定。

```js
import { fixture, review } from 'tsi-chem-harness/core'

const dossier = fixture('baseline')
dossier.request.envelope = 'conditions-v2'
const result = review(dossier)
console.log(result.findings.filter(x => x.status !== 'PASS').map(x => x.id))
// environment, discharge, fit, shared, handoff
```

`review` 只接受声明为虚构的中试记录。活动、协议、策略、请求标识、日期窗口或事项集合非法会抛错。`synthetic` 是示例标志，不能证明数据来源。私有资料不应送入这个版本。手工添加未定义的资料字段也不会扩展检查范围。

## 快照与证据

[源代码中的字段清单](../src/core/review.mjs)是执行依据。每项记录需有 `item, ref, reviewer, scope, policy, state, from, until`。适配器预选当前版本。仅 `verified` 参与正向核查，匹配范围且时段相交的可追溯 `rejected` 优先判冲突，多份匹配记录无法消歧时待核。自然日按 `YYYY-MM-DD` 闭区间处理。

| 视角 | 事项 | 最小匹配范围 |
|---|---|---|
| 设计 | `use` | 主体、场地、活动、物料清单版本 |
| 设计 | `environment` / `discharge` | 主体、场地、同一条件版本，分别核对工艺或排放去向 |
| 计划 | `fit` / `inspection` | 场地、设备配置版本。适配另核工艺、路径和条件版本 |
| 计划 | `shared` | 场地、配置、路径、排期、条件版本 |
| 结果 | `quality` / `handoff` | 工艺、批次、方法。交接另核条件版本和两个端口 |

记录显式给出的其他 `scope` 限制也必须匹配，未知维度无法满足。条件版本 `envelope` 指向同一个假设集合，当前只比较标识。已有批次结果可保留为历史事实，目标装置改变后，旧结果不证明新装置适用。`scopeConfirmed` 未确认会增加一条适用性待核项。

## 交接

[区间比较器](../src/core/handoff.mjs)用十进制定点数比较单个封闭区间。上游输出需全部落在下游可接收范围内。相交仅表示部分覆盖。两端需对齐物料、相态、物理量、基准、证据类型，以及显式给出的批次和方法。

| 物理量 | 单位 | 示例协议允许的基准 |
|---|---|---|
| `component_mass` | mg、g、kg | `received` 或 `dry` |
| `yield` | % | `isolated_molar` 或 `assay_molar` |
| `area` | % | `chromatographic_area` |

端点采用非负整数或十进制字符串，整数部分至多 12 位，小数部分至多 6 位，百分数不超过 100。口径不同不自动换算。仅承认同类 `measured` 或同类 `calculated`。预测、未知单位、乱序区间、未知基准或未支持的端口字段都需复核。

| 单项 | 含义 | 汇总 |
|---|---|---|
| `BLOCK` | 已确认冲突 | 任一出现即 `CONFLICT` |
| `UNKNOWN` | 材料不足、范围变化或检查不支持 | 无冲突时 `NEEDS_REVIEW` |
| `CONDITIONAL` | 时间或数值范围仅部分覆盖 | 无冲突时 `NEEDS_REVIEW` |
| `PASS` | 该单项满足示例条件 | 全部满足才为 `REVIEWABLE` |

每项返回一个主要原因。三个视角各自汇总，整体保留所有单项。输入摘要取 `SHA-256(JSON.stringify(bundle))`，键序改变可能影响摘要。它仅供同一序列化的回归比对，没有签名、身份鉴别或防篡改能力。

## 迭代顺序

1. 已支持一个锁定的 ORD 样本，保留每个产物的各项测量和记录级异常。扩展新数据源时，分别核实来源、方法、基准、缺失和失败原因。单步记录不自动组成工艺路线。
2. 已用虚构三步路线演示小试与中试分别建模、设备适配、资源并发、合规核对和变更影响。后续虚构网络覆盖分流、合批、返工及回收。尚需用经授权的独立样本评估。
3. 已用虚构项目贯通路线、多批小试、目标产线、工程联审、变更对照与交接包。[P5 整体验收](acceptance.md)已覆盖关联导出与离库核验，下一步建议验证独立的企业只读适配器。当前人工和模拟人工评估留空。

当前未实现企业数据接入、法规适用性判定、工程计算、过程安全分析、联合求解或放行。扩展到企业数据前应另行定义经过鉴权的输入协议，并经过领域专家验证。
