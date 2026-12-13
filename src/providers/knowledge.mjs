// SPDX-License-Identifier: Apache-2.0
import schema from './intake.json' with { type: 'json' }

// Project review aids only. No case IDs, answers, external rules or dossier data.
const titles = new Map(schema.sheets.map(s => [s.key, s.title]))
const version = '1.1.0'
const stock = ['sources', 'steps', 'uses']
const capacity = ['scope', ...stock, 'equipment']
const inspection = ['scope', 'steps', 'inspections']
const supplier = ['scope', 'sources', 'supply']
const line = ['scope', ...stock, 'compliance']

const process = [
  {
    id: 'PROC-01', title: '复算单步收支与余料',
    summary: '同一步的全部领用质量之和应等于本步产出加余料。',
    applies: '核对工序收支相等或不平的原因。', tables: ['steps', 'uses'],
    steps: [
      '按工序编号收齐领用单。相同批号分次领用时逐笔列出原件编号。',
      '按每笔单位换算质量。产出和余料共用工序行的单位，余料只加一次。',
      '列出领用合计、产出、余料及两侧差额。差额非零时回查原件并保留冲突。'
    ],
    pitfall: '用其他工序的结余抵销本步差额，会掩盖单步错账。',
    limits: '不估算未登记损耗、收率或返工量。',
    source: 'src/core/verification.mjs#reconcile', checks: ['balance.step'],
    reasons: ['balanced', 'unbalanced_step'],
    keywords: ['物料衡算', '物料平衡', '质量平衡', '质量守恒', '工序收支', '收支不平', 'mass balance', 'material balance', 'residue', 'output']
  },
  {
    id: 'PROC-02', title: '核对零质量和计量单位',
    summary: '逐笔区分零领用、零产出、零库存与允许为零的余料。',
    applies: '工序收支或非末批分配出现零值、单位或精度问题。', tables: stock,
    steps: [
      '回到原件定位零值所在的字段，分别核对可用质量、领用、产出和余料。',
      '按 mg、g、kg 换算到十亿分之一克，用原始十进制数复算，不把显示舍入当作零。',
      '核实后的单笔零领用或零产出阻断该步，零可用量阻断该批分配。余料为零时继续核对总和。'
    ],
    pitfall: '把缺数补成零会改变判定。导入时不合法的数值应回原表核对。',
    limits: '仅支持模板质量单位，不从体积、浓度或面积百分比推算质量。',
    source: 'src/core/handoff.mjs#massTicks', checks: ['balance.step', 'balance.allocation'],
    reasons: ['zero_mass', 'invalid_mass_or_unit'], keywords: ['单位换算', 'zero mass', 'unit conversion', 'precision']
  },
  {
    id: 'PROC-03', title: '跨工序累计同批领用',
    summary: '将同一批次各去向的已核实领用小计与唯一来源的可用量比较。',
    applies: '复核来料或中间批分配，尤其是分流后单步收支都相等的情况。', tables: stock,
    steps: [
      '按批号找来料单或较早工序的产出记录，核实来源状态与可用质量。',
      '汇集所有引用该批号的领用单，逐笔关联接收工序。只把已有效复核工序的领用计入已知小计。',
      '小计超量时记录差额和涉及的原件，其他待核领用不能抵销超量。小计相等时仍要核对是否有待核领用。'
    ],
    pitfall: '只核对一条分支会遗漏另一条分支的领用。不同批次间的余量也不能互抵。',
    limits: '只对档案内非末批逐批核算，无法判断库外实际库存。',
    source: 'src/core/verification.mjs#allocation', checks: ['balance.allocation'],
    reasons: ['overdrawn_lot', 'allocated'],
    keywords: ['超领', '超量领用', '累计分配', '超额分配', '批次分配', '拆批', '合批', 'lot allocation', 'batch allocation', 'overdraw', 'split', 'merge']
  },
  {
    id: 'PROC-04', title: '追查未分配余量和待核领用',
    summary: '区分来源尚未核实、接收工序待核和可用量仍有结余三种缺口。',
    applies: '非末批分配未决，包括没有任何领用记录的来料。', tables: stock,
    steps: [
      '先核来源的复核人和状态。来源未核实时，不用账面数值认定超量。',
      '来源可信时先看已核实小计是否超量，再列明尚待核实的接收工序和领用编号。',
      '全部领用均已核实且仍有剩余时，记录该批差额并查找缺失的去向凭据。'
    ],
    pitfall: '工序余料和批次可用量中尚未分配的余额是两笔不同的账。',
    limits: '末步产出不参加本项。未说明的余量不能自动记为损耗或报废。',
    source: 'src/core/verification.mjs#allocation', checks: ['balance.allocation'],
    reasons: ['unverified_record', 'unverified_allocation', 'unaccounted_remainder'],
    keywords: ['余量去向', '未领用', '库存', 'remainder', 'stock', 'unallocated', 'allocation']
  },
  {
    id: 'PROC-05', title: '先核工序复核状态，再看数值',
    summary: '工序有可归属的否决时保留冲突，待核、撤回或缺复核人时保留待核。',
    applies: '核对工序行的复核依据以及关联领用为何仍待核。', tables: ['steps', 'uses'],
    steps: [
      '用当前版本的工序编号找到复核人和状态，核实被否决或撤回的是哪一份工序原件。',
      '有复核人的 rejected 使本步收支冲突。仅当状态为 verified 且有复核人时才进入本步计算。',
      '沿该步的领用和产出批号回查分配及交接结果，分别记录哪些判断仍缺可信依据。'
    ],
    pitfall: '工序否决不会自动把每条下游检查都改成冲突。',
    limits: '工序状态不能代替供应资质、能力或检验记录。',
    source: 'src/core/verification.mjs#reconcile', checks: ['balance.step'],
    reasons: ['unverified_record', 'explicit_rejection'], keywords: ['工序否决', '工艺复核', 'step rejection', 'reviewer']
  }
]

