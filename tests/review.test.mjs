import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewTemplate, reviewGaps } from '../scripts/review.mjs';

const first = { reviewer:'test-top', blind:true, focus:{edges:{reviewer:'test-edges',blind:true,observation:'独立检查各模块左右共线',findings:[]},details:{reviewer:'test-details',blind:true,observation:'另查浅色底片与图标描边',findings:[]}}, alignment: {left:'首轮查看左侧', right:'首轮查看右侧', centerY:'首轮看同行', margins:'首轮看页边'}, top: '标题', body: '封面', bottom: '图文', findings: ['右侧空隙'] };
const reverse = { reviewer:'test-reverse', alignment: {left:'左侧反查', right:'右侧反查', centerY:'同行反查', margins:'页边反查'}, blind: true, top: '标题居中', body: '封面顶部', bottom: '右侧入口', findings: ['浅色装饰'] };
const tree = { id:'1:0', type:'FRAME', children:[
  { id:'1:1', type:'TEXT', name:'文字', x:0, y:90, width:80, height:16 },
  { id:'1:2', type:'INSTANCE', name:'箭头', x:82, y:90, width:16, height:16, children:[] },
  { id:'1:3', type:'RECTANGLE', name:'底片', x:5, y:4, width:40, height:40, opacity:0.08 },
  { id:'1:4', type:'RECTANGLE', name:'封面', x:0, y:8, width:50, height:40 }
]};
const diff = { mode:'regions', scanned:2, designSha256:'d', runtimeSha256:'r', candidates:[{id:'footer',signals:['色差']}] };
function fixture() {
  const template = reviewTemplate({tree, first, diff}, null, 'd', 'r');
  const map = structuredClone(template);
  const points = map.checks.map((check, index) => {
    check.point = 'P'+index;
    if(check.type==='candidate')Object.assign(check,{classification:'cleared',reason:'已逐一核实对应的文字框及边距'});
    if (check.type === 'warning') check.reason = 'Synthetic tree lacks a root box, checked the original frame';
    if ('presence' in check) check.presence = 'matched';
    return { id:check.point, type:check.type === 'candidate' ? 'appearance' : check.type, result:'pass',
      reason:'TEST ONLY', design:{node:check.node, pair:check.pair} };
  });
  map.reverse.push({label:reverse.findings[0], point:'P0',classification:'cleared',reason:'已核实浅色装饰与原图一致'});
  return {map,points,gaps:() => reviewGaps(template,first,reverse,map,points)};
}

test('有文字和箭头的各自记录，仍缺完整图标框间距或组内对齐时不能收口', () => {
  const {map,points,gaps} = fixture();
  assert.deepEqual(gaps(),[]);
  const pair = map.checks.filter(item => item.pair?.join() === '1:1,1:2');
  assert.deepEqual(pair.map(item => item.type), ['icon_spacing','appearance']);
  points.find(item => item.id === pair[0].point).design.pair = ['1:1','1:4'];
  pair[1].point = '';
  assert.equal(gaps().length,2);
});

test('封面和底片分别对账，缺失不能写成通过；底片重叠关系须独立核对', () => {
  const {map,points,gaps} = fixture();
  const layer = map.checks.find(item => item.node === '1:3' && 'presence' in item);
  layer.presence = 'missing';
  assert.match(gaps().join(), /缺失或替换/);
  Object.assign(points.find(item => item.id === layer.point), {result:'issue',issue_id:'TEST-I1'});
  assert.deepEqual(gaps(),[]);
  map.checks.find(item => item.pair?.join() === '1:3,1:4').point = '';
  assert.match(gaps().join(), /重叠/);
});

test('不能删掉候选、复制首轮、丢失独立复审中新发现的问题或混用截图', () => {
  const {map,points,gaps} = fixture();
  map.checks.find(item => item.id === 'Vfooter').point = '';
  assert.match(gaps().join(), /footer/);
  map.reverse = [];
  assert.match(gaps().join(), /浅色装饰/);
  const template = reviewTemplate({tree,first,diff}, null, 'd', 'r');
  assert.match(reviewGaps(template, first, {...first, blind:true}, map, points).join(), /复制首轮/);
  assert.throws(() => reviewTemplate({tree,first,diff}, null, 'd', 'old'), /不匹配/);
});

