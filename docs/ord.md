# 在本地审查公开 ORD 反应记录

[P4.2 结构索引](planning.md)可在本页的逐行审查之后单独建立。

这个工具回答三个问题。每个产物记录了哪些测量，收率有没有关联分析，哪些原始行值得回查？它只支持一个已核对的 [ORD v0.2.0](https://github.com/open-reaction-database/ord-data/releases/tag/v0.2.0) 文件。Python 读取器位于[源码仓库](https://github.com/JunfeiXia/TSI-Chem-Harness/tree/main/tools/ord)的 `tools/ord/`。npm 包只带展示工具和说明。

## 1. 准备独立环境

下面的 PowerShell 命令在开源仓库根目录运行。使用 Python 3.13 验证过。Python 虚拟环境、文件和输出均放在仓库外。准备依赖和下载数据需要联网，读取和审查阶段可离线运行。

```powershell
$base = Join-Path $HOME 'tsi-ord-public'
New-Item -ItemType Directory -Path $base -Force | Out-Null
python -m venv (Join-Path $base 'venv')
$py = Join-Path $base 'venv\Scripts\python.exe'
& $py -m pip install --only-binary=:all: -r tools/ord/requirements.txt
& $py -B -m unittest discover -s tools/ord -v
```

CI 使用构造的测试记录。没有指定可选样本时，依赖该样本的集成测试会跳过。

## 2. 独立获取并检查文件

输入为[固定提交中的原始文件](https://github.com/open-reaction-database/ord-data/blob/0a67aeb4a325f1c9dcbed516474416dd43068816/data/00/ord_dataset-00005539a1e04c809a9a78647bea649c.parquet)。请使用实际 Parquet 文件，Git LFS 指针不能作为输入。以下命令只在本地文件不存在时下载。

```powershell
$rev = '0a67aeb4a325f1c9dcbed516474416dd43068816'
$name = 'ord_dataset-00005539a1e04c809a9a78647bea649c.parquet'
$source = Join-Path $base $name
if (!(Test-Path -LiteralPath $source)) {
  $url = "https://media.githubusercontent.com/media/open-reaction-database/ord-data/$rev/data/00/$name"
  Invoke-WebRequest -Uri $url -OutFile $source
}
$out = Join-Path $base 'audit-v1'
& $py -B tools/ord/audit.py $source $out
if ($LASTEXITCODE) { throw 'ORD audit failed' }
Get-Content -LiteralPath (Join-Path $out 'review.md') -Encoding UTF8
```

每次使用新的输出目录，工具拒绝覆盖已有目录。读取前核对 274,285 字节及 SHA-256 `bf1686ca6edac300a61acb5a5ee006ab5fd61007962ae19062b3d3c7879f84a9`。文件不匹配时停止，不尝试猜测版本。校验后，按批读出外层 ID 与原始 Protobuf 载荷，核对内外 ID，并处理所有结果、产物和测量。

| 本地文件 | 用途 |
|---|---|
| `review.md` | 阅读核查结论、问题计数和示例行号 |
| `records.jsonl` | 每个原始行对应一个 JSON 对象，含来源 ID、载荷摘要、输入组分、测量、分析引用和问题。损坏或 ID 错配保留拒绝原因 |
| `summary.json` | `tsi.ord.summary/1` 汇总。含数据集来源、数量、问题和示例行号，不含配方或逐条反应 |
| `manifest.json` | `tsi.ord.records/1` 清单。含直接依赖版本、输入来源、许可、变更说明及输出摘要 |

## 3. 让 DSH 读取已核对的摘要

在启动插件宿主之前，为宿主进程设置以下变量。`TSI_ORD_SOURCE` 仅用于 Python 回归测试。DSH 只看 `TSI_ORD_SUMMARY`，不需要 Python 或原始样本。

```powershell
$env:TSI_ORD_SOURCE = $source
$env:TSI_ORD_SUMMARY = (Resolve-Path -LiteralPath (Join-Path $out 'summary.json')).Path
& $py -B -m unittest discover -s tools/ord -v
npm run check
```

按 [README 的本地安装步骤](../README.md)准备测试配置后，从同一环境启动 DSH。调用 `tsi_chem_review_ord` 并传入空对象 `{}`。加载时只接受绝对路径、大小不超过 32 KiB 的普通文件，SHA-256 必须为 `538fec40c0433753699311b5b1812177aaedb528f010d190b926815369ff892d`。路径、文件名或反应参数均不能作为模型入参。

摘要在装载时读取一次。未配置或校验失败时仅保留虚构演示工具。更改设置后重新加载插件。关闭该功能可在下一次启动前移除当前进程的 `TSI_ORD_SUMMARY`。摘要锁定用于限制该版本的公开演示范围，不能证明业务真实性或授予权限。

## 4. 如何读结果

- `NORMALIZED` 只表示完成字段映射，可以同时有多个待核项。问题按涉及的原始行计数，不能直接相加。行号从 1 开始，行内各层索引从 0 开始。
- `YIELD`、`PURITY` 和 `AREA` 分开保留。按同一个 outcome 的 `analysis_key` 找分析记录，保留分离物标志的缺失、是、否三种状态。自由文本里提到仪器不足以补全测量关联，不从中推定分离收率。
- 零收率和缺失值分别处理。超范围值保留原始记录并标记。未记录失败原因时不推断失败类别，不自动纠正、排序或拟合。
- 分开统计 ID、原始字节和反应物组合的重复。每个反应物须有唯一可用的 SMILES，按原文排序并保留重数。未实施结构规范化、盐型合并、限量试剂复核或工艺等价性判定。
- 该快照只有单步记录。没有依据从中推断同批连续工序、目标设备适配或中试许可。扩展其他来源时先核定授权、版本、字段和测试，再单独更新摘要。

## 可选结构字符串复核

在上面的 ORD 虚拟环境中运行 `& $py -B tools/ord/check_structures.py $source`。检查器使用该环境的 RDKit，在本地解析、规范化、再次解析并比较规范字符串，输出汇总 JSON 和版本信息。脚本检查反应物组合的分组数量与合并情况，保留重复反应物。不导出结构，也不改写 P1 原始分组键。规范串一致不能证明物料身份、批次可替代或反应可以放大。

## 来源与再使用

数据来自 Open Reaction Database Project 的 [The Open Reaction Database](https://doi.org/10.5281/zenodo.4321713) 和 [750 AstraZeneca ELN dataset](https://open-reaction-database.org/datasets/ord_dataset-00005539a1e04c809a9a78647bea649c)，参考 [Kearnes 等的 ORD 论文](https://doi.org/10.1021/jacs.1c09820)以及样本关联的 [Saebi 等预印本](https://doi.org/10.26434/chemrxiv.14589498.v2)。文件与关联研究的记录范围需分别核实。

数据和相关元数据按 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 管理。报告对原始字段作筛选、分组、问题标记与汇总，保留上述来源、变更说明和许可。分享时连同来源清单一起提供，按适用条件保留署名与相同方式共享。项目代码的 Apache-2.0 不替换数据许可。
