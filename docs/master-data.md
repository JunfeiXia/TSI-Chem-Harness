# P6.2 · 跨系统主数据、质量与血缘

[项目首页](../README.md) · [English](getting-started.en.md#reconcile-master-data) · [只读证明](inspection.md) · [项目快照](projects.md) · [架构](architecture.md)

同一台设备在 MES 叫 EQ-1，在 ERP 叫 FA-1，QMS 又通过固定资产号引用它。要追溯受影响的项目，先确认这些编号在相应企业和时间内是否指向同一对象，再检查数量和引用关系。

## 先看一次变更

使用 Node.js 24.x（至少 24.9），在包含 `package.json` 的目录运行。输出目录须尚未创建。所有例子均为虚构资料。

```sh
npm run master -- demo ../master-demo
npm run master -- resolve ../master-demo/input.json O3 equipment ERP S1 FA-1
npm run master -- trace ../master-demo/changed.json O3/material/M1
npm run master -- compare ../master-demo/input.json ../master-demo/changed.json
```

打开 `../master-demo/report.html`。搜索 `O3/material/M1`，查看来源和下游项目。再选择组织 O8，比较相同编号的另一份记录。点“映射待核”查看未能关联的来源。

| 文件 | 用途 |
| --- | --- |
| `input.json`、`grouped.json` | 同一基线的扁平与来源分区输入。共 26 个主键，34 条来源记录 |
| `report.json` | 变更前快照。ERP 的 1.25 kg 与 LIMS 的 1250 g 等量 |
| `changed.json` | O3 的检验证明 D1 撤回，M1 的 LIMS 版本改用 mL，新增未映射编码 UNLISTED |
| `review.json`、`report.html` | 变更后的同一份报告。D1 与 M1 直接待核，PJ4 受上游影响。O8 不受影响 |
| `diff.json` | 直接变化、沿两版依赖图分别追踪的间接影响，以及未映射清单是否变化 |

### 接入项目记录

```sh
npm run project -- pilot-demo ../master-pilot
npm run master -- check-pilot ../master-demo/input.json ../master-pilot/store PJ4 2 D1
npm run master -- check-pilot ../master-demo/changed.json ../master-pilot/store PJ4 2 D1
```

命令先回放 P5 项目，再按 [P6.1 的范围规则](inspection.md)取出该快照中指定的证明引用。逐项检查项目与工厂、设备、证明的关系，以及证明到设备、设备到产线、产线到工厂的关系。首次返回 `READY`，换成变更版后返回 `NEEDS_REVIEW`。输出含项目快照与报告摘要。它核对当前主数据身份，不能替代外部读权复查、证明有效性核定或项目审批。

## 统一输入

系统支持 ERP、MES、LIMS、ELN 和 QMS 五种来源标记。先由受信宿主将已获授权的导出数据整理为以下一种格式。真实系统的字段转换、访问控制和凭据由接入方管理。

| 契约 | 必需字段 |
| --- | --- |
| `tsi.master-input/1` | `contract, synthetic, asOf, mappings, records` |
| `tsi.master-sources/1` | `contract, synthetic, asOf, mappings, sources`。每个分区有 `tenant, system, space, rows`，分区内记录不得重设这三个字段 |
| 映射 | `tenant, kind, system, space, code, id, from, until` |
| 扁平记录 | `tenant, kind, system, space, code, version, from, until, state, name, amount, unit, links` |
| 引用 | `kind, system, space, code`，继承当前记录的租户。可以引用不同系统的显式别名 |

仅接受 `synthetic: true`。日期为 YYYY-MM-DD，起止日均包含。版本为正安全整数，状态为 `active` 或 `withdrawn`。`tenant`、`space` 和 `id` 采用 1 至 4 个大写英文字母加 1 至 8 位数字。来源编码 `code` 长度 1 到 48，以英文字母或数字开头，后续可含点、下划线和连字符，区分大小写。`space` 表示来源实例或事先划分的命名空间。组织主键中的 id 须等于租户编号。

**身份映射**　先按 `tenant + kind + system + space + code` 查有效映射，只有唯一结果才关联至 `tenant/kind/id`。异名可以是同一对象，同名可以是不同对象。不同租户的局部编号不会互相引用。映射历史上有其他持有人时，来源或引用跨越改绑区间会被标记。未来持有人对应的记录不会套用现有映射摘要。

**版本与优先级**　对每个来源键选择截至 `asOf` 已开始的最高版。过期或撤回时保留历史，不回退。重复的完全相同行只处理一次，计入 `counts.duplicates`。同一来源版号对应不同内容时标记冲突。名称优先采用下表首选系统，其余顺序为 ERP、MES、LIMS、ELN、QMS。固定优先级适用于公开演练。主来源失效时不把备用名称提升为主名称。任一必核来源或上游待核时，身份解析不返回可用主键，规范数量与单位置空。

| 对象种类 | 首选来源 | 必需的直接上游 |
| --- | --- | --- |
| organization 组织 | ERP | 无 |
| site 工厂、supplier 供应商 | ERP | 本组织 |
| line 产线 | MES | 一个工厂 |
| equipment 设备 | MES | 一条产线 |
| inspection 检验证明 | QMS | 一台设备 |
| material 物料 | ERP | 一个供应商 |
| project 项目 | ELN | 一个工厂、至少一台设备和一种物料。可附多份所引设备的证明，设备必须属于对应工厂 |

**单位与质量**　物料 `amount` 是每包装数量的正十进制字符串，最多九位整数、六位小数。支持 mg、g、kg、mL、L 和 pcs，分别规范为 g、mL 或 pcs，件数须为整数。使用整数运算，保留微小数量，不推断密度。其他种类的 `amount` 和 `unit` 均填 `null`。已知缺失值用 `null` 标记，结构缺字段、未知字段或非法日期直接拒绝。可解析的质量问题进入以下清单。

| 类别 | 代码与处理 |
| --- | --- |
| 映射 | `UNMAPPED`、`INACTIVE_MAPPING`、`AMBIGUOUS_MAPPING`、`REMAPPED_CODE`。核对作用域及有效区间 |
| 版次 | `NO_RECORD`、`NOT_EFFECTIVE`、`EXPIRED`、`WITHDRAWN`、`VERSION_CONFLICT`。核对原始版本，不自动回填 |
| 属性 | `MISSING_NAME`、`NAME_CONFLICT`、`INVALID_AMOUNT`、`INVALID_UNIT`、`UNEXPECTED_QUANTITY`、`QUANTITY_CONFLICT`。核对同优先级名称和各来源包装口径 |
| 关系 | `UNRESOLVED_LINK`、`LINK_CONFLICT`、`INVALID_RELATION`、`SITE_MISMATCH`、`INSPECTION_MISMATCH`、`UPSTREAM_PENDING`。沿上游定位原始问题 |

## 查询与重放

```sh
npm run master -- compile ../master-demo/grouped.json ../master-export
npm run master -- verify ../master-demo/grouped.json ../master-demo/report.json
npm run master -- verify ../master-demo/changed.json ../master-demo/review.json
```

`verify` 后可追加另行保管的 SHA-256 摘要。每次核验都会重新构建身份映射、质量状态和关系图，并逐项比对报告。`verified` 表示重建一致，`pinned` 表示另有指定摘要，业务是否待核仍看 `status`。成功生成待核报告时命令正常退出，输入无效或重建不符时退出码为 2。

```js
import { compileMasterData, resolveIdentity, traceMasterData,
  compareMasterData, verifyMasterData } from 'tsi-chem-harness/master-data'

export function review(input, changed, saved, trustedDigest) {
  const verification = verifyMasterData(input, saved, trustedDigest)
  const before = compileMasterData(input)
  const after = compileMasterData(changed)
  const identity = resolveIdentity(before, {
    tenant: 'O3', kind: 'equipment', system: 'ERP', space: 'S1', code: 'FA-1'
  })
  const lineage = identity.key ? traceMasterData(before, identity.key) : null
  return { verification, identity, lineage, diff: compareMasterData(before, after) }
}
```

查询只接受当前进程重新编译的冻结对象。`sources` 保存原始值、引用、映射与记录摘要及所选角色。`links` 是核对后定位的直接上游候选关系，`dependents` 是直接下游。待核项的边用于追查，不能据此认定身份可用。血缘查询按主键去重。比较分别遍历变更前和变更后的图，`direct` 包含新增、移除和本身变化的对象，`affected` 只列间接影响，不重复计数。无法归属的编码在 `unresolved` 中单列。

**容量与边界**　每次输入至多 50,000 条映射及 50,000 条来源记录，每条至多 128 个引用，全卷至多 400,000 个引用。CLI 输入至多 64 MiB，报告 JSON 至多 128 MiB。内存需求受文本长度和图规模影响。需要跨进程查询时，可将各租户输入交给[本地版本库及 SQLite 索引](storage.md)。未连接在线企业系统。HTML 包含整卷资料，筛选不会删除其他租户数据。对外提供报告前，必须先按获准范围准备输入。请勿将离线展示当成访问控制。所有结果均未授权生产，人工及模拟评估留空。
