# P4.2 · 多步结构规划与逐步证据

本版从[四个酯的单步候选](workbench.md)向上游展开。先从产物向前找结构，再按依赖关系列出正向步骤。文献线索、ORD 记录和虚构的中试评审分别展示。模型和用户均不能在此工具中申请放行。

## 快速试用

在源码仓库中使用 Node.js 24.9 或更高版本运行 `npm run workbench`，打开[乙酸苄酯 B 路线](http://127.0.0.1:4196/#plan/BA/B/expand)。也可以运行 `npm run workbench -- --export workbench.html`，打开离线文件后进入「多步规划」。两种方式均无需模型密钥。内置结构图与文献定位信息可离线查看，访问出版方页面需要联网。

1. 点选 B1、B2、B3 查看每步证据。绿色节点表示假设中的产物，深色边框表示当前选择。点结构名称可查看 SMILES、InChIKey 和分子式。
2. 切到 C。乙酸节点标记为 × 2。同一上游步骤只列一次，结构树保留两个输入位置。这里统计结构引用次数，不代表配比、采购量、同一实物或可复用批次。
3. 切到「假设外购酸」。三条路线均少一个上游步骤，A 从两步变为一步，B 和 C 从三步变为两步。模型没有验证库存、采购可得性、质量或价格。
4. 打开「[联动评审](engineering.md)」，保留当前目标、候选、步骤和供酸边界，检查虚构来料、交接、设备及合规范围。页面下方「对照独立中试演练」可回到原有 P2/P3 比较，各自的评审与分数相互独立。
5. 「多步规划」导出三条候选及文献索引，「联动评审」导出三条候选的交接评审和原件。其余页面导出原有中试演练比较报告。检索框输入和公开样本的原始实验行均不进入规划报告。

## 读懂文献对应

本项目整理了 [14 项结构对应关系](../src/providers/literature.mjs)，来自 12 篇期刊论文与 1 篇博士论文。每项有 DOI、来源、证据位置、主要底物和产物。将四个目标的 12 条完整假设按主底物多重集和目标结构去重，可得到 21 个结构变换。14 个有主底物及产物组合线索，4 个只找到相同产物，3 个在当前目录尚未找到相同产物。

| 标记 | 阅读方式 |
|---|---|
| `match: pair` | 所列主底物组合和产物结构一致。保留重复项，忽略输入顺序 |
| `match: product` | 产物相同，所列主底物组合不同。仅供了解其他路径，不进入步骤对应数 |
| `observation: intermediate` | 论文描述了中间体。不能由此推断已分离产品或其收率 |
| `observation: overall` | 论文描述的是包含中间过程的总转化，不能视为单一基元步骤 |
| `observation: transformation` | 文献报告了该组合的转化。仍需核对其他参与物、分析方法与具体边界 |

例如[乙酸甲酯研究](https://www.jstage.jst.go.jp/article/cpb1958/35/4/35_4_1608/_article)的表 I 分别列出苄醇和 2-苯乙醇实例。两条卡片对应一篇文章。[苯甲酸乙酯路线 B](https://pubs.acs.org/doi/10.1021/acscatal.6c02242)只记录了该文讨论的中间体。[水杨酸上游研究](https://doi.org/10.25560/14614)对应总转化。任一候选即使每步都有文献线索，也不表示已在同一串联流程中完成实验。当前不计算整条路线的收率、成本或成功概率。

## 接入本机 ORD 索引

这是独立的可选数据源。先按 [ORD 读取说明](ord.md)在仓库外准备锁定版本的 `records.jsonl` 和读取器环境。保留下列 PowerShell 命令所需的 `$py`、`$base`、`$out` 变量。生成脚本锁定 RDKit 版本、输入摘要、行号及数据集标识，只新建输出文件。

```powershell
& $py -m pip install --only-binary=:all: rdkit==2026.9.3
$index = Join-Path $base 'ord-index.json'
& $py -B tools/ord/index_reactions.py (Join-Path $out 'records.jsonl') $index
if ($LASTEXITCODE) { throw 'ORD index failed' }
$env:TSI_ORD_INDEX = (Resolve-Path $index).Path
npm run workbench
```

本机服务和 DSH 分别在启动时读取宿主配置的 `TSI_ORD_INDEX`。无配置时显示未加载。工作台遇到无法验证的索引会停止启动，DSH 会保留结构规划、停用记录匹配并输出通用警告。索引摘要固定为 `ecef4908742fc08d11bdf1d9bdf033758f0985c6d02432b5c812fc6508284e38`。旧版 `TSI_ORD_SUMMARY` 仅用于审查摘要工具，不提供结构检索能力。

在「多步规划」或「证据库」打开 ORD，按原始行号、反应 ID、InChIKey 或规范 SMILES 片段查找。每页最多六条。展开一条记录可按它自己的底物和产物重新对照整个样本。此检索不改变当前路线的证据。离线 HTML 始终排除本机索引，查询仅经同源回环服务处理。

| 逐步匹配状态 | 含义 |
|---|---|
| `UNAVAILABLE` | 未加载可信索引，无法判断覆盖情况 |
| `INCOMPLETE` | 输入缺失或标识冲突 |
| `NO_MATCH` | 样本无相同产物，不代表该转化失败 |
| `PRODUCT_ONLY` | 有同产物记录，但未找到相同反应物组合 |
| `EXACT` | 产物和所有标为 REACTANT 的组分规范 SMILES 多重集均一致，仅代表结构对应 |

本次固定样本的 750 行均可按自身结构查回。四个目标的 21 个结构变换在该样本中均未命中。零值保留为零，越界值保留原值并提示。分析方法、分离口径与质量标记独立于结构匹配，不能把这些记录直接用于路线评分。

数据来源为 Open Reaction Database Project 的 [750 AstraZeneca ELN dataset](https://github.com/open-reaction-database/ord-data/blob/0a67aeb4a325f1c9dcbed516474416dd43068816/data/00/ord_dataset-00005539a1e04c809a9a78647bea649c.parquet)。[数据库](https://doi.org/10.5281/zenodo.4321713) · [ORD 论文](https://doi.org/10.1021/jacs.1c09820) · [Saebi 等，2021](https://doi.org/10.26434/chemrxiv.14589498.v2) · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)。本地投影将结构规范化，提取反应物、产物、行号、测量和异常标记。索引另存于数据目录，未随源码或 npm 包分发。涉及 ORD 数据及其改编的使用和再分发请核对上述许可及署名要求。

## 程序接口

DSH 工具 `tsi_chem_plan_routes` 仅接受 `targetId`（BA、EB、MS、PA）和可选的 `supply`（默认 `expand`，另选 `buy-acid`）。没有路径、网络地址、用户输入的分子或任意模板参数。

```json
{"targetId":"BA","supply":"expand"}
```

```js
import { planRoutes, reviewPlan, loadPrecedents } from 'tsi-chem-harness/core'

const structures = planRoutes('BA')
const index = loadPrecedents(process.env.TSI_ORD_INDEX)
const report = reviewPlan('BA', { supply: 'expand' }, index)
console.log(structures.shared, report.routes.map(r => r.coverage))
```

- `tsi.plan/1` 包含分子身份、逆向树、正向步骤、依赖边、起始结构和共享结构。内置模板最多展开三层，拒绝循环或不一致的目录。可以运行 `python -B tools/chem/build_steps.py` 在标准输出复算上游目录。
- `tsi.plan-review/1` 不含图片，增加逐步文献引用、ORD 状态、匹配数量和最多六个原始行定位。未加载索引时 `coverage.ordExact` 为 `null`。`synthetic: true` 标记规划假设，文献与 ORD 保留独立来源。所有报告保留 `authorized: false`。
- `planDigest` 对去掉 SVG 的结构计划计算摘要。外层 `digest` 对除自身以外的报告按原键序执行 `SHA-256(JSON.stringify(report))`。摘要用于内容核对，不代表签名。引用或数据源更新时应重新评审。
- 源码回归使用 `npm run check`、`python -B -m unittest discover -s tools/chem -v` 与 `python -B -m unittest discover -s tools/ord -v`。外部数据集和 OPSIN 集成测试需分别配置对应的本机环境。