const equipment = [
  {
    id: 'EQ-01', title: '确认设备能力证明对应本步范围',
    summary: '按工序、设备编号和本版工序范围摘要筛选能力证明。',
    applies: '缺少能力证明，或更换设备、来源、工艺版本后旧证明不再匹配。', tables: capacity,
    steps: [
      '按工序查找能力记录。没有记录时列明缺少的工序和设备，有记录时逐一比对设备编号。',
      '将原件的 scopeKey 与本版 scopes.steps 中该步的摘要对照。沿领用批号回查上游变更和合流位置。',
      '记录不匹配的字段和原件编号，另查针对本版范围的独立证明。不得把新摘要写回旧凭据。'
    ],
    pitfall: '共用设备编号或能力数值未变，都不能让另一工序的证明覆盖本步。',
    limits: '摘要只核对所登记的范围，无法证明凭据真伪或实际设备适用性。',
    source: 'src/core/multilot.mjs#capability', checks: ['equipment.fit'],
    reasons: ['missing_capability', 'scope_changed'],
    keywords: ['设备适配', '设备更换', '换机', '范围变更', 'capability', 'capacity', 'scope change', 'asset']
  },
  {
    id: 'EQ-02', title: '比较容积需求与设备能力区间',
    summary: '统一容积单位后，核对单份能力记录能否覆盖需求的两个端点。',
    applies: '工序及唯一匹配的能力证明均已核实。', tables: ['steps', 'equipment'],
    steps: [
      '分别抄录需求与能力的上下限及 volumeUnit，将整升和毫升统一到整数毫升。',
      '能力下限不高于需求下限且能力上限不低于需求上限，才算完全覆盖。',
      '完全分离时记录冲突。仅部分相交时列出未覆盖的一端或两端，单位有疑问时回查原件。'
    ],
    pitfall: '只比最大容积会漏掉下限冲突。仅在端点相交也不一定覆盖整段需求。',
    limits: '只比较档案的容积闭区间，不推导装填量、操作参数或设备安全裕度。',
    source: 'src/core/verification.mjs#fit', checks: ['equipment.fit'],
    reasons: ['volume_covered', 'partial_volume', 'disjoint_volume', 'invalid_volume_or_unit'],
    keywords: ['设备适配', '设备容量', '部分覆盖', '容积不相交', 'volume', 'capacity', 'interval', 'partial overlap']
  },
  {
    id: 'EQ-03', title: '处理多份能力证明或明确否决',
    summary: '先核适用的否决，再确认能力依据是否唯一并经过复核。',
    applies: '本步已有范围相符的能力记录，仍出现冲突或待核。', tables: ['steps', 'equipment'],
    steps: [
      '只列出与本步设备和范围摘要都相符的记录，逐份核对状态与复核人。',
      '其中有可归属的明确否决时保留冲突。无此否决且有多份匹配记录时记录歧义。',
      '只有一份时同时查看工序和证明的复核状态，列明未核实的一方。'
    ],
    pitfall: '不可拼接两张能力证明的区间，也不可只挑有利的一份。',
    limits: '能力记录没有检验有效期字段。设备检验另行核对。',
    source: 'src/core/multilot.mjs#capability', checks: ['equipment.fit'],
    reasons: ['ambiguous_records', 'explicit_rejection', 'unverified_record'],
    keywords: ['能力否决', '重复证明', '歧义', 'capability', 'ambiguity', 'rejection']
  },
  {
    id: 'EQ-04', title: '核对检验单所在工序、场地和产线',
    summary: '设备检验按工序归组，再核设备、场地和产线是否一致。',
    applies: '换线、换场地、共用设备或缺少本工序检验记录。', tables: inspection,
    steps: [
      '按工序编号找检验单，核对设备编号与本版工序行是否一致。',
      '对照申请的场地和产线。区分完全没有该步记录与有记录但范围不符。',
      '对匹配记录另核有效期、复核人和状态，记录对应的本版检验编号。'
    ],
    pitfall: '同一设备用于两步时，不能拿首步的检验单填补末步缺口。',
    limits: '这里不使用工序 scopeKey。换来源后检验仍可能匹配，能力需单查。',
    source: 'src/core/multilot.mjs#reviewLots', checks: ['equipment.inspection'],
    reasons: ['missing_record', 'scope_changed', 'scope_covered'],
    keywords: ['设备检验', '检验范围', '场地变更', 'inspection', 'site', 'line', 'asset']
  },
  {
    id: 'EQ-05', title: '查设备检验有效期的缺口',
    summary: '以申请起止日逐一比对同范围检验单，区分无交集与部分覆盖。',
    applies: '检验过期、尚未生效，或只能覆盖申请的一部分。', tables: inspection,
    steps: [
      '列出申请起止日和同范围各检验单的有效起止日，首尾日均计入。',
      '剔除与申请完全不相交的记录。没有相交记录时保留待核。',
      '对唯一相交且已核实的检验单标出缺少的日期段，只覆盖部分时按条件覆盖处理。'
    ],
    pitfall: '检验截止日恰好等于申请起日时，两者仍有一天交集。',
    limits: '日期比较不确定真实检验周期，也不延长原件期限。',
    source: 'src/core/verification.mjs#scoped', checks: ['equipment.inspection'],
    reasons: ['outside_or_missing_window', 'incomplete_window'],
    keywords: ['检验过期', '检验时段', 'inspection', 'expiry', 'expired', 'validity', 'window']
  },
  {
    id: 'EQ-06', title: '识别检验否决、撤回与多份记录',
    summary: '对范围相符且与申请时段相交的检验单，逐张核实复核归属。',
    applies: '出现多份检验、明确否决或检验原件未有效复核。', tables: inspection,
    steps: [
      '将范围和期间均匹配的检验单列在一起，保留各自编号、状态和复核人。',
      '有复核人的有效否决优先。其余情形下，多份相交记录需澄清依据，不能自行择一。',
      '只有一份时，逐项追查撤回、待核或复核人缺失的原因。'
    ],
    pitfall: '检验日期最新的一张并不自动取代其他同时适用的原件。',
    limits: '其他场地、产线或不相交时段的否决不能据此阻断本次检查。',
    source: 'src/core/verification.mjs#scoped', checks: ['equipment.inspection'],
    reasons: ['explicit_rejection', 'unverified_record', 'ambiguous_records'],
    keywords: ['检验否决', '撤销', '检验撤回', 'inspection', 'withdrawn', 'rejection', 'duplicate']
  }
]

