# P6.1 · 设备检验证明的只读核对

[项目首页](../README.md) · [English](getting-started.en.md#check-equipment-inspection-records) · [中试联审](pilot.md) · [版本与备份](acceptance.md)

一份项目档案记载了当时的检验结论。交接时，证明可能已撤回，也可能只是当前账号无权查看。这里分别核对**谁能读、读的是哪一版、证明覆盖哪段计划**。只使用虚构项目，不修改原始档案，不自动解除缺口。

## 七次读取

在含 `package.json` 的目录运行。需要 Node.js 24.9 以上的 24.x 版本，示例目录须尚未创建。

```sh
npm run inspection -- demo ../proof-demo
npm run inspection -- verify ../proof-demo/audit
```

在 `../proof-demo/results.json` 中查看每次决定。演练使用 PJ4 V2 的 D1，按顺序模拟外部服务变化。下表中的撤权发生在第三方证明来源更换版本之后。

| 步骤 | 预期 | 可返回的证明 |
| --- | --- | --- |
| 授权、设备、版次、摘要和计划窗口一致 | `MATCHED` | 引用号、版次、摘要、生效日、截止日 |
| 用相同授权尝试别的项目 | `DENIED` | 无，未读源 |
| 上一次成功后来源中断 | `OFFLINE` | 无，不使用上次成功的结果 |
| 来源已有 V2，授权只绑定 V1 | `CONFLICT` | 无，需核对新版 |
| 访问权限被撤回 | `REVOKED` | 无，未读源 |
| 重新使用旧授权 | `REVOKED` | 无，未读源 |
| 新授权允许看 V2，但 V2 证明本身已撤检 | `WITHDRAWN` | 无，保留待核 |

其余结果包括证明被否决 `REJECTED`、不能覆盖完整中试窗口 `OUT_OF_WINDOW`、无效请求 `INVALID`、鉴权不可用或时间回拨 `UNAVAILABLE` 和审计失败 `AUDIT_FAILED`。失败时 `evidence` 一律为空。机器判定只指向 `COMPARE_WITH_DOSSIER` 或 `KEEP_PENDING`。`authorized` 一律为 `false`，`humanEvaluation` 和 `simulatedReview` 均为 `null`。

## 接入现有项目

宿主管理身份、策略源、检验系统和审计密钥。只把经鉴权的读取函数交给应用层。应用请求不能传入身份、策略、源路径、字段列表或密钥。每次调用只允许一个精确范围，批量导出和写操作没有入口。下例的 `host` 是由集成方提供的受信对象。

```js
import { readProject } from 'tsi-chem-harness/core'
import { createInspectionReader, inspectionScope } from 'tsi-chem-harness/inspection'

export function bindInspection(host) {
  const read = createInspectionReader({
    subject: host.subject,
    auditRoot: host.auditRoot,
    auditKey: host.auditKey,
    expectedHead: host.auditHead,
    resolveGrant: (subject, scope, signal) => host.policy.current(subject, scope, signal),
    readHead: (scope, signal) => host.records.current(scope, signal),
    timeoutMs: 3000
  })
  return async (projectId, version, ref) => {
    const snapshot = readProject(host.store, projectId, version)
    return read(inspectionScope(snapshot, ref))
  }
}
```

- **身份与范围**　主体为宿主已认证的匿名编号。示例用项目 owner 作为租户编号。范围按 `tenant, projectId, projectHash, site, line, step, asset, ref, start, end` 排列。快照摘要间接绑定请求、工程档案和小试版本。生产集成还需在读取项目库前验证租户及项目访问权。这里的单机文件库由宿主管理。
- **授权**　`resolveGrant` 返回 `{subject, scope, policy, state, from, until, version, digest}`，无权时返回 `null`，服务中断时抛错。`policy` 是该主体和范围的递增授权版本。`state` 为 `active` 或 `revoked`。时间用 UTC 毫秒 ISO 格式，含起点不含终点。明确撤权应发布 `revoked` 记录，保留范围及版本字段，重新授权须提升策略版次。空值仅表示本次拒绝。
- **权威版本**　`readHead` 只读当前头记录，格式为 `{contract, synthetic, scope, version, state, from, until}`。契约名 `tsi.inspection/1`，`synthetic: true`，状态只接受 `verified`、`withdrawn`、`rejected`。版次为正安全整数，日期用 YYYY-MM-DD，须覆盖完整中试区间，首尾均包含。按上述固定字段顺序序列化为 UTF-8 JSON 后计算 SHA-256。`inspectionDigest` 可供受信发布方计算摘要。预期版本与摘要取自独立授权来源，禁止用待查响应回填。
- **重核**　读取前核对授权，读取后复查同一授权，包括读取失败时。第二次无权时丢弃响应。同一策略改期限、同版改内容、证明版本倒退均需复核。已核实的证明版本下限在同一审计库和范围内跨主体共享。单次外部调用默认最多等待 3 秒，超时发送 AbortSignal，迟到的结果丢弃。宿主负责真正终止远程操作，不能阻塞事件循环。
- **离线回退**　不保留可复用的原件缓存。授权服务或源站离线时，保留待核项。若另有本地档案读取权限，可以按[历史版本](projects.md)或[交接包](impact.md)复盘当时的材料。联网后重新读取并重核。已交付到外部的文件无法通过本接口撤回。

## 使用本机虚构文件演练

下列 PowerShell 示例在独立终端中运行。先完成上面的七次读取。`grant.json` 和 `head.json` 是公开演示数据，宿主固定配置读取目录。核对时只读两个文件，另在独立目录写审计。请勿将终端内可修改的示例身份、文件和环境变量用于生产认证。

```powershell
npm run project -- pilot-demo ../proof-pilot
$env:TSI_INSPECTION_HOME = (Resolve-Path ../proof-demo).Path
$env:TSI_INSPECTION_SUBJECT = 'U1'
$env:TSI_INSPECTION_AUDIT_ROOT = Join-Path (Resolve-Path ..).Path 'proof-log'
$key = [byte[]]::new(32)
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($key)
$rng.Dispose()
$env:TSI_INSPECTION_AUDIT_KEY = [BitConverter]::ToString($key).Replace('-', '').ToLowerInvariant()
$env:TSI_INSPECTION_EXPECTED_HEAD = 'new'
npm run inspection -- check ../proof-pilot/store PJ4 2 D1
```

`new` 要求空库。再次读取前把 `TSI_INSPECTION_EXPECTED_HEAD` 更新为上次独立保管的 `audit.hash`，保持相同密钥和审计路径。`check` 退出码 0 表示匹配，1 表示未返回证明，2 表示命令或配置错误。命令行仅供受信操作者在本机使用。策略文件和证明文件应由两个独立受控来源维护，使用原子替换。

## 审计与恢复

`verifyInspectionAudit(root, expectedHead?)` 返回有序事件和头摘要。命令行 `npm run inspection -- verify AUDIT_ROOT EXPECTED_HASH` 只列出状态和头信息。每次决策写一条独立记录，含序号、时间、前序摘要、策略版本、已核实证明版本和状态。主体、范围、绑定信息使用 HMAC-SHA-256，密钥由宿主提供，至少 32 个随机字节。日志不保存明文身份、原件、密钥或来源报错。重复标签仍可关联，日志须限制访问。

审计文件按顺序追加，竞争写入不会覆盖既有记录。校验或追加失败时停止交付，改由宿主独立告警。请固定审计目录和密钥，另行保存最新可信头摘要。重启时通过 `expectedHead` 提供该值。已有读取器也会核对先前看到的历史。撤权和防回退依赖该连续历史，换钥或迁移须保留并重新验证这些约束。

**边界**　日志单独存放时只能核对内在一致性，无外部可信头无法识别完整重写或尾部截断。读取前后的两次校验不提供跨系统事务或实时撤销保证。当前实现会完整回放本地审计链，适合小规模单机演练。企业身份系统、远端签名、集中审计和真实设备均未连接。DSH、浏览器工作台和离库核验入口不加载本适配器。
