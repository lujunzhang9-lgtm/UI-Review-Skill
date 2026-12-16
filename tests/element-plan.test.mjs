import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {makeElementPlan,contentKind,kindOf} from '../scripts/element-plan.mjs';
import {suggestPairs,contentDelta} from '../scripts/content-review.mjs';
import {sampleFromPlan,createSampleData} from '../scripts/sample-data.mjs';
import {sceneLayers,inspectScenarios,scenarioTemplate} from '../scripts/scenarios.mjs';
import {parseAndroid} from '../scripts/android-observations.mjs';
import {presenceGaps} from '../scripts/presence.mjs';

const layer=(id,name,type='TEXT')=>({id,name,type,x:0,y:0,width:8,height:8});
const node=(key,value,type='TextView')=>'<node resource-id="app:id/'+key+'" text="'+value+'" class="android.widget.'+type+'" bounds="[0,0][4,4]"/>';
const runtime=raw=>parseAndroid('<hierarchy>'+raw+'</hierarchy>');
const frame=()=>({width:32,height:64,rgba:Buffer.alloc(32*64*4,255)});
function compare(key,oldText,newText) {
  const after=frame();after.rgba[0]=0;
  return contentDelta(runtime(node(key,oldText)),runtime(node(key,newText)),frame(),after,
    {mode:'grid',scanned:128,candidates:[{id:'r1c1'}]});
}
test('设计与运行按具体语义配对，支持不同业务的中英文资源名',()=>{
  const design=[layer('a','用户昵称'),layer('b','用户头像','ELLIPSE'),layer('c','商品价格')];
  const xml=runtime(node('tv_user_nickname','secretA')+node('ivUserAvatar','','ImageView')+node('product_price','secretB'));
  const paired=suggestPairs(design,xml);
  assert.deepEqual(paired.suggestions.map(s=>[s.node,s.kind,s.via]),[['a','value','role'],['b','artwork','role'],['c','value','role']]);
  assert.deepEqual(paired.elementPlan.sampleFields,['text','avatar','price']);
  assert.doesNotMatch(JSON.stringify(paired),/secret|用户昵称|商品价格/);
  assert.equal(paired.suggestions[1].needsResourceFrame,false);
  for(const [name,other] of [['作者名','user_nickname'],['现价','original_price'],['浏览数','like_count']]){
    assert.equal(suggestPairs(layer('x',name),runtime(node(other,'other'))).suggestions.length,0);
  }
});
test('每类元素给出对应检查提示，漫画和其他内容页共用字段',()=>{
  const source=[['商品标题'],['用户头像','ELLIPSE'],['视频封面','RECTANGLE'],['粉丝数'],['会员价'],['发布时间'],
    ['筛选标签','FRAME'],['列表','FRAME'],['上传进度','FRAME'],['搜索框','FRAME'],['播放按钮','INSTANCE'],['返回图标','VECTOR'],['标题栏','FRAME'],['会员角标','INSTANCE']];
  const plan=makeElementPlan(source.map(([name,type],i)=>layer('l'+i,name,type)));
  assert.deepEqual(Object.keys(plan.verify),['text','avatar','image','count','price','time','tags','list','progress','form','button','icon','layout','status']);
  assert.equal(plan.sampleFields.length,11);
  assert.deepEqual(plan.unclassified,[]);
  assert.deepEqual(makeElementPlan([layer('a','漫画标题'),layer('b','漫画封面','RECTANGLE')]).sampleFields,['text','image']);
  assert.deepEqual(makeElementPlan([layer('a','文章标题'),layer('b','文章封面','RECTANGLE')]).sampleFields,['text','image']);
});
test('固定控件、蒙版、父级状态、错误类型和用途不明的名称都不能按普通内容归组',()=>{
  for(const name of ['price_button','user_avatar_badge','用户头像角标','商品价格占位','avatar_mask','login','播放按钮','会员标识','搜索框','标题','按钮/商品价格','chapter_title_icon','ic_user_avatar','图层 777']){
    for(const type of ['TEXT','RECTANGLE'])assert.equal(contentKind(layer('x',name,type)),null,name);
  }
  assert.equal(contentKind({...layer('x','头像','ELLIPSE'),isMask:true}),null);
  assert.equal(kindOf('product_price','image'),'review');
  const items=[layer('b','提交按钮','INSTANCE'),{...layer('x','商品价格'),parent:'b'}];
  assert.equal(makeElementPlan(items).elements[1].kind,'protected');
  assert.deepEqual(makeElementPlan(items).sampleFields,['button']);
  const hit=suggestPairs(layer('a','用户昵称'),runtime(node('save_button','value')),undefined,[{node:'a',resource:'save_button',basis:'测试手动绑定冲突'}]);
  assert.equal(hit.suggestions[0].kind,'protected');
});
test('未知用途限于当前节点补充，不能覆盖控件或伪造数据类型',()=>{
  const layers=[layer('a','文本 712'),layer('b','登录按钮','FRAME'),layer('c','图形 98','VECTOR')];
  const role={node:'a',element:'text',basis:'经需求确认，此节点为接口返回的活动名称'};
  assert.deepEqual(makeElementPlan(layers).unclassified,['a','c']);
  const custom=makeElementPlan(layers,[role]);
  assert.deepEqual(custom.unclassified,['c']);
  assert.equal(custom.elements[0].source,'assigned');
  assert.deepEqual(makeElementPlan(layers).unclassified,['a','c']);
  assert.doesNotMatch(JSON.stringify(custom),/活动名称/);
  for(const arg of [null,{},[role,role],[{...role,node:'b',element:'avatar'}],[{...role,node:'c'}],[{...role,node:'d'}],
    [{...role,basis:'待确认'}],[{...role,element:'manga'}],[{...role,element:'image'}]])assert.throws(()=>makeElementPlan(layers,arg));
});
test('价格、计数和时间保留币种、符号、小数位、分隔符、单位、空格与补零变化',()=>{
  for(const [key,a,b] of [['product_price','¥9.90','¥8.90'],['view_count','3.1 万','3.2 万'],['publish_time','12:03','13:20'],['user_nickname','王','王小明']]){
    assert.equal(compare(key,a,b).valueRegions.length,1,key);
  }
  for(const [key,a,b] of [['product_price','¥9.90','9.90'],['price','¥9.90','$9.80'],['price','9.90','9.9'],['price','+2','-1'],
    ['view_count','10 万','10万'],['like_count','10万','12千'],['publish_time','08:10','8:10'],['time','10:00','12.00'],
    ['price','暂无','免费'],['progress','10%','20%'],['用户昵称','甲','  ']]){
    const d=compare(key,a,b);
    assert.deepEqual(d.valueRegions,[],key);assert.deepEqual(d.inspectRegions,['r1c1']);assert.equal(d.changes.length,1);
  }
});
test('头像角标被删或进度指示消失时保留待查证据，不因图片或数值变化忽略',()=>{
  const avatar=node('user_avatar','','ImageView'), badge=node('member_badge','','ImageView');
  const diff=contentDelta(runtime(avatar+badge),runtime(avatar),frame(),frame(),{mode:'grid',scanned:128,candidates:[{id:'r1c1'}]});
  assert.deepEqual(diff.artworkHints,[]);assert.deepEqual(diff.inspectRegions,['r1c1']);assert.equal(diff.unmatchedA.length,1);
  assert.match(presenceGaps({expected:['avatar','badge'],observed:['avatar'],resolutions:[]},[],{}).join(),/缺失元素 badge/);
  const map={elementPlan:makeElementPlan([layer('a','模块 812','FRAME')],[{node:'a',element:'progress',basis:'此节点显示当前文件传输进度'}]),
    checks:[{node:'a',label:'模块 812',type:'appearance'}]};
  const source=sceneLayers(map);
  const {scenarios}=scenarioTemplate(source);
  assert.deepEqual(scenarios.scope.candidates,['progress']);
  scenarios.scope.basis='本页只包含上传进度控件';scenarios.scope.candidates=[];delete scenarios.progress;
  assert.match(inspectScenarios(scenarios,source).gaps.join(),/动态进度/);
});
test('CLI 由当前设计生成专属数据，只向评分者筛选案例，不把正常对照或答案写入设计计划',t=>{
  const dir=mkdtempSync(join(tmpdir(),'element-plan-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const invoke=(name,args,fail=false)=>{
    const tool=fileURLToPath(new URL('../scripts/'+name+'-cli.mjs',import.meta.url));
    const r=spawnSync(process.execPath,[tool,...args],{cwd:dir,encoding:'utf8'});
    if(fail){assert.notEqual(r.status,0);return;}
    assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);
  };
  for(const [name,kind] of [['播放进度','playback'],['上传进度','upload'],['下载进度','download'],['进度条','task']]){
    writeFileSync(join(dir,'tree.json'),JSON.stringify([layer('f',name,'FRAME'),layer('k','播放按钮','INSTANCE')]));
    const plan=invoke('content',['--tree','tree.json']);
    assert.equal(plan.mode,'planning');assert.doesNotMatch(JSON.stringify(plan),/appliesWhen|expected|upload-progress/);
    writeFileSync(join(dir,'plan.json'),JSON.stringify(plan));
    const config=invoke('sample-data',['--template','--plan','plan.json']);
    assert.deepEqual(Object.keys(config.fields),['progress','button']);
    assert.deepEqual(config.fields.progress.map(p=>p.kind),[kind]);
  }
  const cases=fileURLToPath(new URL('../references/benchmark-cases.json',import.meta.url));
  const picked=invoke('benchmark',['select','--cases',cases,'--plan','plan.json']);
  assert.equal(picked.scope,'grader-only');
  assert.ok(picked.candidates.length>0&&picked.candidates.every(c=>['progress','button'].includes(c.element)&&c.appliesWhen&&!c.expected&&!c.check));
  invoke('sample-data',['--template','--plan','plan.json','--fields','price'],true);
  invoke('sample-data',['--template','--plan','plan.json','--profile','manga'],true);
  invoke('content',['--tree','tree.json','--bindings','no-xml.json'],true);
  assert.throws(()=>sampleFromPlan({sampleFields:[]}));
});

test('播放器按秒生成时长临界值，混有日历时刻时两种都保留',()=>{
  const duration=layer('t','播放时间');
  const make=items=>createSampleData(sampleFromPlan(makeElementPlan(items))).datasets.time;
  assert.deepEqual(make([duration]).map(v=>v.seconds),[0,59,60,3599,3600]);
  const both=make([duration,layer('d','发布日期')]);
  assert.ok(both.some(v=>v.seconds===3600)&&both.some(v=>v.value?.endsWith('Z')));
  for(const value of [{seconds:-1},{seconds:123,bad:true},{seconds:'45'}])
    assert.throws(()=>createSampleData({profile:'general',fields:{time:[value]}}));
});
test('固定标题受保护，光标和勾选框同时保留图标框与表单检查',()=>{
  const title=suggestPairs(layer('h','标题'),runtime(node('header_title','name')));
  assert.equal(title.suggestions[0].kind,'protected');
  for(const name of ['光标','复选框']){
    const plan=makeElementPlan([layer('f',name,'VECTOR')]);
    assert.equal(plan.elements[0].element,'icon');
    assert.ok(plan.verify.form&&plan.verify.icon);
  }
});
