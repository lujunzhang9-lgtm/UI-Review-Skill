import { designGuides } from './alignment.mjs';
const containerTypes = new Set(['FRAME', 'GROUP', 'INSTANCE', 'COMPONENT', 'COMPONENT_SET', 'BOOLEAN_OPERATION']);
const shown = node => node && node.visible !== false && (node.opacity !== 0 || node.isMask === true);
const children = node => node.children ?? node.ch;

function rootsOf(source, nodeId) {
  const nodes = source?.nodes ?? source?.response?.nodes;
  const roots = Array.isArray(source) ? source
    : source?.node ? [source.node]
    : nodes ? Object.values(nodes).map(entry => entry?.document ?? entry)
    : [source?.document ?? source];
  if (!nodeId) return roots;
  const pending = [...roots];
  while (pending.length) {
    const candidate = pending.pop();
    if (!shown(candidate)) continue;
    if (candidate.id === nodeId) return [candidate];
    const nested = children(candidate);
    if (Array.isArray(nested)) for (const child of nested) pending.push(child);
  }
  throw new Error('找不到指定的可见根节点，请核对设计文件及展开深度');
}

function frame(node, absolute) {
  const box = absolute ? node.absoluteBoundingBox : node;
  const { x, y, width = box.w, height = box.h } = box;
  if (![x, y, width, height].every(Number.isFinite) || width < 0 || height < 0) return null;
  return { id: node.id, left: x, top: y, right: x + width, bottom: y + height };
}

function siblingEdges(nodes, parent, warnings) {
  const absolute = nodes.every(node => node.absoluteBoundingBox);
  const boxes = nodes.map(node => frame(node, absolute)).filter(Boolean);
  if (boxes.length !== nodes.length) warnings.push(`${parent}：部分子层缺少可比布局框，需补查相邻关系。`);
  const edges = new Map();
  const nearest = new Map();
  function add(from, to, kind) {
    const id = `${kind}:${from.id}>${to.id}`;
    edges.set(id, { id, from: from.id, to: to.id, kind });
    if (edges.size > 50000) throw new Error(`${parent}：相交或相邻关系过多，请缩小范围`);
  }
  function consider(from, to, kind, distance) {
    for (const key of [`${kind}:start:${from.id}`, `${kind}:end:${to.id}`]) {
      if (!nearest.has(key) || distance < nearest.get(key).distance) nearest.set(key, { from, to, kind, distance });
    }
  }
  const limit = 128;
  if (boxes.length > limit) warnings.push(`${parent}：同级图层超过 ${limit} 个，只扫描源顺序附近的关系，需拆分复核。`);
  for (const [index, first] of boxes.entries()) {
    for (let next = index + 1; next < Math.min(boxes.length, index + limit); next++) {
      const second = boxes[next];
      const horizontal = Math.max(first.left - second.right, second.left - first.right);
      const vertical = Math.max(first.top - second.bottom, second.top - first.bottom);
      if (horizontal < 0 && vertical < 0) add(first, second, 'overlap');
      else if (horizontal >= 0 && vertical < 0) {
        const [left, right] = first.left <= second.left ? [first, second] : [second, first];
        consider(left, right, 'horizontal', horizontal);
      } else if (vertical >= 0 && horizontal < 0) {
        const [top, bottom] = first.top <= second.top ? [first, second] : [second, first];
        consider(top, bottom, 'vertical', vertical);
      }
    }
  }
  for (const { from, to, kind } of nearest.values()) add(from, to, kind);
  return [...edges.values()];
}

export function buildLayerPlan(document, nodeId) {
  const roots = rootsOf(document, nodeId);
  const layers = [], relations = [], warnings = [];
  const seen = new Set();
  if (roots.length > 1) warnings.push('输入含多个独立根，缺少共同父层，不能推断跨根关系。请补充包含父子关系的子树。');
  function visit(node, parent, depth) {
    if (depth > 256 || seen.size >= 10000 || relations.length > 50000) throw new Error('图层范围过大，请用 --node 选择更小的组件或状态');
    const id = node.id, type = node.type ?? node.t;
    if (typeof id !== 'string' || !id.trim() || typeof type !== 'string' || !type.trim()) throw new Error('图层缺少 ID 或类型，无法可靠登记');
    if (seen.has(id)) throw new Error(`图层 ID 重复：${id}，请指定唯一子树`);
    seen.add(id);
    const nested = children(node);
    if (nested != null && !Array.isArray(nested)) throw new Error(`${id}：子层必须为数组`);
    const visible = (nested ?? []).filter(shown);
    const wrapper = ['DOCUMENT', 'CANVAS'].includes(type);
    if (!wrapper) {
      const checks = ['appearance', 'size'];
      if (type === 'TEXT' || !containerTypes.has(type) || !visible.length || node.fills?.length || node.strokes?.length || node.effects?.length) checks.push('color');
      if (type === 'TEXT') checks.push('typography', 'copy');
      layers.push({ id, parent, name: node.name || node.n || id, type, checks, isMask: node.isMask === true });
      if (!nested && containerTypes.has(type)) warnings.push(`${id}：容器未提供子树，需展开或对照原图补查内部和装饰层。`);
      if (visible.length > 1) for (const edge of siblingEdges(visible, id, warnings)) relations.push(edge);
    }
    for (const child of visible) visit(child, id, depth + 1);
  }
  for (const root of roots) if (shown(root)) visit(root, null, 0);
  if (!layers.length) throw new Error('未找到可见设计图层');
  if (layers.length === 1) warnings.push('仅单节点，无法确认内部图层及组合关系，请读取展开的设计子树。');
  const guides = designGuides(roots.filter(shown), document.coordinateSpace, warnings);
  return { layers, relations, guides, warnings };
}