test('首轮、边线、细节和反查须独立，缺任一观察或复用身份均保留缺口',()=>{
  const {map,points}=fixture();
  const make=(a,b=reverse)=>reviewGaps(reviewTemplate({tree,first:a,diff},null,'d','r'),a,b,map,points).join();
  assert.match(make({...first,focus:undefined}),/edges.*独立/);
  assert.match(make({...first,blind:false}),/top.*独立/);
  assert.match(make(first,{...reverse,reviewer:first.reviewer}),/reverse.*独立/);
  assert.match(make({...first,focus:{...first.focus,details:{...first.focus.details,observation:first.focus.edges.observation}}}),/复制/);
  const extra=structuredClone(first);
  extra.focus.edges.findings=['左沿缩进'];
  extra.focus.details.findings=['角标消失'];
  assert.match(make(extra),/左沿缩进.*角标消失/);
  assert.equal(make(first),'');
});
test('五种候选去向有证据约束，不能用一句理由判定通过或删改疑点',()=>{
  const {map,points,gaps}=fixture();
  const c=map.checks.find(t=>t.id==='F0');
  for(const classification of ['untested','suspect',undefined,'unknown']){
    c.classification=classification;
    assert.match(gaps().join(),/未测/);
  }
  c.classification='issue';
  assert.match(gaps().join(),/编号/);
  const evidence=points.find(p=>p.id===c.point);
  map.reverse[0].point=points[1].id;
  evidence.result='issue';
  assert.match(gaps().join(),/编号/);
  evidence.issue_id='TEST-1';
  assert.deepEqual(gaps(),[]);
  c.classification='cleared';
  assert.match(gaps().join(),/依据/);
  evidence.result='pass';c.reason='内容不同';
  assert.match(gaps().join(),/依据/);
  c.reason='核实此处使用了版式要求的缩进';c.label='无';
  assert.match(gaps().join(),/原始疑点/);
});
test('内容可变不免检字重、布局或相邻关系，已发现的样式问题独立保留',()=>{
  const {map,points}=fixture();
  const source=structuredClone(tree);
  source.children[0].name='章节标题';
  const template=reviewTemplate({tree:source,first,diff},null,'d','r');
  const check=()=>reviewGaps(template,first,reverse,map,points);
  const c=map.checks.find(t=>t.id==='F0');
  const text=map.checks.find(t=>t.node==='1:1'&&t.type==='copy');
  Object.assign(c,{contentNode:'1:1',point:text.point,classification:'content',reason:'分组切换后展示该组章名'});
  assert.match(check().join(),/数据依据/);
  Object.assign(c,{dataBasis:'章节接口属于切换后的分组',styleBasis:'核对当前行的行高与相邻操作区，字形另查'});
  assert.deepEqual(check(),[]);
  const font=points.find(p=>p.type==='typography');
  font.result='not_applicable';
  assert.match(check().join(),/相邻关系/);
  font.result='issue';font.issue_id='TEST-TYPO';
  assert.deepEqual(check(),[]);
  const relation=map.checks.find(t=>t.pair?.includes('1:1'));
  const gap=points.find(p=>p.id===relation.point);
  gap.result='not_applicable';
  assert.match(check().join(),/相邻关系/);
  gap.result='pass';
  c.contentNode='1:2'; // arrow
  assert.match(check().join(),/可变图层/);
  c.contentNode='1:1';template.pairing={suggestions:[{node:'1:1',kind:'protected'}]};
  assert.match(check().join(),/可变图层/);
});

test('控件配对有歧义须留依据，混合区域不能整体判为内容差异',()=>{
  const {map,points}=fixture();
  const source=structuredClone(tree);
  source.children[0].name='章节标题';
  const template=reviewTemplate({tree:source,first,diff},null,'d','r');
  const check=()=>reviewGaps(template,first,reverse,map,points).join();
  const task=template.checks.find(t=>t.node==='1:1'&&t.type==='appearance');
  task.matchBasis='';
  assert.match(check(),/配对存在歧义/);
  map.checks.find(t=>t.id===task.id).matchBasis='核实相同列表位置的条目编号和相邻日期';
  assert.equal(check(),'');
  const c=map.checks.find(t=>t.id==='Vfooter');
  const text=map.checks.find(t=>t.node==='1:1'&&t.type==='copy');
  Object.assign(c,{contentNode:'1:1',point:text.point,classification:'content',reason:'分组切换后展示该组章名',dataBasis:'数据来自下一组',styleBasis:'复测当前行与操作区'});
  template.contentHints=[{check:c.id,nodes:['1:1'],scope:'mixed'}];
  assert.match(check(),/不能整体归为内容/);
});
