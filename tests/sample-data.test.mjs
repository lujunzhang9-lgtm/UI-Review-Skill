import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,statSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createSampleData,sampleTemplate} from '../scripts/sample-data.mjs';
import {scenarioTemplate,inspectScenarios} from '../scripts/scenarios.mjs';

const make=overrides=>createSampleData({...sampleTemplate('manga'),...overrides});
test('按视口宽、首末边距、组距和逐个标签宽度分组，混排未开始、已下载与下载中',()=>{
  const {datasets:d,warnings,actions,dataSource}=make({chapters:67});
  assert.equal(dataSource,'simulated');
  assert.deepEqual(warnings,[]);
  assert.equal(d.empty.chapters.length,0);
  assert.deepEqual(d.requested.groups,[{from:1,to:50},{from:51,to:67}]);
  assert.equal(d.fit.estimatedContent,360);
  assert.equal(d.fit.groups.length,5);
  assert.equal(d.overflow.groups.length,6);
  assert.ok(d.many.estimatedContent>d.overflow.estimatedContent);
  assert.deepEqual(d.long.chapters.slice(0,3).map(c=>c.status),['available','downloaded','downloading']);
  assert.equal(d.short.chapters.at(-1).status,'available');
  assert.equal(d.long.chapters.at(-1).status,'available');
  assert.deepEqual(actions.tabs.map(a=>a.step),scenarioTemplate().scenarios.tabs.samples.map(r=>r.step));
  assert.deepEqual(actions.tabs.map(a=>a.select),[1,1,1,2,3,6,1,1]);
  assert.deepEqual(actions.footer.map(a=>a.step),['short','long','scroll','end']);
});
test('同一任务四步进度、单册和多册封面可供隔离适配器使用，不能充当验收记录',()=>{
  const out=make({titles:['短题','This is a long chapter title','عنوان']});
  assert.deepEqual(out.progress.map(p=>p.percent),[0,35,93,100]);
  assert.deepEqual(out.progress.map(p=>p.step),scenarioTemplate().scenarios.progress.samples.map(r=>r.step));
  for (const p of out.progress) {
    const record=out.datasets[p.dataset].chapters.find(c=>c.id===p.chapter);
    assert.equal(record.task,p.task);
    assert.equal(Object.hasOwn(p,'observed'),false);
    assert.equal(Object.hasOwn(p,'file'),false);
  }
  assert.equal(out.progress.at(-1).status,'downloaded');
  assert.equal(out.datasets.long.chapters[2].title,'عنوان');
  assert.deepEqual(out.files.map(f=>f.items.length),[1,3]);
  assert.equal(new Set(out.files[1].items.map(i=>i.coverKey)).size,3);
  assert.ok(inspectScenarios({progress:{samples:out.progress}}).gaps.length);
});
test('无法恰好一屏时如实提示，首次溢出与四项切组分开',()=>{
  const {datasets:d,warnings}=make({viewport:190,perGroup:10,tabWidths:[61],gap:7,firstGap:11,lastGap:9});
  assert.equal(d.fit.estimatedContent,217);
  assert.equal(d.firstOverflow.groups.length,3);
  assert.equal(d.overflow.groups.length,4);
  assert.ok(warnings.some(w=>w.includes('最接近')));
  assert.ok(warnings.some(w=>w.includes('临界')));
});
test('极端参数明确标出未覆盖的场景，输入数量不允许越界',()=>{
  const out=make({perGroup:10000,viewport:60,chapters:0});
  assert.equal(out.datasets.requested.chapters.length,0);
  assert.equal(out.datasets.many,undefined);
  assert.ok(out.warnings.some(w=>w.includes('overflow')));
  assert.ok(out.warnings.some(w=>w.includes('少量')));
  for (const conf of [{perGroup:0},{viewport:NaN},{chapters:10001},{titles:['']},{gap:-1},{tabWidths:[]},{tabWidths:[0]},{perGrop:3}])
    assert.throws(()=>make(conf));
});
test('命令行写新文件、保留原件，路径含空格可用',t=>{
  const dir=mkdtempSync(join(tmpdir(),'ui sample '));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const cli=fileURLToPath(new URL('../scripts/sample-data-cli.mjs', import.meta.url));
  const run=(...args)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',cwd:dir});
  const config=join(dir,'conf.json'), dest=join(dir,'out.json');
  assert.equal(run('--template','--out',config).status,0);
  const args=['--config',config,'--out',dest];
  assert.equal(run(...args).status,0);
  assert.deepEqual(JSON.parse(readFileSync(config,'utf8')),sampleTemplate('general'));
  assert.deepEqual(JSON.parse(readFileSync(dest,'utf8')),createSampleData(sampleTemplate('general')));
  if(process.platform!=='win32') assert.equal(statSync(dest).mode & 0o077,0);
  assert.notEqual(run('--template','--out',dest).status,0);
  assert.equal(JSON.parse(readFileSync(dest,'utf8')).purpose,'fixture-only');
  assert.notEqual(run('--config',config,'--template').status,0);
});