const material = [
  {
    id: 'MAT-01', title: '确认来料原件和复核归属',
    summary: '每批来料按本版原件编号确认身份和复核状态。',
    applies: '确认来料是否可作为批次分配与杂质交接的已核实来源。', tables: ['sources'],
    steps: [
      '按来料记录号核对供应商、批号、规格和可用质量。跨版本时重新打开本版原件。',
      '核对 state 与 reviewer。仅有 verified 字样但缺复核人时仍需补核。',
      '标明待核或已撤回的批次，再查使用该批次的各笔交接与分配结果。'
    ],
    pitfall: '同一家供应商的其他批次经过复核，不能让本批自动通过。',
    limits: '这里只核来料记录。供应资质的身份、时段和复核状态另查。',
    source: 'src/core/multilot.mjs#reviewLots', checks: ['supply.source'],
    reasons: ['source_verified', 'unverified_record'], keywords: ['原料批次', '来料凭据', '来料撤回', 'raw material', 'source', 'batch']
  },
  {
    id: 'MAT-02', title: '追踪来料否决影响的领用位置',
    summary: '来料明确被否决时，分开记录来源冲突和关联检查的证据缺口。',
    applies: '有复核人且状态为 rejected 的来料。', tables: stock,
    steps: [
      '核对被否决的来料编号和复核人，确认具体批号，保留来源冲突。',
      '按该批号列出每笔直接领用和批次分配项，逐项查验是否因来源不可信而待核。',
      '单独查看其他来源和后续产出批的依据，记录各自状态。'
    ],
    pitfall: '一份仍然有效的供应资质不能抵销来料原件上的明确否决。',
    limits: '不将来料否决自动扩展到整家供应商、全部下游批次或实际物料处置。',
    source: 'src/core/multilot.mjs#reviewLots', checks: ['supply.source'],
    reasons: ['explicit_rejection'], keywords: ['原料否决', '来料拒绝', '来源否决', 'source rejection', 'raw material', 'lot']
  },
  {
    id: 'MAT-03', title: '逐批匹配供应商、批号和规格',
    summary: '按来料记录号归集供应资质，再逐项比对三项身份字段。',
    applies: '换商、换批、换规格、新增来料或核对资质覆盖。', tables: supplier,
    steps: [
      '从 sources.ref 找到 supply.source 指向该行的资质。没有对应行时标记缺件。',
      '逐项对照 supplier、lot、spec，列出仅覆盖旧身份的原件。',
      '对身份相符的资料复核时段、状态和复核人，保留本次使用的原件编号。'
    ],
    pitfall: '来料记录号保持不变时，供应商或批号仍可能已经变更。',
    limits: '项目仅核登记身份，不能据此判断供应商现实资质或其他货批。',
    source: 'src/core/multilot.mjs#reviewLots', checks: ['supply.qualification'],
    reasons: ['scope_covered', 'scope_changed', 'missing_record'],
    keywords: ['供应资质', '供应商变更', '供方', '原料来源', 'supplier qualification', 'vendor', 'specification', 'lot']
  },
  {
    id: 'MAT-04', title: '按申请时段核对供应资质',
    summary: '同批资质需要与申请期间相交，部分覆盖时记录缺失日期段。',
    applies: '供应资质过期、尚未生效或只覆盖申请部分日期。', tables: supplier,
    steps: [
      '从本版申请读取 start 和 end，在同一来料身份下逐张查看 from 和 until。',
      '完全错开时保留待核。多份与申请相交时先排查否决和歧义。',
      '唯一相交且已核实的资质若晚于申请起日生效或早于止日到期，列出未覆盖的日期。'
    ],
    pitfall: '只验证申请起日有效，会漏掉申请结束前到期的资质。',
    limits: '仅比较登记的闭区间，不推定到期后的续期状态。',
    source: 'src/core/verification.mjs#scoped', checks: ['supply.qualification'],
    reasons: ['outside_or_missing_window', 'incomplete_window'],
    keywords: ['供应资质', '资质到期', '有效期', 'supplier qualification', 'expiry', 'expired', 'window']
  },
  {
    id: 'MAT-05', title: '核对供应资质否决与重复凭据',
    summary: '同批资质存在多份候选时，先核本次适用的明确否决。',
    applies: '供应资质被否决、撤回、缺复核人或存在多份相交记录。', tables: supplier,
    steps: [
      '保留身份相同且与申请时段有交集的全部候选，逐份列明状态、复核人和原件号。',
      '有复核人的有效否决优先。否则，多份候选保留歧义并追查各自适用依据。',
      '只有一份但状态待核、已撤回或缺复核人时，记录缺的复核依据。'
    ],
    pitfall: '新上传一份肯定记录并不会消除适用范围内的否决。',
    limits: '不按上传顺序推定取代关系，不跨批次引用否决。',
    source: 'src/core/verification.mjs#scoped', checks: ['supply.qualification'],
    reasons: ['explicit_rejection', 'ambiguous_records', 'unverified_record'],
    keywords: ['供应资质', '供方否决', '重复资质', 'supplier qualification', 'ambiguity', 'rejection', 'withdrawn']
  }
]

