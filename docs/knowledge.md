# P4.11 · 工程复核知识库

默认快照固定在 **2026-12-13**。目录 1.2.0 有 **41 张有效卡**，保留原有 26 张基础卡，在五个领域各增加 3 张专项卡。基础卡解释检查结果，专项卡提出需要进一步核对的问题。两类卡片都列出原件类型、重点字段、核对步骤、易错点、适用边界和代码依据。

卡片只解释本仓库的[标准表格](intake.md)和[多来源、多批次核查](multilot.md)规则。可信级别只有 `synthetic_rule`，即虚构演练中的项目规则。所有卡均标记为 `synthetic: true`、`authorized: false`。卡片不提供专业或法律意见，不证明真实工艺、设备、物料或法规的适用性，也不产生放行或生产授权。

## 从一条检查回到原件

用[虚构档案 E1](../src/providers/dossier-example.json)演练一次方法编号不一致。在仓库根目录用 Node.js 24.9.0 以上版本执行下列命令。它只改内存副本。

```sh
node --input-type=module -e "import e from './src/providers/dossier-example.json' with { type: 'json' }; import { reviewDossier } from './src/intake.mjs'; import { knowledgeFor } from './src/core/knowledge.mjs'; const copy = structuredClone(e); copy.tables.uses[0].method = 'M2'; const item = reviewDossier(copy).findings.find(f => f.id === 'impurity.N1'); console.log(item, knowledgeFor(item))"
```

1. 找到 `impurity.N1`，状态为 `BLOCK`，原因为 `different_method`。第一张是 **QA-04 核查分析方法编号是否一致**，第二张 QA-07 提醒复查比较顺序可能遮住的差异。
2. 按检查的 `refs` 打开本版申请 F1、接收工序 T1、领用 N1 和来料 X1。核对 N1 领用的批号是否对应 X1。X1 的方法为 M1，N1 的方法已改为 M2。
3. 记录两侧方法及原件编号。按 QA-07 分栏核对杂质标识和限度。规则先报告方法冲突，不能据此断定后续字段都相同，也不能自行增加未经重算的判定。
4. 查看卡片的 `source`，在 [handoff.mjs](../src/core/handoff.mjs) 中定位 `compareHandoff`，可核对方法比较与区间比较的先后顺序。卡片的 `tables` 和 `originals` 列出可能涉及的表和中文类型，具体原件以该项检查的 `refs` 为准。

## 五个领域与八类检查

| 知识领域 | 检查编号前缀或完整编号 | 基础卡 | 新增专项卡与复核重点 |
| --- | --- | --- | --- |
| 工艺 `process` | `balance.step`、`balance.allocation` | PROC-01 至 05 | PROC-06 至 08。分流超领、待核领用、合批收支差额 |
| 设备 `equipment` | `equipment.fit`、`equipment.inspection` | EQ-01 至 06 | EQ-07 至 09。上游变化与能力范围、区间端点、共用设备检验撤回 |
| 原料 `material` | `supply.source`、`supply.qualification` | MAT-01 至 05 | MAT-06 至 08。换规格、来料撤回、资质续期交界日 |
| 质量 `quality` | `impurity` | QA-01 至 05 | QA-06 至 08。区分实测与接收缺口、方法冲突的比较顺序、同批不同接收位置 |
| 合规 `compliance` | `compliance.scope` | COMP-01 至 05 | COMP-06 至 08。未领用来源、凭据撤回与否决归属、跨域时段复查 |

例如 `explicit_rejection` 可以出现在多类检查中。对 `equipment.inspection.T1`，应查 EQ-06 中的检验范围、时段和归属。对 `supply.qualification.X1`，应查 MAT-05 中的来料身份和资质记录。仅凭原因词不能选定复核对象。

### 从规格变更追到下游

在 E1 副本上只修改 X2 的规格编号。以下命令列出所有未通过的检查及其卡号。

```sh
node --input-type=module -e "import e from './src/providers/dossier-example.json' with { type: 'json' }; import { reviewDossier } from './src/intake.mjs'; import { knowledgeFor } from './src/core/knowledge.mjs'; const copy = structuredClone(e); copy.tables.sources[1].spec = 'Q8'; for (const f of reviewDossier(copy).findings) if (f.status !== 'PASS') console.log(f.id, knowledgeFor(f).map(c => c.id))"
```

