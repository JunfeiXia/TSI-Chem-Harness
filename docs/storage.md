# P6.3 主数据版本库与恢复

[项目首页](../README.md) · [English quick start](getting-started.en.md#store-and-restore-master-data) · [主数据契约](master-data.md) · [项目档案](projects.md) · [验收](acceptance.md)

在可信的本机目录保存每个租户的规范输入，用 SQLite 按版本查询设备、物料和上下游项目。文件清单决定哪些版本可见。丢失全部索引后仍可从来源重建。P5 工程档案、设备检验证明原件和授权日志仍由各自的系统保管，需单独备份。

## 第一次回放

在源码目录使用 Node.js 24.x（至少 24.9）和 npm。选用支持硬链接的本地文件系统，父目录应已存在。下列演示和恢复操作请各用一个新目录。若运行的是已安装的包，可用 `node ./node_modules/tsi-chem-harness/src/storage-cli.mjs` 代替 `npm run --silent storage --`。

```powershell
$r = npm run --silent storage -- demo ../storage-demo | ConvertFrom-Json
npm run --silent storage -- get ../storage-demo $r.before O3 O3/project/PJ4
npm run --silent storage -- trace ../storage-demo $r.after O3 O3/material/M1
npm run --silent storage -- list ../storage-demo $r.after O3 - NEEDS_REVIEW
npm run --silent storage -- backup ../storage-demo $r.after ../storage-backup
npm run --silent storage -- restore ../storage-backup $r.after ../storage-copy
npm run --silent storage -- verify ../storage-copy $r.after
```

第一版的 PJ4 为 `READY`。第二版中检验证明撤回，物料重量与体积无法直接核对。O3 的 PJ4 转为 `NEEDS_REVIEW`，O8 不变。验证结果应为 2 个版本、3 份不同的租户快照。`verified: true` 表示文件与重放一致，不能解释为设备可用或项目已获批准。

## 从 P6.2 文件增量导入

```powershell
npm run --silent master -- demo ../exports
$v1 = npm run --silent storage -- publish ../catalog new ../exports/grouped.json | ConvertFrom-Json
$v2 = npm run --silent storage -- publish ../catalog $v1.digest ../exports/changed.json | ConvertFrom-Json
npm run --silent storage -- verify ../catalog $v2.digest
npm run --silent storage -- input ../catalog $v2.digest O3 | Set-Content -Encoding utf8NoBOM ../o3.json
npm run --silent master -- compile ../o3.json ../o3-report
```

使用 PowerShell 7。请使用尚未占用的输出文件名。将每次提交得到的 `digest` 独立保存。`input` 输出单租户的规范输入，可重建 [P6.2 报告或与中试快照关联](master-data.md)。原始文件的字节、文件名和签章需另行保管。

| 命令 | 参数与约束 |
| --- | --- |
| `publish STORE new FILE...` | 初始化，已存在版本则拒绝。支持统一表及分来源导出 |
| `publish STORE PIN FILE...` | 基于当前清单摘要追加一个或多个文件。返回 `created`、变化租户和新的清单 |
| `head STORE` | 核对清单链后列出当前摘要及租户统计。空库返回 `null`。不证明历史来源或缓存完整 |
| `get / trace STORE PIN TENANT KEY` | 指定当前或历史清单摘要，按完整主键取对象或双向血缘 |
| `list STORE PIN TENANT [KIND [STATUS [AFTER [LIMIT]]]]` | 按主键升序。`-` 略过筛选。传上页末键继续，默认 100，最多 1,000 |
| `input STORE PIN TENANT` | 从指定版来源重编译、核对摘要并导出规范输入，索引缺失也可用 |
| `verify STORE PIN` | 用外部保存的当前摘要核对整条链、重放每个不同来源、检查索引结构、完整性与逻辑摘要 |
| `rebuild STORE PIN` | 校验来源，只重建缺失或损坏的索引，适用于丢失整个 `indexes` 目录。不会修补来源 |
| `backup STORE PIN NEW_DIR` | 固定调用开始时的版本，复制全部已提交历史和来源并逐份重放。忽略索引及未提交内容 |
| `restore BACKUP PIN NEW_DIR` | 在同一父目录的临时目录复核历史、重建全部索引，完成后整体改名。目标必须不存在 |

### 追加语义

- 每个文件最多 64 MiB，单次最多 1,000 份。按租户合并后每个租户仍受 [P6.2 容量限制](master-data.md)，包括历史版本。每份落盘规范 JSON 最多 128 MiB。导入批次在内存中处理，先按实际内存和租户规模分批。
- 相同租户在一个批次内必须使用同一核对日，核对日不能倒退。每个租户独立保留日期，未涉及的租户不会随其他租户更新日期。需要推进日期时，以新日期重新提供该租户数据。
- 追加按规范行摘要合并。一份文件中同一行重复三次会保留三份，再次提交时按各次出现次数的最大值保留。跨文件重复不会累加。输入顺序不影响结果。不同内容使用相同来源版本会留下冲突，不能靠覆盖或省略一行来消除。撤回应追加明确的新版状态。尚不支持删除历史或替换旧映射。
- 重编译和重建血缘的最小单位是变化的租户。未变化租户复用来源与索引，发布时仍检查其当前文件。重复请求不新增版本。全局提交摘要涵盖父版、版本号及各租户描述。报告摘要对应单租户重放，多租户原卷的摘要另行保留。

## 故障处理

| 现象 | 操作 |
| --- | --- |
| 退出码 3 或 `STALE` | 父版过期或目标不是当前版本。对照 `head`、原请求与可信摘要，先核对他人的更新，再决定是否重新提交 |
| 退出码 2、进程中断或提交未收到回执 | 查 `head` 判断是否已提交。对照可信版本和预期内容，先核验，不可直接覆盖 |
| 索引缺失或损坏 | 停止维护期间的写入。执行 `rebuild` 后运行 `verify`，必要时在新目录恢复。禁止把索引反写为来源 |
| 清单或来源损坏、外部摘要不符 | 保留故障现场，取独立保存的可信备份和摘要，在新目录运行 `restore` 和 `verify`，核对后由宿主切换目录 |
| 临时文件或未引用对象残留 | 提交清单以外的数据不参与读取。确认没有写入者后，优先备份并恢复到新目录，不按修改时间清理历史 |

`sources` 按内容定位规范 JSON，`indexes` 按逻辑摘要定位只读 SQLite，`commits` 保存连续编号清单，`staging` 仅供准备文件。写入先同步文件，最后以不可覆盖的硬链接竞争同一版本号。一个清单原子切换全批租户。查询显式固定版本，每个租户在同一只读事务中检查并查询。备份及恢复只在成功后发布目录。备份应移至独立介质，限制写权限并定期试恢复。

## 程序调用

```js
import { openStorage, publishStorage } from 'tsi-chem-harness/storage'

export function importAndCheck(root, files, previousDigest, tenant, key) {
  const head = publishStorage(root, files, previousDigest)
  const db = openStorage(root, tenant, head.digest)
  try {
    return { head, trace: db.trace(key), pending: db.list(null, 'NEEDS_REVIEW') }
  } finally {
    db.close()
  }
}
```

`files` 为解码后的输入对象数组。首次传 `null`，后续传独立保管的父摘要。其余同步接口为 `storageHead(root)`、`storageInput(root, tenant, digest)`、`verifyStorage(root, digest)`、`rebuildStorage(root, digest)`、`backupStorage(root, destination, digest)` 和 `restoreStorage(backup, destination, digest)`。请复用读取句柄并及时关闭。每次打开会校验该租户来源、SQLite 结构、完整性与逻辑摘要，首开耗时与已打开后的单条查询不同。

## 验证范围

`npm run storage-bench` 本机生成 2,026 个公开虚构对象，记录提交、增量、打开、查询、备份和还原耗时，延迟单位为毫秒。`npm run acceptance` 还会启动竞争写入进程，模拟磁盘写满，在部分索引已准备、清单发布前后与备份改名前中断进程。P5 的 `storage-check` 仍是独立项目迁移演练。

仅用于受信本机、虚构导出和协作进程。文件摘要无法证明签发人身份，截短整段历史需外部保管的摘要才能发现。租户参数不能替代授权。维护目录和父目录须受控，禁止并发更换路径、任意改写文件或把不可信数据库放入索引目录。不承诺网络盘、真实断电、介质损坏或分布式写入的可靠性。Windows 同步文件，其他支持的平台另同步目录。DSH、工作台、纯回放与主数据编译入口均不加载该存储模块。未接入生产系统，人工及模拟评估为空。
