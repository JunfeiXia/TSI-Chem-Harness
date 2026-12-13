# P4.12 · 本机排序性能基准

用公开的 126 对虚构档案测量本机 `rankPair` 的延迟、吞吐和内存。每次运行先在主线程串行计算，再用 Node.js 工作线程并行计算同一批输入。独立核对状态、阻断项、未决检查和原件集合，并要求两次排序逐题一致。全程离线，无模型、评审、投票或审批操作。测试只衡量本机计算，不包括浏览器、网络请求、文件导入或人工任务耗时。

## 快速检查

在源码仓库执行，使用项目要求的 Node.js 版本。评测脚本与测试不装入插件包。

```sh
node tools/evaluation/performance.mjs
node tools/evaluation/performance.mjs --samples 14 --warmup 2 --workers 2
node --test test/performance.test.mjs
```

第一条命令按默认设置跑完一轮。第二条适合 CI 冒烟检查，每个分层仅有两次测量，无法可靠估计长尾延迟。第三条覆盖跨轮次调度、工作线程、历史基准一致性和失败退出。默认不指定性能门槛，`thresholds` 和 `comparison.status` 都是 `NOT_TESTED`。此时 `status=PASS` 只说明计算和一致性检查通过。

## 建立和复用本机基准

在负载稳定的同一台机器上执行。下例每个分层测量 180 次。路径为示例，输出目录需已存在。请保留原始基准，比较时换一个新文件名。

```sh
node tools/evaluation/performance.mjs --samples 1260 --warmup 42 --workers 2 --out ../perf-base.json
node tools/evaluation/performance.mjs --samples 1260 --warmup 42 --workers 2 --baseline ../perf-base.json --max-regression-pct 20 --out ../perf-next.json
```

所有参数均为单个名称和单个值。未知参数、重复参数、无效数值及越界配置都会被拒绝。

| 参数 | 默认值 | 含义 |
|---|---|---|
| `--samples` | 126 | 每种模式正式计时的总次数，整数 7–12600。并行模式把总量分摊给工作线程 |
| `--warmup` | 14 | 主线程及每个工作线程分别执行的预热次数，整数 0–252。0 表示关闭预热 |
| `--workers` | 2 | 并行工作线程数，整数 2–8，不能超过样本数 |
| `--out` | 标准输出 | 指定后仅新建该 JSON 文件，不覆盖已有文件，不再向标准输出重复写报告 |
| `--baseline` | 未启用 | 同机、同负载的历史成功报告。只读取本机常规 JSON 文件 |
| `--max-regression-pct` | 20 | 历史比较允许的最大退化百分比，范围 0–1000。仅与 `--baseline` 一起使用 |
| `--max-p95-ms` | 未启用 | 每种模式总体 P95 延迟上限，正数，毫秒 |
| `--min-ops` | 未启用 | 每种模式吞吐下限，正数，每秒档案对数 |
| `--max-rss-mib` | 未启用 | 每种模式进程 RSS 采样峰值上限，正数，MiB |

绝对门槛可单独使用，也可配合历史基准。应根据实际机器预先选定。例如以下数字只演示用法。

```sh
node tools/evaluation/performance.mjs --max-p95-ms 50 --min-ops 25 --max-rss-mib 1024
```

在源码工具内也可调用异步函数。参数键分别为 `samples`、`warmup`、`workers`、`baseline`、`maxRegressionPct`、`maxP95Ms`、`minOps` 和 `maxRssMiB`。该函数只返回报告，写入由调用方负责。

```js
import { runPerformance } from './tools/evaluation/performance.mjs'

const report = await runPerformance({ samples: 126, warmup: 14, workers: 2 })
console.log(report.status, report.serial.opsPerSecond, report.parallel.opsPerSecond)
```

## 如何理解测量

- 固定顺序交错抽取 `K.supplier`、`K.equipment`、`K.line`、`K.compound`、`T.R1`、`T.R2`、`T.R3`。每组有 18 对公开档案。每 126 次覆盖全部样例一次，多轮循环使用相同输入。增加轮次用于重复计时，不能增加独立样本数量。
- 并行阶段的每个线程各自装载公开样例并预热。全部就绪后才启动计时。第一个线程从第一个样本开始，每次跨过一个线程数，其他线程依次错开。报告中 `workerSamples` 是各线程实际完成量，`availableParallelism` 是 Node.js 报告的可用并行度。线程数可高于可用并行度，此时可能发生明显争用。
- `serial` 和 `parallel` 各自记录总体和七组的 `latencyMs`。每次仅计 `rankPair` 调用，升序排列后取第 ⌈样本数 × 分位点⌉ 个值。P50、P95、P99 与最大值均以毫秒计。某组只有 18 次测量时，P95 和 P99 都等于最大值。
- `elapsedMs` 为整个测量阶段的墙钟耗时，包含每次结果校验、内存采样、输入完整性核对及并行任务的派发和结果回传。线程创建、预热和最终统计不计入。`opsPerSecond` 为正式样本数除以墙钟秒数。并行吞吐受最慢线程、调度、垃圾回收和通信影响。
- `rssPeakMiB` 为每个执行线程在测量开始及每次调用结束时采样的进程常驻内存最大值。工作线程共享进程，RSS 不相加。并行阶段包含主线程保留的内存，期间的瞬时峰值也可能未采到。
- 工作线程发生错误、提前退出或未在 180 秒内完成启动和执行，整次运行失败。每个序号必须由指定线程完成，跨轮次同题摘要必须一致。结果按原始样本序号重排后对题号与结果摘要计算整批 `resultDigest`。正式样本缺失、重复、篡改或串并行结果不一致时不产生有效成绩。

## 何时判定退化

历史比较只接受同一 `tsi.performance/1` 格式的成功报告。程序检查报告摘要、主机与运行环境、Node.js 版本、执行脚本与启动参数摘要、公开输入摘要、样本数、预热次数、线程数、线程分配、分层计数、排序及知识库版本与实际结果摘要。任一不匹配都拒绝比较。更换机器、排序输出、Node.js 版本或负载参数时应另建基准。绝对阈值和容忍幅度可以调整，它们不改变测试负载。

`machineDigest` 由主机名、系统版本、架构、内存、CPU 型号和可用并行度等本机信息计算，报告不包含原始主机名。摘要可以发现配置差异和意外改写，无法认证主机身份、排除同配置克隆或证明运行期间负载一致。请只使用可信来源的同机报告。

`comparison` 分别列出串行和并行相对历史的变化百分比，按「当前值减历史值，再除以历史值」计算。总体 P95、各组 P95 或 RSS 增长超过容忍幅度，或吞吐下降超过容忍幅度，均记入 `failures`，恰好等于边界时通过。若容忍幅度设为 100% 或更高，吞吐相对下降将无法触发该门槛，可按需另设 `--min-ops`。绝对门槛结果见 `thresholds`。单次小样本波动较大，建议在同等系统负载下重复测量并保留每次报告。

| 退出码 | 结果 |
|---|---|
| 0 | 已执行的检查全部通过。请同时查看是否存在 `NOT_TESTED` |
| 1 | 有效报告中存在绝对阈值超限或历史退化，报告仍输出或保存 |
| 2 | 无效参数、历史不可比、线程失败、完整性校验失败或输出位置不可新建。不能据此判定性能通过 |

所有产物保持 `synthetic: true`、`authorized: false`。人工评估和模拟评审数据均为 `null`。
