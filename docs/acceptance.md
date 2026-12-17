# P5 整体架构验收与工程化准备

[首页](../README.md) · [框架](framework.md) · [项目与版本](projects.md) · [关联四份报告](workbench.md) · [交接包](impact.md) · [English](getting-started.en.md)

**结论**　单机、虚构项目范围内，立项至离库核验的链路已贯通。继续使用文件库，保留独立的纯数据核验入口。下一阶段先验证企业只读适配器。身份、权限、数据授权、签名和生产运行均未验收。

## 复现

使用 Node.js 24.x（至少 24.9）。下列命令在源码根目录运行。输出目录必须尚未创建。单次导出的四份报告来自一次项目历史回放。

```sh
npm run project -- impact-demo ../accept-demo
npm run project -- audit ../accept-demo/store PJ4
npm run project -- reports ../accept-demo/store PJ4 5 6 ../accept-reports
npm run project -- bundle ../accept-demo/store PJ4 2 7 ../accept-demo/transfer.json
npm run project -- verify-bundle ../accept-demo/transfer.json
npm run workbench
```

打开[研发项目](http://127.0.0.1:4196/#project/2)，选择“关联四份报告”，同时选中 `accept-reports` 的四份 JSON。选择 T2 查看换商的直接影响，再核对 T3 的下游变化。目标版 V6 引用 V1 小试。V7 已补证，未进入这次 V5→V6 的项目视图。交接包另选 V2→V7，两端均可提审，时间线保留途中发生的冲突。

| 命令 | 验收范围 |
| --- | --- |
| `npm run acceptance` | 研发链路、四报告关联、依赖检查、临时 SQLite 迁移演练及[主数据并发与恢复](storage.md) |
| `npm run check:auto` | 自动回归、仓库与分发清单、模块依赖边界。另需 Python 3 |
| `npm run architecture` | 解析运行时 Node 模块，检查循环、导入方向和包入口 |
| `npm run storage-check` | 7、32、96 个项目版本，输出本机计时和文件大小。加 `-- --quick` 跑较小的 CI 样本 |

自动发布检查不分配评审人、不采集意见、不运行独立试评或模拟人工评分。历史试评相关四组测试仍可通过 `npm test` 运行。所有验收结果保留 `authorized: false`，`humanEvaluation` 与 `simulatedReview` 留空。

## 业务验收与判读

端到端测试 `test/acceptance.test.mjs` 在临时目录创建虚构文献来源、立项活动、自定义路线及独立小试。三批中一批分析方法版次不同，保留原始记录和排除原因。换线后只撤回一份设备检验，再补充凭据重新评审。设备项解除，小试口径问题继续待核。跨路线时，编号相同不足以证明检查等价。

两类变更应分别测试。仅撤回设备证明时，直接影响对应工序，再沿物料流向传播。补证时若同时恢复排程，新增任务对应的工序也属于直接影响。测试预期应分别从任务清单和设备记录计算，不能只统计换设备次数。历史中未执行的检查与失败批次随包保留。

## 架构审计

```mermaid
flowchart TD
  C[项目 CLI] --> F[本机项目与档案库]
  C --> J[关联报告与交接包]
  F --> R[项目链与版本回放]
  R --> E[小试、联审与影响规则]
  J --> W[本地工作台]
  J --> V[纯数据核验入口]
  V --> R
  D[DSH 只读工具] --> P[公开案例与可选摘要]
  P --> E
```

| 审计发现 | 处理 | 可验证边界 |
| --- | --- | --- |
| 项目快照回放与文件读写混在同一模块 | 拆分[项目链](../src/core/project-chain.mjs)、[档案模型](../src/core/revision-model.mjs)与[交接包模型](../src/core/transfer-model.mjs) | `tsi-chem-harness/replay` 只导出 `verifyTransferPackage`，内置依赖限 `crypto` 与 `util` |
| DSH 通过总入口加载存储和界面代码 | 只导入具体的公开工具实现，收紧参数和输出字段 | 插件不加载项目库、子进程、试评存储或工作台。保留经校验的选配公开摘要读取能力 |
| 相同项目的四次导出各自回放，容易选错版本 | `projectReports(root,id,from,to)` 一次回放，核对整条历史后只返回截至目标版的视图 | 小试快照由目标联审决定，比较的两个版本必须是同一项目、先后有序的中试快照 |
| 项目链能离库回放，独立工程档案可能未备份 | 新增 `auditProjectStore(root,id)` | 同编号不同摘要或损坏链报错，缺少外部档案明确标记 `DETACHED` |

依赖检查 `scripts/check-architecture.mjs` 覆盖 `src` 内的 ESM 静态导入和可识别的字面量动态导入。它检查源码结构，不能替代进程隔离、权限控制或运行时观测。浏览器内联脚本另做关联界面测试（`test/linked-ui.test.mjs`）。旧的演示数据和通用规则仍有直接依赖，企业接入应优先消费窄接口，避免复用演示数据加载器。

## 文件库与迁移判断

`audit` 核对项目链、引用的独立档案链及版本摘要。`COMPLETE` 表示当前已引用版本均能在独立档案库找到，`DETACHED` 表示至少一版缺失。`projectBytes` 是该项目快照文件字节总和，不含独立档案和其他项目。`largestSnapshotBytes` 与 `recordLimitBytes` 可用于容量检查。没有独立可信的预期头摘要时，无法据此识别完整的尾部截断、整库替换或缺失的未引用档案。备份时应暂停写入，保留项目与档案目录、引擎版本和另存的头摘要，在独立位置校验并试恢复。

存储演练 `tools/evaluation/storage.mjs` 把相同快照写入临时文件库与 SQLite，后者用项目和版本作主键，事务中核对父摘要。两端执行同一个逐版回放规则。额外验证过期父版拒绝、事务回滚、篡改检出、数据库还原到新目录以及交接包一致性。临时数据库随测试结束删除，插件没有 SQLite 依赖。

| 情况 | 建议 |
| --- | --- |
| 当前单机、单写者、项目可完整回放 | 保留不可覆盖的文件快照。优先成组导出，避免四次重复回放 |
| 本机跨项目检索变慢 | 先试可丢弃、可重建的 SQLite 索引。读取头摘要很快，仍须独立核验历史 |
| 多进程竞争频繁，或需要跨项目事务 | 先测实际并发、备份、故障恢复和一致性要求，再决定是否将写入迁至事务库 |
| 多站点、权限分区、集中审计 | 评估独立服务和服务端数据库。验证身份映射、租户隔离、授权撤回与恢复后再接入 |

在 Windows、Node 24.20.0 的一次本机演练中，96 版文件全链回放中位数约 141 毫秒，SQLite 约 130 毫秒。四次独立读取约 545 毫秒，成组读取约 151 毫秒。每组预热后取 11 次样本。这组数字只描述单个重复请求项目，不能推算生产吞吐或多用户性能。索引直查不验证历史，脚本对中间快照做改写时，头摘要保持不变而全链回放失败。

## 插件、工作台和交接边界

- DSH 默认 16 个只读工具，验证 ORD 摘要后 17 个。只接收限定参数，不能从对话中指定本地项目库。工具摘要适合定位问题，不能代替原始档案。
- 工作台只在浏览器内存关联文件。单份上限 4 MiB，项目视图最多 1,000 版。三份报告正文摘要、版本和引用一致仍无法证明项目视图或原件真实。退出关联工作区即清空。
- 离线交接包上限 32 MiB，包含从 V1 到终点的全部项目原文，可能含比较区间以外的资料。它不包含独立库的全部外部历史。`verify-bundle` 不提供签名服务。要核对来源，请用单独保管的预期摘要。
- 开源包提供规则、数据契约、公开案例与离线核验。私有系统只能从外部依赖公共接口。企业原件、身份、密钥、连接器和授权策略留在企业部署边界内，禁止把它们放入插件分发包。

接收方可显式传入对象和另行取得的预期摘要。成功时同时检查 `verified`、`pinned` 和项目版本。以下函数不接受文件路径。

```js
import { verifyTransferPackage } from 'tsi-chem-harness/replay'

export function verifyDelivery(bundle, expectedDigest, projectId, to) {
  const result = verifyTransferPackage(bundle, expectedDigest)
  if (!result.verified || !result.pinned || result.projectId !== projectId || result.to !== to) {
    throw new Error('Unexpected delivery')
  }
  return result
}
```

**P6.1 的后续验证**　[只读适配与审计](inspection.md)已覆盖虚构设备证明的最小字段、版本冲突、拒绝访问、撤回后重核和离线回退。身份系统、正式签批、真实设备及生产系统尚未接入。
