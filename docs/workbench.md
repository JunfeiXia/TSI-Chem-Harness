# 化学智能与交互工作台

## 在同一项目中关联四份报告

想查清一次换商影响了哪些检查，可先在源码目录运行以下命令。示例使用 PJ4 的项目版本 V5 和 V6。演练目录和报告目录都应尚不存在。已有项目库可直接运行第二条命令，替换库路径、项目编号和两个中试版本。

```sh
npm run project -- impact-demo ../workbench-demo
npm run project -- reports ../workbench-demo/store PJ4 5 6 ../workbench-reports
npm run workbench
```

1. 打开[研发项目](http://127.0.0.1:4196/#project)，点击「关联四份报告」。同时选择 `../workbench-reports` 内的 `project.json`、`lab.json`、`pilot.json`、`impact.json`。按文件中的契约识别，选择顺序不限。
2. 在「项目视图」确认基准版 V5、目标版 V6。切换到「小试交接」查看 V6 引用的 V1 小试快照，再到「中试联审」筛选未解决项。关联期间以影响报告的两个端点为准，项目视图若另有更新的记录也不会切到最新版。
3. 在「变更影响」选择 T3 和「设备适配」，对照同一检查在两版中的原件与状态。切回「中试联审」仍保留此前的筛选。右上角按钮导出当前页的完整 JSON，包括未显示的记录。
4. 如需更换版本，点击「清除整组」后重新选择。离开研发项目的四个页签、切换地址栏书签或离开网页都会清空整组。文件只在浏览器内存中读取，不上传。工作台不会修改项目库。

**一致性检查的范围**　每份 JSON 上限 4 MiB，项目视图最多 1,000 版。浏览器核对项目编号、版本、快照哈希引用、小试到联审的对应关系、目标联审与影响报告中的检查，以及小试、联审、影响三份报告的正文 SHA-256。外层 `snapshot` 由命令行在计算正文摘要后附加。项目视图不含完整原始快照。浏览器无法独立验证这些外层信息、重放工程规则或确认来源真实性。请保留原项目库，需要独立重放时参阅[交接包校验](impact.md)。

文件缺失、同类文件重复、版本错配或正文摘要不一致时，不会替换原视图。请使用同一次 `reports` 导出，避免手改字段或重排键名。关联功能需要浏览器支持 Web Crypto，建议使用本机服务或支持该接口的离线浏览器。仍可通过原有各页分别打开单份文件，包括 P5.3 联审和 P5.4 影响报告。单份文件只做结构和引用检查，标记为未验证，离开对应页面时清除。

## 分别浏览公开案例和单份报告

从「中试工程联审」进入[变更影响分析](http://127.0.0.1:4196/#impact/IMP4)。在 IMP4 的「变更明细」选择「来料」，检查 X2 的供应商字段。T2 受直接影响，T3 位于下游。点选 T3，再选择「设备适配」「新增」「失效」，展开检查项，对照前后两版的依据和原件编号。点击「清除筛选」后切换到 IMP5，查看「解除」的四项缺口。

上方领域卡片从左到右显示变更前后的联审状态。「变更明细」的来源菜单只过滤字段清单。缺口和依据按钮显示两版对照总数，筛选后的命中数见「逐项追溯」。若两版不再可比，旧版未解决项会单独列出。

「打开影响报告」读取[命令行生成的影响 JSON](impact.md)，上限 4 MiB。仅在浏览器内存中查看，不上传，离页清除。本地报告标记为未验证，导出保留全部检查。展开「版本摘要与完整交接包」可查看生成交接包的本机命令。交接包可能包含来源原文，请单独保管并使用命令行核验。

从「研发项目」进入[中试工程联审](http://127.0.0.1:4196/#pilot/PIL1)。同一虚构项目 PJ4 的三条候选线共用小试快照。切换到 [PIL2](http://127.0.0.1:4196/#pilot/PIL2)，选择「未解决」，回查设备检验与安装事项。再切到 [PIL3](http://127.0.0.1:4196/#pilot/PIL3)，选择「资源排程」中的冲突项，核对时隙 3 的任务与预留。共享负荷峰值为 5，容量为 4。

「打开联审报告」接受[命令行生成的完整联审 JSON](pilot.md)，上限 4 MiB。本机服务和离线版均只在浏览器内读取，离开模块即清除。文件标为未验证，请从原项目库重放核对。「导出联审报告」保留全部检查项和版本摘要，筛选只影响屏幕显示。

打开[小试比较与交接](http://127.0.0.1:4196/#lab/LAB1)，可在工序图中点选节点查看上游端口。选择小试批号、样品和分析读数，核对独立复试与重复进样的区别。可从「研发项目」进入，支持离线打开[命令行导出的交接材料](lab.md)。

从[研发项目](http://127.0.0.1:4196/#project/2)查看换线和来源撤回。选择版本和对照基准，可检查研发活动、来源用途、历史差异和档案状态。「打开项目视图」可读取[本地命令](projects.md)生成的 JSON。文件留在浏览器内存中，切出模块即清除。

[P4.9 评审知识库](ranking.md)从 `#knowledge/K055` 或「批量验证」的「证据排序」进入。切换 126 个公开练习，点选原件对照字段并展开未决检查。点选关联卡或打开 `#knowledge/EQ-05` 进入[五领域检索](knowledge.md)，用空格组合关键词。页面只嵌入公开练习和知识卡。默认无模型请求，显式启用助手后可逐案确认请求。`/api/rank` 与 `/api/assist` 共用同源、令牌和额度限制。

[P4.12 自动评测](focus.md)复用 `#trial` 入口。按路线、工厂、设备体系和状态查看 54 个公开案例，对比 P4.11 和 P4.12 的前三条原件。另三个页签展示十二例 DeepSeek 配对结果、[压力测试](stress.md)及[串并行性能基准](performance.md)，可分别导出 JSON。点击「查看 P4.11 三策略记录」回顾旧六例。浏览快照不会请求模型。人工和模拟评估均留空。

[知识库](http://127.0.0.1:4196/#knowledge/K001)可按原件查看[跨领域路径](knowledge-links.md)，跳转原件与卡片，切换当前或历史版，查看凭据排除原因。通过「导出案例关联」单独保存本案例完整路径。

在 [P4.7 批量验证](batch.md)中切换开发组和留出组，点选案例后可追溯字段、检查项和重审岗位。通过[评审协作台](desk.md)核对任务和收卷进度。默认离线，本机服务可用 `--assist` 显式启用[逐例辅助](assistant.md)。导出的 HTML 始终禁用在线请求，不携带令牌、模型返回值或本机档案库。

本页介绍基础工作台与单步比较。上游假设、逐步文献和独立 ORD 检索见 [P4.2 多步规划](planning.md)。查看换商、规格、设备和合规对多步工艺交接的影响，请进入 [P4.3 联动评审](engineering.md)。下文的比较分与批次排程仅用于独立中试演练。

用四种酯走一遍从结构检索到人工评审的流程。每个目标提供三组前体假设。工作台把工艺交接、设备适配、合规材料、批次谱系和设备排程放在同一份报告里，方便追查一条候选为什么没有进入排序。

**内置案例均为只读演练。** 分子结构由 RDKit 计算，工艺和设备档案、批次与成本等指标均为虚构。结构假设未经实验验证，内置演练报告保留 `synthetic: true` 和 `authorized: false`。

## 启动与导出

打开[变更评审](http://127.0.0.1:4196/#moc/supplement)，按六个阶段回放两个虚构申请。查看岗位意见和原件，分别检查档案缺口与独立评审状态。右上角导出当前场景 JSON。正式表单在本机单独生成，详见[工程变更与独立复核](change.md)。请勿向盲评人员发放包含演示结论的工作台。

在[版本对照](http://127.0.0.1:4196/#versions/R1/R2)下载 Excel 模板，按[填写指南](intake.md)准备两份同一档案的 Excel 或 JSON。点击「对比两个文件」可在本机临时核查虚构或获授权的脱敏资料。核对新旧字段、工序影响和右侧未决项，点开检查项查看依据。导出的差异也可能包含敏感信息，请在受控目录保存。清除对照或离开该页后需重新选择文件。离线页支持内置五个版本和模板下载。

「[档案核查](verification.md)」提供 16 份独立的匿名虚构台账。该页导出所选档案的完整事实、核查项和证据引用。用于独立评审的阅卷页单独离线生成，不加载到工作台。

进入含 `package.json` 的仓库根目录，使用 Node.js 24.9.0 或更高版本。内置案例只需要 Node.js 和 npm，无需模型密钥、DeepSeek Harness 宿主、Python 或外部数据库。

```sh
npm run workbench
```

在浏览器打开 [http://127.0.0.1:4196/](http://127.0.0.1:4196/)，按 Ctrl+C 停止服务。端口被占用时运行 `npm run workbench -- --port 4197`，使用终端打印的新地址。服务只监听本机回环地址，请保留地址中的 `127.0.0.1`。

| 希望保留的内容 | 操作 | 结果 |
|---|---|---|
| 可交互的全部演练 | 运行 `npm run workbench -- --export workbench.html` | 新建一个可直接打开的 HTML 文件，遇到同名文件会停止。可离线切换全部案例、追溯证据和导出报告。结构检索仅支持内置目录 |
| 本次比较结果 | 在「路线比较」页选择「导出报告」 | 下载当前目标、产线和偏好的 JSON，包含三条候选及其检查明细。例如 `TSI-BA-original-balanced.json`。本机查询内容不会写进报告 |
| 工程联动结果 | 在「联动评审」页选择「导出报告」 | 下载目标、来源边界、变更情景和产线对应的三条候选及完整检查和虚构原件 |
| 档案差异 | 在「版本对照」页选择「导出报告」 | JSON 含前后摘要、字段、检查项和影响范围。需要有版本号与版本哈希的可打印报告时，请用[本机留版命令](revisions.md) |

## 用乙酸苄酯复核一次排序

1. 在「路线比较」保留默认的乙酸苄酯、原产线和综合偏好。路线 A 得 65.8 分，路线 B 得 61.2 分。点选表格行查看对应的前体组合。点分子图可核对分子式、平均摩尔质量、SMILES 与 InChIKey。
2. 选择路线 C，打开「查看缺口清单」。装置档案中同时存在认可与否决记录。点击关联证据卡后展开记录编号，可查看原始演练数据。即使 C 的三项指数都很低，明确否决仍使它退出排序。
3. 切到「周期」。B 变为 71.9 分，排在 A 的 54.4 分之前。偏好只改变权重，C 的合规冲突仍然保留。
4. 切到「模拟换线」，在「合规评审」对照产线配置、路径、排口及排程版本。旧记录保留原范围，三条路线各有 22 项待核，排序为空。原产线的否决记录超出新范围也不能据此推定新产线已获认可。
5. 在「批次谱系」点批次追查上下游与回收复核状态。在「设备排程」点任务查看占用时隙和共享负荷，峰值计入外部预占。设备能力覆盖和时隙可用性分开检查。切回「原产线」可回看原结论。

「证据库」随当前路线切换，支持按类别、批号、方法或编号检索。每条路线有九张演练卡，覆盖结构、小试、工艺、质量、设备、合规、物料、排程和比较指标。另列两篇方法文献，打开出版方链接时需要联网。

## 四个目标和三组候选

| 目标 ID | 目录名称 | 可用于本机解析的英文输入 | 原产线路线 C 的演练缺口 |
|---|---|---|---|
| BA | 乙酸苄酯 | `benzyl acetate` | 装置有明确否决记录 |
| EB | 苯甲酸乙酯 | `ethyl benzoate` | 风险材料仅有回执 |
| MS | 水杨酸甲酯 | `methyl salicylate` | 设备工作容积只覆盖部分需求 |
| PA | 乙酸苯乙酯 | `2-phenylethyl acetate` | 回收记录待复核 |

[化学引擎](../tools/chem/engine.py)只对以上四个固定目标执行 RDKit 逆向反应 SMARTS。A「直接酯化」给出酸与醇，B「酯交换」给出另一种烷基酯与醇，C「酸酐酰化」给出对称酸酐与醇。共 12 组单步结构假设。图中省略副产物和计量关系。前体能在分子图上重建目标，仅说明连接关系一致，不能据此判断前体可得性、反应选择性、产率或放大可行性。

[演练数据](../src/providers/route-evidence.mjs)另行引用[三步交接](scaleup.md)和[批次谱系与排程](lineage.md)的虚构记录。谱系图中的 DEMO-X、批次数量、设备负荷和时隙只用于检查记录是否相互一致。它们与上面的单步结构假设独立。路线比较不载入企业反应批记录，也不把可选的 ORD 索引用于排序。

## 如何解读比较分

[评审规则](../src/core/routes.mjs)先检查五个领域。单项结果分为已覆盖 `PASS`、部分覆盖 `CONDITIONAL`、依据不足 `UNKNOWN` 和有冲突 `BLOCK`。除 `PASS` 外的检查项都会出现在 `gaps` 中。只有 `REVIEWABLE` 进入排名，含义是资料可提交人工评审。`NEEDS_REVIEW` 与 `CONFLICT` 都保留原始指标，`score` 为 `null`。

成本、周期、废物是人工设置的 0 至 100 无量纲指数，越低越好。比较分等于 100 减去三项指数的加权和，保留一位小数，按分数从高到低排列。以 BA 的 A 路线为例，综合分为 `100 − (24 × 0.4 + 54 × 0.3 + 28 × 0.3) = 65.8`。

| 偏好 `mode` | 成本 | 周期 | 废物 |
|---|---:|---:|---:|
| 综合 `balanced` | 40% | 30% | 30% |
| 成本 `cost` | 70% | 15% | 15% |
| 周期 `cycle` | 15% | 70% | 15% |
| 废物 `waste` | 15% | 15% | 70% |

分数只反映当前偏好，不能换算成报价、工时或废物实测量。检查项数量会随适用范围变化。换线后暂缓的检查不能计为已覆盖，也不宜用覆盖比例跨场景比较风险。

## 结构检索

- 「目录」对名称、分子式、InChIKey 和 SMILES 做文本筛选，SMILES 区分大小写。列表相似度以当前选中的目标为参照。输入 `C9H10O2` 会看到两种同分异构体 BA 和 EB。
- 「SMILES」和「英文名称」需启动本机服务并配置下节的可选引擎。查询结果以输入结构为参照。试用 `O=C(OCC1=CC=CC=C1)C` 可以识别出 BA。输入 `CCO` 会得到近邻列表，`exactId` 为空。选择近邻只会打开该内置案例。外部查询结构不会生成路线或继承任何评审证据。
- RDKit 输出规范化的异构 SMILES、InChIKey、分子式、平均摩尔质量和二维 SVG。目录命中要求规范化 SMILES 相同。结构相似度用含手性的 Morgan 位指纹计算，半径 2，长度 2048 位，Tanimoto 系数保留五位小数，界面显示三位。相似度既不参与路线打分，也不能代替结构身份核对。
- SMILES 仅限单一组分，最多 512 个无空白的可打印 ASCII 字符、128 个解析后的原子。不接受通配原子、原子映射和 CXSMILES 附注。英文名称限一行、最多 160 个可打印字符。名称解析存在歧义时应核对生成的结构。

## 可选的本机化学引擎

以下命令以 Python 3.13 和生成[内置目录](../src/providers/molecules.json)时的 RDKit 2026.09.3 为例。安装依赖需访问软件源或使用已准备好的离线包。服务启动时读取 `TSI_CHEM_PYTHON`，未设置时使用命令 `python`。仅查询 SMILES 时无需安装 Java 和 OPSIN。

**PowerShell**

```powershell
python -m venv .venv
$env:TSI_CHEM_PYTHON = (Resolve-Path .venv/Scripts/python.exe).Path
& $env:TSI_CHEM_PYTHON -m pip install --only-binary=:all: rdkit==2026.9.3
npm run workbench
```

**Linux 或 macOS**

```sh
python3 -m venv .venv
export TSI_CHEM_PYTHON="$PWD/.venv/bin/python"
"$TSI_CHEM_PYTHON" -m pip install --only-binary=:all: rdkit==2026.9.3
npm run workbench
```

**英文名称解析**还需要 Java 和 [OPSIN 2.10.0 官方发布包](https://github.com/dan2097/opsin/releases/tag/opsin-2.10.0)。下载 `opsin-cli-2.10.0-jar-with-dependencies.jar` 到仓库外。将 `TSI_OPSIN_JAR` 设置为该文件的绝对路径，在同一终端重启服务。引擎优先使用 `JAVA_HOME` 下的 Java，未设置时从 PATH 查找。每次调用前核验文件长度 14,691,652 字节和下列 SHA-256，任一不符都不会运行。

```text
300f6635384eb0971c5c9814cadd8de7f68c12d8e646650e1253a4056d8caf45
```

若将 JAR 放在仓库的上一级目录，PowerShell 可用 `$env:TSI_OPSIN_JAR = (Resolve-Path ../opsin-cli-2.10.0-jar-with-dependencies.jar).Path`，Linux 或 macOS 可用 `export TSI_OPSIN_JAR="$(cd .. && pwd)/opsin-cli-2.10.0-jar-with-dependencies.jar"`。

查询通过同源 `POST /api/match` 送到本机服务，再通过标准输入交给 Python。名称解析在本地 Java 进程内完成，无需把查询交给远程服务。请求体上限 2048 字节，最多同时处理两个请求。引擎不可用时仍可使用内置目录。出现 `engine_unavailable` 时先核对 Python 路径与 RDKit 环境，出现 `opsin_unverified` 时核对文件版本和摘要。重启服务后请刷新页面。

## 接口与复现

DeepSeek Harness 工具 `tsi_chem_compare_routes` 只接收内置枚举值。必填 `targetId`，可选 `mode` 和 `site`，默认值分别为 `balanced` 和 `original`。模拟换线用 `transfer`。

```json
{"targetId":"BA","mode":"cycle","site":"original"}
```

宿主工具返回 `tsi.routes/1` 比较结果，保留全部缺口和证据索引，省略完整的 `findings`。需要逐项检查及证据摘要时，可使用页面导出的 JSON，或在 Node.js 中调用同一套核心逻辑。

```js
import { compareRoutes } from 'tsi-chem-harness/core'

const report = compareRoutes('BA', { mode: 'cycle', site: 'original' })
console.log(report.ranking)
const excluded = report.routes.find(route => route.id === 'C')
console.log(excluded.status, excluded.gaps, excluded.evidence)
```

每项检查的 `refs` 指向当前路线的证据卡，`sourceRefs` 指向演练原记录。路线的 `provenance` 保留交接与谱系两份摘要。更改偏好会改变整份报告的 `digest`，不会改变同一范围内各路线的证据摘要。整份报告的摘要按去掉 `digest` 后的完整对象计算 `SHA-256(JSON.stringify(report))`。DSH 简表保留完整报告的摘要，复算需用完整报告并保持字段顺序。摘要不能证明签批或身份。

**源码回归测试**在仓库根目录运行。下面的 `python` 指已安装 RDKit 的解释器，若使用上面的虚拟环境，请先激活该环境或替换解释器路径。

```sh
npm run check
python -B -m unittest discover -s tools/chem -v
python -B tools/chem/engine.py match --smiles "O=C(OCC1=CC=CC=C1)C"
python -B tools/chem/engine.py match --name "benzyl acetate"
```

最后一个命令需要配置 OPSIN。也可省略 `--smiles` 或 `--name`，从标准输入读取仅含一个字段的 JSON，例如 `{"smiles":"CCO"}`。运行 `python -B tools/chem/engine.py catalog` 会把重新生成的 `tsi.molecules/1` 目录以 UTF-8 JSON 写到标准输出，便于独立比对。

Node 测试覆盖四个目标、两种产线和四种偏好的 32 种组合。Python 测试核对目录、结构标识、相似度、十二组前体的分子图重建、输入边界和错误处理。未设置 `TSI_OPSIN_JAR` 时跳过 Java 集成测试。不同平台的二维绘图坐标可能略有差异。npm 压缩包带有 `tools/chem/engine.py`，测试套件和其余开发工具留在源码仓库。Python、RDKit、Java 和 OPSIN 均需单独准备。

## 方法参考

- [RDKit 反应 SMARTS 接口](https://www.rdkit.org/docs/source/rdkit.Chem.rdChemReactions.html)与[分子指纹接口](https://www.rdkit.org/docs/source/rdkit.Chem.rdFingerprintGenerator.html)说明结构转换和相似度计算所用的工具。
- [Lowe 等，2011，OPSIN](https://doi.org/10.1021/ci100384d)介绍从英文化学名称解析结构的方法。
- [Kearnes 等，2021，The Open Reaction Database](https://doi.org/10.1021/jacs.1c09820)提供反应记录的组织参考。独立的公开数据读取流程见 [ORD 审查](ord.md)。

这些文献不为任何候选提供实验背书。评审演练不包含真实法条适用判断、设备工程验证、现场排产或生产放行。