const quality = [
  {
    id: 'QA-01', title: '定位每笔领用的实测来源',
    summary: '从领用批号反查唯一来料或上游产出，再核来源与接收工序是否可信。',
    applies: '杂质交接缺少可信的来源或接收工序依据。', tables: stock,
    steps: [
      '按领用编号找到接收工序和批号，查到同批来料或更早工序的产出记录。',
      '分别核对来源和接收工序的复核状态及复核人。任一方未核实时先记录证据缺口。',
      '同批分给多步时逐笔登记接收位置。合并多批时逐个保留实测来源。'
    ],
    pitfall: '不能借用相邻批次或合批后的结果来填补本批实测。',
    limits: '导入时断链、倒序领用和重复批号会被拒绝，无法依靠本卡修复。',
    source: 'src/core/verification.mjs#handoff', checks: ['impurity'],
    reasons: ['unverified_record', 'missing_origin'],
    keywords: ['追溯', '交接来源', '杂质交接', '样品', '批号', 'traceability', 'origin', 'handoff', 'sample']
  },
  {
    id: 'QA-02', title: '查缺失的实测结果或接收限度',
    summary: '来源提供实测区间，领用单提供该位置的接收区间，两侧分别核对。',
    applies: '杂质实测或接收要求缺项，或原表的百分数口径存疑。', tables: stock,
    steps: [
      '在来料或产出原件上找实测值，在对应领用单上找接收限度。分别确认杂质编号、方法、上下限。',
      '核对色谱面积百分数的原始存储值和上下限顺序，避免误读百分比显示格式。',
      '整组空白时记录缺哪一侧。只缺部分字段会在导入时被拒绝，应回原件核实。'
    ],
    pitfall: '空白不能填成零或全范围，接收要求也不能充当实测值。',
    limits: '模板仅支持单项色谱面积百分比，不将其转换为质量分数或收率。',
    source: 'src/core/verification.mjs#handoff', checks: ['impurity'],
    reasons: ['missing_assay_or_limits', 'invalid_interval_or_unit'],
    keywords: ['实测缺失', '缺少测定', '检测结果', '杂质限度', '杂质交接', 'assay', 'limits', 'missing measurement', 'chromatographic area']
  },
  {
    id: 'QA-03', title: '确认交接双方指向同一杂质',
    summary: '逐笔核对实测与接收记录中的 analyte 编号。',
    applies: '两侧方法相同，杂质标识却不同。', tables: stock,
    steps: [
      '确认领用批号对应的实测记录，抄录该记录与领用单中的 analyte。',
      '核对两个编号各自对应的原件，记录不一致的字段与领用位置。',
      '保留标识冲突，查明两个编号的对应关系后再比较区间。'
    ],
    pitfall: '同一方法、相同数值或相似标识不能证明两侧测的是同一项。',
    limits: '不做化学身份鉴定，也不自动合并同义编号。',
    source: 'src/core/handoff.mjs#compareHandoff', checks: ['impurity'],
    reasons: ['different_material'], keywords: ['杂质编号', '杂质交接', '标识不一致', 'analyte', 'identity', 'impurity mismatch']
  },
  {
    id: 'QA-04', title: '核查分析方法编号是否一致',
    summary: '方法编号不同会先产生交接冲突，即使两侧数值看似一致。',
    applies: '来源实测与本笔接收要求的 method 不一致。', tables: stock,
    steps: [
      '从来源原件和该笔领用要求中分别读取方法编号，核实是否在同一版本中比较。',
      '逐笔检查同批的其他接收位置，标出受方法变更影响的领用编号。',
      '登记方法冲突，另查杂质编号。方法一致后仍需核对接收区间。'
    ],
    pitfall: '不能以数值落在限度内为由跳过方法差异，也不能按第一笔领用推断其余位置。',
    limits: '不判断不同分析方法的等效性，不推算方法间换算系数。',
    source: 'src/core/handoff.mjs#compareHandoff', checks: ['impurity'],
    reasons: ['different_method'], keywords: ['方法不一致', '杂质交接', '测定方法', '方法变更', 'method mismatch', 'analytical method']
  },
  {
    id: 'QA-05', title: '判断实测区间是否落在接收范围内',
    summary: '同一杂质、同一方法下，以接收区间包含整段实测区间为完全覆盖。',
    applies: '两侧可信、字段完整且可按相同口径比较的杂质交接。', tables: stock,
    steps: [
      '分别记录实测与接收的上下限，明确要被包含的是实测区间。',
      '实测两端均在接收范围内时记为覆盖。实测上限低于接收下限或实测下限高于接收上限时为冲突。',
      '其余相交情形标为条件覆盖，指出越过哪一侧限度并保留各自原件号。'
    ],
    pitfall: '只看平均值、合并不同批次或颠倒包含方向，都可能漏掉越界。',
    limits: '只核该领用位置的指定杂质，不判断最终产品是否合格或可放行。',
    source: 'src/core/handoff.mjs#compareHandoff', checks: ['impurity'],
    reasons: ['contained', 'partial_coverage', 'disjoint'],
    keywords: ['杂质超限', '杂质交接', '接收限度', '区间覆盖', '部分重叠', '不相交', 'acceptance', 'limits', 'interval', 'partial overlap']
  }
]

const compliance = [
  {
    id: 'COMP-01', title: '比对本次整线范围摘要',
    summary: '整线范围包括申请身份、场地、产线、工艺版本、全部来料和各步关联。',
    applies: '核对旧合规记录是否仍覆盖变更后的整线。', tables: line,
    steps: [
      '核对档案编号、数据类型、场地、产线和工艺版本，追查新增来源、分配变化及各步变更。',
      '将原件 scopeKey 与本版 scopes.line 逐份比较。缺摘要或范围不符时保留待核，不改写旧记录。',
      '匹配后另核有效期、状态、复核人和唯一性。保留能支持本次范围的原件编号。'
    ],
    pitfall: '即使新来料尚未领用，也会进入整线摘要。实测值或申请日期变化则需另外检查。',
    limits: '摘要不鉴真，不能代替正式意见或证明法规适用性。',
    source: 'src/core/multilot.mjs#lotScopes', checks: ['compliance.scope'],
    reasons: ['scope_changed', 'scope_covered'],
    keywords: ['整线合规', '合规范围', '换线', '范围变更', 'scopeKey', 'line scope', 'digest', 'process change']
  },
  {
    id: 'COMP-02', title: '核对整线凭据的有效期间',
    summary: '范围一致后，分开核对整线凭据与申请期间是否相交、是否完整覆盖。',
    applies: '申请日期调整、凭据届满或新凭据中途生效。', tables: ['scope', 'compliance'],
    steps: [
      '对照申请 start、end 与同一范围下每份凭据的 from、until，按包含起止日计算。',
      '所有凭据都与申请错开时保留待核。只在边界日相交也要列入候选。',
      '对唯一相交且已核实的凭据标出未覆盖的日期段。未覆盖申请的起日或止日时记为条件覆盖。'
    ],
    pitfall: '整线摘要不会随申请日期自动变化，摘要相同仍需重查有效期。',
    limits: '不推断真实许可期限、延期规则或可操作日期。',
    source: 'src/core/verification.mjs#scoped', checks: ['compliance.scope'],
    reasons: ['outside_or_missing_window', 'incomplete_window'],
    keywords: ['合规有效期', '时段', '期限', '过期', 'validity', 'window', 'expiry', 'expired']
  },
  {
    id: 'COMP-03', title: '澄清多份整线依据',
    summary: '同一范围内多份记录各自与申请时段相交时，需要确定唯一依据。',
    applies: '存在多份候选，且未发现可归属的有效否决。', tables: ['scope', 'compliance'],
    steps: [
      '先排除范围不符和期间完全错开的记录，列出剩余每份凭据的编号、时段与状态。',
      '逐份核对是否存在适用的明确否决。若无否决又有多份候选，保留歧义。',
      '回查原件的适用范围及变更记录，记录尚需澄清的依据，不自行合并。'
    ],
    pitfall: '两份记录即使彼此不重叠，也可能分别覆盖申请的一段，不能拼成一份。',
    limits: '不按编号、日期或复核人数量裁定哪份凭据优先。',
    source: 'src/core/verification.mjs#scoped', checks: ['compliance.scope'],
    reasons: ['ambiguous_records'], keywords: ['合规歧义', '重复记录', '多份凭据', 'ambiguity', 'duplicate', 'multiple records']
  },
  {
    id: 'COMP-04', title: '确认明确否决是否适用本次整线',
    summary: '范围相同、时段相交且有复核人的明确否决优先于肯定记录。',
    applies: '本版整线检查出现明确否决，需要核对原件归属与适用范围。', tables: ['scope', 'compliance'],
    steps: [
      '核对被否决凭据的整线摘要与本版是否相符，再看其有效期与申请是否有交集。',
      '确认状态为 rejected 且有复核人，记录适用的否决原件和相交期间。',
      '保留该项冲突，同时列出并存的其他凭据，交人工核对相互关系。'
    ],
    pitfall: '旧范围或完全错开时段的否决只能作为历史线索。撤回与明确否决也要分开。',
    limits: '仅解释项目中的记录冲突，不判断法律效力或替代人工裁决。',
    source: 'src/core/verification.mjs#scoped', checks: ['compliance.scope'],
    reasons: ['explicit_rejection'], keywords: ['否决优先', '整线否决', '明确拒绝', 'veto', 'explicit rejection', 'conflict']
  },
  {
    id: 'COMP-05', title: '区分整线凭据缺失与复核未完成',
    summary: '没有整线记录和已有记录但缺复核依据，需要追查不同原件。',
    applies: '合规表为空，或唯一适用记录处于待核、撤回、缺复核人的状态。', tables: ['scope', 'compliance'],
    steps: [
      '从本次申请确认范围及期间。合规表为空时登记所缺的整线凭据类型。',
      '已有匹配记录时核对复核人和状态，标明待核、撤回或缺少归属的具体原件。',
      '向复核人员列出缺口和需要确认的内容，取得独立依据前保留待核。'
    ],
    pitfall: '各工序能力和检验都通过，也不能补足整线依据。',
    limits: '本卡不提供合规证明、法律意见或生产授权。',
    source: 'src/core/verification.mjs#scoped', checks: ['compliance.scope'],
    reasons: ['missing_record', 'unverified_record'],
    keywords: ['合规缺件', '撤回', '复核人缺失', '待核', 'missing record', 'withdrawn', 'reviewer', 'pending']
  }
]

