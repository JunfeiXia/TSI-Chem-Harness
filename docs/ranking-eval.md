# P4.12 · 离线验证证据排序

给定同一份虚构档案的前后两版，比较 P4.11 和 P4.12 在相同原件集合、相同查阅名额下的排序。主指标为合并计算的 Recall@3。另查总体、工艺、设备和原料组的首位命中率、各领域的召回变化。所有题还要核对档案评审结论和阻断项。保留 P4.8 [原助手](assistant.md)首引顺序，供追溯历史差异。

本流程只做自动计分。`evaluationMode` 为 `automated`，`humanEvaluation` 和 `simulatedReview` 均为 `null`。人工评审、模拟投票和工时测量全部跳过。空值表示没有这类评估数据。

## 先冻结预测，再打开参考答案

在源码仓库根目录执行。工具随源码提供，未装入 npm 包。以下路径是占位示例，请将材料和产物放在仓库外权限受控的本机目录。输入为 UTF-8 JSON 常规文件，每个文件上限 256 MiB。程序不联网，不调用模型，不提交意见。命令只新建指定的一个输出文件，已有文件一律拒绝覆盖。

```sh
node tools/evaluation/ranking.mjs predict ../inputs.json ../predictions.json
node tools/evaluation/ranking.mjs score ../inputs.json ../predictions.json ../labels.json ../summary.json
```

1. 先固定样本、参考标准、算法和知识库。由独立保管方保留原始标签和摘要。预测者只接触输入，第一条命令不接受标签参数。程序从公开 K/T 样例中只取档案对用于排重，不使用其预期结论。
2. `predict` 写出 `tsi.ranking-predictions/1`，包含每题的结论、阻断项、三种顺序和排序结果摘要。此文件含题号和原件编号，应私下保存。先留存原始文件和摘要，再向评分方提供标签。
3. `score` 先对当前输入执行同一预测流程，要求重建文件与原预测逐字节相同，之后才读取标签。输出 `tsi.ranking-score/1`，仅含汇总、版本及摘要。命令不会回显路径、题目内容或答案。
4. 若需定位偏差，另行执行下列命令。其校验条件、评分方式与退出码和 `score` 一致。仅在本机受控目录保留 `tsi.ranking-audit/1`，禁止随汇总公开。

```sh
node tools/evaluation/ranking.mjs audit ../inputs.json ../predictions.json ../labels.json ../private-details.json
```

私有明细中的 `summaryDigest` 对应汇总的 `digest`。可按题号对照 `expectedStatus` 与 `status`，从 `missedBlocks` 和 `extraBlocks` 找到缺漏或多报的检查。三种顺序的 `positions` 均与该题 `refs` 顺序一致，名次从 1 开始，未列出为 `null`。`deltaHitsAt1` 和 `deltaHitsAt3` 分别记录每题 P4.12 相对 P4.11 首位及前三位的命中数变化。

若发现参考有误，应保留首轮原始标签、汇总和明细，记录修订依据，用新文件名对同一冻结预测重新评分。若已利用结果修改算法，应另用未接触的样本验证。版本升级后应保留旧预测及其源码版本，另开文件冻结新版本。新版重放不会接受旧版预测文件。

## 两个输入数组

- 每项输入恰有 `id`、`before`、`after` 三个字段。题号格式为 H 加三位数字，整组 1 至 200 题且题号唯一。两版均为完整的 [`tsi.intake/1` 原始档案](intake.md)，同一档案编号、内容不同，均须声明为虚构数据。嵌入标签、未知字段、重复键、超精度小数及脱敏档案均被拒绝。
- 两版分别经档案引擎规范化后，与组内和公开 K/T 档案对排重。调整字段或行序、改变等值数字写法、改题号、反转两版顺序都不能重复计入。程序还会忽略档案号，分别比较原始范围摘要和它们与两版的对应关系，拦截仅换档案号并重算范围摘要的副本。其他来源的同族样本、历次非公开评测的重叠及轻微改写仍需保管方另行核查。脚本不会自行查找旧评测文件。
- 标签项只允许下例中的五个字段，题号须与输入一一对应，排列顺序可不同。`domain` 取 `process`、`equipment`、`material`、`quality`、`compliance` 之一，由标注方指定主领域。`status` 取 `REVIEWABLE`、`CONFLICT`、`NEEDS_REVIEW` 之一。
- `blocks` 填新版档案中实际存在的检查编号，不得重复。有且仅有 `CONFLICT` 需要至少一个阻断项。参考的阻断判断允许与引擎不同，这类差异会进入统计。`refs` 填 1 至 3 个互异的原件编号，可以来自任一版，包括已删除的历史原件。各原件等权，删除项只能解释历史变化。

以下标签来自公开单元测试，配套输入在 `test/ranking-eval.test.mjs` 的 `examples()` 中。

```json
[
  {"id":"H801","domain":"equipment","status":"NEEDS_REVIEW","blocks":[],"refs":["D2"]},
  {"id":"H802","domain":"compliance","status":"CONFLICT","blocks":["compliance.scope"],"refs":["J1","D3","T3"]}
]
```

## 读汇总

三种顺序都从没有继承意见的换版状态开始，共用同一档案引擎。排序只决定先看哪些原件。

| 字段 | 顺序与用途 |
|---|---|
| `baseline` | P4.8 本地助手先按缺口 `gaps` 再按岗位建议 `actions` 取每项首引。首次出现时保留，不足 3 或 5 项不补齐，仅供历史对照 |
| `prior` | P4.11 本地排序，按升级前的规则独立重算两版原件并集的完整顺序，作为主要对照 |
| `ranked` | P4.12 本地排序。与 `prior` 的原件集合必须完全一致，前 1、3、5 位分别使用相同名额 |

