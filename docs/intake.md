# P4.5 · 从标准表格到工程档案

本指南用虚构档案 E1 练习导入、核查和留版。E1 有两家供应商、三个来料批次、三道工序和七笔领用。先比较两种文件格式，再观察一次来源变更如何影响后续工序。

## 准备文件与环境

在含 `package.json` 的开源包根目录执行命令，使用 Node.js 24.9.0 或更高版本及 npm。JSON 导入和内置演练只依赖 Node.js。读取 Excel 还需本机 Python 3，用到的模块均来自标准库，已用 Python 3.13 验证。无需安装 Office、openpyxl 或 RDKit。

Windows 默认运行 `python`，其他系统默认运行 `python3`。如需指定解释器，在执行命令或启动工作台前设置 `TSI_INTAKE_PYTHON` 为可执行文件路径。该变量与结构检索使用的 `TSI_CHEM_PYTHON` 相互独立。

- 新建档案时复制[空白 Excel 模板](../templates/template.xlsx)。空白模板缺少必填记录，直接核查会提示记录不足。
- 对照[填好的 Excel 样例](../templates/example.xlsx)和[等价 JSON 样例](../src/providers/dossier-example.json)。两份文件对应同一版 E1。
- [字段契约](../src/providers/intake.json)规定工作表、中文列名、JSON 键、类型、枚举及可选项。跨表关系和行数限制见[导入校验](../src/intake.mjs)，Excel 读取规则见[本机读取器](../tools/intake/read_xlsx.py)。

只使用虚构资料或已获授权的脱敏资料。文件、终端输出、留版目录和导出的差异报告都可能含明文。请在受控的仓库外目录保存，原件与匿名编号的对应关系另行保管。

## 先跑一遍虚构案例

以下命令将演练资料写到尚不存在的 `../intake-demo`。父目录须已存在。若已运行过，请换用新目录。仅演练 JSON 时可以跳过含 `.xlsx` 的命令。

```sh
npm run dossier -- demo ../intake-demo
npm run dossier -- check src/providers/dossier-example.json
npm run dossier -- check templates/example.xlsx
npm run dossier -- normalize templates/example.xlsx ../intake-demo/normalized.json
npm run dossier -- list ../intake-demo/store E1
npm run dossier -- show ../intake-demo/store E1 2
npm run dossier -- diff ../intake-demo/store E1 1 2
npm run dossier -- diff ../intake-demo/store E1 1 3 ../intake-demo/R1-R3.html
```

`demo` 生成 `R1.json` 至 `R5.json`、版本库 `store`、历史摘要 `history.json` 和四份相邻版本 HTML 报告。可直接打开 `R1-R2.html` 逐项核对。两次 `check` 输出的 `digest` 应相同。`normalize` 只把规范化输入写成新的 `tsi.intake/1` JSON 文件，可再用于 `check` 或 `save`。`check` 输出含完整检查结果的 `tsi.dossier/1` 报告，不能直接作为输入回填。

| 版本 | 应观察到的结果 |
| --- | --- |
| R1 | 两家供应商的三批来料分别登记。B1 同时分给 T1 和 T2，两步产出在 T3 合批。资料可提审 `REVIEWABLE`。 |
| R2 | X2 的供应商、批号和规格改变，N4 改领新批号。核对 `directSteps` 中的 T2 和 `downstreamSteps` 中的 T3。供应资质、两步设备能力与整线合规共四项待核，结果为 `NEEDS_REVIEW`。 |
| R3 | 补充四份针对新范围的虚构凭据，回到 `REVIEWABLE`。R1 与 R3 总状态相同，字段及依据仍有变化。 |
| R4 | T1 增加 1 g 领用并同步增加余料。单步收支相等，B1 累计领用超量，结果为 `CONFLICT`。 |
| R5 | 切换产线。检查 `unresolved` 可看到 B1 仍有冲突，总状态保持 `CONFLICT`。 |

`REVIEWABLE` 表示资料可交人工复核。所有结果都保留 `authorized: false`。命令因输入或读写错误失败时退出码为 2。资料存在缺口或冲突也可正常生成报告，自动化流程应读取 `status` 和 `findings`。

## 填写八张数据表

每个输入文件只含一份档案，大小不超过 4 MiB。Excel 保留可见的「填写说明」和下表八张工作表，保留说明页 C3 的契约号与各表第 5 行表头顺序，从 B6 开始填数据。空行跳过。JSON 使用 UTF-8，顶层仅含 `contract` 和 `tables`。前者固定为 `tsi.intake/1`，后者包含下表全部八个数组。没有凭据时保留空表，JSON 使用 `[]`。