| 检查 | 关联卡 | 如何复核 |
| --- | --- | --- |
| `supply.qualification.X2` | MAT-03、MAT-06 | 对照 X2 的 `sources.spec` 与对应资质的 `supply.spec`，另外核对批号和供方 |
| `equipment.fit.T2`、`equipment.fit.T3` | EQ-01、EQ-07 | T2 直接领用该批，T3 接收 T2 的产出。检查两步的能力证明，T1 位于另一条分支 |
| `compliance.scope` | COMP-01、COMP-06 | 查整线摘要及全量来源清单。此例是已有来源换规格，检查后可排除新增未领用来源 |

专项卡的标题可以提示一种待查情形。譬如检验未有效复核可能是撤回、待核或缺复核人，命中 EQ-09 时须按原件区分三种情形。

## 查找卡片

在根目录执行以下命令，用领域和关键词缩小范围。预期只返回 EQ-05。

```sh
node --input-type=module -e "import { searchKnowledge } from './src/core/knowledge.mjs'; console.log(searchKnowledge({ domain: 'equipment', query: 'inspection expiry' }).map(c => c.id))"
```

| 检索词 | 预期结果 | 用法 |
| --- | --- | --- |
| `eq-05` 或 `检验过期` | EQ-05 | 按卡号或中文主题查找 |
| `equipment.fit.T3 partial_volume` | EQ-02、EQ-08 | 用完整检查编号和原因查容积部分覆盖 |
| `uses.method` | QA-02、QA-04、QA-07 | 按表名和字段名找接收方法的核对步骤 |
| `inspections.until` | EQ-05、COMP-08 | 从检验止日查检验有效期和跨域时段复核 |
| `杂质交接 方法不一致` | QA-04 | 同时匹配两个词 |
| `供应资质 复核人` | 前两张为 MAT-03、MAT-05 | 身份匹配和复核异常都谈到复核人 |
| `供应资质 缺复核人` | 首张为 MAT-05 | 写明缺口可缩小候选范围 |

[查询模块](../src/core/knowledge.mjs)提供以下调用方式。

- `knowledgeCatalog({ asOf, scope, version })` 返回目录的独立副本。`cards` 只含当日适用且来源有效的卡片。`excluded` 按卡号、版本和原因列出排除项，保留日期和替代关系。
- `searchKnowledge({ query, domain, limit, asOf, scope, version })` 返回卡片数组，省略参数时按目录顺序取前 10 张。`domain` 仅接受表中的英文领域名或空串。`query` 默认为空串，最多 120 个 UTF-16 代码单元。`limit` 为 1 至 50 的整数。未知参数、无效领域或超界值抛出 `TypeError`。
- `knowledgeFor(finding, { asOf, scope, version })` 按完整检查编号结构与原因精确关联。如提供检查领域，也要与编号一致。基础卡排在第一位，专项卡还要求 `status` 与 `when` 中该原因指定的状态一致。仅有编号和原因时只返回基础卡。未知编号或不相容的原因返回空数组。该函数不验证报告真伪，也不重算状态。
- `searchCards(cards, { query, domain, limit })` 供离线工作台筛选已经生成的受信任快照。它返回所给数组中的对象引用，不读取磁盘或重新验证源码。切换日期或范围时须先通过目录接口生成相应快照。

文本检索采用 NFKC 规范化并忽略英文大小写。空格分词，所有词都须命中。完整卡号优先，随后依次考虑完整关键词、检查类型或原因、标题、关键词片段和正文。各词得分相加，同分保留目录顺序。完整检查编号中的原件后缀只用于识别检查类型。文本仅在静态内容中匹配，不读取查询中提及的文件、网址或案例。搜索排序只表示文字匹配程度。

## 选择复核日期与范围

三个目录接口的选项均可省略。`asOf` 使用真实存在的日历日期，格式为 `YYYY-MM-DD`。省略时使用固定快照日，不读电脑时钟或档案申请日。`scope` 默认为 `{ contract: 'tsi.intake/1', kind: 'synthetic' }`。传入同契约下的 `deidentified` 时，目录将当日候选标为 `out_of_scope`，检索与检查关联均返回空数组。调用方应从档案确定数据类别，单独一条检查通常不带该信息。

`version` 可指定目录发布包 `1.1.0` 或 `1.2.0`。同一快照日使用 `knowledgeCatalog({ version: '1.1.0' })` 可原样复现 P4.10 的目录和摘要。未指定版本时，2026-12-13 之前使用原发布包，自当日起使用 1.2.0。在旧日期显式查询新包，15 张新增卡仅出现在未生效清单中。它们没有虚构的早期版本，`supersedes` 为 `null`。

在仓库根目录对比版本切换前后及过期后的同一卡号。

