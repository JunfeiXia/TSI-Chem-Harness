# P4.12 · 从原件追溯跨领域检查

一项原料变更可能经过多步领用，影响下游的设备范围和整线依据。[关联模块](../src/core/knowledge-links.mjs)分别在两版虚构档案内建立路径，列出每条路径上的原件、检查和[知识卡](knowledge.md)。它保留原核查结果，不给候选原件打分，不读取排名、答案或评审意见。

## 追踪公开案例 K001 的第二批来料

在开源包根目录用 Node.js 24.9.0 或更高版本运行以下命令。

```sh
node --input-type=module -e "import { knowledgeLinks } from './src/core/knowledge-links.mjs'; const r = knowledgeLinks('K001'); for (const p of r.links.filter(p => p.from.ref === 'X2' && p.to.domain === 'equipment')) console.log(p.revision, p.keys.lot, [p.from.ref, ...p.via, p.to.ref].join(' -> '), p.to.check, p.to.cards)"
```

1. 查看当前版 `current`。X2 对应 B7，N4 将该批领到 T2，设备核对项为 `equipment.fit.T2`。随后查 T2 的产出批号及 N6 的领用批号，两者相同，路径延伸至 T3。
2. 对照历史版 `historical`。相同的 X2 和 N4 在旧版指向 B2。历史路径只解释旧版原件之间的关系，不能将旧版批号带入本次核查。
3. T1 使用其他来料。从 X2 出发不会得到通向 T1 的路径。T1 仍可能与整线凭据发生关联，这不表示它领用了 X2。
4. 查看 `excluded`。旧供应资质和设备证明仍可能保留在目标版表格中，但与本次范围不符时不会连成当前凭据路径。

## 查询自己的虚构版本对

`explainLinks(before, after)` 接受两个原始 `tsi.intake/1` 对象，与 `rankPair` 输入形式相同。两版须属于同一档案、均为虚构资料，且规范化后的摘要不同。下面只改 E1 副本中的规格，不补发证明。

```sh
node --input-type=module -e "import e from './src/providers/dossier-example.json' with { type: 'json' }; import { explainLinks } from './src/core/knowledge-links.mjs'; const copy = structuredClone(e); copy.tables.sources[1].spec = 'Q8'; const r = explainLinks(e, copy); console.log(r.status, r.unresolved, r.excluded)"
```

本例中 X2 的供应资质、T2 和 T3 的设备适配及整线范围共四项待核。原资质失配时，`qualification_scope` 从 X2 本身连接到 N4，提示按来料身份查资质，不选旧证明。缺少唯一可归属的整线凭据时，`request` 连接到本版申请。

两个入口都重新执行[导入校验](intake.md)和[多批次核查](multilot.md)。`knowledgeLinks(caseId)` 只接受 K001 至 K072、T001 至 T054 的公开编号。直接传入报告、脱敏档案、错误引用、重复批号、跨表复用同一原件号、倒序或循环领用都会被拒绝。关联建立失败时不返回部分猜测。

## 读一条路径

完整原件顺序是 `[from.ref, ...via, to.ref]`。两端均包含原件号 `ref`、表名 `table`、知识领域 `domain`、检查编号 `check`、检查状态 `status` 和卡号数组 `cards`。按路径的 `revision` 选择对应版本，再用原件号回查该版表格。卡号按当版检查的编号、原因与状态解析。原件出现在路径上不代表它通过了复核，明确否决也可能形成可追溯的路径。

| 路径类型 `kind` | 连接依据 |
| --- | --- |
| `allocation`、`receipt`、`intermediate` | 用批号连接来料或较早工序产出与单笔领用，用工序编号连接领用与接收工序。分次领用分别保留 |
| `qualification`、`qualification_scope` | 资质先对准来料原件编号，再比对供应商、批号、规格和期间。缺唯一凭据时只连来料与对应领用 |
| `input`、`downstream` | 沿实际领用关系，逐步连接来源、领用、产出和后续接收步骤，说明哪些来源参与本步设备范围 |
| `capability`、`inspection`、`inspection_scope` | 能力证明同时匹配工序、设备和工序范围摘要。检验单还须对照场地、产线和期间。未选定检验单时只连工序与本版申请 |
| `line`、`request` | 由工序范围进入整线范围。整线依据匹配本版整线摘要且时段相交时可连接凭据，其他情况只追到申请 |
| `unused`、`unused_qualification`、`unused_allocation` | 未领用来料仍在整线范围内。未登记去向的非末批也有分配检查，不虚构接收工序 |

`keys` 列出该路径的匹配键，`reason` 说明连接理由。批次分流再合流时，逐笔领用路径全部保留。为限制多层合流产生的路径数量，每对上游来料与目标工序只展示一条最短可达路径，同长度取规范化领用顺序中的第一条。其余分支可按单步路径回查。存在联系只表示需要核对相应原件，不证明某个字段是冲突的唯一成因。

## 当前与历史的边界

先独立计算每一版的关系，再比较路径、匹配键、两端状态与卡片，以及经过的原件是否变化。结果先列当前已变化的路径，再列当前其余路径，最后列历史中已变化或已消失的路径。`changed` 标记路径或所经原件变化，亦可能只是单位表示调整。两版完全相同的关系只列当前一份。

凭据按本版身份和日期筛选，日期按包含起止日的交集核对。范围不符、时段错开、撤回、待核、缺复核人和多份歧义分别在 `excluded` 中列出原件号、所属版本、表、检查和原因。在多个适用候选中，如果恰有一份可归属的明确否决，按原规则保留这份否决，并标出其他凭据因 `rejection_precedence` 被排除。若有多份适用否决，检查仍为阻断，路径不擅自选出其中一份。整行缺失时没有可列出的凭据编号，应同时查看未决检查。

## 完整性与验证

结果契约为 `tsi.knowledge-links/1`。公开查询返回 `caseId`，直接输入版本对时该字段为 `null`。`beforeDigest`、`afterDigest` 和 `knowledgeDigest` 绑定两版核查报告及知识库快照。`digest` 覆盖去除其自身后的完整结果，包含原有 `status`、`blocks` 与 `unresolved`。`authorized` 始终为 `false`，`humanEvaluation` 和 `simulatedReview` 均为 `null`。

执行 `node --test test/knowledge-links.test.mjs`。回归检查逐一验证公开 126 对档案的 3,611 项当前检查、原件归属和卡片引用，并用 E1 内存变体检查分支隔离、换线、设备复用、凭据歧义及否决优先。该结果只说明项目内的路径一致性，不能替代真实工程或合规判断。
