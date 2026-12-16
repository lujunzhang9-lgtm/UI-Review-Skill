import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectScenarios, scenarioTemplate, scenarioGaps } from '../scripts/scenarios.mjs';

const capture = { state_id:'sheet', run_id:'capture-1' };
const point = (id, extra = {}) => ({ id, type:'interaction', result:'pass',
  reason:'Checked against the matching reference and recorded frames.', runtime:{ ...capture }, ...extra });

function fixture() {
  const map = scenarioTemplate(); // Legacy complete map, before per-page scope was added.
  const { tabs, footer, progress } = map.scenarios;
  const state = { capture, points:[] };
  map.inventory.expected = ['chapter.title', 'chapter.date'];
  map.inventory.observed = [...map.inventory.expected];
  for (const [key,s] of Object.entries(map.scenarios)) {
    Object.assign(s, {point:key, basis:'Matched reference for the same test view',sourceEvidence:key+'.json'});
    if (key !== 'progress') Object.assign(s,{unit:'dp',unitsPerDesignUnit:1,scaleReason:'Fixed units in test app'});
    for (const [i,r] of s.samples.entries()) Object.assign(r,{file:key+'-'+r.step+'.png',atMs:i*100});
    state.points.push(point(key));
  }
  Object.assign(tabs,{firstGap:16,lastGap:12});
  for (const r of tabs.samples) {
    const [count,content] = ({few:[2,160],fit:[4,320],many:[15,1200]})[r.step] ?? [5,400];
    const selected = ({second:2,middle:3,last:count})[r.step] ?? 1;
    const offset = ({middle:20,last:80})[r.step] ?? 0;
    Object.assign(r,{count,content,viewport:320,selected,offset,expectedOffset:offset,contentMatches:true});
    if (r.edge) r.edge = r.step==='last' ? [318,330] : [10,26];
  }
  footer.topGap=10;
  for (const r of footer.samples) {
    Object.assign(r,{listBottom:600,barTop:600,buttonTop:610,buttonBottom:658,safeBottom:680});
    if ('lastBottom' in r) Object.assign(r,{lastBottom:r.step==='short'?250:600,usable:true});
  }
  for (const [i,r] of progress.samples.entries()) {
    const parts = r.step==='complete' ? ['done'] : ['ring','status'];
    Object.assign(r,{task:'chapter-7',percent:[0,30,95,100][i],expected:parts,observed:[...parts]});
    if (r.step==='nearEnd') r.indicatorChange='advanced';
  }
  const row = (group,step) => map.scenarios[group].samples.find(r=>r.step===step);
  return {map,state,tabs,footer,progress,row,preview:()=>inspectScenarios(map.scenarios),
    gaps:()=>scenarioGaps(map,state).gaps};
}
const ids = output => output.signals.map(s=>s.key+'/'+s.id);

test('场景模板给出候选但不预填实测，完整记录可对账', () => {
  const empty = scenarioTemplate([{id:'sheet',name:'章节横向分组、固定底栏与下载进度'}]);
  assert.deepEqual(empty.scenarios.scope.candidates,['tabs','footer','progress']);
  for (const key of empty.scenarios.scope.candidates) {
    const section = empty.scenarios[key];
    assert.deepEqual(section.hints,['sheet']);
    assert.ok(section.samples.every(r=>r.atMs===null && !r.file));
  }
  assert.ok(inspectScenarios(empty.scenarios).gaps.length);
  const f=fixture();
  assert.deepEqual(f.gaps(),[]);
  assert.deepEqual(ids(f.preview()),[]);
  assert.equal(f.preview().readings.tabs['last.inset'],12);
  assert.equal(f.preview().readings.tabs['return.move'],-80);
});

test('只有两组或没有溢出的样本不能代验切组，恰满、大量和中途更换视口也要核对', () => {
  for (const [step,change] of [['overflow',{count:2,content:160}],['overflow',{content:320}],
    ['fit',{content:300}],['many',{count:5,content:400}],['middle',{viewport:330}]]) {
    const f=fixture();
    Object.assign(f.row('tabs',step),change);
    assert.ok(f.gaps().length, step);
  }
});

