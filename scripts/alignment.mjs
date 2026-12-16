// Geometry creates questions. Only a reviewer can confirm which frames correspond.
const present = v => typeof v === 'string' && v.trim().length > 0;
const kinds = new Set(['layout_frame', 'text_frame', 'icon_resource_frame']);
const axes = ['left', 'right', 'centerY'];
const labels = { left: '左边线与左边距', right: '右边线与右边距', centerY: '同排水平中心线' };
const mark = (axis, b, root) => axis === 'left' ? b.x - root.x :
  axis === 'right' ? root.x + root.width - b.x - b.width : b.y + b.height / 2 - root.y;

function rect(box) {
  if (!box) return null;
  const { x, y, width = box.w, height = box.h } = box;
  if (![x, y, width, height, x + width, y + height].every(Number.isFinite) || width <= 0 || height < 0) return null;
  return { x, y, width, height };
}

function kindOf(node, type) {
  if (type === 'TEXT') return 'text_frame';
  // Individual paths can include optical insets. Never promote them to resource frames.
  if (['VECTOR','BOOLEAN_OPERATION','ELLIPSE','POLYGON','STAR'].includes(type)) return null;
  if (node.boundaryKind != null) return kinds.has(node.boundaryKind) ? node.boundaryKind : null;
  const nested = node.children ?? node.ch ?? [];
  const composite = nested.some(n => n && n.visible !== false &&
    ['FRAME','GROUP','COMPONENT','INSTANCE','TEXT'].includes(n.type ?? n.t));
  if (!composite && /icon|arrow|chevron|checkbox|返回|箭头|图标|复选框|勾选|^back$/i.test(node.name || node.n || '')) return 'icon_resource_frame';
  return 'layout_frame';
}

// Called after the normal tree walk has checked uniqueness, size and depth.
export function designGuides(roots, coordinateSpace, warnings) {
  const [root] = roots;
  if (roots.length !== 1 || ['DOCUMENT', 'CANVAS'].includes(root.type ?? root.t)) {
    warnings.push('跨区对齐需要一个页面或弹层根节点，请用 --node 选择单一状态。');
    return [];
  }
  const space = root.coordinateSpace ?? coordinateSpace;
  const frame = rect(root.absoluteBoundingBox ?? root);
  if (!frame || !frame.height) {
    warnings.push('缺少根容器布局框，无法自动核对整组边距和跨区对齐，请补查。');
    return [];
  }
  const boxes = [], unknown = [];
  function walk(parent, origin, blocked) {
    for (const child of parent.children ?? parent.ch ?? []) {
      if (!child || child.visible === false || child.opacity === 0 || child.isMask) continue;
      const type = child.type ?? child.t;
      const transformed = blocked || !!child.rotation ||
        (child.relativeTransform != null && !isTranslation(child.relativeTransform));
      const box = rect(child.absoluteBoundingBox ?? child);
      const absolute = child.absoluteBoundingBox != null || space === 'absolute';
      const positioned = box && !transformed && (absolute || (space === 'parent' && origin));
      if (positioned && !absolute) { box.x += origin.x; box.y += origin.y; }
      const kind = kindOf(child, type);
      if (kind && positioned && (box.height || type === 'LINE')) {
        boxes.push({ ...box, id: child.id, name: child.name || child.n || child.id, parent: parent.id, kind, line: type === 'LINE' });
      } else if (kind || child.boundaryKind != null || type === 'VECTOR' && /icon|箭头|返回/i.test(child.name || child.n || '')) {
        unknown.push(child.id);
      }
      if (kind !== 'icon_resource_frame') walk(child, positioned ? box : null, transformed);
    }
  }
  walk(root, frame, !!root.rotation || (root.relativeTransform != null && !isTranslation(root.relativeTransform)));
  if (unknown.length) warnings.push('部分框缺少可靠坐标或完整边界，须补查对齐。精简树声明 coordinateSpace 为 parent 或 absolute。涉及 ' + unknown.length + ' 层，例如 ' + unknown.slice(0, 5).join('、'));
  const guides = [];
  for (const axis of axes) {
    const row = axis === 'centerY';
    const ordered = boxes.map(b => ({ ...b, position: mark(axis, b, frame),
      start: row ? b.x : b.y, end: row ? b.x + b.width : b.y + b.height }))
      .sort((a,b) => a.position - b.position);
    // Fixed first coordinate prevents chained near-matches. This is a search
    // tolerance, not an acceptance threshold. No all-pairs traversal.
    for (let i = 0, j; i < ordered.length; i = j) {
      j = i + 1;
      while (j < ordered.length && ordered[j].position - ordered[i].position <= (row ? 1 : 0.5)) j++;
      if (j === i + 1) continue;
      const bucket = ordered.slice(i,j);
      const minEnd = Math.min(...bucket.map(b => b.end)), maxStart = Math.max(...bucket.map(b => b.start));
      const group = bucket.filter(b => b.end <= maxStart || b.start >= minEnd).sort((a,b) => a.start - b.start);
      if (group.length < 2) continue;
      const members = group.map(({id,name,kind,position,line}) => ({id,name,kind,position, ...(line ? { line } : {})}));
      guides.push({ id: axis + '-' + guides.length, rootId: root.id, axis, label: labels[axis],
        crossContainer: new Set(group.map(b => b.parent)).size > 1, members });
    }
  }
  return guides;
}

