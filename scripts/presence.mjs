// Use semantic IDs matched by a reviewer in the same state and region.
// Absence from an accessibility tree alone does not imply visual absence.
const key = s => typeof s === 'string' && s === s.trim() && /\S/.test(s) &&
  !/[\u0000-\u001f\u007f\u200b\ufeff]/.test(s);

function elementSet(list, side) {
  if (!Array.isArray(list)) throw new Error(side + '须为同状态的元素 ID 数组。');
  const ids = new Set();
  for (const id of list) {
    if (!key(id)) throw new Error(side + '含空白或无效元素 ID。');
    if (ids.has(id)) throw new Error(side + '元素 ID 重复，请按区域和实例区分 ' + id);
    ids.add(id);
  }
  return ids;
}

export function comparePresence(expected, observed) {
  const design = elementSet(expected, '设计清单'), runtime = elementSet(observed, '运行清单');
  return {
    missing: [...design].filter(id => !runtime.has(id)),
    extra: [...runtime].filter(id => !design.has(id))
  };
}

function explained(value) {
  if (typeof value !== 'string') return false;
  const text = value.normalize('NFKC').replace(/[\s\p{P}\p{S}\p{Cf}]/gu, '');
  return /\p{L}/u.test(text) &&
    !/(?:未采集|未核实|未测量|尚未验证|待确认|待核实|待复查|无法确认|无法判断|证据不足|待补证|^notverified|^notcaptured)/i.test(text) &&
    !/^(?:不适用|无需检查|不需要|无|无问题|没问题|已检查|已确认|正常|符合|符合预期|设计如此|合理差异|状态不同|通过|跳过|略|忽略|未测|未核实|未确认|未采集|待确认|待核实|待复查|未知|暂无|无依据|缺证据|na|ok|none|pass|skip|unknown|todo|tbd|pending|notapplicable)$/i.test(text);
}

export function presenceGaps(inventory, points, capture) {
  let diff;
  try { diff = comparePresence(inventory?.expected, inventory?.observed); }
  catch (error) { return [error.message]; }
  const gaps = [];
  for (const field of ['state_id','run_id']) {
    if (Object.hasOwn(inventory, field) && (!key(inventory[field]) || inventory[field] !== capture?.[field]))
      gaps.push('元素清单与当前页面状态或采集编号不符。');
  }
  if (inventory.unverified !== undefined && (!Array.isArray(inventory.unverified) || inventory.unverified.length))
    gaps.push('元素清点仍有未核实项，请对照实际画面补查。仅凭运行树缺少节点不能判定图形缺失。');
  if (!inventory.expected.length && !inventory.observed.length && !explained(inventory.reason))
    gaps.push('两侧元素清单均为空，请说明此状态没有可核对元素的具体依据。');
  if (!Array.isArray(inventory.resolutions)) return [...gaps, '元素清点缺少 resolutions 差异对账数组。'];

  const pending = new Map([...diff.missing.map(id => [id, '缺失']), ...diff.extra.map(id => [id, '多出'])]);
  const byId = new Map(), used = new Set();
  for (const p of Array.isArray(points) ? points : []) {
    if (key(p?.id)) byId.set(p.id, byId.has(p.id) ? null : p);
  }
  for (const entry of inventory.resolutions) {
    const id = entry?.id, kind = pending.get(id);
    if (!kind) {
      gaps.push('元素差异记录重复或与两侧清单不符 ' + (key(id) ? id : '（无效 ID）'));
      continue;
    }
    pending.delete(id);
    const label = kind + '元素 ' + id;
    if (entry.point === undefined || entry.point === '') {
      if (!explained(entry.reason)) gaps.push(label + '须关联外观问题测点，或说明排除差异的设计或状态依据。');
      continue;
    }
    const point = byId.get(entry.point);
    if (entry.reason !== undefined && entry.reason !== '') {
      gaps.push(label + '请在问题测点与排除依据中选择一种，不能同时填写。');
    }
    if (used.has(entry.point)) gaps.push(label + '须有独立测点，不能复用另一处差异的测点。');
    used.add(entry.point);
    if (!point || point.type !== 'appearance' || point.result !== 'issue' ||
        !key(point.issue_id) || !explained(point.reason)) {
      gaps.push(label + '须关联唯一的 appearance 问题测点，写明问题编号和具体差异。');
    } else if (['state_id','run_id'].some(k => !key(capture?.[k]) || capture[k] !== point.runtime?.[k])) {
      gaps.push(label + '的测点与当前页面状态或采集编号不符。');
    }
  }
  for (const [id, kind] of pending) gaps.push(kind + '元素 ' + id + ' 尚未逐项核对。');
  return gaps;
}
