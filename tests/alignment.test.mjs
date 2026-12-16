import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildLayerPlan } from '../scripts/layer-plan.mjs';
import { compareGuides } from '../scripts/alignment.mjs';
import { reviewTemplate, reviewGaps } from '../scripts/review.mjs';

const frame = (id, x, y, width, height, children = [], type = 'FRAME') =>
  ({ id, name: id, x, y, width, height, children, type });
const tree = { ...frame('sheet', 100, 80, 360, 640, [
  frame('header', 0, 0, 360, 56, [
    frame('back', 16, 16, 24, 24, [frame('path', 3, 3, 14, 18, [], 'VECTOR')]),
    frame('title', 52, 18, 100, 20, [], 'TEXT'),
    frame('edit', 300, 18, 44, 20, [], 'TEXT')
  ]),
  frame('filters', 8, 56, 344, 40, [frame('tabs', 8, 4, 328, 32)]),
  frame('list', 0, 96, 360, 450, [
    frame('chapter', 16, 16, 140, 20, [], 'TEXT'),
    frame('checkbox', 328, 18, 16, 16),
    { ...frame('hidden', 16, 100, 10, 10), visible: false }
  ]),
  frame('footer', 4, 550, 352, 90, [frame('button', 12, 4, 328, 48)])
]), coordinateSpace: 'parent' };
const capture = { state_id: 'test', run_id: 'sample' };
const { guides } = buildLayerPlan(tree);
const has = (axis, id) => guides.find(g => g.axis === axis && g.members.some(m => m.id === id));
const left = has('left', 'back'), right = has('right', 'edit'), row = has('centerY', 'back');
const box = (id, x, y, width, height, kind = 'layout_frame') => ({
  id, x: x + 10, y: y + 200, width, height, kind,
  ...(kind === 'icon_resource_frame' ? { resourceEvidence: 'resources.json' } : {})
});
function fixture() {
  return { ...capture, source: 'runtime_layout', sourceEvidence: 'bounds.json', rootId: 'sheet',
    unit: 'dp', unitsPerDesignUnit: 1, scaleReason: 'fixture uses matching logical units', boxes: [
      box('sheet', 0, 0, 360, 640), box('back', 16, 16, 24, 24, 'icon_resource_frame'),
      box('title', 52, 18, 100, 20, 'text_frame'), box('edit', 300, 18, 44, 20, 'text_frame'),
      box('tabs', 16, 60, 328, 32), box('chapter', 16, 112, 140, 20, 'text_frame'),
      box('checkbox', 328, 114, 16, 16, 'icon_resource_frame'), box('button', 16, 554, 328, 48)
    ] };
}
const find = (layout, id) => layout.boxes.find(b => b.id === id);
const check = (layout, guide = left) => compareGuides([guide], layout, capture)[0];

test('跨父容器核对两侧和同行中心，忽略隐藏层及图标路径', () => {
  assert.equal(left.crossContainer, true);
  assert.deepEqual(left.members.map(m => m.id), ['back','tabs','chapter','button']);
  assert.deepEqual(right.members.map(m => m.id), ['edit','tabs','checkbox','button']);
  assert.deepEqual(row.members.map(m => m.id), ['back','title','edit']);
  assert.equal(left.members[0].kind, 'icon_resource_frame');
  for (const guide of [left,right,row]) assert.deepEqual(check(fixture(), guide).signals, []);
});

test('绝对坐标和逐层相加的坐标给出同样的边线，缺少坐标系时不猜', () => {
  function absolute(n, x, y) {
    x += n.x; y += n.y;
    return { ...n, absoluteBoundingBox: {x, y, width:n.width, height:n.height},
      children: n.children.map(child => absolute(child,x,y)) };
  }
  const input = { ...tree, coordinateSpace: undefined };
  assert.deepEqual(buildLayerPlan(absolute(input,0,0)).guides, guides);
  assert.equal(buildLayerPlan(input).guides.length, 0);
  assert.match(buildLayerPlan(input).warnings.join(), /coordinateSpace/);
});

test('只偏移返回图标与整组一起偏移给出不同提示', () => {
  const layout = fixture();
  find(layout,'back').x -= 6;
  assert.deepEqual(check(layout).positions.map(p => p.offset), [-6,0,0,0]);
  assert.ok(check(layout).signals.includes('同线元素出现偏移'));
  for (const m of left.members.slice(1)) find(layout,m.id).x -= 6;
  assert.deepEqual(check(layout).signals, ['距容器边缘的距离有变化']);
});