function isTranslation(m) {
  return m?.[0]?.[0] === 1 && m?.[0]?.[1] === 0 && m?.[1]?.[0] === 0 && m?.[1]?.[1] === 1;
}

export function compareGuides(guides, layout, capture) {
  if (!present(layout?.state_id) || !present(layout.run_id) || !present(layout.rootId) ||
      !['runtime_layout','computed_style'].includes(layout.source) || !['dp','pt','csspx'].includes(layout.unit) ||
      !Array.isArray(layout.boxes) || layout.boxes.length > 10000) throw new Error('布局须标明状态、采集编号、根节点、实际布局来源、单位和 boxes 数组。');
  if (capture && (capture.run_id !== layout.run_id || capture.state_id !== layout.state_id)) throw new Error('布局与当前采集编号或页面状态不符。');
  const scale = layout.unitsPerDesignUnit;
  if (scale !== undefined && (!Number.isFinite(scale) || scale <= 0 || !present(layout.scaleReason))) throw new Error('核对整组边距须提供正数换算比例及适配依据，不能从截图宽度推算。');
  const byId = new Map();
  for (const box of layout.boxes) {
    if (!present(box?.id) || byId.has(box.id)) throw new Error('运行框缺少设计节点 ID 或节点重复。');
    byId.set(box.id, box);
  }
  const root = byId.get(layout.rootId);
  const origin = rect(root);
  if (!origin?.height || root.kind !== 'layout_frame') throw new Error('缺少运行页面或弹层的真实根布局框。');
  return guides.map(guide => {
    if (guide.rootId !== layout.rootId) throw new Error('设计与实际布局的根节点未匹配。');
    const missing = [], positions = [], signals = [];
    const edge = guide.axis !== 'centerY';
    for (const member of guide.members) {
      const box = byId.get(member.id);
      const bounds = rect(box);
      if (!bounds || (bounds.height === 0 && !member.line) || box.kind !== member.kind ||
          (member.kind === 'icon_resource_frame' && !present(box.resourceEvidence))) {
        missing.push(member.id);
        continue;
      }
      const value = mark(guide.axis, bounds, origin);
      const p = { id: member.id, name: member.name, design: member.position, runtime: value };
      if (edge && scale !== undefined) p.offset = value - member.position * scale;
      positions.push(p);
    }
    if (positions.length >= 2) {
      const values = positions.map(p => scale === undefined ? p.runtime : p.runtime - p.design * scale);
      if (Math.max(...values) - Math.min(...values) > 0.5) signals.push('同线元素出现偏移');
    }
    if (edge && scale === undefined) signals.push('缺适配依据，整组边距待核对');
    else if (edge && positions.some(p => Math.abs(p.offset) > 0.5)) signals.push('距容器边缘的距离有变化');
    if (missing.length) signals.push('缺少可比布局框或图标资源框证据');
    return { id: guide.id, axis: guide.axis, unit: layout.unit, positions, missing, signals,
      marginPending: edge && scale === undefined };
  });
}
