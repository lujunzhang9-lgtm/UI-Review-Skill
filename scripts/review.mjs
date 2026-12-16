import { makeElementPlan } from './element-plan.mjs';
import { compareGuides } from './alignment.mjs';
import { buildLayerPlan } from './layer-plan.mjs';

const present = value => typeof value === 'string' && value.trim().length > 0;
const icon = layer => /icon|箭头|图标|chevron|arrow|勾选|复选框/i.test(layer.name);

const explained = v => present(v) && !/^(?:不适用|未测|无|通过|符合|略|跳过|n\/?a|ok|none|pass)[。！. ]*$/i.test(v.trim());

const specific = s => explained(s) && !/^(?:内容不同|内容差异|数据不同|正常|已核实|已检查|无需处理|未知|待确认|todo|other|clear|content)[。！. ]*$/i.test(s.trim());
const focuses = [['edges','E'],['details','D']];

function independentGaps(first,reverse) {
  const errors=[], seen=new Set(), notes=new Set();
  for (const [name,pass] of [['top',first],['edges',first.focus?.edges],['details',first.focus?.details],['reverse',reverse]]) {
    const reviewer=typeof pass?.reviewer==='string'?pass.reviewer.trim().toLowerCase():'';
    if(!specific(reviewer)||seen.has(reviewer)||pass?.blind!==true)
      errors.push(name+' 缺少独立、未见答案的审阅记录或复用了审阅标识。');
    seen.add(reviewer);
    const summary=(['edges','details'].includes(name)?pass?.observation:[pass.top,pass.body,pass.bottom].join(' '));
    if(!specific(summary)||notes.has(summary.trim())||!Array.isArray(pass?.findings)||!pass.findings.every(specific))
      errors.push(name+' 缺少独立观察、疑点清单或复制了其他视角。');
    if(present(summary))notes.add(summary.trim());
  }
  return errors;
}

export function classificationSummary(map) {
  const counts={issue:0,suspect:0,content:0,untested:0,cleared:0};
  for(const row of [...map.checks.filter(c=>c.type==='candidate'),...map.reverse]) {
    counts[Object.hasOwn(counts,row.classification)?row.classification:'untested']++;
  }
  return counts;
}

function observations(note) {
  if (!['top', 'body', 'bottom'].every(key => present(note?.[key])) ||
      !Array.isArray(note.findings) || !note.findings.every(present)) {
    throw new Error('目视记录须分 top、body、bottom 说明，并用 findings 数组列出每处疑点。');
  }
  for (const key of ['left','right','centerY','margins']) {
    if (!explained(note.alignment?.[key])) throw new Error('缺少整屏对齐观察 alignment.' + key + '，请记录所见或不适用的具体原因。');
  }
  return note.findings;
}

export function reviewTemplate({ tree, first, diff, roles }, node, designHash, runtimeHash) {
  if (!runtimeHash || !designHash || diff?.runtimeSha256 !== runtimeHash || diff?.designSha256 !== designHash ||
      !['grid', 'regions'].includes(diff.mode) || !Number.isSafeInteger(diff.scanned) || diff.scanned < 1 ||
      !Array.isArray(diff.candidates) || diff.scanned < diff.candidates.length ||
      (diff.mode === 'grid' && diff.scanned !== 128)) throw new Error('图像扫描记录与本次设计原图或运行截图不匹配。');
  const checks = [];
  const add = (id, label, type, node, pair) => checks.push({ id, label, type, node, pair, ...(type==='candidate'?{ classification:'untested' }:{}), ...(node && type === 'appearance' ? { presence: '' } : {}), point: '', reason: '' });
  observations(first).forEach((label, index) => add('F'+index, label, 'candidate'));
  for(const [key,prefix] of focuses) {
    const extra=first.focus?.[key]?.findings;
    if (extra!==undefined && (!Array.isArray(extra)||!extra.every(present))) throw Error(key+' 的 findings 需要逐项记录');
    extra?.forEach((label,index)=>add(prefix+index,label,'candidate'));
  }
  const ids = new Set();
  for (const item of diff.candidates) {
    if (!present(item?.id) || ids.has(item.id) || !Array.isArray(item.signals) || !item.signals.length || !item.signals.every(present)) throw new Error('扫描候选标识或信号无效。');
    ids.add(item.id);
    add('V'+item.id, item.id+'：'+item.signals.join('、'), 'candidate');
  }
  if (diff.mode === 'grid' && diff.candidates.length > diff.scanned / 2) {
    throw new Error('整图差异过密。先检查状态、滚动位置，再用 --regions 对齐分区复核，不能把全图偏移当作逐项差异。');
  }
  const { layers, relations, guides, warnings } = buildLayerPlan(tree, node);
  const elementPlan=makeElementPlan(layers,roles);
  const icons=new Set(elementPlan.elements.filter(e=>e.element==='icon').map(e=>e.node));
  const indexed = new Map(layers.map(layer => [layer.id,layer]));
  for (const layer of layers) {
    for (const type of layer.checks) add('L'+layer.id+'/'+type, layer.name, type, layer.id);
  }
  for (const pair of relations) {
    const from = indexed.get(pair.from), to = indexed.get(pair.to);
    const label = from.name+' → '+to.name;
    const ends = [from.id, to.id];
    if (pair.kind === 'overlap') add('R'+pair.id, label+'：重叠、前后顺序及露出', 'appearance', undefined, ends);
    else {
      add('R'+pair.id, label+'：间距', icons.has(from.id) || icons.has(to.id) || icon(from) || icon(to) ? 'icon_spacing' : 'spacing', undefined, ends);
      add('G'+pair.id, label+'：组内对齐与整体位置', 'appearance', undefined, ends);
    }
  }
  for (const guide of guides) {
    const names = guide.members.slice(0, 5).map(m => m.name).join('、');
    checks.push({ id: 'A/' + guide.id, type: 'alignment', guide,
      label: guide.label + ' · ' + names + (guide.members.length > 5 ? '等' : ''), point: '', reason: '' });
  }
  warnings.forEach((label,index) => add('W'+index, label, 'warning'));
  const contentLayers=elementPlan.elements.filter(e=>['value','artwork'].includes(e.kind)).map(({node,kind})=>({node,kind}));
  return { protocol:2, checks, reverse: [], contentLayers, elementPlan };
}