```sh
node --input-type=module -e "import { knowledgeCatalog } from './src/core/knowledge.mjs'; for (const asOf of ['2026-12-12','2026-12-13','2027-12-13']) { const c = knowledgeCatalog({ asOf }); console.log(asOf, c.cards.find(x => x.id === 'EQ-05')?.version ?? '无有效版本', c.excluded.filter(x => x.id === 'EQ-05').map(x => x.state)) }"
```

| 演练日期 | 当日可用的卡片 | 其余记录 |
| --- | --- | --- |
| 2026-12-01 之前 | 无 | 两版均未生效 `not_yet_effective` |
| 2026-12-01 至 2026-12-12 | 1.0.0 | 1.1.0 未生效 |
| 2026-12-13 至 2027-12-12 | 26 张 1.1.0 基础卡和 15 张 1.2.0 专项卡 | 1.0.0 已被替代 `superseded` |
| 2027-12-13 起 | 无 | 1.1.0 和 1.2.0 已过期 `expired`，1.0.0 仍被替代 |

日期是为复现版本切换设定的**虚构演练日历**，与实际发布日期、供应资质、设备检验或合规凭据的有效期无关。目录的 `version` 表示发布包版本，查询历史卡片版本请看每张卡自己的 `version`。

有效期包含 `validFrom` 和 `validUntil` 两端。1.0.0 的原定止日为 2027-11-30，但在 2026-12-13 由同号 1.1.0 通过 `supersedes` 提前替代。如果卡片设有 `withdrawnOn`，从撤回当日开始停用并标记 `withdrawn`。新版过期、撤回或来源失效均不会恢复旧版。内置卡片没有实际撤回事件，撤回规则通过内存中的日期变体验证。

## 来源完整性与版本维护

[卡片数据](../src/providers/knowledge.mjs)沿用目录契约 `tsi.knowledge/1`。`status: reference` 表示参考资料，`state: active` 表示在指定日期和范围可查。每张卡记录适用情形 `applies`、核对步骤 `steps`、易错点 `pitfall`、适用边界 `limits` 和仓库相对路径加函数名 `source`。`checks` 与 `reasons` 共同限定可关联的检查。专项卡再按 `when` 匹配状态。`fields` 共列出 311 项字段关联，涉及[表格契约](../src/providers/intake.json)中的 73 个不同字段。字段清单指出需要回查的位置，不证明这些字段都已变更。

[治理模块](../src/core/knowledge-policy.mjs)在加载时校验固定来源，不接受查询传入的文件、网址、信任等级或状态覆盖。

1. `sources` 列出表格契约、导入校验、多批核查、验证规则和交接规则五个文件的相对路径、固定摘要及校验结果。源码以 UTF-8 读取，CRLF 统一为 LF 后计算 SHA-256。文件读取失败、摘要不符或文件为符号链接时，整套规则失去可验证性，当日候选标为 `invalid_source`。若必要模块本身无法加载，程序会在生成目录前停止。
2. 每张卡还核对来源函数名、重点字段及其所属表。通过后记录 `sourceVerified` 和主来源文件的 `sourceDigest`。`editions` 分别固定各版本所含卡片的内容摘要。版本内容与固定摘要不符时拒绝生成目录，防止不完整的新版让旧版重新出现。
3. `revisionDigest` 由单张原始版本记录计算，不含查询时生成的状态、来源校验结果和摘要。`digest` 按 [fingerprint](../src/core/transfer.mjs) 对去掉该字段后的完整目录计算，涵盖日期、范围、来源信息、有效卡片和排除清单。复核时宜同时保存卡号、版本、查询日期和目录摘要，另存档案版本及原件编号。

摘要用于检测与固定版本的差异，不能鉴别签发人或证明外部权威。源码或卡片变化后应核查差异、依据和适用范围，更新相应版本与固定摘要，重启加载模块的进程，再生成快照和回归结果。已打开的离线页面不会自动跟随磁盘变化。

运行 `node --test test/knowledge.test.mjs` 可验证版本切换、撤回、来源变化、适用范围、浏览器检索一致性、异常输入和检查关联。固定快照下，54 个公开 T 案例与 72 个公开 K 案例的目标版本共检查 3,611 项，含通过项。45 种检查与原因组合均有关联，94 项另有专项卡，合计涉及 38 张卡。另用公开 E1 的内存变体覆盖零质量、工序复核异常和接收工序待核三张卡。上述计数只衡量项目内的关联覆盖，不能据此推断专业正确率、真实工程效果或独立盲测成绩。
