<p align="center">
  <a href="https://www.tsiliang.com/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/brand/tsiliang-wordmark-on-black-v1.2-BW.svg">
      <img src="docs/brand/tsiliang-wordmark-on-white-v1.2-BW.svg" width="280" alt="TSILIANG 公司主页">
    </picture>
  </a>
</p>

<h1 align="center">TSI Chem Harness</h1>
<p align="center">面向有机合成与精细化工研发的 DeepSeek Harness 只读评审插件</p>

<p align="center">
  <a href="https://www.tsiliang.com/">公司主页</a> ·
  <a href="https://github.com/JunfeiXia/TSI-Chem-Harness">GitHub</a> ·
  <a href="https://gitcode.com/tsiliang/TSI-Chem-Harness">GitCode</a>
</p>

**换了供应商或产线，哪些小试证据还能用于中试评审？** 从一条合成路线或两版工程档案出发，核对批次、工序交接、设备适配和合规材料。沿着检查记录追溯原件，找出还需要补齐的材料。

**[上手指南](docs/getting-started.md)**　·　[安装插件](#安装插件)　·　[独立工作台](docs/workbench.md)　·　[Excel 模板](templates/template.xlsx)　·　[功能与示例](docs/examples.md)　·　[架构与边界](docs/framework.md)

## 安装插件

准备 Git、Node.js 24.x（至少 24.9）、npm、pnpm 和 [DeepSeek Harness](https://www.deepseek.com/harness/zh/)（DSH）。本版 `0.1.0-alpha.18` 在 DSH `0.2.2-rc.5` 上验证。插件从源码打包安装。

```sh
git clone https://github.com/JunfeiXia/TSI-Chem-Harness.git
cd TSI-Chem-Harness
```

也可以从 [GitCode](https://gitcode.com/tsiliang/TSI-Chem-Harness) 克隆同一项目。下方选择一个终端执行，示例将插件装入 DSH 的 `web` 配置。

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

运行 `dsh plugin --profile web list --depth 0`，确认列出 `tsi-chem-harness`。再用 `dsh --profile web` 启动或重启 DSH，详见[安装验证与排错](docs/getting-started.md)。

## 第一次使用

在已加载插件的 DSH 会话里试试这个问题。

> 请调用 `tsi_chem_rank_evidence`，用案例 `T038` 找出最先要核对的工序和两份设备原件，并解释哪些证据需要重查。

预期状态为 `NEEDS_REVIEW`。工序 `T2` 排在首位，指向设备能力证明 `C2` 和检验记录 `D2`。默认提供 14 个只读工具，配置 [ORD 摘要](docs/ord.md)后共 15 个。

**只想先看效果？** 在仓库根目录运行 `npm run workbench`，打开 [T038 设备核对](http://127.0.0.1:4196/#knowledge/T038)。内置案例可离线使用，无需安装 DSH 或配置模型密钥。

## 按任务查文档

| 你想解决的问题 | 从这里开始 |
| --- | --- |
| 自定义路线中哪些小试批次能比较，失败批如何交接？ | [小试指南](docs/lab.md) · [路线模板](templates/lab.json) · [工作台示例](http://127.0.0.1:4196/#lab/LAB1) |
| 如何建项目、记录研发活动、回看换线前后的证据？ | [项目上手与快照](docs/projects.md) · [项目模板](templates/project.json) · [工作台示例](http://127.0.0.1:4196/#project/2) |
| 路线有哪些上游步骤，哪些证据支持选择？ | [路线规划](docs/planning.md) · [工程联动](docs/engineering.md) |
| 小试到中试有哪些缺口，资源是否冲突？ | [工艺交接](docs/scaleup.md) · [批次与排程](docs/lineage.md) |
| 怎样导入工程档案、比较换商前后差异？ | [样例表格](templates/example.xlsx) · [填写说明](docs/intake.md) · [版本对照](docs/revisions.md) |
| 哪些原件受影响，补证后需要重查什么？ | [跨领域关联](docs/knowledge-links.md) · [知识库](docs/knowledge.md) · [变更评审](docs/change.md) |
| 如何复现验证结果？ | [排序与模型对照](docs/focus.md) · [自动回归](docs/stress.md) · [性能基准](docs/performance.md) |

> **使用边界**　内置案例为虚构演练。`REVIEWABLE` 仅表示示例材料可提审。所有工具均返回 `authorized: false`，不批准试验、判定法规适用性或控制设备。请勿向公开演练提交真实配方和原始生产记录。

## 开发与许可

在源码仓库运行 `npm run check` 做回归和发布清单检查。Excel 读取和完整测试另需 Python 3。参见[核心接口](src/index.mjs)、[执行契约](docs/architecture.md)及[第三方来源](THIRD_PARTY.md)。

原创代码、文档和虚构案例采用 [Apache-2.0](LICENSE)。TSILIANG 字标用于标识项目来源。
