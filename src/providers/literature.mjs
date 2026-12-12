// SPDX-License-Identifier: Apache-2.0
// Bibliographic pointers and original scope notes. The principal substrates
// are encoded independently of the planner so a changed route cannot silently
// acquire an old citation. No reaction conditions, measurements or full text.
const aceticAcid = 'CC(=O)O'
const benzoicAcid = 'O=C(O)c1ccccc1'
const salicylicAcid = 'O=C(O)c1ccccc1O'
const benzylAlcohol = 'OCc1ccccc1'
const phenethylAlcohol = 'OCCc1ccccc1'
const methylAcetate = 'COC(C)=O'
const methylBenzoate = 'COC(=O)c1ccccc1'
const ethylSalicylate = 'CCOC(=O)c1ccccc1O'
const methylDonorPaper = {
  title: 'A Novel Electrochemical Method of Acetylation of Alcohols by Methyl Acetate',
  source: 'Chemical and Pharmaceutical Bulletin', year: 1987, doi: '10.1248/cpb.35.1608',
  url: 'https://www.jstage.jst.go.jp/article/cpb1958/35/4/35_4_1608/_article'
}

const records = [
  {
    id: 'lit-BA-A', targetId: 'BA', routeId: 'A',
    reactants: [aceticAcid, benzylAlcohol], product: 'CC(=O)OCc1ccccc1',
    title: 'Enhanced Esterification of Benzyl Alcohol with Acetic Acid using Sulfated Metal-Incorporated MCM-48: A Stable and Reusable Heterogeneous Catalyst',
    source: 'Langmuir', year: 2025, doi: '10.1021/acs.langmuir.4c04801',
    url: 'https://pubmed.ncbi.nlm.nih.gov/39950406/',
    locator: '摘要，PMID 39950406',
    summary: '作者报告了乙酸与苄醇的酯化研究，并将乙酸苄酯列为主要产物。'
  },
  {
    id: 'lit-BA-B', targetId: 'BA', routeId: 'B',
    reactants: [methylAcetate, benzylAlcohol], product: 'CC(=O)OCc1ccccc1',
    ...methylDonorPaper,
    locator: '第 1608 页，表 I 第 1 行',
    summary: '文中以乙酸甲酯为供体，表列苄醇与乙酸苄酯的对应关系。'
  },
  {
    id: 'lit-BA-C', targetId: 'BA', routeId: 'C',
    reactants: ['CC(=O)OC(C)=O', benzylAlcohol], product: 'CC(=O)OCc1ccccc1',
    title: 'Acetylation of Alcohols, Amines, Phenols, Thiols under Catalyst and Solvent-Free Conditions',
    source: 'Chemistry', year: 2019, doi: '10.3390/chemistry1010006',
    url: 'https://www.mdpi.com/2624-8549/1/1/6',
    locator: '第 2 节首段和表 1 第 1 项',
    summary: '作者用苄醇作为模型底物，报告其与乙酸酐反应得到乙酸苄酯。'
  },
  {
    id: 'lit-EB-A', targetId: 'EB', routeId: 'A',
    reactants: [benzoicAcid, 'CCO'], product: 'CCOC(=O)c1ccccc1',
    title: 'Kinetics of Synthesis and Hydrolysis of Ethyl Benzoate over Amberlyst 39',
    source: 'Industrial & Engineering Chemistry Research', year: 2005, doi: '10.1021/ie049437w',
    url: 'https://pubs.acs.org/doi/10.1021/ie049437w',
    locator: '摘要，第 725 页',
    summary: '该研究分别考察了苯甲酸与乙醇生成苯甲酸乙酯的反应及逆向水解。'
  },
  {
    id: 'lit-EB-B', targetId: 'EB', routeId: 'B', observation: 'intermediate',
    reactants: [methylBenzoate, 'CCO'], product: 'CCOC(=O)c1ccccc1',
    title: 'Base-Free Catalytic Transfer Hydrogenation of Alkyl Formates and Organic Esters at Mild Temperature',
    source: 'ACS Catalysis', year: 2026, doi: '10.1021/acscatal.6c02242',
    url: 'https://pubs.acs.org/doi/10.1021/acscatal.6c02242',
    locator: '图 4 配套正文，底物 L 的讨论',
    summary: '作者报告苯甲酸甲酯与乙醇先发生酯交换。苯甲酸乙酯只是该研究中的中间体，不能据此推断其分离收率。'
  },
  {
    id: 'lit-MS-A', targetId: 'MS', routeId: 'A',
    reactants: [salicylicAcid, 'CO'], product: 'COC(=O)c1ccccc1O',
    title: 'Functionalized Polyethylene Glycol as a Catalyst for Esterification of Salicylic Acid',
    source: 'Journal of Polymers and the Environment', year: 2023, doi: '10.1007/s10924-022-02754-1',
    url: 'https://link.springer.com/article/10.1007/s10924-022-02754-1',
    locator: '摘要及水杨酸与甲醇酯化实验小节',
    summary: '水杨酸与甲醇生成水杨酸甲酯。文中甲醇兼有反应物和溶剂两种角色。'
  },
  {
    id: 'lit-PA-A', targetId: 'PA', routeId: 'A',
    reactants: [aceticAcid, phenethylAlcohol], product: 'CC(=O)OCCc1ccccc1',
    title: 'Preparation of acetates catalyzed by boric acid and/or tungstophosphoric acid-modified zirconia obtained employing polyethylene glycols as pore-forming agents',
    source: 'Journal of Molecular Catalysis A: Chemical', year: 2017, doi: '10.1016/j.molcata.2016.11.004',
    url: 'https://ri.conicet.gov.ar/server/api/core/bitstreams/ce7a4839-1a2e-4a0e-82d4-28705d527d20/content#page=9',
    locator: '反应式 1 及表 3 第 1 行',
    summary: '研究将乙酸与 2-苯乙醇的酯化列作实例，目标物为乙酸苯乙酯。'
  },
  {
    id: 'lit-PA-B', targetId: 'PA', routeId: 'B',
    reactants: [methylAcetate, phenethylAlcohol], product: 'CC(=O)OCCc1ccccc1',
    ...methylDonorPaper,
    locator: '第 1608 页，表 I 第 3 行',
    summary: '表中另列 2-苯乙醇与乙酸甲酯对应乙酸苯乙酯的实验，和苄醇实例分属不同行。'
  },
  {
    id: 'lit-acetic-acid', reactants: ['CCO'], product: aceticAcid,
    title: 'Acetic acid production by selective oxidation of ethanol using Au catalysts supported on various metal oxide',
    source: 'Gold Bulletin', year: 2009, doi: '10.1007/BF03214954',
    url: 'https://link.springer.com/article/10.1007/BF03214954',
    locator: '摘要，第 321 页',
    summary: '研究报告乙醇氧化生成乙酸。这里只对照主底物与产物，结构图省略了氧化剂。'
  },
  {
    id: 'lit-benzoic-acid', reactants: [benzylAlcohol], product: benzoicAcid,
    title: 'A catalyst-free and highly efficient approach to ozonation of benzyl alcohol to benzoic acid in a rotating packed bed',
    source: 'Journal of the Taiwan Institute of Chemical Engineers', year: 2019, doi: '10.1016/j.jtice.2019.07.007',
    url: 'https://www.sciencedirect.com/science/article/abs/pii/S1876107019302998',
    locator: '摘要，第 1 页',
    summary: '研究考察了苄醇氧化至苯甲酸的转化。这里只对照主底物与产物，不沿用论文的设备结论。'
  },
  {
    id: 'lit-salicylic-acid', reactants: ['OCc1ccccc1O'], product: salicylicAcid, observation: 'overall',
    title: 'Gold catalysis for selective oxidation for application to bio-derived substrates',
    source: 'Imperial College London · 博士论文', year: 2012, doi: '10.25560/14614',
    url: 'https://spiral.imperial.ac.uk/entities/publication/a7f3fefa-e1f5-4935-a71f-26ec1868eb29',
    locator: '学位论文摘要，2012 年提交，2013 年授予学位',
    summary: '论文报告邻羟基苄醇经水杨醛继续氧化为水杨酸。图中一条边仅表示总转化，未反映连续反应过程。'
  },
  {
    id: 'lit-methyl-acetate', reactants: [aceticAcid, 'CO'], product: methylAcetate,
    title: 'Kinetics of esterification of methanol and acetic acid with mineral homogeneous acid catalyst',
    source: 'Chinese Journal of Chemical Engineering', year: 2015, doi: '10.1016/j.cjche.2013.08.002',
    url: 'https://www.sciencedirect.com/science/article/pii/S1004954114002365',
    locator: '摘要，第 100 页',
    summary: '研究对象为甲醇与乙酸酯化生成乙酸甲酯，仅对应供体酯这一步。'
  },
  {
    id: 'lit-methyl-benzoate', reactants: [benzoicAcid, 'CO'], product: methylBenzoate,
    title: 'The preparation of methyl benzoate and methyl salicylate on silica gel column',
    source: 'African Journal of Pure and Applied Chemistry', year: 2009, doi: '10.5897/AJPAC.9000169',
    url: 'https://academicjournals.org/journal/AJPAC/article-abstract/A5497D21821',
    locator: '标题及摘要，第 119 页',
    summary: '论文分别研究两种酸与甲醇的酯化，这一条仅对应苯甲酸与甲醇生成苯甲酸甲酯。'
  },
  {
    id: 'lit-ethyl-salicylate', reactants: [salicylicAcid, 'CCO'], product: ethylSalicylate,
    title: 'Esterification Reaction Utilizing Sense of Smell and Eyesight for Conversion and Catalyst Recovery Monitoring',
    source: 'Journal of Chemical Education', year: 2014, doi: '10.1021/ed400356j',
    url: 'https://pubs.acs.org/doi/abs/10.1021/ed400356j',
    locator: '反应式 1 及相关正文',
    summary: '教学实验将水杨酸与乙醇对应到水杨酸乙酯。未据此推断后续酯交换。'
  }
]

export const literature = Object.freeze(records.map(record => Object.freeze({
  kind: 'literature', scope: record.targetId ? 'target' : 'upstream',
  targetId: null, routeId: null, observation: 'transformation', ...record, reactants: Object.freeze(record.reactants),
  match: 'pair', authorized: false
})))

export function literatureFor(targetId, routeId) {
  return literature.filter(c => c.scope === 'target' && c.targetId === targetId && c.routeId === routeId)
}

// Input must already use the catalogue's canonical isomeric SMILES. Match
// the principal-substrate multiset, including multiplicity, never substrings.
export function findLiterature(reactants, product) {
  if (!Array.isArray(reactants) || !reactants.length || typeof product !== 'string' ||
      !Array.from(reactants).every(s => typeof s === 'string' && s.trim())) {
    throw new TypeError('Expected principal substrate and product SMILES')
  }
  const key = JSON.stringify([...reactants].sort())
  const pair = [], related = []
  for (const c of literature) {
    if (c.product !== product) continue
    if (JSON.stringify([...c.reactants].sort()) === key) pair.push(c)
    else related.push({ ...c, match: 'product' })
  }
  return [...pair, ...related]
}