test('首末留白、跳到尾部、内容未联动和回首偏移分别提示', () => {
  const f=fixture();
  f.row('tabs','overflow').edge=[10,10];
  f.row('tabs','second').offset=80;
  f.row('tabs','middle').contentMatches=false;
  f.row('tabs','last').edge=[332,330];
  f.row('tabs','return').offset=8;
  const out=f.preview();
  assert.equal(out.readings.tabs['second.move'],80);
  assert.equal(out.readings.tabs['overflow.inset'],0);
  for (const id of ['overflow.inset','second.offset','middle.selection','last.clip','last.inset','return.return'])
    assert.ok(ids(out).includes('tabs/'+id),id);
  assert.ok(f.gaps().length);
});

test('缺适配依据、缺标签框或采用未知边界时不能伪造测量结果', () => {
  const f=fixture();
  f.tabs.scaleReason='';
  f.row('tabs','few').edge=[0,null];
  f.row('footer','end').barTop=null;
  const out=f.preview();
  assert.ok(out.gaps.length>=3);
  assert.equal(out.readings.tabs['few.inset'],undefined);
  assert.equal(out.readings.footer.end,undefined);
});

test('固定区的顶部留白不随末行文字变化，单查列表重叠、安全区和末行可操作性', () => {
  const f=fixture();
  assert.deepEqual(f.preview().readings.footer.short,{listToBar:0,barToButton:10,buttonToSafe:22});
  f.row('footer','short').buttonTop=600;
  f.row('footer','long').listBottom=605;
  f.row('footer','scroll').safeBottom=650;
  f.row('footer','end').usable=false;
  const out=ids(f.preview());
  for (const id of ['short.top','long.overlap','scroll.safe','end.last']) assert.ok(out.includes('footer/'+id),id);
  f.row('footer','end').usable=true;
  f.row('footer','end').lastBottom=601;
  assert.ok(ids(f.preview()).includes('footer/end.last'));
});

test('漏帧、动作次序改变、缺少短列表或缺少滚动终点均保留缺口', () => {
  for (const [group,step] of [['tabs','second'],['progress','middle'],['footer','short'],['footer','end']]) {
    const f=fixture();
    f[group].samples=f[group].samples.filter(r=>r.step!==step);
    assert.ok(f.gaps().length);
  }
  const f=fixture();
  f.tabs.samples.reverse();
  assert.ok(f.gaps().length);
});

test('混入其他任务、缺真实进度、只有零进度、进度倒退、重复时间或没有终帧均不可结案', () => {
  for (const [step,change] of [['middle',{task:'other'}],['middle',{percent:null}],['middle',{percent:0}],
    ['nearEnd',{percent:20}],['complete',{percent:98}],['nearEnd',{atMs:100}],['middle',{file:''}],
    ['nearEnd',{indicatorChange:''}],['middle',{expected:[],observed:[]}]]) {
    const f=fixture();
    Object.assign(f.row('progress',step),change);
    assert.ok(f.gaps().length, JSON.stringify(change));
  }
});

test('文字存在仍可检出进度环缺失，多余元素和等待动画不能掩盖问题', () => {
  for (const indicatorChange of ['static','missing','indeterminate','mismatch']) {
    const f=fixture();
    f.row('progress','middle').observed=['status'];
    f.row('progress','complete').observed.push('ring');
    f.row('progress','nearEnd').indicatorChange=indicatorChange;
    const out=f.preview();
    assert.deepEqual(out.readings.progress.middle,{missing:['ring'],extra:[]});
    for (const id of ['middle.missing.ring','complete.extra.ring','nearEnd.change'])
      assert.ok(ids(out).includes('progress/'+id),id);
    assert.ok(f.gaps().length);
  }
});

