# 中试变更影响与研发交接包

[项目首页](../README.md) · [联审输入](pilot.md) · [项目版本](projects.md) · [工作台](workbench.md) · [English walkthrough](getting-started.en.md)

先用两个版本回答“这次变更影响了什么”，再沿交接包中的时间线回答“这期间发生过什么”。所有演练仅使用虚构材料。人工评估、模拟评审保持 `null`，`authorized` 保持 `false`。

## 五个连续案例

运行 `npm run workbench`，打开[换供应商](http://127.0.0.1:4196/#impact/IMP4)。选择 T2、T3 或“新增”，核查变化前后的设备能力与供方资格依据，再切到 IMP5。独立工序 T1 的能力依据不受这次换商影响。

| 案例 | PJ4 项目版本 | 应看到的变化 |
| --- | --- | --- |
| [IMP1](http://127.0.0.1:4196/#impact/IMP1) | V2 → V3 | 同厂换线，D2 撤回，CP2 只有回执，新增 2 项 |
| [IMP2](http://127.0.0.1:4196/#impact/IMP2) | V3 → V4 | 跨厂后旧线两项已有通过记录，设备、资源、质量、风险另有 4 项冲突 |
| [IMP3](http://127.0.0.1:4196/#impact/IMP3) | V4 → V5 | 新候选方案变更设备能力记录、共享预约、质量要求下限和风险依据，四项重新核对通过。质量要求改变，原批值没有改写 |
| [IMP4](http://127.0.0.1:4196/#impact/IMP4) | V5 → V6 | X2 的供应商从 V1 变为 V3。T2 直接领用，T3 接收 T2 的产出。供方资格、两份设备能力依据和全线合规依据需复核 |
| [IMP5](http://127.0.0.1:4196/#impact/IMP5) | V6 → V7 | 补齐新范围凭据，四项都有明确通过记录 |

DSH 工具 `tsi_chem_pilot_impact` 只接受 `{"caseId":"IMP4"}` 这类公开编号，返回摘要。命令行 `npm run project -- impact-case IMP4` 可输出完整结果。工作台的“打开影响报告”接收本地影响 JSON，保留未验证标记，不能替代项目历史复算。

## 创建并验证交接包

在含 `package.json` 的目录执行。新建的演示目录必须在仓库外或自行妥善隔离，已有文件不会被覆盖。`impact-demo` 一次生成七版 PJ4 和六版 E1 及其输入。较早的 `pilot-demo` 只包含项目 V1 至 V4。

```sh
npm run project -- impact-demo ../impact-demo
npm run project -- impact ../impact-demo/store PJ4 5 6 ../impact-demo/IMP4.json
npm run project -- impact ../impact-demo/store PJ4 6 7 ../impact-demo/IMP5.json
npm run project -- bundle ../impact-demo/store PJ4 2 7 ../impact-demo/transfer.json
npm run project -- verify-bundle ../impact-demo/transfer.json
```

最后一步在没有原项目库的环境也可执行。`verified: true` 表示项目链、工程档案、交接材料和变化结果在当前规则下可复现。未提供独立摘要时 `pinned: false`。若在导出时已另行保存回执中的 `digest`，将其替换下面命令中的 `EXPECTED_DIGEST`。只有校验结果为 `pinned: true` 才表示与该摘要一致。

```sh
npm run project -- verify-bundle ../impact-demo/transfer.json EXPECTED_DIGEST
```

**交接包包含从项目 V1 到所选终点的全部快照与原文**，包括在比较起点之前或属于同一项目其他路线的内容。请在本机核实可共享范围。不要上传到模型或提交到仓库。单包上限 32 MiB。保留 CLI 原始 UTF-8 紧凑 JSON 和结尾换行，避免重新排版或转码。回执摘要覆盖规范化包体，和文件本身的 SHA-256 不同。摘要不能验证材料真假、签发人身份或授权。

## 判读结果

`comparePilotReviews(root, id, from, to)` 要求同一项目中两个版本号递增的中试快照。读取时检查完整本地项目链，比较各自绑定的历史档案和小试版本。返回 `tsi.pilot-impact/1`。

- `changes` 列出请求、引用、映射、质量要求、排程与任务、凭据和档案表的变动字段。查看字段原值可执行 `npm run project -- show STORE ID VERSION`。
- `directSteps` 包含实质变更的记录或任务所指向的工序。共享来料收支出现争议时，相关共同领用方一并核对。仅更新能力凭据的范围键不会把下游工序转成直接变更。厂线、工艺、规模或窗口变更按全线处理。
- `downstreamSteps` 由新旧两份档案的物料图分别推导，再取并集并去掉直接工序。`affectedSteps` 汇总两者。全局排程或凭据变化可产生缺口，即使没有直接工序变更也需查看 `checks`。
- `comparable` 只在路线及版次、工艺及版次、规格和档案编号一致时成立。否则两边分列，所有工序都纳入影响范围，不复用同名检查，也不跨路线计解除。
- `checks` 给出变更前后同一检查的状态、原因、引用、岗位和核对动作。活动缺口按活动、来源和缺口原因匹配。各版处于不同请求范围，“解除”仅描述新版核对结果，旧版记录保持原样。

| 缺口变化 `gap` | 含义 |
| --- | --- |
| `opened` | 新版未通过，旧版通过或无该项 |
| `persistent` | 两版都未通过，原因或严重程度可能有变 |
| `resolved` | 旧版未通过，新版已明确通过 |
| `removed` | 旧版未通过，新版无可对应项，不能计作解除 |
| `clear` | 两边都没有该项的未决记录 |

`evidence` 按**检查项**统计依据状态。`inherited` 表示依据和适用上下文未变、检查仍通过。`refreshed` 表示新增或重核后通过。`invalidated` 表示冲突、明确撤回或超出适用范围等已不能支撑当前判断。`recheck` 表示资料不足、只有回执、前提不成立或检查消失。此分类用于安排核对顺序，不能证明原文件在法律上失效，也不会自动更新任何凭据。

## 交接包结构

`buildTransferPackage(root, id, from, to)` 构建 `tsi.transfer-package/1`。`verifyTransferPackage(bundle, expectedDigest?)` 对完整包独立重放，失败抛出错误，不向本地库写入内容。

| 字段 | 用途 |
| --- | --- |
| `history` | 截至终点的项目快照、路线、批次、样品、原文和引用的工程档案，以及每次中试联审结果 |
| `manifest` | 每一版的父摘要、版本摘要、请求、引擎、来源与证明索引 |
| `handoffs` | 对照期间所有中试请求实际引用的小试交接报告，按小试版本去重 |
| `impact` | 起止版本间的完整变化 |
| `timeline` | 起止之间相邻中试请求的变化、未决项编号和对照摘要，保留中间曾发生而最终已解除的问题 |

例如 V2 与 V7 均为 `REVIEWABLE`。只看两端无法发现 V4 曾有冲突，时间线保存了中间五次变化。包内只验证项目实际引用的工程档案，能同时看到父子版时核对其链接。没有被项目引用的档案版次和外部文件不在包内。
