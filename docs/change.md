# P4.6 · 工程变更与独立复核

变更申请从一份[已留版档案](revisions.md)出发。协调人指定申请人、六名专业评审人、两名独立复核人和一名仲裁人。岗位意见、独立答卷、补证响应与关闭记录写入本地变更日志。每个档案同时只处理一个申请，每条记录都绑定对应的档案版本。

**关闭只表示本轮资料评审结束。** 软件始终返回 `authorized: false`，不会批准试验、中试或生产，不会操作设备、采购或库存系统。六个岗位及关闭条件是当前开源演练的流程设定，未验证其对某一企业或地区的适用性。

## 五分钟回放

在含 `package.json` 的仓库根目录使用 Node.js 24.9 或更高版本。以下演练无需模型、Python 或网络。

```sh
npm run workbench
```

浏览器打开[变更评审](http://127.0.0.1:4196/#moc/supplement)。先选择「换商申请」，再切到「补证复审」。点击岗位与工序交叉处的意见，查看绑定版次、原意见单、范围摘要和原件。点击「查看本轮与申请基线的差异」可回到相应的版本对照。

| 场景 | 申请与版本 | 核对要点 |
| --- | --- | --- |
| `supplier` | M1，R1 → R2 | X2 换商，四项检查未覆盖，涉及设备、质量、EHS 和采购的六项任务。两人均要求复核 |
| `supplement` | M1，R1 → R3 | 新增 Z4、W2、W3、J2。沿用 R2 的八项意见，另六项重审。先前两份答卷全部失效 |
| `dispute` | M1，R1 → R3 | 专业意见齐备，独立复核对合规凭据的结论和引用不一致，等待第三人 |
| `closed` | M1，R1 → R3 | 独立仲裁结论为可提审。申请人另行登记 END1，保留原分歧 |
| `overdraw` | M2，R3 → R4 | 另开申请。单步收支相等，B1 累计分配 101 g 超出可用量 100 g。不得关闭 |
| `line` | M2，R3 → R5 | 换到 L2，原版的累计超领仍未解决，设备能力、检验与整线合规也需重查。八项检查未决 |

工作台只展示内置演练，版本哈希与轮次码专为固定回放生成。DSH 工具 `tsi_chem_review_change` 只接受表中的场景名，例如 `{"scenario":"dispute"}`，只返回摘要。两者均无法访问本机变更库或写入意见。工作台展示的是脚本结果，不能用作独立评审的参考答案。

## 建立一轮独立试评

在另一终端运行以下命令，选择一个尚未创建的输出目录。所有输出遇到同名文件都会停止。

```sh
npm run change -- demo ../moc-demo
npm run change -- status ../moc-demo/trial/store E1
npm run change -- report ../moc-demo/trial/store E1 ../moc-demo/trial/checkpoint.html
```

- `simulation/` 保存上表的六份 JSON 快照与演练库。所有意见和仲裁均由脚本填写。
- `trial/` 使用另一套版本链和新密钥，为 M3 冻结 R1 → R3 的事实，初始 14 项任务全部待评。`request.json` 为申请，`initial.json` 为开案时快照，后续通过 `status` 查看最新状态。`store/` 仅供协调人保管。
- 协调人分别发放 `research.html`、`process.html`、`equipment.html`、`quality.html`、`ehs.html`、`procurement.html`。评审人打开自己的表单，核对原件，逐项选择结论、理由和引用，填写匿名意见单号，下载 JSON。岗位可查看本岗位检查结果，详见[岗位范围](review-scope.md)。
- 两名独立复核人只领取各自的 `A.html` 或 `B.html`。试评的匿名号分别为 `V11`、`V12`，第三人为 `V13`。独立表只给前后事实，隐藏系统判断、其他意见和身份映射。两人各自选择结论并引用至少一份原件，下载 JSON。**不要把整个目录、协调报告或模拟结果发给复核人。** 详见[盲卷边界](independent.md)。

### 收卷与处理分歧

协调人查看当前状态，核对档案号、变更号、目标版次和轮次。每次提交均需传入本次读取的变更链头 `head`。下面以 PowerShell 收一份意见为例，先将实际回收的文件放在受控目录。

```powershell
$store = '../moc-demo/trial/store'
$state = node src/change-cli.mjs status $store E1 | ConvertFrom-Json
$state | Select-Object id,round,stage,stale,head,binding
node src/change-cli.mjs submit $store E1 $state.head ../returned/research.json
```

对每份岗位意见和独立答卷重复读取、核对与提交。岗位与两位独立复核人可以并行填写。提交按顺序写入，遇到过期链头时先核对别人的更新。不得修改旧答卷的盲码或旧意见的版次来重交。

只有 A、B 都已提交且结论或引用集合不同，才可生成第三份盲卷。C 单独查看同一组事实，依据自己的判断交卷。C 的意见确定独立复核结论，无法豁免专业异议或档案冲突。

```sh
npm run change -- form ../moc-demo/trial/store E1 C ../moc-demo/trial/C.html
```

`form STORE ID ROLE OUT.html` 也能为尚未交卷的 A、B 或仍有待评任务的岗位生成当前轮次表单。专业岗位使用小写英文名，独立席位为大写字母。表单生成不改变链头。`report STORE ID OUT.html` 生成协调人归档用的可打印快照。

## 使用自己的授权档案

只允许虚构或已获授权的脱敏资料。请把本机库放在仓库之外。按[导入指南](intake.md)及[版本规则](revisions.md)创建至少两版记录。请先用 `node src/dossier-cli.mjs list STORE E1` 核对基线和最新档案的 `hash`，不要使用内容摘要 `digest`。在受控目录另存下列 JSON，替换两个哈希占位值。

```json
{
  "type": "open", "id": "M1", "reason": "SUPPLIER", "requestRef": "REQ1",
  "from": "<基线版本哈希>", "to": "<最新版本哈希>",
  "team": {
    "owner": "O1", "research": "R1", "process": "P1", "equipment": "D1",
    "quality": "Q1", "ehs": "H1", "procurement": "S1",
    "A": "V11", "B": "V12", "C": "V13"
  }
}
```

首次开案运行 `node src/change-cli.mjs submit STORE E1 new open.json`。后续命令用 `node src/change-cli.mjs submit STORE E1 HEAD FILE.json`，其中 `HEAD` 是变更日志最新的 `head`。后续申请从上次关闭的档案版本开始，使用新申请号与当前变更链头。初次基线可以早于目标的直接前版。

- 申请原因可选 `SUPPLIER`、`PROCESS`、`EQUIPMENT`、`ALLOCATION`、`LINE`、`EVIDENCE`。各类匿名编号使用 1 至 4 个大写英文字母后接 1 至 8 位数字。十个席位编号互异，独立三席不得同时是前后档案中的原件复核人。申请人和评审分工在本案内固定。
- 岗位结论为 `ACCEPT`、`REWORK` 或 `REJECT`。评审人可引用任务范围内的一份或多份原件。任务仍有未决检查时不能选择接受。意见单号 `noteRef` 指向受控系统内的正式记录，本文档和表单不收集姓名或自由文本。每个任务在本轮只收一次意见。同一批意见任一项无效，整批均不入账。
- `binding` 绑定申请、分工、基线、目标、轮次及本案随机值。岗位表还绑定任务范围摘要，盲卷独立绑定席位与事实。每份意见均保留原始版次、版本哈希和引用。

### 补证与关闭

补证先通过 `dossier save` 追加档案。旧案此时显示 `stale: true`，不能继续收卷、签发评审表或关闭。申请人依次提交每一版的响应单，替换下列 JSON 中的占位值。`responseRef` 用于回查补证、异议处理及已移除任务的说明。

```json
{"type":"advance","owner":"O1","binding":"<当前轮次摘要>","to":"<紧邻下一版的版本哈希>","responseRef":"FIX1"}
```

每次更新都重新比较原申请基线与当前目标。只有上一版已接受、任务摘要未变且仍无未决检查的意见可以沿用，沿用意见保留原绑定。已移除、需重审和沿用任务分别保留。已退补或有异议的任务须重新评审。每轮清空可用答卷，旧答卷仍可追溯。多次换版不允许跨过中间版直接恢复旧意见。

`REWORK` 表示档案、专业意见或独立结论要求整改。`REVIEW` 等待评审，`DISPUTE` 等待仲裁。若多项并存，另查 `independent` 和 `unresolved`。只有最新档案可提审、全部任务被接受且独立意见一致或经仲裁确定可提审，才会进入 `READY`。确认 `canClose: true` 后由申请人提交关闭凭据。

```json
{"type":"close","owner":"O1","binding":"<当前轮次摘要>","recordRef":"END1"}
```

`CLOSED` 拒绝再次写入本案，之后若有新变更须重新开案。命令执行失败时退出码为 2。成功提交仅表示记录已受理，请继续核对 `stage`、`stale`、`pendingRoles`、`independent` 和 `canClose`。

## 保管与限制

档案库和变更库都以明文存放。协调人独占写入目录，使用支持硬链接的本地文件系统。每次操作检查档案链和变更事件链，并按当前规则重放。保存原始版本的程序、两条可信链头和受控备份。发现异常应暂停写入。中断后若有 `.write-E1` 等残留锁，请先确认无在途进程并核实两条链，再由管理员处置。

该流程不提供在线账户、电子签章、加密保管或不可抵赖证明。匿名号和盲码无法证明持有人身份，须在系统外核对人员、独立性和原始凭据。拥有本地写权限的人可能截断或重写整条历史。查看或分发结果前核实授权，避免公开盲卷、密钥、备份和真实记录。
