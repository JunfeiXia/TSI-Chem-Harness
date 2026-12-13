# 研发项目与版本快照

[项目首页](../README.md) · [从模板开始](../templates/project.json) · [工程档案](revisions.md) · [工作台](workbench.md) · [整体验收与备份检查](acceptance.md)

**换线后，原来那批失败的小试和被撤回的证明去了哪里？** 一个研发项目可以有多次请求。每份快照保留当时的活动、来源和指定档案版本。查看历史时可以复原那次请求的依据，即使原档案库已不在同一台机器上。

当前仅接受虚构项目。所有写入由本机命令行或本地核心接口发起。DSH 的 `tsi_chem_project_snapshot` 只读取 PJ1 的三份公开快照摘要，`tsi_chem_pilot_review` 和 `tsi_chem_pilot_impact` 分别提供 PJ4 的三个中试案例和五组变更对照。工作台可离线查看项目视图，不写项目库。

三种输入共用同一项目版本库。原有 `tsi.project/1` 用于项目管理和一般请求。管理自定义路线、多批小试、样品和分析读数时，使用[小试模板与交接指南](lab.md)中的 `tsi.project/2`。要将小试快照与候选产线的工程档案一起核查，另建 `tsi.project/3` [中试工程联审请求](pilot.md)。既有快照无需改写。

## 先看一次换线

在源码目录运行下列命令，演示目录须尚不存在。需要 Node.js 24.9 或更高的 24.x 版本，无需模型或 Python。

```sh
npm run project -- demo ../chem-project-demo
npm run project -- requests ../chem-project-demo/store PJ1
npm run project -- diff ../chem-project-demo/store PJ1 1 2
npm run project -- show ../chem-project-demo/store PJ1 3
```

| 快照 | 请求 | 应看到的内容 |
| --- | --- | --- |
| V1 | RQ1 · L1 | 档案 E1 第 1 版为 `REVIEWABLE`。小试记录 AC2 仍是失败，档案检查不代表实验成功 |
| V2 | RQ2 · L2 | 档案 E1 第 2 版为 `NEEDS_REVIEW`。计划 AC3 引用的设备来源 SR3 已撤回，AC4 保留原批次失败事实 |
| V3 | RQ2 · L2 | 增加来源 SR4 和计划 AC5。旧引用的撤回问题仍在，设备清单不能代替检验记录 |