| Excel 工作表 | JSON 数组 | 记录数 | 填写与关联 |
| --- | --- | --- | --- |
| 申请 | `scope` | 1 | 档案编号、类别、场地、产线、工艺版本和核查起止日。`synthetic` 留空授权档案号，`deidentified` 必填匿名 `authorizationRef`。 |
| 来料 | `sources` | 1–64 | 每批一行，登记供应商、批号、规格、可用质量和实测区间。 |
| 供应资质 | `supply` | 0–256 | `source` 引用来料记录号。按原件填写供应商、批号、规格和有效期。 |
| 工序 | `steps` | 2–32 | `seq` 从 1 连续编号。每步填写一个产出批号、产出与余料共用的质量单位、设备和需求区间。 |
| 领用 | `uses` | 1–256 | `step` 引用工序编号，`lot` 引用来料或更早工序的产出批号。每步至少一笔，每次领用单列接收区间。 |
| 设备能力 | `equipment` | 0–256 | 对应工序、设备、能力区间和工序范围摘要。 |
| 设备检验 | `inspections` | 0–256 | 对应工序、设备、场地、产线和检验有效期。 |
| 合规 | `compliance` | 0–256 | 按原件填写整线范围摘要和有效期。 |

- 每行首列为**原件编号** `ref`，在八张表间全局唯一。同一记录跨版本保留该编号。各类编号用 1–4 位大写英文字母接 1–8 位数字，例如 `X2`、`T3`。来料和工序产出的批号不得重复。末道工序的产出是唯一末批。
- **质量**用 `mg`、`g`、`kg`，**容积**用 `mL` 或 `L`。质量和杂质百分数用非负十进制，整数部分最多 12 位，小数最多 6 位。推荐按文本填写以避免表格软件舍入。顺序号与容积上下限用最多 9 位的正整数。区间下限不得大于上限。
- **杂质字段** `analyte`、`method`、`low`、`high` 四项同填或同空。按 0 至 100 的百分数值填写，例如 2% 填 `2`，避免 Excel 百分比格式把存储值变成 `0.02`。实测值与领用接收要求分开记录。
- **日期**按 `YYYY-MM-DD` 填写。Excel 也可用 1900 日期系统下的整日序列值。**复核状态**用 `verified`、`pending`、`rejected`、`withdrawn`。缺少复核人编号、待核或已撤销的记录均不能单凭状态证明覆盖。
- **范围摘要** `scopeKey` 为 24 位小写十六进制。按凭据填写，无依据时留空。报告中的 `scopes.steps` 与 `scopes.line` 用于核对本次申请范围，不可直接写回旧凭据。详见[多来源、多批次核查](multilot.md)。

导入仅接受标准 `.xlsx` 和 `.json`。请将公式结果粘贴为值，移除超链接、外部数据、宏和嵌入对象。不要新增工作表、改动列顺序或追加自定义字段。JSON 重复键、跨表断链、倒序或循环领用会被拒绝。按报错里的工作表、行号和字段定位。Excel 行号对应原表，JSON 行号从该数组第 1 条记录起算。

## 在本机临时对照

运行 `npm run workbench`，打开[版本对照 R1 → R2](http://127.0.0.1:4196/#versions/R1/R2)。可切换两个内置版本，或点「对比两个文件」，依次选择 `templates/example.xlsx` 与 `../intake-demo/R2.json`，再点「开始对比」。展开「记录与摘要」核对两侧原件，通过未决项追溯依据。也可先用 Excel 样例与 `normalized.json` 对照，预期没有字段变化。

文件内容由本机服务临时解析，不交给模型，不写入版本库。离开本页或点「清除本机对照」后需重新选择。主动下载的差异 JSON 需单独保管。离线工作台支持内置版本和模板下载，比较自己文件需启动本机服务。DSH 工具 `tsi_chem_compare_revisions` 仅接受两个不同的内置编号 R1–R5，例如 `{"from":"R1","to":"R2"}`，不接受本机文件或路径。

## 单独留版并验证幂等

以下 PowerShell 示例使用刚才生成的输入，在独立的 `replay` 目录重新留版。只在第一次创建时指定 `new`。`--silent` 可避免 npm 命令提示混入 JSON。

```powershell
$first = npm run --silent dossier -- save ../intake-demo/replay ../intake-demo/R1.json new | ConvertFrom-Json
npm run dossier -- save ../intake-demo/replay src/providers/dossier-example.json $first.hash
npm run dossier -- save ../intake-demo/replay ../intake-demo/R2.json $first.hash
npm run dossier -- list ../intake-demo/replay E1
npm run dossier -- show ../intake-demo/replay E1
npm run dossier -- diff ../intake-demo/replay E1 1 2 ../intake-demo/replay.html
```

第二次保存的报告摘要未变，返回 `created: false`，仍为第 1 版。第三次保存产生第 2 版。规范化会统一行序、可选空值和小数尾零，保留原始单位。将 `0.05 kg` 改写为 `50 g` 时，范围计算等值，字段变化仍会留版。

`show` 省略序号时显示最新版本。`diff` 传数字序号，支持跨版和反向比较。省略输出文件时返回 JSON，指定新的 `.html` 路径则生成可离线打印的报告。已有输出文件不会被覆盖。

续存时须提交开始修改时所依据的最新版本 `hash`，共 64 位小写十六进制，勿使用报告 `digest` 或范围 `scopeKey`。基线过期时先核对并合并变更。比较或续存要求档案编号、数据类型与授权档案号一致。原始文件要另行保管。版本库需要支持硬链接的本地文件系统，保存与备份要求见[版本与差异](revisions.md)。
