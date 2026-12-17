# 上手指南

[English](getting-started.en.md) · [返回项目首页](../README.md) · [功能与示例](examples.md) · [工具边界](framework.md)

第一次使用时，建议先用虚构案例 T038 验证安装。它展示了一次设备变更如何影响原有能力证明和检验记录。全程只需案例编号。

| 你想做的事 | 准备条件 | 入口 |
| --- | --- | --- |
| 在 DeepSeek Harness 中调用工具 | Node.js 24.x（至少 24.9）、npm、pnpm、已安装的 DSH | [安装插件](#安装插件) |
| 在浏览器看原件和跨领域路径 | Node.js 24.x 和 npm | [本机工作台](#本机工作台) |
| 追溯跨系统物料或设备变更 | 运行 `npm run master -- demo ../master-demo`，打开生成的 `report.html` | [主数据与血缘](master-data.md) |
| 保留两个版本、恢复并核对摘要 | 运行 `npm run storage -- demo ../storage-demo`，保留输出的 `after` | [存储与恢复](storage.md) |
| 核对设备证明及读权撤回 | Node.js 24.x，运行 `npm run inspection -- demo ../proof-demo` | [只读适配与追踪](inspection.md) |
| 从小试批次核对候选产线 | Node.js 24.x 和 npm | [中试工程联审](pilot.md) |
| 从 Excel 或 JSON 开始 | 读 Excel 时另需 Python 3 标准库 | [工程档案导入](intake.md) |

## 获取源码

已克隆的读者直接进入有 `package.json` 的仓库根目录。第一次下载时选择下面任意一个仓库，两个地址提供同一项目。

```sh
git clone https://github.com/JunfeiXia/TSI-Chem-Harness.git
cd TSI-Chem-Harness
```

也可使用 GitCode。

```sh
git clone https://gitcode.com/tsiliang/TSI-Chem-Harness.git
cd TSI-Chem-Harness
```

不用 Git 时可从 [GitHub](https://github.com/JunfeiXia/TSI-Chem-Harness) 或 [GitCode](https://gitcode.com/tsiliang/TSI-Chem-Harness) 下载源码压缩包。解压后在含 `package.json` 的目录打开终端。源码压缩包需要先打包，已有可信的插件 `.tgz` 则可直接安装。

## 安装插件

这里使用 [DeepSeek Harness](https://www.deepseek.com/harness/zh/) 的 `web` 配置。验证环境为 Node.js 24.20.0、DSH 0.2.2-rc.5 和 pnpm 11.25.0。先确认 `node -v`、`npm -v`、`pnpm -v`、`dsh --help` 可用。仅体验工作台时跳到[本机工作台](#本机工作台)。

### 1. 生成本地安装包

**Windows PowerShell**

```powershell
$pkg = npm.cmd pack --silent --ignore-scripts
$tgz = (Resolve-Path -LiteralPath $pkg).Path
```

**macOS / Linux**

```sh
pkg=$(npm pack --silent --ignore-scripts)
tgz="$PWD/$pkg"
```

确认已生成 `tsi-chem-harness-0.1.0-alpha.24.tgz`。如果已有这个包，PowerShell 可改用 `$tgz = (Resolve-Path -LiteralPath './tsi-chem-harness-0.1.0-alpha.24.tgz').Path`，macOS / Linux 使用 `tgz="$PWD/tsi-chem-harness-0.1.0-alpha.24.tgz"`。后续步骤在同一个终端运行。

### 2. 安装并检查

```sh
dsh plugin --profile web add "$tgz" --offline --ignore-scripts
dsh plugin --profile web list --depth 0
```

列表里应出现 `tsi-chem-harness` 及版本号。命令将插件加入指定配置。若使用其他已有配置，替换命令中的 `web`，安装、核对、启动三处保持一致。`--offline` 约束安装阶段。宿主连接模型的方式由你的 DSH 配置决定。

还可在本机检查装载配置。只查看包含插件名的行，避免分享完整的宿主配置。

```powershell
dsh --profile web --dump-config | Select-String -SimpleMatch 'tsi-chem-harness'
```

在 macOS / Linux 中，将管道右侧替换为 `grep -F tsi-chem-harness`。这里验证了插件配置层，实际工具调用还要核对下一步的返回值。

### 3. 启动并核对第一个案例

如果同一配置的 DSH 已经运行，先重启对应实例。启动命令为 `dsh --profile web`。进入已配置模型的会话，输入下面的问题。

> 请调用 tsi_chem_rank_evidence，参数为 {"caseId":"T038"}。只引用工具返回的内容，列出首先要核对的工序、对照原件以及仍待核对的检查。

核对工具返回中的四项。对话措辞可能不同。

| 字段 | 预期 | 业务含义 |
| --- | --- | --- |
| `status` | `NEEDS_REVIEW` | 本次变更后还有材料待核实 |
| `top[0].ref` | `T2` | 从直接变更的工序开始 |
| `top[0].anchors` | `["C2","D2"]` | 对照设备能力和检验记录，核对适用范围 |
| `authorized` | `false` | 工具不作放行决定 |

`top` 只列前五份原件。`blocks` 与 `unresolved` 保留完整的阻断及未决检查。无需模型也能在源码目录运行 `npm run rank -- T038`，对应的首条和对照件位于 `ranked[0]`。这个命令验证本地核心，不能单独证明宿主已加载插件。

### 4. 试用中试工程联审

> 请调用 tsi_chem_pilot_review，参数为 {"caseId":"PIL2"}。逐项列出换线后的未解决问题和原件编号。

返回的 `status` 应为 `NEEDS_REVIEW`。检查 `unresolved` 中的设备检验记录和安装事项。无需模型也可运行 `npm run project -- pilot PIL2` 查看完整报告。该工具只读取三个公开示例，项目库导出步骤见[中试工程联审](pilot.md)。

要追踪换供应商造成的变化，可调用 `tsi_chem_pilot_impact`，参数为 `{"caseId":"IMP4"}`。对照 [IMP5](http://127.0.0.1:4196/#impact/IMP5) 核对四项补证。按[变更影响与交接包](impact.md)在本地生成项目交接包，并用另行保存的摘要校验。

## 本机工作台

在[项目视图](http://127.0.0.1:4196/#project/2)选择“关联四份报告”，同时打开同一组项目、小试、中试与影响文件。参见[成组导出步骤](workbench.md)和[项目库完整性检查](acceptance.md)。

在源码目录运行，内置虚构案例无需 DSH、模型密钥、Python 或 ORD。

```sh
npm run workbench
```

1. 打开 [T038 设备核对](http://127.0.0.1:4196/#knowledge/T038)。在工序 T2 下点击 C2 和 D2，分别查看原件范围和字段变化。
2. 打开 [K001 来料追踪](http://127.0.0.1:4196/#knowledge/K001)。从来料 X2 跳到资质 Y2，在「跨领域关联」中切换当前与历史，核对批号 B7 与 B2。点击「导出案例关联」保存当前案例的完整路径。
3. 打开 [R1 → R2 换商前后](http://127.0.0.1:4196/#versions/R1/R2)，先看受影响的工序，再比较 R2 → R3 的补证。
4. 打开 [PJ1 研发项目](http://127.0.0.1:4196/#project/2)，对比换线前后的来源和失败记录。按[项目指南](projects.md)创建自己的虚构项目。
5. 打开 [LAB1 小试比较与交接](http://127.0.0.1:4196/#lab/LAB1)。查看 T4 的两路输入，核对 5 批中有哪 3 批可比。按[小试指南](lab.md)导出 JSON 和可打印的交接材料。
6. 打开 [PIL1 中试工程联审](http://127.0.0.1:4196/#pilot/PIL1)。切换到 PIL2、PIL3，分别筛选「未解决」和「冲突」，核对换线和跨厂后的设备、排程、质量及合规证据。

终端按 Ctrl+C 停止服务。要离线浏览，可执行 `npm run workbench -- --export ../workbench.html`，打开新生成的文件。目标文件必须尚不存在。离线 HTML 可打开本地项目视图、小试交接和中试联审 JSON，工程表格对比和结构解析需要本机服务。

## 常见问题

| 现象 | 排查方法 |
| --- | --- |
| 找不到 `dsh` 或 `pnpm` | 先确认宿主和包管理器已安装并能从当前终端运行。仅本机浏览可先用工作台。 |
| 安装时找不到 `.tgz` | 检查打包是否成功，确认使用完整路径。Windows 下优先使用 `npm.cmd`。 |
| 离线安装报告依赖未缓存 | 当前插件无额外 npm 运行依赖。检查已有 DSH 配置的其他依赖和 pnpm 是否就绪，在获准联网的环境准备缺失的依赖。 |
| 已安装却没有工具 | 核对 `list`、`--dump-config` 和启动时的配置名，再确认会话加载了工具。不要将完整配置或密钥贴到公开问题中。 |
| 工作台端口被占用 | 运行 `npm run workbench -- --port 4197`，打开 [备用端口](http://127.0.0.1:4197/#knowledge/T038)。 |
| 只能看到 16 个工具 | 默认提供 16 个只读工具。仅在配置并通过校验的 [ORD 摘要](ord.md)可用时才加载第 17 个工具。 |

## 接下来

- 试用[多步路线联动](engineering.md)或[小试到中试交接](scaleup.md)。
- 练习导入[虚构样例](../templates/example.xlsx)，再按[说明](intake.md)填写[空白模板](../templates/template.xlsx)。模型工具不能读取用户提供的文件路径。
- 查阅[完整工具示例](examples.md)和[框架现状](framework.md)。公开案例仅作演练，不用于实际试验或生产决策。