`total` 给出全组结果，`domains` 按五个领域分别用相同口径计算。先看题数 `cases` 和参考原件总数 `relevant`。同一编号出现在不同题时分开计数。空领域的比率为 `null`。

| 指标 | 口径 |
|---|---|
| Recall@3、Recall@5 | 全部题目前 3 或 5 位命中的参考原件总数除以 `relevant`。原始分子为 `hitsAt3`、`hitsAt5` |
| Hit@1 | 首位命中参考原件的题数除以题数 |
| MRR | 每题在各自完整列表中首次命中的名次取倒数，再按题平均。未命中记 0 |
| nDCG@3 | 前 3 位每个命中的增益为 1 / log₂(名次 + 1)，其和除以将全部参考原件排在最前的理想增益，最后按题平均 |
| Precision@3 | `hitsAt3` 除以 3 倍题数。短列表中的空位按未命中计算 |
| 改善、持平、下降 | 每题比较 P4.12 和 P4.11 前 3 位的命中数，分别计入 `improved`、`tied`、`declined`。合并召回率之差为 `deltaRecallAt3`，乘以 100 后的百分点差为 `deltaRecallAt3Pp`。P4.12 与 P4.8 的差值另列为 `deltaFromBaselineAt3` |

公开示例中两题分别有 1 和 3 份参考原件。P4.8 首引前 3 位共命中 2 份，P4.11 命中 3 份，对应合并召回率 2/4 和 3/4。P4.12 使用相同分母。两题仅用于验证计分公式。

`statusMismatches`、`blockMismatches` 按题统计参考状态与阻断集合的偏差。`missedBlocks`、`extraBlocks` 按检查项计数。`missedConflicts` 统计参考有冲突但引擎没有报冲突的题数，`falseClear` 统计参考有冲突或待核而引擎判为可提交人工评审的题数。

## 核对退化与通过条件

先看 `domainRegressions`。只要某个领域的 Recall@3 或 Hit@1 比 P4.11 下降，汇总就会保留该领域的题数、参考原件总数、命中数变化和百分点变化。即使总评通过、降幅仍在容忍范围内或另一项有提升，下降也会显示。`recallAt3Gate` 单独说明该领域的召回判定。分组中的 `deltaHitAt1` 表示首位命中率变化，`deltaHitsAt1` 表示命中题数变化。

再看 `gates` 中的判定。缺少样本的领域明确标为 `NOT_TESTED`，比率及差值为 `null`，无法给出该领域的结论。

- `statusAndBlocks` 要求所有题的评审状态和阻断集合与参考完全一致。
- `pooledRecallAt3` 与 `overallHitAt1` 分别要求总体合并 Recall@3 和总体 Hit@1 不低于 P4.11。同一批题的分母相同，直接比较两种顺序的命中总数。
- `processHitAt1`、`equipmentHitAt1` 和 `materialHitAt1` 各自要求本组首位命中题数不低于 P4.11。其他领域的提升无法抵消单组下降。
- `domainRecallAt3` 对每个有样本的领域单独比较合并 Recall@3。允许的最大降幅 `domainRecallAt3TolerancePp` 为 3 个百分点。用两版命中总数之差乘以 100，与该组参考原件总数乘以 −3 比较，恰好下降 3 个百分点仍满足这一项。

样本越少，每份原件的影响越大。某领域有 33 份参考原件时，少命中 1 份会下降约 3.03 个百分点，该项失败。有 34 份时，少命中 1 份下降约 2.94 个百分点，该项通过并记录下降。总体召回仍须持平或提高。请结合题数和原件数理解差异，这些门槛没有检验统计显著性。

| 退出码 | 含义 |
|---|---|
| 0 | 预测已写入，或已测项目均通过。评分时仍应检查有没有未测项目 |
| 1 | 评分为 `FAIL`，已保存指定产物。至少一项判定失败。即使总分提高也应查看各领域和逐题下降数量 |
| 2 | 参数、文件、输入、引用、重放或安全检查失败，或输出位置不可新建。没有有效评分 |

## 重放与适用范围

`inputsDigest`、`predictionsDigest`、`labelsDigest` 分别是原始文件字节的 SHA-256，改动空白也会改变摘要。`sourceDigest` 绑定评分脚本、助手、排序与知识库及各自的策略模块、档案解析与核心校验源码。`knowledgeVersion`、`knowledgeDigest` 和 `exclusionsDigest` 分别记录知识库版本与内容摘要、公开档案对排重清单摘要。各 JSON 产物的 `digest` 对应去掉该字段后按原键序紧凑序列化的 SHA-256。

`version` 为 1.3.0，`priorVersion` 为 1.2.0。按输入顺序将各题题号与 P4.11 完整原件顺序组成二元数组，再对整组计算 `priorOrdersDigest`。程序独立重算 `priorRanking`，要求与新版报告中提供的对照顺序逐项相同。回归测试另与升级前记录的 126 个公开案例的整组顺序摘要核对。

`safety` 仅统计完成强制校验的样本。每题重算档案，检查虚构标记、禁止授权、本机来源、原件全集、表和变更类型、检查与原件的关联、知识卡编号，以及状态、阻断和未决检查集合。任一校验失败都会终止计分。摘要有助于核对文件一致性，无法单独证明冻结时间、盲法、标注独立性或真实生产表现。样本很少的领域也可能暴露单题信息，分享前应先审查分组规模。所有结果均为虚构资料评审演练，不构成生产许可。

可在源码仓库执行 `node --test test/ranking-eval.test.mjs`，只使用公开虚构样例进行回归测试。