运行 `npm run workbench`，打开[研发项目第 2 版](http://127.0.0.1:4196/#project/2)，切换到第 3 版，自选基准快照查看差异。也可在 DSH 中调用 `tsi_chem_project_snapshot` 并给出 `{"version":2}`。三种入口共用同一组公开示例，固定演示时间以便核对哈希。

## 建自己的虚构项目

将[项目模板](../templates/project.json)复制到仓库外编辑。模板是早期选线请求，不需要工程档案。以下原样跑通后，会得到项目 PJ2 第 1 版及可编辑副本。

```sh
npm run project -- save ../chem-projects templates/project.json new
npm run project -- list ../chem-projects
npm run project -- draft ../chem-projects PJ2 ../next-project.json
```

在 `../next-project.json` 保留 AC1，向 `activities` 追加下列对象。这个例子沿用已注明设计用途的 SR1。

```json
{
  "id": "AC2", "phase": "design", "on": "2026-10-15",
  "step": null, "batch": null, "outcome": "hypothesis",
  "note": "需核对两份记录的取样基准", "sources": ["SR1"]
}
```

将下面的 `PARENT_HASH` 替换成开始编辑时的项目头版 `hash`。首版用 `new`，后续都须指定父版。收到父版过期提示时先核对新版本，避免覆盖别人刚追加的活动。相同内容重新提交不会增加版本。

```sh
npm run project -- save ../chem-projects ../next-project.json PARENT_HASH
npm run project -- requests ../chem-projects PJ2
npm run project -- diff ../chem-projects PJ2 1 2
npm run project -- view ../chem-projects PJ2 ../pj2-view.json
```

在工作台选择「研发项目」→「打开项目视图」并选择 `../pj2-view.json`。浏览器只校验结构和版本衔接，不重新计算内容哈希。单文件限 4 MiB、1,000 版，差异区最多展示 40 项变化。「导出项目视图」保留完整视图，离开该模块清除本地内容。视图省略来源原文和档案表，仍含项目名称、用途、活动备注和原件定位，请按原资料保护。

### 项目管理与多请求

| 操作 | 做法 |
| --- | --- |
| 仅立项 | 将模板中的 `request` 设为 `null`，`sources` 和 `activities` 设为 `[]`。项目以 `active` 创建 |
| 暂停、恢复、归档 | `npm run project -- state ../chem-projects PJ2 paused PARENT_HASH`。恢复用 `active`，永久归档用 `archived`。每次使用新的头版哈希。暂停后须先恢复才能提交请求，归档后只读 |
| 回看或继续先前请求 | `requests` 按请求列出项目版号、最近一次记录的失败活动和问题。`draft ../chem-projects PJ2 ../old.json 1` 可取出第 1 版输入。继续时从该请求最近一版起草，提交用整个项目的当前头版 |
| 换线、换厂、换档案、更新路线或工艺版本 | 另起 `request.id`，填本次活动和来源。新活动用新编号，可引用历史来源。原请求不变，跨请求对比中移出的记录仍在原快照中 |
| 追加活动或补充证据 | 同一请求保留已记录的所有活动、来源和所引版本。增加活动编号，必要时新增来源编号。退回重做、再次测量均独立留痕 |

### 关联工程档案

1. 将虚构八表 JSON 或 Excel 存入同一目录，例如 `npm run dossier -- save ../chem-projects src/providers/dossier-example.json new`。该命令返回档案号 E1、版本号和哈希。已有同号档案时按[版本说明](revisions.md)追加。
2. 从演示生成的 `V1.json` 了解完整字段。在自己的新请求中填入 `dossier` 对象，`id` 对应 `dossierId`，`version` 和 `hash` 取自该档案回执。请区分**档案哈希**和**项目父版哈希**。
3. 请求的 `site/line/process/start/end` 必须与档案一致，活动的 `step` 必须存在于 `steps.ref`。可以指定历史档案版。保存时核对档案链并内嵌当时的规范化档案和核查结果，不保留原始 Excel 文件。未绑定时 `dossier` 和 `step` 均为 `null`。

### 从小试快照到中试请求

用新目录生成虚构项目 PJ4。V1 是小试，V2、V3、V4 分别对应三次中试请求。下面比较前两条候选线，并导出第二条线的联审报告。

```sh
npm run project -- pilot-demo ../pj4-demo
npm run project -- diff ../pj4-demo/store PJ4 2 3
npm run project -- review ../pj4-demo/store PJ4 3 ../pj4-demo/pilot-v3.json
```

在工作台「研发项目」打开 `../pj4-demo/view.json`，选择第 3 版可查看导出命令。进入「中试工程联审」，打开 `pilot-v3.json` 核对设备与合规缺口。项目视图只显示摘要，`dossierStatus` 只描述工程档案。完整联审结果见报告的 `status`、`domains` 和 `findings`。更换小试版本、工序映射、质量要求、排程或合规材料时，请另起请求编号。

### 比较两个中试版本

`diff` 适合查看一般项目变化。若两版都含中试联审，改用 `impact` 可追踪检查、依据和受影响工序。用另一个新目录生成 PJ4 的七版演练记录。这里选用项目版本号，V5 → V6 更换供应商，V6 → V7 补证。

```sh
npm run project -- impact-demo ../pj4-impact
npm run project -- impact ../pj4-impact/store PJ4 5 6 ../pj4-impact/IMP4.json
npm run project -- bundle ../pj4-impact/store PJ4 5 7 ../pj4-impact/transfer.json
npm run project -- verify-bundle ../pj4-impact/transfer.json
```

在「中试工程联审 → 变更影响分析」打开 `IMP4.json`。V5 和 V7 的首尾对照可能看不到 V6 曾出现的缺口，可在交接包 `timeline` 中逐段查看。上述校验只核对包内一致性，核对外部留存的可信摘要见[变更影响与交接包指南](impact.md)。交接包含从首版至 V7 的历史，可能含来源原文，不应上传到公开仓库。

## 数据约定

输入为 UTF-8 JSON，命令行读取上限 4 MiB。所有模板字段都需出现，不能添加评审意见、授权或其他自定义字段。编号由 1–4 位大写英文字母及 1–8 位数字组成。版本号为正整数。日期为 `YYYY-MM-DD`，区间含两端。

| 对象 | 约定 |
| --- | --- |
| `tsi.project/1` | `synthetic: true`。项目编号、主体 `owner`、产品 `product` 固定。可改名称和用途。模板编号用于本地关联，不代表外部身份凭据 |
| `request` | 阶段 `route/lab/pilot/industrial/transfer/change` 对应选线、小试、中试、工业化试验、移交、变更。记录操作方、受托方或空值、目标规格、规模、路线与工艺版本、场地、产线和窗口。规模用正十进制字符串和 `g/kg/L`，最多 12 位整数、6 位小数 |
| 判定时间 | `asOf` 是业务判定日，项目内按非递减顺序记录。同请求仅此日期可推进。`recordedAt` 为实际写入时间，演示采用固定时间 |
| `activities` | 每次最多 256 条。`design → hypothesis` 记录假设，`plan → planned` 记录计划，二者 `batch` 为 `null`。`results → observed/failed/inconclusive` 记录实绩、失败或未定，必须有批号。同批出现多条记录不能据此推算独立实验数 |
| `sources` | 每次最多 128 份。类别为 `literature/experiment/equipment/material/quality/compliance/process`。保留编号、版本、定位、原文片段、允许用途、起止日和撤回日。名称、用途说明、定位和备注最多 256 个字符，原文片段最多 4,096 个字符，使用单行文本 |
| 引用 | 每条活动至少引用一份来源，所有来源都须被使用。一次请求输入里每个来源编号只对应一个版本。同编号同版本的内容与元数据不可改写，仅可一次性补记撤回日。活动日期不可晚于判定日 |

**如何读结果**　`dossierStatus` 只描述已绑定的档案，未绑定时为空。`gaps` 按活动和来源逐项列出判定日已撤回 `withdrawn`、用途不符 `use_not_allowed`、超出有效期 `out_of_window`。同一引用可以有多个问题。空列表只说明本次提交的引用未触发这三条规则。不会推断中试全时段适用性，也不会自动重判其他请求或旧报告。

## 存储和重放

- `tsi.project-snapshot/1` 将输入、指定工程档案、规则和执行版本、来源问题及父版哈希写入独立项目目录。`digest` 标识规范化输入与规则、执行版本，输入中含绑定的档案哈希。`hash` 覆盖整份快照正文及父版。来源摘要用原文字符串的 JSON 编码计算 SHA-256。
- `show` 和 `view` 均先顺序核对完整项目链。缺少中间版本、输入不一致、摘要错误或规则不受支持会中止读取。相同档案执行版本还会复算档案结果。旧版结果仍按原版保留。现有本地文件系统须支持硬链接，需独立备份。哈希链不能证明没有人整体替换或截短历史，重要版本应另存可信的头版摘要。
- [核心接口](../src/index.mjs)提供 `appendProject`、`readProject`、`listProjects`、`projectRequests`、`projectView`、`compareProjectSnapshots` 和 `projectDemo`。商用骨架沿用同一核心。未接入企业权限或真实生产记录。
- `readLabHandoff` 与 `readPilotReview` 可按项目版本分别读取[小试交接](lab.md)和[中试工程联审](pilot.md)。历史报告保留当时的判定。`comparePilotReviews` 对照两版，`buildTransferPackage` 与 `verifyTransferPackage` 分别生成和核验[交接包](impact.md)。
- 结果固定 `authorized: false`，人工评估和模拟人工评估均为 `null`。
