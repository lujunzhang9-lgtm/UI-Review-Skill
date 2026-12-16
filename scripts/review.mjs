import { buildLayerPlan } from './layer-plan.mjs';

const present = value => typeof value === 'string' && value.trim().length > 0;
const icon = layer => /icon|箭头|图标|chevron|arrow|勾选|复选框/i.test(layer.name);

function observations(note) {
  if (!['top', 'body', 'bottom'].every(key => present(note?.[key])) ||
      !Array.isArray(note.findings) || !note.findings.every(present)) {
    throw new Error('目视记录须分 top、body、bottom 说明，并用 findings 数组列出每处疑点。');
  }
  return note.findings;
}

export function reviewTemplate({ tree, first, diff }, node, designHash, runtimeHash) {
  if (!runtimeHash || !designHash || diff?.runtimeSha256 !== runtimeHash || diff?.designSha256 !== designHash ||
      !['grid', 'regions'].includes(diff.mode) || !Number.isSafeInteger(diff.scanned) || diff.scanned < 1 ||
      !Array.isArray(diff.candidates) || diff.scanned < diff.candidates.length ||
      (diff.mode === 'grid' && diff.scanned !== 128)) throw new Error('图像扫描记录与本次设计原图或运行截图不匹配。');
  const checks = [];
  const add = (id, label, type, node, pair) => checks.push({ id, label, type, node, pair, ...(node && type === 'appearance' ? { presence: '' } : {}), point: '', reason: '' });
  observations(first).forEach((label, index) => add('F'+index, label, 'candidate'));
  const ids = new Set();
  for (const item of diff.candidates) {
    if (!present(item?.id) || ids.has(item.id) || !Array.isArray(item.signals) || !item.signals.length || !item.signals.every(present)) throw new Error('扫描候选标识或信号无效。');
    ids.add(item.id);
    add('V'+item.id, item.id+'：'+item.signals.join('、'), 'candidate');
  }
  if (diff.mode === 'grid' && diff.candidates.length > diff.scanned / 2) {
    throw new Error('整图差异过密。先检查状态、滚动位置，再用 --regions 对齐分区复核，不能把全图偏移当作逐项差异。');
  }
  const { layers, relations, warnings } = buildLayerPlan(tree, node);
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
      add('R'+pair.id, label+'：间距', icon(from) || icon(to) ? 'icon_spacing' : 'spacing', undefined, ends);
      add('G'+pair.id, label+'：组内对齐与整体位置', 'appearance', undefined, ends);
    }
  }
  warnings.forEach((label,index) => add('W'+index, label, 'warning'));
  return { checks, reverse: [] };
}

export function reviewGaps(template, first, reverse, map, points) {
  const gaps = [];
  const findings = observations(reverse);
  if (reverse.blind !== true || ['top','body','bottom'].every(key => first[key].trim() === reverse[key].trim())) {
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
    if (task.type === 'candidate' && !record?.point && present(record?.reason)) return;
    if (!point || !['pass','issue','not_applicable'].includes(point.result) || !present(point.reason)) {
      gaps.push(name+'：没有关联已核验测点或明确排除依据。');
      return;
    }
    if (task.type === 'warning') {
      if (!present(record.reason) || point.result === 'not_applicable') gaps.push(name+'：缺补查证据与解释。');
      return;
    }
    if (task.type === 'candidate') {
      if (point.result === 'not_applicable' && !present(record.reason)) gaps.push(name+'：排除疑点须单独写原因。');
      return;
    }
    if (used.has(point.id)) gaps.push(name+'：不同图层、属性或组合关系不能共用一条测点。');
    used.add(point.id);
    if (Object.hasOwn(task, 'presence')) {
      const disposition = record.presence;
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
