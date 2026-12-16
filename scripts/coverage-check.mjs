import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, isAbsolute, resolve } from 'node:path';
import { inflateSync } from 'node:zlib';

const finalResults = new Set(['pass', 'issue']);
const knownSources = new Set(['real', 'simulated', 'mixed']);
const allowedResults = new Set(['unreviewed', 'pass', 'issue', 'blocked', 'not_applicable']);
const trustedRuntime = new Set(['runtime_layout', 'computed_style', 'rendered_verified']);
const unitPairs = new Set(['px:dp', 'px:sp', 'px:pt', 'px:px', 'csspx:csspx', 'hex:hex', 'none:none']);
const present = value => typeof value === 'string' && value.trim().length > 0;
const validNote = value => present(value) && value.length <= 300 && !/[\x00-\x1f]/.test(value);

function localFile(path, base) {
  if (!present(path) || /^\w+:\/\//.test(path)) return false;
  const absolute = isAbsolute(path) ? path : resolve(base, path);
  try { return existsSync(absolute) && statSync(absolute).isFile() && statSync(absolute).size > 0; }
  catch { return false; }
}

export function readPng(path) {
  const image = decodePng(path, '.', true);
  if (!image) throw new Error('无法读取对照图，请使用无损、非交错的 8 位 RGB 或 RGBA PNG。');
  return image;
}

function decodePng(path, base, pixels = false) {
  if (!localFile(path, base)) return false;
  try {
    const fullPath = isAbsolute(path) ? path : resolve(base, path);
    const file = readFileSync(fullPath);
    if (!file.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return false;
    let offset = 8, ihdr, sawEnd = false, sawIdat = false, afterIdat = false, paletteEntries = 0;
    const compressed = [];
    const crc32 = data => {
      let crc = 0xffffffff;
      for (const byte of data) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
      return (crc ^ 0xffffffff) >>> 0;
    };
    while (offset + 12 <= file.length) {
      const size = file.readUInt32BE(offset);
      const end = offset + size + 12;
      if (end > file.length) return false;
      const type = file.toString('ascii', offset + 4, offset + 8);
      const data = file.subarray(offset + 8, offset + 8 + size);
      if (crc32(file.subarray(offset + 4, offset + 8 + size)) !== file.readUInt32BE(offset + 8 + size)) return false;
      if (!ihdr && type !== 'IHDR') return false;
      if (type === 'IHDR') { if (ihdr || size !== 13) return false; ihdr = data; }
      else if (type === 'PLTE') { if (sawIdat || !size || size % 3 !== 0 || size > 768) return false; paletteEntries = size / 3; }
      else if (type === 'IDAT') { if (afterIdat) return false; sawIdat = true; compressed.push(data); }
      else if (type === 'IEND') { if (size !== 0 || !sawIdat || end !== file.length) return false; sawEnd = true; break; }
      else if (sawIdat) afterIdat = true;
      offset = end;
    }
    if (!ihdr || !sawEnd) return false;
    const width = ihdr.readUInt32BE(0), height = ihdr.readUInt32BE(4), depth = ihdr[8], color = ihdr[9], interlace = ihdr[12];
    if (pixels && (depth !== 8 || interlace || ![2, 6].includes(color) || width * height > 20000000)) return false;
    const formats = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
    const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
    if (!width || !height || width * height > 64000000 || !formats[color]?.includes(depth) || ihdr[10] !== 0 || ihdr[11] !== 0 || interlace > 1 || (color === 3 && (!paletteEntries || paletteEntries > 2 ** depth))) return false;
    const passes = interlace ? [[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]] : [[0,0,1,1]];
    const rows = [];
    for (const [x, y, dx, dy] of passes) {
      const w = Math.max(0, Math.ceil((width - x) / dx)), h = Math.max(0, Math.ceil((height - y) / dy));
      if (w && h) rows.push({ bytes: Math.ceil(w * channels[color] * depth / 8), count: h, width: w });
    }
    const expected = rows.reduce((n, row) => n + (row.bytes + 1) * row.count, 0);
    if (expected > 256 * 1024 * 1024) return false;
    const raw = inflateSync(Buffer.concat(compressed), { maxOutputLength: expected + 1 });
    if (raw.length !== expected) return false;
    const rgba = pixels ? Buffer.alloc(width * height * 4, 255) : null;
    let pos = 0;
    const stride = Math.max(1, Math.ceil(channels[color] * depth / 8));
    for (const row of rows) {
      let previous = Buffer.alloc(row.bytes);
      for (let y = 0; y < row.count; y++) {
        const filter = raw[pos++];
        if (filter > 4) return false;
        const decoded = Buffer.allocUnsafe(row.bytes);
        for (let x = 0; x < row.bytes; x++) {
          const left = x >= stride ? decoded[x - stride] : 0, up = previous[x], upperLeft = x >= stride ? previous[x - stride] : 0;
          const p = left + up - upperLeft, pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upperLeft);
          const paeth = pa <= pb && pa <= pc ? left : pb <= pc ? up : upperLeft;
          const predictor = filter === 0 ? 0 : filter === 1 ? left : filter === 2 ? up : filter === 3 ? Math.floor((left + up) / 2) : paeth;
          decoded[x] = (raw[pos++] + predictor) & 255;
        }
        if (color === 3) for (let x = 0; x < row.width; x++) {
          const shift = 8 - depth - ((x * depth) % 8);
          if (((decoded[Math.floor(x * depth / 8)] >> shift) & ((1 << depth) - 1)) >= paletteEntries) return false;
        }
        if (pixels) {
          if (color === 6) decoded.copy(rgba, y * width * 4);
          else for (let column = 0; column < width; column++) {
            const start = (y * width + column) * 4;
            rgba[start] = decoded[column * 3];
            rgba[start + 1] = decoded[column * 3 + 1];
            rgba[start + 2] = decoded[column * 3 + 2];
          }
        }
        previous = decoded;
      }
    }
    return pixels ? { width, height, rgba } : true;
  } catch { return false; }
}

async function designEvidence(path, base, node) {
  if (!localFile(path, base) || !present(node)) return false;
  const fullPath = isAbsolute(path) ? path : resolve(base, path);
  if (extname(fullPath).toLowerCase() === '.png') return decodePng(path, base);
  if (extname(fullPath).toLowerCase() !== '.json') return false;
  try {
    const parsed = JSON.parse(readFileSync(fullPath, 'utf8'));
    return parsed !== null && typeof parsed === 'object' && JSON.stringify(parsed).includes(node);
  } catch { return false; }
}

/** Validate declared coverage. Never infer the completeness of the inventory. */
export async function checkCoverage(document, manifestPath) {
  const base = dirname(resolve(manifestPath));
  const screenshots = new Map();
  const validPng = path => {
    if (!screenshots.has(path)) screenshots.set(path, decodePng(path, base));
    return screenshots.get(path);
  };
  const problems = [];
  const counts = { states: 0, points: 0, completed: 0, gaps: 0 };
  const gap = (where, message) => { problems.push({ where, message }); counts.gaps++; };
  if (!document || typeof document !== 'object' || !Array.isArray(document.states)) {
    gap('清单', '必须提供 states 数组');
    return { counts, problems, complete: false, inventoryWarning: '仅检查已登记项目及材料形式，不能证明状态清单完整或材料真实。' };
  }
  if (document.states.length === 0) gap('清单', '没有登记任何状态，不能判定完成');
  const ids = new Set();
  for (const [index, state] of document.states.entries()) {
    counts.states++;
    const loc = `状态 ${state?.id || index + 1}`;
    for (const field of ['id', 'feature', 'page', 'name']) if (!present(state?.[field])) gap(loc, `缺少${field}`);
    if (ids.has(state?.id)) gap(loc, '状态 id 重复');
    ids.add(state?.id);
    const capture = state?.capture || {};
    if (state?.expected?.data_source && capture.data_source && capture.data_source !== state.expected.data_source) gap(loc, '采集数据来源与清单不一致');
    if (capture.collector_manifest || state?.captures?.length || (state?.captures && capture.run_id)) {
      const latest = Array.isArray(state.captures) && state.captures.at(-1);
      const bound = ['collector_manifest', 'manifest_sha256', 'run_id', 'screenshot', 'screenshot_sha256', 'data_source', 'data_note'];
      if (!latest || bound.some(key => capture[key] !== latest[key])) gap(loc, '当前采集来源与最近一次关联记录不一致');
    }
    if (capture.data_source === 'mixed' && !validNote(capture.data_note)) gap(loc, '混合数据须说明真实和模拟内容');
    if (!Array.isArray(state?.points) || !state.points.length) { gap(loc, '没有登记测点'); continue; }
    const pointIds = new Set();
    for (const [pointIndex, point] of state.points.entries()) {
      counts.points++;
      const where = `${loc} / ${point?.id || pointIndex + 1}`;
      const before = counts.gaps;
      for (const field of ['id', 'element', 'type']) if (!present(point?.[field])) gap(where, `缺少${field}`);
      if (pointIds.has(point?.id)) gap(where, '测点 id 重复');
      pointIds.add(point?.id);
      if (!allowedResults.has(point?.result)) { gap(where, '缺少有效结论，默认为未检查'); continue; }
      if (point.result === 'unreviewed') { gap(where, '尚未检查'); continue; }
      if (point.result === 'blocked') { gap(where, `未完成：${point.reason || '未写原因'}`); continue; }
      if (point.result === 'not_applicable') {
        if (!present(point.reason)) gap(where, '不适用必须说明原因');
        if (counts.gaps === before) counts.completed++;
        continue;
      }
      if (finalResults.has(point.result)) {
        for (const field of ['device', 'package', 'version', 'build_id', 'target_build_id', 'run_id', 'state_id']) if (!present(capture[field])) gap(where, `运行证据缺少 ${field}`);
        if (capture.state_id !== state.id) gap(where, '截图状态与清单状态不一致');
        if (!knownSources.has(capture.data_source)) gap(where, '需标明真实、模拟或混合数据，未知来源不能确认结论');
        if (capture.build_match !== 'verified') gap(where, '运行包与验收版本的对应关系未核实');
        if (capture.build_id !== capture.target_build_id) gap(where, '运行包与目标版本标识不一致');
        if (!localFile(capture.build_evidence, base)) gap(where, '缺少本地运行包版本对应关系证据');
        if (!(await validPng(capture.screenshot))) gap(where, '全屏截图不存在、不是 PNG 或无法解码');
        const design = point.design || {};
        const runtime = point.runtime || {};
        if (!(await designEvidence(design.evidence, base, design.node))) gap(where, '缺少设计节点或对应本地设计记录（JSON/PNG）');
        if (!localFile(runtime.evidence, base)) gap(where, '运行测点证据不存在或为空');
        if (runtime.run_id !== capture.run_id || runtime.state_id !== state.id) gap(where, '运行测点与截图的状态或版本不匹配');
        if (!['visual', 'service'].includes(point.validation_scope)) gap(where, '必须区分视觉验证和真实服务验证');
        if (capture.data_source === 'mixed') {
          if (!knownSources.has(runtime.data_source)) gap(where, '混合页面的测点须标明 runtime.data_source 为 real、simulated 或 mixed');
          if (runtime.data_note !== undefined && !validNote(runtime.data_note)) gap(where, '测点数据说明须为 1 到 300 字的单行文本');
        } else if (runtime.data_source && runtime.data_source !== capture.data_source) {
          gap(where, '测点数据来源与采集记录不一致');
        }
        if (point.validation_scope === 'service' && capture.data_source !== 'real') gap(where, '模拟或混合页面只能核对视觉表现，真实服务结论须单独采集真实数据状态');
        if (!trustedRuntime.has(runtime.source) && !(point.type === 'interaction' && runtime.source === 'interaction_observation')) gap(where, '运行依据不是可信的运行时布局或可复核显示证据；配置值和截图同宽估值不能直接视为实测');
        if (point.type !== 'interaction') {
          if (!present(design.unit) || !present(runtime.unit) || (!unitPairs.has(`${design.unit}:${runtime.unit}`) && !(point.type === 'alignment' && design.unit === 'px' && runtime.unit === 'csspx'))) gap(where, '两侧单位缺失或不可比较');
          if (design.value == null || runtime.value == null) gap(where, '缺少设计值或运行值');
        }
        if (!present(point.reason)) gap(where, '缺少判断依据或结论原因');
        if (point.type === 'alignment') {
          if (!['runtime_layout','computed_style'].includes(runtime.source) || !present(design.guide) ||
              point.validation_scope !== 'visual' || design.unit !== 'px' || !['dp','pt','csspx'].includes(runtime.unit) ||
              !Array.isArray(design.value) || !Array.isArray(runtime.value) || design.value.length < 2 ||
              design.value.length !== runtime.value.length || ![...design.value, ...runtime.value].every(Number.isFinite))
            gap(where, '对齐须使用设计基准线编号及逐个配对的实际布局值，不能使用可见图形、热区或截图估值');
        }
        if (point.type === 'spacing' || point.type === 'icon_spacing') {
          if (!['runtime_layout', 'computed_style'].includes(runtime.source)) gap(where, '精确间距需要实际布局或计算样式；仅有画面时另记外观差异');
          if (!Number.isFinite(design.value) || !Number.isFinite(runtime.value) || !['px:dp','px:pt','px:px','csspx:csspx'].includes(design.unit+':'+runtime.unit)) gap(where, '间距需有可比较的布局数值与单位');
          for (const side of ['from', 'to']) {
            const a = design.boundary?.[side], b = runtime.boundary?.[side];
            if (!present(a?.element) || !present(a?.kind) || !present(b?.element) || !present(b?.kind)) gap(where, `缺少 ${side} 测量边界`);
            else if (a.element !== b.element || a.kind !== b.kind) gap(where, `${side} 测量边界语义不一致`);
          }
        }
        if (point.type === 'icon_spacing' || (point.type === 'spacing' && [design.boundary?.from,design.boundary?.to].some(edge => ['icon_resource_frame','visible_icon','touch_target'].includes(edge?.kind)))) {
          const edges = [design.boundary?.from, design.boundary?.to];
          if (!edges.some(e => e?.kind === 'icon_resource_frame')) gap(where, '图标间距必须使用完整图标资源框，不得使用可见图形或点击区域');
          if (edges.some(e => e?.kind === 'visible_icon' || e?.kind === 'touch_target')) gap(where, '图标间距不可使用图形或点击区域作为边界');
          if (!localFile(runtime.resource_evidence, base)) gap(where, '缺少可复核的运行图标资源框证据');
        }
        if (point.result === 'issue' && !present(point.issue_id)) gap(where, '确认差异需关联问题编号');
        if (counts.gaps === before) counts.completed++;
      }
    }
  }
  return { counts, problems, complete: counts.states > 0 && counts.points > 0 && problems.length === 0, inventoryWarning: '仅检查已登记项目及材料形式，不能证明状态清单完整或材料真实。' };
}