// The first three steps are the published 1.0.0 text. The new edition
// specifies what to record for each decision and indexes the intake fields.
const detail = {
  'PROC-01': [
    'uses.step uses.amount uses.unit steps.amount steps.residue steps.unit',
    '把差额按“领用合计减产出减余料”记录，写明换算单位。正负方向分别提示输入侧或输出侧账面偏大。'
  ],
  'PROC-02': [
    'sources.amount sources.unit uses.amount uses.unit steps.amount steps.residue steps.unit',
    '记录原始小数串和单位。零领用定位到单张领用单，零可用量定位到批次来源，两项不要合并记账。'
  ],
  'PROC-03': [
    'sources.lot sources.amount steps.lot steps.amount uses.lot uses.amount uses.step steps.state steps.reviewer',
    '为每个去向列出领用编号、接收工序和已核实小计。若同批分给多步，在同一批次行汇总后再列超量差额。'
  ],
  'PROC-04': [
    'sources.lot sources.state sources.reviewer steps.lot steps.state steps.reviewer uses.lot uses.step',
    '单列未核实领用。仅在全部去向都可信时，才把可用量减领用合计记作未分配余额。'
  ],
  'PROC-05': [
    'steps.ref steps.state steps.reviewer steps.lot uses.step uses.lot',
    '记录受影响的输入批号、产出批号与各自的分配检查编号，分别标明工序否决和证据未核实。'
  ],
  'EQ-01': [
    'scope.process sources.supplier sources.spec steps.asset steps.seq uses.lot uses.step equipment.asset equipment.scopeKey',
    '把旧证明摘要和本步摘要并列，沿实际领用关系定位最早发生变化的上游。保留未变化分支的独立核对结果。'
  ],
  'EQ-02': [
    'steps.min steps.max steps.volumeUnit equipment.min equipment.max equipment.volumeUnit',
    '并列记录两组换算后的端点。若仅在端点接触，另查需求是否恰好为该单点，避免把部分重叠误作完全覆盖。'
  ],
  'EQ-03': [
    'steps.state steps.reviewer equipment.asset equipment.scopeKey equipment.state equipment.reviewer',
    '按设备和工序摘要列候选清单。注明否决来自哪份证明，或仍有哪几份记录无法唯一选定。'
  ],
  'EQ-04': [
    'scope.site scope.line steps.asset inspections.step inspections.site inspections.line inspections.asset',
    '分别记录本工序检验单总数与位置、设备均相符的数量，说明缺单还是范围变化。'
  ],
  'EQ-05': [
    'scope.start scope.end steps.asset inspections.step inspections.from inspections.until',
    '将较晚的起日与较早的止日作为交集边界。前者晚于后者时没有交集，二者相等时只交于一天。'
  ],
  'EQ-06': [
    'scope.start scope.end steps.asset inspections.step inspections.state inspections.reviewer',
    '区分同范围的已撤回记录和完全错开时段的旧记录。前者若日期相交仍计入候选数，后者不计入。'
  ],
  'MAT-01': [
    'sources.ref sources.supplier sources.lot sources.spec sources.amount sources.unit sources.state sources.reviewer',
    '按来料编号并列记录批号和复核状态。编号相同但供应商或规格变化时，在本版重新追查资质关联。'
  ],
  'MAT-02': [
    'sources.lot sources.state sources.reviewer uses.lot uses.step steps.ref',
    '把来源否决与每笔直接领用的交接记录并排，标明哪些检查因缺少可信实测来源而待核。'
  ],
  'MAT-03': [
    'scope.start scope.end sources.ref sources.supplier sources.lot sources.spec supply.source supply.supplier supply.lot supply.spec',
    '逐项标记三项身份字段是否相同。即便资质上的供应商、规格均一致，也单列批号不符的记录。'
  ],
  'MAT-04': [
    'scope.start scope.end sources.ref supply.source supply.from supply.until',
    '以资质原件为行记录申请首日和末日是否覆盖。仅覆盖中间一段时，把首尾两段缺口分列。'
  ],
  'MAT-05': [
    'scope.start scope.end sources.ref supply.source supply.state supply.reviewer supply.from supply.until',
    '记录本批每份候选的身份匹配和日期交集。遇同批相互矛盾的复核结果，单列适用否决及其复核依据。'
  ],
  'QA-01': [
    'sources.lot sources.state steps.lot steps.state steps.ref uses.lot uses.step',
    '按“领用编号、来源原件、接收工序”记录每条交接。若来源为中间批，只取产出该批的工序实测。'
  ],
  'QA-02': [
    'sources.analyte sources.method sources.low sources.high steps.analyte steps.method steps.low steps.high uses.analyte uses.method uses.low uses.high',
    '分开标明实测端与接收端是否整组缺失。两侧都缺时列出两份待查原件，避免补齐一侧就结束复核。'
  ],
  'QA-03': [
    'sources.analyte steps.analyte uses.analyte uses.lot',
    '按领用位置并列记录两端的杂质编号，注明各自来源，保留原编号的全部字母和数字。'
  ],
  'QA-04': [
    'sources.method steps.method uses.method uses.lot uses.step',
    '按批号汇总所有接收位置的方法编号。若来源和接收方同时改号，仍需逐一核实各位置的本版依据。'
  ],
  'QA-05': [
    'sources.low sources.high steps.low steps.high uses.low uses.high uses.lot',
    '并列两端上下限，记录下限越界、上限越界或两端均越界。端点相等计入闭区间。'
  ],
  'COMP-01': [
    'scope.dossierId scope.kind scope.site scope.line scope.process sources.lot steps.ref uses.lot compliance.scopeKey',
    '列出范围变更涉及的来料和工序，并单列日期、实测值等摘要外字段，分别对照时段或质量检查。'
  ],
  'COMP-02': [
    'scope.start scope.end compliance.scopeKey compliance.from compliance.until',
    '记下申请时段与各同范围凭据的交集。已过期和未开始的凭据分开列示，避免遗漏交界日。'
  ],
  'COMP-03': [
    'scope.start scope.end compliance.ref compliance.scopeKey compliance.from compliance.until compliance.state',
    '为每份候选独立标明覆盖段。若多份记录分别覆盖首尾，即使合起来没有日期缺口也保留歧义。'
  ],
  'COMP-04': [
    'scope.start scope.end compliance.scopeKey compliance.from compliance.until compliance.state compliance.reviewer',
    '把范围一致、期间相交、状态为否决、复核人可追溯四项依据列在同一原件下，禁止跨记录拼接。'
  ],
  'COMP-05': [
    'scope.start scope.end compliance.scopeKey compliance.ref compliance.state compliance.reviewer',
    '记录匹配凭据数量。缺整份凭据时列出所缺类型，已有凭据时列出具体待核字段与原件编号。'
  ]
}