test('提示必须有对应问题或具体依据，不可用通过项、旧采集或无关提示抵账', () => {
  const f=fixture();
  f.row('progress','middle').observed=['status'];
  const id='middle.missing.ring';
  const resolutions=f.progress.resolutions;
  assert.ok(f.gaps().length);
  resolutions[id]={point:'progress'};
  assert.ok(f.gaps().length);
  const issue=point('ring',{type:'appearance',result:'issue',issue_id:'D-1',reason:'同一章节下载中仅有文字，缺少环形图标'});
  f.state.points.push(issue);
  resolutions[id]={point:issue.id};
  assert.deepEqual(f.gaps(),[]);
  issue.runtime.run_id='older';
  assert.ok(f.gaps().length);
  resolutions[id]={reason:'不适用'};
  assert.ok(f.gaps().length);
  resolutions[id]={reason:'此例设计变体在网络等待期间只显示状态文字'};
  assert.deepEqual(f.gaps(),[]);
  resolutions['other.signal']={point:issue.id};
  assert.ok(f.gaps().length);
});

test('三项交互须独立登记，漏项、复用和未采到数据不能自动排除', () => {
  const f=fixture();
  f.progress.point=f.footer.point;
  assert.ok(f.gaps().length);
  delete f.map.scenarios.progress;
  assert.ok(f.gaps().length);
  f.map.scenarios.progress={skipReason:'没有采到关键帧，证据不足'};
  assert.ok(f.gaps().length);
  f.map.scenarios.progress={skipReason:'本页只有静态章节目录，不提供任何下载操作或状态'};
  assert.deepEqual(f.gaps(),[]);
});

test('未核实的适用性和无依据的排除理由不能补齐状态证据', () => {
  for (const reason of ['待确认','未核实','没测']) {
    const f=fixture();
    f.map.scenarios.footer={skipReason:reason};
    assert.ok(f.gaps().length,reason);
    const g=fixture();
    g.row('tabs','second').offset=80;
    g.tabs.resolutions['second.offset']={reason};
    assert.ok(g.gaps().length,reason);
  }
});

test('同一提示不能既关联缺陷又按设计排除', () => {
  const f=fixture();
  f.row('footer','short').buttonTop=600;
  f.state.points.push(point('top',{type:'spacing',result:'issue',issue_id:'F-1',reason:'固定区和按钮顶边重合'}));
  f.footer.resolutions['short.top']={point:'top'};
  assert.deepEqual(f.gaps(),[]);
  f.footer.resolutions['short.top'].reason='该变体不要求上方留白';
  assert.ok(f.gaps().length);
});

test('缺设计值或适配比例时标未测，不能把空值当成零留白', () => {
  const f=fixture();
  f.tabs.firstGap = null;
  f.footer.unitsPerDesignUnit = null;
  const out=f.preview();
  assert.ok(out.gaps.length>=2);
  assert.deepEqual(out.signals,[]);
});

test('普通页面只核对本页适用范围，空表、占位或只说未命中不能放行', () => {
  const layers=[{id:'a',name:'登录表单',element:'form'},{id:'b',name:'密码',element:'text'},
    {id:'c',name:'分组名称'},{id:'d',name:'批量下载'},{id:'e',name:'fixed width'}];
  const map=scenarioTemplate(layers);
  assert.deepEqual(Object.keys(map.scenarios),['scope']);
  assert.deepEqual(map.scenarios.scope.candidates,[]);
  map.inventory.expected=['email','password','submit'];
  map.inventory.observed=[...map.inventory.expected];
  const check = () => scenarioGaps(map,{capture,points:[]},layers);
  for (const basis of ['', '未命中', '待核实', '未采集', '不适用', 'not verified']) {
    map.scenarios.scope.basis=basis;
    assert.ok(check().gaps.length,basis);
  }
  map.scenarios.scope.basis='本状态设计与实图为登录表单，只含账号、密码和提交操作；提交另按交互测点核对。';
  assert.deepEqual(check(),{gaps:[],evidence:[]});
  delete map.scenarios.scope;
  assert.ok(check().gaps.length);
});

