<p align="center">
  <a href="https://www.tsiliang.com/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/brand/tsiliang-wordmark-on-black-v1.2-BW.svg">
      <img src="docs/brand/tsiliang-wordmark-on-white-v1.2-BW.svg" width="280" alt="TSILIANG 公司主页">
    </picture>
  </a>
</p>

<h1 align="center">TSI Chem Harness</h1>
<p align="center">从化工研发到工程交接的证据管理与评审工具</p>
<p align="center">
  <strong>简体中文</strong> · <a href=".github/README.md">English</a>　|　
  <a href="https://www.tsiliang.com/">公司主页</a> ·
  <a href="https://gitcode.com/tsiliang/TSI-Chem-Harness">GitCode</a> ·
  <a href="https://github.com/JunfeiXia/TSI-Chem-Harness">GitHub</a>
</p>

**[上手指南](docs/getting-started.md)**　·　[安装插件](#安装插件)　·　[工作台](docs/workbench.md)　·　[中试联审](docs/pilot.md)　·　[变更交接](docs/impact.md)　·　[工具示例](docs/examples.md)　·　[项目架构](docs/framework.md)

## 项目范围

**化工研发与工程交接**　从提出路线假设、设计实验，到复核结果、准备工艺放大和移交材料，团队需要知道每个结论来自哪里、适用于什么条件、变更后哪些依据还有效。TSI Chem Harness 把这些信息按项目、请求和版本组织起来，供研发、工艺、设备、质量、供应链及合规团队共同核对。

**有机合成与精细化工**　当前重点是多步合成与间歇生产场景。系统把路线分支与物料流向、独立试验批与样品读数、供应商凭据和目标产线联系起来，区分设计假设、计划条件和实际结果。失败记录、相互冲突的证据及尚未执行的检查都会保留。

**从小试到中试**　选定一版小试记录和一份工程档案，指定工厂、产线和时段。系统逐项核对工艺交接、设备适配、排程、质量、供应链与合规材料，列出需要补证的事项和对应原件。换线、换供应商或补证后，可以沿物料流向追踪直接与下游影响，比较哪些缺口已解除，导出可离线回放的交接包。

| 研发任务 | 从这里开始 |
| --- | --- |
| 确定项目范围、保存请求和版本 | [项目管理](docs/projects.md) · [项目模板](templates/project.json) |
| 比较路线、查看文献线索和上游步骤 | [路线规划](docs/planning.md) · [工程联动](docs/engineering.md) |
| 自定义路线、比较小试、追溯失败批次 | [小试指南](docs/lab.md) · [路线模板](templates/lab.json) |
| 导入工程档案、核对换商与换线差异 | [Excel 模板](templates/template.xlsx) · [填写说明](docs/intake.md) · [版本对照](docs/revisions.md) |
| 核对候选产线、共享资源和合规凭据 | [中试工程联审](docs/pilot.md) · [批次与排程](docs/lineage.md) |
| 追查换商影响、核对补证和交付版本 | [变更影响与交接包](docs/impact.md) · [换商演示](http://127.0.0.1:4196/#impact/IMP4) |
| 统一跨系统编码、核对数据质量和追溯上下游 | [主数据与血缘指南](docs/master-data.md) · `npm run master -- demo ../master-demo` |
| 保存主数据版本、按版本查血缘和恢复备份 | [本地存储与恢复](docs/storage.md) · `npm run storage -- demo ../storage-demo` |
| 核对设备检验证明、撤权和版本冲突 | [企业只读适配指南](docs/inspection.md) · `npm run inspection -- demo ../proof-demo` |
| 查找原件、追踪变更和复核未决项 | [知识库](docs/knowledge.md) · [跨领域关联](docs/knowledge-links.md) · [变更评审](docs/change.md) |

## 快速体验

准备 Git、Node.js 24.x（至少 24.9）和 npm。用以下命令从 GitCode 获取源码并启动本机工作台。也可从 [GitHub](https://github.com/JunfeiXia/TSI-Chem-Harness) 克隆。

```sh
git clone https://gitcode.com/tsiliang/TSI-Chem-Harness.git
cd TSI-Chem-Harness
npm run workbench
```

打开[中试工程联审](http://127.0.0.1:4196/#pilot/PIL1)，依次切换同一项目的三条候选线。公开案例可离线浏览，无需 DSH、模型密钥或 Python。

| 案例 | 预期状态 | 核对重点 |
| --- | --- | --- |
| [PIL1](http://127.0.0.1:4196/#pilot/PIL1) | `REVIEWABLE` | 六个领域的示例材料均已覆盖 |
| [PIL2](http://127.0.0.1:4196/#pilot/PIL2) | `NEEDS_REVIEW` | 换线后设备检验记录已撤回，安装事项仅有回执 |
| [PIL3](http://127.0.0.1:4196/#pilot/PIL3) | `CONFLICT` | 跨厂后设备能力、共享负荷、批值范围和风险结论出现冲突 |

再打开[变更影响分析](http://127.0.0.1:4196/#impact/IMP4)，从 IMP4 切换到 IMP5。换供应商后，T2 直接受影响，T3 使用其产出，T1 保留原判断。补证后可回查四项缺口如何解除。

如果要同时查看项目、小试、联审和变更，请按[关联四份报告](docs/workbench.md)一次导出并加载同一项目的文件。使用 `npm run project -- audit STORE ID` 核对项目链与工程档案库。

## 安装插件

要在 [DeepSeek Harness](https://www.deepseek.com/harness/zh/)（DSH）中使用，还需准备 pnpm 和 DSH。本版 `0.1.0-alpha.24` 使用 DSH `0.2.2-rc.5` 验证。在源码目录打开新终端，选择一组命令，装入 `web` 配置。

**Windows PowerShell**

```powershell
$pkg = npm.cmd pack --silent --ignore-scripts
$tgz = (Resolve-Path -LiteralPath $pkg).Path
dsh plugin --profile web add "$tgz" --offline --ignore-scripts
```

**macOS / Linux**

```sh
pkg=$(npm pack --silent --ignore-scripts)
dsh plugin --profile web add "$PWD/$pkg" --offline --ignore-scripts
```

运行 `dsh plugin --profile web list --depth 0`，确认列出 `tsi-chem-harness`。用 `dsh --profile web` 启动或重启 DSH，尝试以下问题。

> 调用 `tsi_chem_pilot_review`，用案例 `PIL2` 说明换线后哪两项材料需要复核，并列出原件编号。

默认提供 16 个只读工具。配置经校验的 [ORD 摘要](docs/ord.md)后共 17 个。参见[安装排错](docs/getting-started.md)和[完整工具参数](docs/examples.md)。

## 使用边界与开发

DSH 仅能读取固定公开演示及选配的公开数据摘要。本地命令行可保存自己的虚构项目，工作台可浏览导出的交接与联审材料。评审结果由规则计算，模型辅助不修改判定。`REVIEWABLE` 仅表示示例材料可以提交复核。所有结果保持 `authorized: false`，不批准实验、判定法律适用性或控制设备。

运行 `npm run acceptance` 复现 [P5 整体验收](docs/acceptance.md)，或用 `npm run check:auto` 做自动回归、架构及分发清单检查。Excel 导入和完整测试另需 Python 3。参见[核心接口](src/index.mjs)、[执行契约](docs/architecture.md)、[性能验证](docs/performance.md)和[第三方来源](THIRD_PARTY.md)。

原创代码、文档和虚构案例采用 [Apache-2.0](LICENSE)。TSILIANG 字标用于标识项目来源。