test('同行不同高度仍可居中，中心偏移与右侧不齐分别检查', () => {
  const layout = fixture();
  find(layout,'title').y += 3;
  find(layout,'checkbox').x -= 3;
  for (const guide of [row,right]) assert.ok(check(layout,guide).signals.includes('同线元素出现偏移'));
  assert.deepEqual(check(layout).signals, []);
});

test('不能用点击区、空框或无资源依据的图标替代图标布局框', () => {
  for (const change of [{kind:'touch_target'}, {kind:'layout_frame'}, {kind:'vector'}, {height:0}, {resourceEvidence:''}]) {
    const layout = fixture();
    Object.assign(find(layout,'back'),change);
    assert.deepEqual(check(layout).missing, ['back']);
    assert.ok(!check(layout).positions.some(p => p.id === 'back'));
  }
});

test('不混用采集批次或状态，整组边距缺适配依据须复核', () => {
  const layout = fixture();
  for (const key of ['run_id','state_id']) assert.throws(() => check({...layout,[key]:'other'}), /不符/);
  assert.throws(() => check({...layout,scaleReason:''}), /适配依据/);
  assert.equal(check({...layout,unitsPerDesignUnit:undefined}).marginPending, true);
  for (const b of layout.boxes) for (const key of ['x','y','width','height']) b[key] *= 2;
  layout.unitsPerDesignUnit = 2;
  for (const guide of [left,right,row]) assert.deepEqual(check(layout,guide).signals, []);
});

test('CLI 生成空白配对模板，不拿设计值填实测列', t => {
  const dir = mkdtempSync(join(tmpdir(),'audit-guide-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const file = join(dir,'tree.json');
  writeFileSync(file, JSON.stringify(tree));
  const cli = fileURLToPath(new URL('../scripts/layer-plan-cli.mjs',import.meta.url));
  const output = JSON.parse(execFileSync(process.execPath,[cli,'--design',file,'--layout-template']));
  assert.equal(output.rootId, 'sheet');
  assert.equal(find(output,'back').resourceEvidence, '');
  assert.ok(output.boxes.every(b => [b.x,b.y,b.width,b.height].every(v => v === null)));
  assert.equal(find(output,'path'), undefined);
});

const first = {top:'页头',body:'正文',bottom:'页尾',findings:[],
  alignment:{left:'返回与章节',right:'编辑与按钮',centerY:'标题栏三项',margins:'先看四边'}};
const reverse = {...first,blind:true,top:'底部向上核实',alignment:{...first.alignment,left:'从按钮向上检查图标'}};
const diff = {mode:'grid',scanned:128,candidates:[],designSha256:'d',runtimeSha256:'r'};
const make = note => reviewTemplate({tree,first:note,diff},'sheet','d','r');
test('整屏漏查、盲审照抄、无依据排除或带偏移直接通过均须补查', () => {
  assert.throws(() => make({...first,alignment:{...first.alignment,right:'不适用'}}), /alignment.right/);
  const task = make(first).checks.find(t => t.guide?.id === left.id);
  assert.equal(task.type,'alignment');
  const template = {checks:[task]}, map = {checks:[{id:task.id,point:'p'}],reverse:[]};
  const layout = fixture();
  find(layout,'back').x -= 6;
  const p = {id:'p',type:'alignment',result:'pass',reason:'查看返回图标',
    design:{node:'sheet',guide:left.id,evidence:'tree.json',value:[16,16,16,16]},
    runtime:{...capture,evidence:'layout.json',source:layout.source,unit:layout.unit,value:[10,16,16,16]}};
  const gaps = (rev = reverse, data = layout) => reviewGaps(template,first,rev,map,[p],
    {layout:data,capture,layoutPath:'layout.json',treePath:'tree.json'}).join();
  assert.match(gaps(), /有偏移提示/);
  assert.match(gaps({...reverse,alignment:first.alignment}), /复制首轮/);
  assert.match(gaps(reverse,null), /缺少 --layout/);
  p.result = 'issue';
  assert.equal(gaps(), '');
  p.runtime.value.reverse();
  assert.match(gaps(), /换序/);
  p.result = 'not_applicable'; p.reason = map.checks[0].reason = '不适用';
  assert.match(gaps(), /无需共线/);
});