test('图层只提示对应操作，手删候选不能替代核对，名称相似可说明不适用依据', () => {
  const layers=[{id:'t',name:'选项卡'},{id:'u',name:'组件三',element:'progress'}];
  const {scenarios}=scenarioTemplate(layers);
  assert.deepEqual(scenarios.scope.candidates,['tabs','progress']);
  assert.deepEqual(scenarios.tabs.hints,['t']);
  assert.deepEqual(scenarios.progress.hints,['u']);
  assert.ok(!('footer' in scenarios));
  scenarios.scope.basis='对照设计和实机，本页有固定的两枚选项和只读的历史完成率。';
  scenarios.tabs={skipReason:'设计中只有两个固定页签，不能追加或横滚，已另核对切换。'};
  delete scenarios.progress;
  assert.ok(inspectScenarios(scenarios).gaps.some(g=>g.includes('动态进度')));
  scenarios.scope.candidates=[];
  assert.ok(inspectScenarios(scenarios,layers).gaps.some(g=>g.includes('动态进度')));
  scenarios.progress={skipReason:'未采集进度证据'};
  assert.ok(inspectScenarios(scenarios,layers).gaps.length);
  scenarios.progress={skipReason:'设计与实图仅展示历史完成率，不存在当前任务。'};
  assert.deepEqual(inspectScenarios(scenarios,layers).gaps,[]);
});

test('上传条与纯百分比按设计分别核查，状态文案不能代替指定的进度元素', () => {
  for (const indicator of ['upload.bar','upload.percent']) {
    const {progress,state}=fixture();
    const layers=[{id:'upload',name:'上传中'}];
    const map=scenarioTemplate(layers);
    Object.assign(map.inventory,{expected:['upload.title'],observed:['upload.title']});
    map.scenarios.scope.basis='本页仅展示文件上传进度和结果，设计及运行页均无切组或吸底操作。';
    const p=map.scenarios.progress;
    Object.assign(p,{point:'progress',indicator,basis:'设计同一文件的传输进度与完成提示',sourceEvidence:'upload.json'});
    for (const [i,r] of p.samples.entries()) {
      const expected=r.step==='complete'?['success']:[indicator,'upload.label'];
      Object.assign(r,{file:'upload-'+i+'.png',atMs:i*100,task:'file-1',percent:progress.samples[i].percent,
        expected,observed:[...expected]});
      if (r.step==='nearEnd') r.indicatorChange='advanced';
    }
    const result=()=>scenarioGaps(map,state,layers);
    assert.deepEqual(result().gaps,[]);
    assert.deepEqual(result().evidence.map(e=>e.key),['progress']);
    p.samples[1].observed=['upload.label'];
    assert.deepEqual(ids(inspectScenarios(map.scenarios)),['progress/middle.missing.'+indicator]);
    assert.ok(result().gaps.length);
    p.samples[1].expected=['upload.label'];
    assert.ok(result().gaps.some(g=>g.includes('设计清单缺少指定')));
    delete p.indicator;
    assert.ok(result().gaps.some(g=>g.includes('进度元素 ID')));
  }
});

test('图层无提示时可按需求补入专项，完整旧版漫画记录保留原有取证约束', () => {
  const manual=scenarioTemplate([],['footer']);
  assert.deepEqual(manual.scenarios.scope.candidates,['footer']);
  assert.deepEqual(manual.scenarios.footer.hints,[]);
  assert.throws(()=>scenarioTemplate([],['other']));
  const legacy=fixture();
  assert.deepEqual(legacy.gaps(),[]);
  legacy.row('progress','nearEnd').observed=['status'];
  assert.ok(legacy.gaps().some(g=>g.includes('nearEnd.missing.ring')));
  assert.ok(legacy.preview().evidence.length===3);
});