function sameValues(input, actual) {
  return Array.isArray(input) && input.length === actual.length &&
    actual.every((v,i) => Number.isFinite(input[i]) && Math.abs(input[i] - v) < 1e-6);
}

export function reviewGaps(template, first, reverse, map, points, context = {}) {
  const gaps = [];
  const findings = observations(reverse);
  if(template.protocol===2)gaps.push(...independentGaps(first,reverse));
  const guides = template.checks.filter(t => t.guide).map(t => t.guide);
  const { layout, capture, layoutPath, treePath } = context;
  const comparisons = new Map(layout ? compareGuides(guides, layout, capture).map(g => [g.id, g]) : []);
  if (reverse.blind !== true || ['top','body','bottom'].every(key => first[key].trim() === reverse[key].trim()) ||
      ['left','right','centerY','margins'].every(key => first.alignment[key].trim() === reverse.alignment[key].trim())) {
    gaps.push('第五轮须单独查看无圈注的原图并独立记录，不能复制首轮结果。');
  }
  if (!Array.isArray(map?.checks) || !Array.isArray(map.reverse)) throw new Error('核对表缺少 checks 或 reverse。');
  const records = new Map(map.checks.map(item => [item.id, item]));
  if (records.size !== map.checks.length || records.size !== template.checks.length ||
      map.reverse.length !== findings.length) gaps.push('核对表条目重复、增删或反向疑点未逐项对账。');
  const byId = new Map(points.map(point => [point.id, point]));
  const used = new Set();
  function check(task, record) {
    const name = task.id+' '+task.label;
    const point = byId.get(record?.point);
    if (task.type === 'candidate') {
      if(task.id[0]!=='B' && (record?.type!==task.type||record?.label!==task.label))
        gaps.push(name+'：须保留原始疑点及其类型。');
      const category=record?.classification;
      if(!['issue','content','cleared'].includes(category)) {
        gaps.push(name+'：疑点或未测项尚未核实，不能按通过处理。');
        return;
      }
      if(!specific(record?.reason)||!specific(point?.reason)||
        (category==='issue'?point?.result!=='issue'||!present(point?.issue_id):point?.result!=='pass')) {
        gaps.push(name+'：分类须有具体依据，关联同状态通过测点或带编号的问题测点。');
        return;
      }
      if(category==='content') {
        const id=record.contentNode;
        if(!present(id)){gaps.push(name+'：内容差异缺少具体图层。');return;}
        const layer=template.contentLayers?.find(l=>l.node===id);
        const suggestion=template.pairing?.suggestions?.find(s=>s.node===id);
        const hint=template.contentHints?.find(s=>s.check===task.id);
        if(hint&&(hint.scope==='mixed'||!hint.nodes.includes(id))) {
          gaps.push(name+'：该区域还涉及其他元素或边界，不能整体归为内容差异。请拆分核实。');
        }
        const related=template.checks.filter(t=>t.node===id||t.pair?.includes(id));
        const target=related.find(t=>t.node===id&&t.type===(layer?.kind==='value'?'copy':'appearance'));
        const confirmed=t=>{
          const mapping=records.get(t.id), measured=byId.get(mapping?.point);
          return ['pass','issue'].includes(measured?.result) && (measured.result!=='issue'||present(measured.issue_id)) &&
            (!Object.hasOwn(t,'presence')||mapping.presence==='matched');
        };
        if(!layer||!target||suggestion?.kind==='protected'||records.get(target.id)?.point!==point.id||
           !specific(record.dataBasis)||!specific(record.styleBasis)||!related.every(confirmed)) {
          gaps.push(name+'：内容差异需对应可变图层、数据依据与样式核验，逐项检查文字或图片、尺寸、颜色和相邻关系。');
        }
      }
      return;
    }
    if (!point || !['pass','issue','not_applicable'].includes(point.result) || !present(point.reason)) {
      gaps.push(name+'：没有关联已核验测点或明确排除依据。');
      return;
    }
    if (task.type === 'warning') {
      if (!present(record.reason) || point.result === 'not_applicable') gaps.push(name+'：缺补查证据与解释。');
      return;
    }
    if (used.has(point.id)) gaps.push(name+'：不同图层、属性或组合关系不能共用一条测点。');
    used.add(point.id);
    if (task.guide) {
      const guide = task.guide;
      if (point.type !== 'alignment') gaps.push(name + '：需独立登记 alignment 测点。');
      if (point.result === 'not_applicable') {
        if (!explained(record.reason) || !explained(point.reason)) gaps.push(name + '：请单独说明该候选无需共线的设计依据。');
        return;
      }
      const result = comparisons.get(guide.id);
      if (!result) { gaps.push(name + '：缺少 --layout 配对运行框。'); return; }
      if (result.missing.length) gaps.push(name + '：缺少同语义边界或图标资源证据 ' + result.missing.join('、'));
      if (result.marginPending) gaps.push(name + '：缺少边距适配依据，请独立核实整组位置。');
      if (result.signals.length && point.result === 'pass' && !explained(record.reason)) gaps.push(name + '：有偏移提示，判为符合须写设计或适配依据。');
      const d = point.design, r = point.runtime;
      if (d?.node !== guide.rootId || d?.guide !== guide.id || d?.evidence !== treePath ||
          r?.evidence !== layoutPath || r?.source !== layout.source || r?.unit !== layout.unit ||
          r?.run_id !== layout.run_id || r?.state_id !== layout.state_id ||
          !sameValues(d?.value, guide.members.map(m => m.position)) ||
          !sameValues(r?.value, result.positions.map(p => p.runtime))) {
        gaps.push(name + '：对齐测点须按本轮设计树和对应布局逐成员记录，不可删减、换序或套用其他结果。');
      }
      return;
    }
    if (Object.hasOwn(task, 'presence')) {
      const disposition = record.presence;
      if(Object.hasOwn(task,'matchBasis')&&!specific(record.matchBasis))
        gaps.push(name+'：运行控件配对存在歧义，须写明实际对应关系或缺失依据。');
      if (!['matched','missing','replaced','excluded'].includes(disposition)) gaps.push(name+'：未核对实际画面是否有对应图层。');
      if (['missing','replaced'].includes(disposition) && point.result !== 'issue') gaps.push(name+'：缺失或替换需关联确认差异，尚不确定时保留缺口。');
      if ((disposition === 'excluded') !== (point.result === 'not_applicable')) gaps.push(name+'：排除范围要写明不适用原因，设计可见而运行缺失不能免检。');
    }
    if (task.type !== point.type && !(task.type === 'spacing' && point.type === 'icon_spacing')) gaps.push(name+'：测点类型应为 '+task.type+'。');
    if (task.node && point.result !== 'not_applicable' && point.design?.node !== task.node) gaps.push(name+'：设计节点不一致。');
    if (task.pair && point.result !== 'not_applicable' && !task.pair.every((id,index) => point.design?.pair?.[index] === id)) gaps.push(name+'：请在 design.pair 记录核对表指定的两个设计节点。');
  }
  for (const task of template.checks) check(task, records.get(task.id));
  findings.forEach((label,index) => {
    if (map.reverse[index]?.label !== label) gaps.push('第五轮疑点未逐条对应：'+label);
    check({id:'B'+index, label, type:'candidate'}, map.reverse[index]);
  });
  if (!points.some(point => ['pass','issue'].includes(point.result))) gaps.push('不能用全部不适用代替页面验收。');
  return gaps;
}