// These are follow-up questions, not additional verdicts. Each combination
// refers to one existing finding and to actual intake fields on its evidence.
const followups = [
  {
    id: 'PROC-06', domain: 'process', title: '分流超领时分清重复记账与新增领用',
    summary: '按领用原件号拆分已核小计，找出跨工序共同占用同一批次的记录。',
    applies: '已核实领用合计超过来料或中间批可用量。',
    check: 'balance.allocation', when: { overdrawn_lot: 'BLOCK' },
    fields: 'sources.lot sources.amount sources.unit steps.lot steps.amount steps.unit steps.state uses.ref uses.step uses.lot uses.amount uses.unit',
    steps: [
      '按批号从来料或产出取一次可用量，按领用编号逐笔记录去向和原始单位。',
      '将已核实领用按接收工序分组。对同一步内数额相同的两笔，查两张原件是否确实对应独立领用。',
      '比较各组小计之和与可用量。另列可疑的重复记录，未经核实不从账面扣除。'
    ],
    pitfall: '相同批号、相同数额仍可能是分次领用，直接去重会消掉真实超领。',
    limits: '无法仅靠账面相似度认定重复或更正库存。',
    source: 'src/core/verification.mjs#allocation', keywords: ['重复领用', '分流超领', 'duplicate draw']
  },
  {
    id: 'PROC-07', domain: 'process', title: '接收工序撤回后的批次重核',
    summary: '区分已核实领用、待核领用和可用量，避免把待核部分当成余量。',
    applies: '来源已核实、已知小计未超量，但尚有接收工序未核实。',
    check: 'balance.allocation', when: { unverified_allocation: 'UNKNOWN' },
    fields: 'sources.lot steps.ref steps.lot steps.state steps.reviewer uses.step uses.lot uses.amount',
    steps: [
      '从同批领用单反查每个接收工序的状态与复核人。',
      '分别列出撤回、待核、否决及缺少复核人的工序。将对应领用留在待核栏。',
      '比对已核小计与可用量，逐项记录尚不能确定的去向。补充依据后重核全批。'
    ],
    pitfall: '撤回工序复核不代表领用单已作废。',
    limits: '已核小计单独超量时优先核对超领冲突。',
    source: 'src/core/verification.mjs#allocation', keywords: ['撤回领用', '未核分配', 'unverified draw']
  },
  {
    id: 'PROC-08', domain: 'process', title: '合批收支不平时逐路回查',
    summary: '分别核对合批输入和各来源批次分配，保留两套差额。',
    applies: '工序已核实但收支不等，尤其是多个中间批合入同一步。',
    check: 'balance.step', when: { unbalanced_step: 'BLOCK' },
    fields: 'steps.ref steps.amount steps.residue steps.unit uses.ref uses.lot uses.step uses.amount uses.unit',
    steps: [
      '按接收工序筛出全部领用单，再按输入批号分组，检查有无漏列或错列。',
      '把每组的领用小计带回对应批次的分配项，区分跨步超领与本步差额。',
      '列出调整过的领用、产出和余料字段，记录是否仅一侧变化。'
    ],
    pitfall: '输入批次各自分配完毕，也可能存在本步产出或余料错账。',
    limits: '只提出待查账目，不推断未登记的物流去向。',
    source: 'src/core/verification.mjs#reconcile', keywords: ['合批差额', '合流', 'merge discrepancy']
  },
  {
    id: 'EQ-07', domain: 'equipment', title: '定位上游变更传到哪份设备能力证明',
    summary: '从失配工序沿实际领用向前追溯，识别换料、换机与工艺版本变化。',
    applies: '有本步能力记录却没有设备及工序范围同时匹配的记录。',
    check: 'equipment.fit', when: { scope_changed: 'UNKNOWN' },
    fields: 'scope.process scope.line sources.spec sources.supplier sources.lot steps.asset steps.seq steps.lot uses.lot uses.step equipment.asset equipment.scopeKey',
    steps: [
      '先对照设备号和证明摘要，区分设备号变化、摘要缺失或摘要不同。',
      '若设备相同，按输入批号追到各自的来源规格与上游工序，标记最先出现变化的分支。',
      '在该分支的合流处重查能力范围，单列仍有效的检验记录和待核的整线依据。'
    ],
    pitfall: '只对照工序本身会漏掉上游换规格引起的摘要变化。',
    limits: '摘要本身无法反推出变化字段，须对照两版原件。',
    source: 'src/core/multilot.mjs#lotScopes', keywords: ['能力范围传播', '换规格', 'upstream change']
  },
  {
    id: 'EQ-08', domain: 'equipment', title: '区分能力下限、上限和端点接触',
    summary: '用同一单位的两组边界标明覆盖缺口位于需求的哪一侧。',
    applies: '本步需求与能力部分重叠或完全错开。',
    check: 'equipment.fit', when: { partial_volume: 'CONDITIONAL', disjoint_volume: 'BLOCK' },
    fields: 'steps.min steps.max steps.volumeUnit equipment.min equipment.max equipment.volumeUnit',
    steps: [
      '保留原单位，把两组上下限分别换算为整数毫升，先检查区间方向。',
      '取两个下限中的较大值、两个上限中的较小值。前者更大为无交集，相等为单点相交。',
      '有交集时分别记录低于能力下限和高于能力上限的需求段，核对是否同时缺两端。'
    ],
    pitfall: '能力区间位于需求区间内部时，两端都可能缺覆盖。',
    limits: '不推导实际可用工况，也不以多份证明拼接能力。',
    source: 'src/core/verification.mjs#fit', keywords: ['能力下限', '端点接触', 'volume boundary']
  },
  {
    id: 'EQ-09', domain: 'equipment', title: '查检验撤回是否影响共用设备的其他工序',
    summary: '按工序拆开同一设备的检验原件，核对未复核的具体原因。',
    applies: '本步唯一适用检验未通过复核归属检查，需区分撤回、待核与缺复核人。',
    check: 'equipment.inspection', when: { unverified_record: 'UNKNOWN' },
    fields: 'scope.site scope.line steps.ref steps.asset inspections.step inspections.asset inspections.state inspections.reviewer',
    steps: [
      '从检验记录定位设备及工序，核实状态是否确为 withdrawn。',
      '列出使用同一设备的其他工序，为每步分别查找本步检验单。',
      '逐步记录有效性及缺口，另查本步能力记录，区分检验撤回和能力失配。'
    ],
    pitfall: '不能把一张检验单的撤回扩展到同设备所有工序。',
    limits: '仅按记录归属核对，不判断设备实物状态。',
    source: 'src/core/multilot.mjs#reviewLots', keywords: ['共用设备', '检验撤回', 'shared asset']
  },
  {
    id: 'MAT-06', domain: 'material', title: '原料规格换版后的资质与下游范围',
    summary: '先定位供方、批号、规格哪个字段失配，再按领用链查关联工序。',
    applies: '已有指向来料行的资质，但三项身份无法同时匹配。',
    check: 'supply.qualification', when: { scope_changed: 'UNKNOWN' },
    fields: 'sources.ref sources.spec sources.supplier sources.lot supply.source supply.spec supply.supplier supply.lot',
    steps: [
      '按来料编号关联资质，逐份并排抄录供应商、批号、规格，不跨凭据拼接。',
      '若仅规格不同，查本版规格依据和对应批次的资质，保留原规格记录。',
      '另外列出直接领用和后续合批工序，分别核对能力证明与整线范围变化。'
    ],
    pitfall: '相同供方和批号不能消除规格编号差异。',
    limits: '不判断两个规格是否技术等价。',
    source: 'src/core/multilot.mjs#reviewLots', keywords: ['原料规格', '规格变更', 'spec revision']
  },
  {
    id: 'MAT-07', domain: 'material', title: '来料撤回后分开核对数量和质量依据',
    summary: '同一来源状态同时影响可用量可信性和质量交接依据。',
    applies: '来料记录未有效复核，需定位是否撤回或缺复核归属。',
    check: 'supply.source', when: { unverified_record: 'UNKNOWN' },
    fields: 'sources.ref sources.lot sources.amount sources.state sources.reviewer sources.method sources.low sources.high',
    steps: [
      '核对来料状态和复核人，明确记录是撤回、待核还是复核人缺失。',
      '按批号追查对应分配项，记录哪些账面数值尚不能作为可信可用量。',
      '逐笔列出引用该批的杂质交接项，并另查供应资质是否独立满足。'
    ],
    pitfall: '资质仍有效不能恢复一份撤回来料记录的测量依据。',
    limits: '未复核与明确否决应分别处理。',
    source: 'src/core/multilot.mjs#reviewLots', keywords: ['来料撤回', '来源可信', 'withdrawn source']
  },
  {
    id: 'MAT-08', domain: 'material', title: '供应资质续期交界日的多份候选',
    summary: '分别判断新旧凭据与申请是否相交，核对同日交接及撤回记录。',
    applies: '同一来料身份下出现多份适用候选，尚未选定唯一依据。',
    check: 'supply.qualification', when: { ambiguous_records: 'UNKNOWN' },
    fields: 'scope.start scope.end sources.ref supply.source supply.from supply.until supply.state supply.reviewer',
    steps: [
      '保留同批同规格的候选原件及各自的起止日期。',
      '检查旧件止日与新件起日是否落入申请，按闭区间计入交界日。',
      '记录是否有已撤回但日期相交的候选。保留歧义，另查可归属的适用否决。'
    ],
    pitfall: '上传较晚的资质不会自动取代日期相交的旧件。',
    limits: '不推定续期法律效力或真实供应资格。',
    source: 'src/core/verification.mjs#scoped', keywords: ['资质续期', '交界日', 'renewal overlap']
  },
  {
    id: 'QA-06', domain: 'quality', title: '实测缺失与接收要求缺失的影响范围',
    summary: '同一来源缺实测可能影响多笔领用，单笔缺接收限度只需追查对应位置。',
    applies: '可信的来源和接收工序之间缺少实测或接收字段组。',
    check: 'impurity', when: { missing_assay_or_limits: 'UNKNOWN' },
    fields: 'sources.lot sources.analyte sources.low steps.lot steps.analyte steps.low uses.lot uses.analyte uses.low',
    steps: [
      '先定位批次对应的来料或中间产出，检查实测字段组是否整组空白。',
      '逐笔比对同批领用的接收字段组，区分共同缺口与单笔缺口。',
      '按来源原件和领用原件分别列出待补依据，保留仍可独立核对的其他位置。'
    ],
    pitfall: '接收限度相同并不代表各位置都已填写。',
    limits: '部分字段空白会在导入阶段被拒绝，本项处理整组缺失。',
    source: 'src/core/verification.mjs#handoff', keywords: ['缺实测', '接收要求缺失', 'missing limits']
  },
  {
    id: 'QA-07', domain: 'quality', title: '方法变更后复查被先后顺序遮住的差异',
    summary: '方法冲突可能先于杂质标识和区间差异返回，需分栏记录。',
    applies: '同批领用与实测方法编号不同。',
    check: 'impurity', when: { different_method: 'BLOCK' },
    fields: 'sources.method sources.analyte steps.method steps.analyte uses.method uses.analyte uses.lot',
    steps: [
      '并列两侧方法编号，先保留当前方法冲突。',
      '另查两侧杂质标识，若也不一致，单列待核点并保留原件号。',
      '待身份和方法依据齐备后重新核对区间，记录新检查结果与旧原因。'
    ],
    pitfall: '只返回一个原因不能证明其他字段都相符。',
    limits: '不为当前检查添加未经重算的第二个判定。',
    source: 'src/core/handoff.mjs#compareHandoff', keywords: ['方法变更', '多重差异', 'method precedence']
  },
  {
    id: 'QA-08', domain: 'quality', title: '同批分给不同接收位置时逐笔判读',
    summary: '复用同批实测，保留每张领用单各自的接收边界和比较结果。',
    applies: '同方法的实测区间与某笔接收范围部分重叠或完全分离。',
    check: 'impurity', when: { partial_coverage: 'CONDITIONAL', disjoint: 'BLOCK' },
    fields: 'sources.low sources.high steps.low steps.high uses.ref uses.lot uses.step uses.low uses.high',
    steps: [
      '按同一批号找全部接收位置，分别核实各自方法和杂质标识。',
      '每笔记录实测与要求的交集，标明无交集、仅端点接触或部分越界。',
      '逐笔列出检查编号，保留同批在其他接收位置可能得到的不同结论。'
    ],
    pitfall: '不能取多张领用单中最宽的一组限度覆盖所有接收位置。',
    limits: '单项交接结论不代表整批最终质量。',
    source: 'src/core/handoff.mjs#compareHandoff', keywords: ['同批多处接收', '分支限度', 'receiver limits']
  },
  {
    id: 'COMP-06', domain: 'compliance', title: '未领用的新来源也要核对整线范围',
    summary: '整线纳入全部来源，单步只沿实际领用关系计算范围。',
    applies: '整线摘要失配，尤其是来源清单变化但单步能力仍覆盖的情形。',
    check: 'compliance.scope', when: { scope_changed: 'UNKNOWN' },
    fields: 'scope.process scope.line sources.ref sources.spec sources.lot sources.amount uses.lot steps.ref compliance.scopeKey',
    steps: [
      '先核实凭据是否有摘要，区分缺摘要与已填但不一致。',
      '对比两版来源清单，把尚无领用单的新增来料单列，另查其资质和分配。',
      '对照未变化的工序摘要与整线摘要，记录哪些新增来源没有传到具体工序。'
    ],
    pitfall: '所有设备能力仍匹配也不能推出整线范围不变。',
    limits: '摘要不匹配只提示需追查的范围，不单独证明变更原因。',
    source: 'src/core/multilot.mjs#lotScopes', keywords: ['新增来源', '未领用来料', 'unused source']
  },
  {
    id: 'COMP-07', domain: 'compliance', title: '整线凭据撤回与否决的归属核对',
    summary: '区分撤回、无复核人和待核，保留各自缺少的证据。',
    applies: '唯一适用的整线凭据未通过有效复核检查。',
    check: 'compliance.scope', when: { unverified_record: 'UNKNOWN' },
    fields: 'scope.start scope.end compliance.scopeKey compliance.state compliance.reviewer compliance.from compliance.until',
    steps: [
      '先确定该凭据与本次整线范围和申请期间相符。',
      '明确状态为撤回、待核还是缺少复核人。若写有否决但无复核人，单列归属缺口。',
      '查有无其他同范围原件，保留既有未核实状态，避免用已撤回记录证明覆盖。'
    ],
    pitfall: '缺少归属的否决不能直接认定为已核实的否决。',
    limits: '只解释项目复核状态，不提供外部裁决。',
    source: 'src/core/verification.mjs#scoped', keywords: ['合规撤回', '整线撤回', 'withdrawal attribution']
  },
  {
    id: 'COMP-08', domain: 'compliance', title: '申请日期调整后的跨域时段复查',
    summary: '用同一申请起止日分别复核整线、设备检验及供应资质。',
    applies: '整线凭据与申请期间完全错开或只覆盖部分时段。',
    check: 'compliance.scope', when: { outside_or_missing_window: 'UNKNOWN', incomplete_window: 'CONDITIONAL' },
    fields: 'scope.start scope.end compliance.from compliance.until inspections.from inspections.until supply.from supply.until',
    steps: [
      '并列两版申请日期，标明新增的首尾日期段。',
      '按各自的范围条件选出整线、各工序检验和逐批资质候选，分别核对交集。',
      '分栏记录各自未覆盖的日期和原件编号，保留仍完整覆盖的凭据。'
    ],
    pitfall: '申请日期变化不一定改变整线摘要，也不意味着三类证明同时失效。',
    limits: '设备能力记录没有上述日期字段，不套用检验时段规则。',
    source: 'src/core/verification.mjs#scoped', keywords: ['跨域时段', '申请延期', 'window change']
  }
]

