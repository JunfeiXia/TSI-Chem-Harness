# 小试到中试的工程联审

[首页](../README.md) · [小试与分析](lab.md) · [工程档案](revisions.md) · [项目版本](projects.md) · [工作台](workbench.md)

用同一版小试记录检查不同候选产线，先看哪些条件变了，再回到批次、工序和原件。输入限虚构数据。规则只检查提供的记录和声明范围，不预测放大表现，不判断法规适用性，也不批准试验或排产。

## 用三份报告读懂结果

在源码根目录执行。演示目录和输出文件都应尚不存在。

```sh
npm run project -- pilot PIL2
npm run project -- pilot-demo ../pilot-demo
npm run project -- review ../pilot-demo/store PJ4 2 ../pilot-demo/PIL1.json
npm run project -- review ../pilot-demo/store PJ4 3 ../pilot-demo/PIL2.html
npm run project -- review ../pilot-demo/store PJ4 4 ../pilot-demo/PIL3.json
npm run project -- diff ../pilot-demo/store PJ4 2 4
```

`review` 的数字是**项目版本**。项目 PJ4 的 V1 是小试，V2 至 V4 对应三个中试请求和工程档案 E1 的第 1 至 3 版。三次均保留 V1 作为来源。

| 案例 | 范围 | 预期 | 先核对什么 |
| --- | --- | --- | --- |
| PIL1 · V2 | S1 / L1 | `REVIEWABLE` | 工序 S1、S2 的产出在 S3 汇合。核对映射 T1、T2 → T3 及领用记录。 |
| PIL2 · V3 | S1 / L2 | `NEEDS_REVIEW` | 设备检验 D2 已撤回，设施事项 CP2 只有回执。旧线依据不能填补缺口。 |
| PIL3 · V4 | S2 / L3 | `CONFLICT` | 设备能力区间不相交。预约 RS1 使时隙 3 的峰值达到 5，超过容量 4。LB22 超出新质量范围，风险事项 CP3 被否决。 |

在[工作台](http://127.0.0.1:4196/#pilot/PIL2)选择领域和“未解决”，查看原因、责任岗位、核对动作与依据编号。用“打开联审报告”读取 `review` 导出的 JSON。本地导入只做结构检查，标记为未验证。HTML 为静态可打印报告。DSH 的 `tsi_chem_pilot_review` 只接受这三个公开案例编号，返回摘要和未解决项。

## 变更后复核

单次联审保留当版结论。若已按上文生成 `../pilot-demo`，运行 `npm run project -- impact ../pilot-demo/store PJ4 2 3` 比较两次中试请求。也可从工作台点击「变更影响分析」，打开 [IMP1 换线缺证](http://127.0.0.1:4196/#impact/IMP1)，筛选「新增」，核对设备检验与安装事项。

要查看更换供应商和补证，请按[变更影响与交接包指南](impact.md)另建七版演练库。新证据只影响相应的新请求，历史报告仍可回查。交接包可重放两端之间各次中试联审的变化，核验结果不提供生产授权。

## 从自己的虚构项目开始

`pilot-demo` 生成 `V1.json` 至 `V4.json`、`E1-v1.json` 至 `E1-v3.json`、`view.json` 和 `store/`。用 V2 作中试模板。不要手改版本库。下面用空库重建第一份候选方案。

1. 执行 `npm run project -- save ../my-store ../pilot-demo/V1.json new`，保存小试，记下回执的项目版本和 `hash`。
2. 执行 `npm run dossier -- save ../my-store ../pilot-demo/E1-v1.json new`，保存工程档案，记下档案编号、版本和 `hash`。已有档案按[版本规则](revisions.md)追加。
3. 复制 V2 为 `../candidate.json`。分别更新 `pilot.lab` 和 `request.dossier`，使用刚才各自的版本与哈希。新库有新的记录时间，不能复用演示库哈希。将 `pilot.quality`、`pilot.plan` 设为 `null`，`pilot.compliance` 设为 `[]`，保留已核对的工序映射。
4. 执行 `npm run project -- pilot-scope ../candidate.json` 查看范围摘要。只有在独立依据覆盖此范围时才填入对应记录及其 `scope`。此命令只计算摘要，不校验本地历史，不签发证明，也不会改写旧证据。缺项可以留空，报告会列为待核。
5. 执行 `npm run project -- save ../my-store ../candidate.json PARENT_HASH`，将最后一项替换为步骤 1 的项目哈希。用 `npm run project -- review ../my-store PJ4 2` 查看结果。再次修改方案时使用新的请求编号和最新项目哈希。

## 输入与判定

沿用 `tsi.project/1` 项目字段和来源追溯约束。小试用 `tsi.project/2`，中试联审用 `tsi.project/3`，要求 `synthetic: true`、活动项目、`request.stage = pilot`、档案引用及 `pilot`。旧项目和小试仍可单独读取。中试活动的工序编号使用档案工序。来源和活动可以同时为空。

| 字段 | 规则与缺口 |
| --- | --- |
| `pilot.lab` | 同一项目中已存在的小试版本及哈希。路线、工艺及其版次、规格须一致。小试判定日晚于中试开始日、未引用该小试请求的最新版、未决批次或小试来源未覆盖判定日和完整窗口均待核。 |
| `pilot.mapping` | 每行以 `labStep` 对应档案工序 `id`，`ports` 用 `port / material / use` 连接物料和领用。检查一一对应、同批物料一致和上游产出关系。目标质量须与终点产出精确相符，不推算体积到质量的换算。拆并工序需另行核对。 |
| `pilot.quality` | 允许为空。核对终点、指标、分析物、方法和版本、基准与单位，`min / max` 为十进制字符串，区间含端点。逐批检查可比值，任何一批越界即冲突。没有越界且不足两批时待核。 |
| `pilot.plan` | 允许为空。仅对范围一致且 `verified` 的排程展开检查。任务按 `event / asset` 绑定档案工序与实装设备。时隙从 1 开始且含首尾。上游须先结束，同一设备不可重叠。`tasks` 和 `reservations` 同时计入共享负荷。已知峰值超限即冲突，信息残缺不能证明可用。 |
| `pilot.compliance` | 分别检查主体、设施、风险、排放与委外废物。`applies / unknown / not_applicable` 表示适用声明。范围内与窗口重叠的明确否决优先。回执、撤回、多份并存或覆盖不全都需复核。仅委外废物允许用覆盖全窗的已核实不适用依据。 |

范围摘要绑定项目身份、请求编号、主体与承接方、路线与工艺版本、规格、目标规模、厂线、计划窗口以及两份来源哈希。缺失或不匹配的证明不能自动沿用。中试活动来源另按判定日检查。相同请求的联审输入不可改写，补证、换厂、换线或换版需另建请求。

档案中的设备、供应、合规检查全部保留，收支归入交接，杂质归入质量。每个领域和总体采用相同规则。出现 `BLOCK` 即为 `CONFLICT`，其余有 `UNKNOWN` 或 `CONDITIONAL` 为 `NEEDS_REVIEW`，全部 `PASS` 才是 `REVIEWABLE`。未满足前提的检查保留 `not_assessed`。小试批值是历史记录，即使这些数值在区间内，来源缺口仍会阻止整体可提审。

`readPilotReview(root, projectId, version)` 逐版复核项目链、内嵌档案和联审结果，返回 `tsi.pilot-review/1`。`snapshot.hash` 标识项目快照，`digest` 标识联审内容。历史结果以当版已记录的信息为准。哈希可核对内容一致性，不能证明材料真实性，无法代替签名或防止整库被重写。人工评估和模拟评审均为 `null`，`authorized` 始终为 `false`。