test('通用模板覆盖动态内容和控件，每种样本独立且不带验收结论',()=>{
  const conf=sampleTemplate('general');
  assert.deepEqual(sampleTemplate(),conf);
  const out=createSampleData(conf), d=out.datasets;
  assert.equal(out.purpose,'fixture-only');
  assert.equal(out.dataSource,'simulated');
  assert.deepEqual(Object.keys(d),['text','avatar','image','count','price','time','tags','list','progress','form','button']);
  assert.doesNotMatch(JSON.stringify(out),/chapter|download|observed|evidence|passed|漫画/);
  assert.equal(d.text[0].value,'');
  assert.equal(d.avatar[0].assetKey,null);
  assert.equal(d.image[1].assetKey,'fixture-image-wide');
  assert.deepEqual(d.count.map(v=>v.value),conf.fields.count);
  assert.equal(d.price[1].value,'9.90');
  assert.equal(d.time[0].value,null);
  assert.deepEqual(d.tags[0].value,[]);
  assert.deepEqual(d.list.map(v=>v.items.length),conf.fields.list);
  assert.equal(d.form[2].state,'invalid');
  assert.equal(d.button.at(-1).state,'loading');
  for (const {kind,percent} of conf.fields.progress) {
    const samples=d.progress.filter(p=>p.kind===kind);
    assert.deepEqual(samples.map(p=>p.percent),percent);
    assert.deepEqual(samples.map(p=>p.step),[1,2,3,4]);
    assert.equal(new Set(samples.map(p=>p.task)).size,1);
  }
  assert.equal(new Set(d.progress.map(p=>p.task)).size,2);
  assert.deepEqual(createSampleData(conf),out);
});

test('按页面选字段与任务，允许自定义内容、状态和进度回退',()=>{
  const conf=sampleTemplate('general',['progress','form','text']);
  conf.fields.progress=[{kind:'sync',percent:[0,90.5,40,100]}];
  conf.fields.form=[{state:'readonly',value:'仅供预览'}];
  conf.fields.text=['标题'];
  const d=createSampleData(conf).datasets;
  assert.deepEqual(Object.keys(d),['progress','form','text']);
  assert.deepEqual(d.progress.map(p=>p.percent),[0,90.5,40,100]);
  assert.equal(d.progress.every(p=>p.kind==='sync'),true);
  assert.deepEqual(d.form[0],{id:'form-1',state:'readonly',value:'仅供预览'});
  assert.deepEqual(d.text,[{id:'text-1',value:'标题'}]);
});

test('通用配置拒绝未知字段、无效范围、非法资产路径与混用旧参数',()=>{
  for (const fields of [null,{},[],{bogus:['a']},{toString:['a']},JSON.parse('{"__proto__":[1]}'),
    {text:[]},{text:Array(101).fill('a')},{text:['a'.repeat(1025)]},{text:[null]},
    {image:['https://example.invalid/image']},{avatar:['../private']},{count:[-1]},{count:[0.5]},
    {price:['1.0.0']},{price:[9.9]},{time:['2026-02-30T00:00:00Z']},{time:['not-a-date']},
    {tags:['tag']},{tags:[[' ']]},{list:[-1]},{list:[10001]},{list:[10000,10000,1]},
    {progress:[{kind:'upload',percent:[101]}]},{progress:[{kind:'sync',percent:[]}]},
    {progress:[{kind:'sync',percent:[0]},{kind:'sync',percent:[50]}]},
    {progress:[{kind:'sync',percent:[10],observed:true}]},
    {form:[{state:'invalid',value:null}]},{button:['']},{button:[{}]}])
    assert.throws(()=>createSampleData({profile:'general',fields}),JSON.stringify(fields).slice(0,120));
  assert.throws(()=>createSampleData({profile:'general',fields:{count:[1]},chapters:1}));
  assert.throws(()=>createSampleData({profile:'unknown',fields:{count:[1]}}));
  assert.throws(()=>createSampleData({profile:'manga',fields:{count:[1]}}));
  assert.throws(()=>sampleTemplate('general',[]));
});

test('CLI 筛选字段、旧配置兼容、无效输入不落盘',t=>{
  const dir=mkdtempSync(join(tmpdir(),'ui template '));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const cli=fileURLToPath(new URL('../scripts/sample-data-cli.mjs',import.meta.url));
  const run=(...args)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',cwd:dir});
  const conf=join(dir,'fields.json'), dest=join(dir,'rejected.json');
  assert.equal(run('--template','--fields','text,avatar,price','--out',conf).status,0);
  assert.deepEqual(Object.keys(JSON.parse(run('--config',conf).stdout).datasets),['text','avatar','price']);
  for (const args of [['--template','--fields','text,unknown'],['--template','--fields','text,text'],
    ['--template','--fields','text,'],['--template','--profile','manga','--fields','text'],
    ['--template','--profile','oops'],['--config',conf,'--fields','price'],['--config',conf,'--profile','general']]) {
    assert.equal(run(...args,'--out',dest).status,1);
    assert.equal(existsSync(dest),false);
  }
  for (const bad of ['{','{"profile":"general","fields":{"list":[-1]}}',' '.repeat(1024*1024+1)]) {
    writeFileSync(conf,bad);
    assert.equal(run('--config',conf,'--out',dest).status,1);
    assert.equal(existsSync(dest),false);
  }
  const legacy=JSON.parse(run('--template','--profile','manga').stdout);
  assert.deepEqual(legacy,sampleTemplate('manga'));
  writeFileSync(conf,JSON.stringify(legacy));
  assert.deepEqual(JSON.parse(run('--config',conf).stdout),make({}));
  assert.deepEqual(createSampleData({...legacy,profile:'manga'}),make({}));
});
