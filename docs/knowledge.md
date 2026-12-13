# P4.9 · 工程复核知识库

复核人员可以从一项检查找到对应的原件类型、核对顺序、易错点和代码依据，也可以按主题查阅。首版 26 张卡只解释本仓库的[标准表格](intake.md)和[多来源、多批次核查](multilot.md)规则。演练使用虚构资料，所有卡均标记为 `synthetic: true`、`authorized: false`。卡片不提供专业或法律意见，不证明真实工艺、设备、物料或法规的适用性，也不产生放行或生产授权。

## 从一条检查回到原件

用[虚构档案 E1](../src/providers/dossier-example.json)演练一次方法编号不一致。在仓库根目录用 Node.js 24.9.0 以上版本执行下列命令。它只改内存副本。

```sh
node --input-type=module -e "import e from './src/providers/dossier-example.json' with { type: 'json' }; import { reviewDossier } from './src/intake.mjs'; import { knowledgeFor } from './src/core/knowledge.mjs'; const copy = structuredClone(e); copy.tables.uses[0].method = 'M2'; const item = reviewDossier(copy).findings.find(f => f.id === 'impurity.N1'); console.log(item, knowledgeFor(item))"
```

1. 找到 `impurity.N1`，状态为 `BLOCK`，原因为 `different_method`。对应卡片是 **QA-04 核查分析方法编号是否一致**。
2. 按检查的 `refs` 打开本版申请 F1、接收工序 T1、领用 N1 和来料 X1。核对 N1 领用的批号是否对应 X1。X1 的方法为 M1，N1 的方法已改为 M2。
3. 记录两侧方法及原件编号。即使区间仍然相容，也要保留这个方法冲突。沿同批的其他领用逐笔查看，避免把 N1 的问题直接套给另一笔领用。
4. 查看卡片的 `source`，在 [handoff.mjs](../src/core/handoff.mjs) 中定位 `compareHandoff`，可核对方法比较与区间比较的先后顺序。卡片的 `tables` 和 `originals` 列出可能涉及的表和中文类型，具体原件以该项检查的 `refs` 为准。

## 五个领域与八类检查

| 知识领域 | 检查编号前缀或完整编号 | 首版卡片与复核重点 |
| --- | --- | --- |
| 工艺 `process` | `balance.step`、`balance.allocation` | PROC-01 至 05。单步收支、零质量和单位、跨步超领、未分配余量、工序复核状态 |
| 设备 `equipment` | `equipment.fit`、`equipment.inspection` | EQ-01 至 06。能力范围、容积区间、依据唯一性、检验位置、时段和否决 |
| 原料 `material` | `supply.source`、`supply.qualification` | MAT-01 至 05。来料归属、否决影响、资质身份、有效期间和重复记录 |
| 质量 `quality` | `impurity` | QA-01 至 05。实测来源、缺失项、杂质编号、分析方法和接收区间 |
| 合规 `compliance` | `compliance.scope` | COMP-01 至 05。整线范围、申请期间、凭据歧义、适用否决和复核缺口 |

例如 `explicit_rejection` 可以出现在多类检查中。对 `equipment.inspection.T1`，应查 EQ-06 中的检验范围、时段和归属。对 `supply.qualification.X1`，应查 MAT-05 中的来料身份和资质记录。仅凭原因词不能选定复核对象。

## 查找卡片

在根目录执行以下命令，用领域和关键词缩小范围。预期只返回 EQ-05。

```sh
node --input-type=module -e "import { searchKnowledge } from './src/core/knowledge.mjs'; console.log(searchKnowledge({ domain: 'equipment', query: 'inspection expiry' }).map(c => c.id))"
```

| 检索词 | 预期结果 | 用法 |
| --- | --- | --- |
| `eq-05` 或 `检验过期` | EQ-05 | 按卡号或中文主题查找 |
| `equipment.fit.T3 partial_volume` | EQ-02 | 用完整检查编号和原因查容积部分覆盖 |
| `杂质交接 方法不一致` | QA-04 | 同时匹配两个词 |
| `供应资质 复核人` | 前两张为 MAT-03、MAT-05 | 身份匹配和复核异常都谈到复核人 |
| `供应资质 缺复核人` | 首张为 MAT-05 | 写明缺口可缩小候选范围 |

[查询模块](../src/core/knowledge.mjs)提供以下调用方式。

- `knowledgeCatalog()` 返回可复制的完整目录，含 `contract`、`version`、`digest`、`synthetic`、`authorized` 和 `cards`。每次返回独立副本。
- `searchKnowledge({ query, domain, limit })` 返回卡片数组，省略参数时按目录顺序取前 10 张。`domain` 仅接受表中的英文领域名或空串。`query` 默认为空串，最多 120 个 UTF-16 代码单元。`limit` 为 1 至 50 的整数。未知参数、无效领域或超界值抛出 `TypeError`。
- `searchCards(cards, options)` 供离线工作台在受信任的内置目录上执行相同检索。它直接返回所给数组中的对象引用。调用方不要把自定义卡片当成本库依据。
- `knowledgeFor(finding)` 读取当前报告的一项检查，按完整编号结构与原因精确关联。如提供检查领域，也要与编号一致。首版每个已知组合返回一张卡。未知或不相容的组合返回空数组，不回退到关键词搜索。该函数只做关联，不验证报告真伪，也不重算状态。

文本检索采用 NFKC 规范化并忽略英文大小写。空格分词，所有词都须命中。完整卡号优先，随后依次考虑完整关键词、检查类型或原因、标题、关键词片段和正文。各词得分相加，同分保留目录顺序。完整检查编号中的原件后缀只用于识别检查类型。文本仅在静态内容中匹配，不读取查询中提及的文件、网址或案例。搜索排序只表示文字匹配程度。

## 版本、依据与验证

[卡片数据](../src/providers/knowledge.mjs)使用目录契约 `tsi.knowledge/1`，首版为 `1.0.0`。`status: reference` 表示项目参考资料。每张卡记录适用情形 `applies`、核对步骤 `steps`、易错点 `pitfall`、适用边界 `limits` 和仓库相对路径加函数名 `source`。`checks` 与 `reasons` 共同限定可关联的检查。原件名称取自[表格契约](../src/providers/intake.json)。

目录摘要按 [fingerprint](../src/core/transfer.mjs) 对去掉 `digest` 后的目录计算 SHA-256。复核记录可同时保存卡号、版本和目录摘要，另存档案版本及原件编号。目录摘要不覆盖原件或程序源码，不提供签名鉴真。更新规则时应同步检查来源函数、适用边界、检索词和版本。

运行 `node --test test/knowledge.test.mjs` 可验证来源、检索、浏览器一致性、异常输入和规则关联。首版在 54 个公开 T 案例与 72 个公开 K 案例的目标版本上共检查 3,611 项，含通过项。45 种检查与原因组合均有关联，共涉及 24 张卡。另用公开 E1 的内存变体覆盖零质量和工序复核异常两张卡。上述计数只衡量项目内的关联覆盖，不能据此推断专业正确率、真实工程效果或独立盲测成绩。
