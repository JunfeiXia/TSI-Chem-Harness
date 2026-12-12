# 核心契约与评审范围

**实验性接口**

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
3. 用按来源、底物组合和时间隔离的人工标注集做盲测。独立评估设计、计划、结果。优先检查严重冲突漏报，再看待核率、耗时和成本。

当前未实现企业数据接入、法规适用性判定、工程计算、过程安全分析、联合求解或放行。扩展到企业数据前应另行定义经过鉴权的输入协议，并经过领域专家验证。
