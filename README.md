# TSI Chem Harness

面向有机合成与精细化工研发的 DeepSeek Harness 只读插件。当前版本 `0.1.0-alpha.1` 用四份虚构的中试资料演示一个问题。换线或更改试验条件后，哪些证据仍然适用，哪些需要补查？

插件只接受内置情景名。结果中的 `REVIEWABLE` 表示示例清单已齐，可提交人工评审。所有输出均带 `synthetic: true` 和 `authorized: false`。工具没有签批、现场操作、任意文件读取或网络访问功能。不得据此作出试验、安全、合规或设备使用决定。

## 离线运行

使用 Node.js 24.9 或更新版本和 npm。此包没有第三方运行时依赖，以下命令在本仓库根目录运行。

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
npm run check
npm run demo -- transfer
```

| 情景 | 汇总状态 | 重点查看 |
|---|---|---|
| `baseline` | `REVIEWABLE` | 八项示例记录覆盖指定范围，交接质量区间可换算 |
| `transfer` | `NEEDS_REVIEW` | 换线、改路径和去向后，排放、设备适配、检验和共享资源四项待复核 |
| `conflict` | `CONFLICT` | 存在否决记录和相态冲突，同时保留未核实项 |
| `unknown` | `NEEDS_REVIEW` | 适用性未确认、检验时段覆盖不全、预测不能当成实测 |

## 在 DeepSeek Harness 中试用

已在 Node.js 24.20.0、DSH `0.2.2-rc.5` 的隔离配置中验证本地包安装、配置解析和最小工具服务调用。宿主及其包管理器需自行安装，首次配置可能需要准备依赖缓存。使用专用测试配置，以下 PowerShell 命令会将插件安装至该配置。

```powershell
$pkg = (npm pack --ignore-scripts --json | ConvertFrom-Json).filename
$tgz = (Resolve-Path -LiteralPath $pkg).Path
dsh plugin --profile tsi-sandbox add --offline --ignore-scripts $tgz
dsh --profile tsi-sandbox --dump-config
```

在测试配置中调用 `tsi_chem_review_demo`，唯一参数形如 `{"scenario":"transfer"}`。工具返回逐项原因、证据引用、责任角色、阶段结果与输入摘要。命令行查看配置可以确认装载清单，实际调用还依赖宿主服务。尚未验证聊天模型选用工具、Web 或 TUI 全流程。

## 开发与许可

- [核心契约和演进计划](docs/architecture.md)说明了证据范围、交接判定与已知限制。
- [源码](src/index.mjs)提供可复用的核心接口。DSH 只负责展示与调用，新增规则写入核心，并补上[回归测试](test/core.test.mjs)。
- 新增文件或依赖时先核对来源、授权、输入输出权限，更新[发布清单](scripts/check-distribution.mjs)。请勿提交真实配方、原始记录、访问令牌、受限文献、模型权重或第三方数据集。
- 原创代码、文档及虚构样例采用 [Apache-2.0](LICENSE)。外部项目与数据见[第三方来源说明](THIRD_PARTY.md)。