// Dates are part of the fictional exercise calendar, not a release history
// or a validity claim about an external standard.
export function reviewLibrary() {
  const revisions = []
  for (const [domain, entries] of Object.entries({ process, equipment, material, quality, compliance })) {
    for (const entry of entries) {
      const [fields, record] = detail[entry.id]
      const common = {
        domain, status: 'reference', synthetic: true, authorized: false, trust: 'synthetic_rule',
        scope: { contract: 'tsi.intake/1', kind: 'synthetic' }, withdrawnOn: null, ...entry,
        tables: [...entry.tables], originals: entry.tables.map(table => titles.get(table)), fields: fields.split(' ')
      }
      revisions.push(
        { ...common, version: '1.0.0', validFrom: '2026-12-01', validUntil: '2027-11-30', supersedes: null },
        { ...common, version, validFrom: '2026-12-13', validUntil: '2027-12-12', supersedes: '1.0.0',
          steps: [...entry.steps, record] }
      )
    }
  }
  for (const { fields: paths, check, when, ...entry } of followups) {
    const fields = paths.split(' ')
    const tables = [...new Set(fields.map(k => k.split('.')[0]))]
    revisions.push({
      ...entry, version: '1.2.0', status: 'reference', synthetic: true, authorized: false, trust: 'synthetic_rule',
      scope: { contract: 'tsi.intake/1', kind: 'synthetic' }, validFrom: '2026-12-13', validUntil: '2027-12-12',
      withdrawnOn: null, supersedes: null, fields, tables, originals: tables.map(table => titles.get(table)),
      checks: [check], reasons: Object.keys(when), when
    })
  }
  return { contract: 'tsi.knowledge/1', version: '1.2.0', revisions: revisions.map(r => structuredClone(r)) }
}
