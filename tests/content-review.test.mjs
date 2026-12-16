import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {deflateSync} from 'node:zlib';
import {scan} from '../scripts/visual-scan.mjs';
import {suggestPairs,contentDelta} from '../scripts/content-review.mjs';
import {parseAndroid} from '../scripts/android-observations.mjs';

const design=(id,name,type='TEXT')=>({id,name,type,x:0,y:0,width:8,height:8});
const node=(resource,text='sample',attrs='',kind='TextView',box='[0,0][3,3]')=>
  `<node resource-id="app:id/${resource}" text="${text}" class="android.widget.${kind}" bounds="${box}" ${attrs}/>`;
const xml=inner=>'<hierarchy>'+inner+'</hierarchy>';
const runtime=inner=>parseAndroid(xml(inner));
const one=(name='chapter_label',text='new',attrs='',bounds)=>runtime(node(name,text,attrs,'TextView',bounds));
const source=one('chapter_label','old');
const image=(pixels=[],width=32,height=64)=>{
  const rgba=Buffer.alloc(width*height*4,255);
  for(const [x,y] of pixels) rgba[(y*width+x)*4]=0;
  return {width,height,rgba};
};
const grid=(...ids)=>({mode:'grid',scanned:128,candidates:ids.map(id=>({id}))});
const delta=(a,b,pixels=[[1,1]],ids=['r1c1'])=>contentDelta(a,b,image(),image(pixels),grid(...ids));

test('资源名、角色、静态文案分别配对，保留文字复核项和图标资源框要求，不泄露原文',()=>{
  const fig=[design('a','chapter_label'),design('b','返回图标','VECTOR'),design('c','Check download')];
  const run=runtime(node('chapter_label','PRIVATE_TEXT')+node('close_download','','','ImageView')+node('link','Check download'));
  const o=suggestPairs(fig,run);
  assert.deepEqual(o.suggestions.map(x=>x.via),['resource','role','caption']);
  assert.equal(o.suggestions[0].kind,'value');
  assert.ok(o.suggestions[0].verify.includes('typography'));
  assert.equal(o.suggestions[1].needsResourceFrame,true);
  assert.deepEqual(o.unresolved,[]);
  assert.doesNotMatch(JSON.stringify(o),/PRIVATE_TEXT|Check download/);
});

test('重复行保持歧义，指定来源和槽位才允许定向配对，拒绝缺失来源或重复登记',()=>{
  const fig=design('d','章节标题');
  const run=runtime(node('chapter_label')+node('chapter_label'));
  const auto=suggestPairs(fig,run);
  assert.equal(auto.unresolved[0].reason,'ambiguous');
  assert.deepEqual(auto.unmatchedRuntime,['n1','n2']);
  const binding={node:'d',resource:'chapter_label',runtimeId:'n2',basis:'设计节点对应第二行标题'};
  const pick=b=>suggestPairs(fig,run,undefined,b);
  assert.equal(pick([binding]).suggestions[0].runtimeId,'n2');
  assert.equal(pick([{...binding,runtimeId:'n3'}]).suggestions.length,0);
  for (const b of [[binding,binding],[{...binding,basis:'正常'}],[{...binding,node:'absent'}]]) assert.throws(()=>pick(b));
});

test('一个运行控件被两个设计层争用时两者都不自动认领，角色不符也不强配',()=>{
  const o=suggestPairs([design('a','章节标题'),design('b','chapter_label')],source);
  assert.deepEqual(o.unresolved.map(x=>x.reason),['conflict','conflict']);
  assert.deepEqual(o.unmatchedRuntime,['n1']);
  assert.equal(o.suggestions.length,0);
  assert.equal(suggestPairs(design('a','chapter_label','VECTOR'),source).unresolved[0].reason,'role-mismatch');
});

test('只合并内容变化且边界稳定的独占文字区域，所有候选仍可追溯',()=>{
  const o=delta(source,one(),[[1,1],[5,0]],['r1c1','r1c2','r2c1']);
  assert.deepEqual(o.valueRegions,[{id:'r1c1',slots:['n1']}]);
  assert.deepEqual(o.inspectRegions,['r1c2','r2c1']);
  assert.equal(o.inspectRegions.length+o.valueRegions.length,o.candidates);
  assert.ok(o.mustVerify.length>0);
  assert.doesNotMatch(JSON.stringify(o),/"old"|"new"/);
});

test('同格内只要混入框外变化或其他控件，即使进度环或小图标很小也需复核',()=>{
  const mixed=delta(source,one(),[[1,1],[3,1]]);
  assert.deepEqual(mixed.valueRegions,[]);
  assert.deepEqual(mixed.inspectRegions,['r1c1']);
  const shared=text=>runtime(node('chapter_label',text)+node('progress_ring','','','ImageView','[2,1][4,4]'));
  assert.deepEqual(delta(shared('a'),shared('b')).slots,[]);
  for(const key of ['status','chapter_title_icon','chapter_date_badge','check_download','search','progress_ring','cover']){
    assert.deepEqual(delta(one(key,'a'),one(key,'b')).valueRegions,[],key);
  }
  const icon=runtime(node('search','','','ImageView'));
  assert.deepEqual(delta(icon,icon).inspectRegions,['r1c1']);
});

test('文字内容与边界、状态、描述或父层位置同时变化时保留疑点',()=>{
  for (const b of [one('chapter_label','new','','[0,0][4,3]'),one('chapter_label','new','selected="true"'),
    one('chapter_label','new','content-desc="changed"'),one('chapter_label',''),one('chapter_label','new','password="true"'),
    one('chapter_label','new','','[-1,0][3,3]')]){
    assert.deepEqual(delta(source,b).inspectRegions,['r1c1']);
  }
  const nested=(r,txt)=>runtime(`<node resource-id="row" bounds="[0,0][${r},8]">${node('chapter_label',txt)}</node>`);
  assert.deepEqual(delta(nested(16,'a'),nested(18,'b')).inspectRegions,['r1c1']);
  assert.equal(delta(source,one('chapter_label','new','','[1,0][4,3]')).changes[0].boundsChanged,true);
});

test('固定字样仅变颜色、运行端新增元素、视口不一致或分区扫描不得套用文字分流',()=>{
  assert.deepEqual(delta(source,source).inspectRegions,['r1c1']);
  const plus=runtime(node('chapter_label','new')+node('badge','','','ImageView','[0,1][1,2]'));
  assert.deepEqual(delta(source,plus).unmatchedB,['n2']);
  assert.deepEqual(delta(source,plus).slots,[]);
  assert.throws(()=>contentDelta(source,one(),image(),image([],40),grid('r1c1')));
  assert.throws(()=>contentDelta(source,one(),image(),image(),{...grid('r1c1'),mode:'regions'}));
});

// Generate synthetic unfiltered PNG fixtures using only Node built-ins.
function png({rgba,width,height}) {
  const chunk=(type,data)=>{
    const out=Buffer.alloc(data.length+12);
    out.writeUInt32BE(data.length);
    out.write(type,4);
    data.copy(out,8);
    let crc=0xffffffff;
    for (const byte of out.subarray(4,-4)) {
      crc^=byte;
      for(let i=0;i<8;i++) crc=(crc>>>1)^((crc&1)?0xedb88320:0);
    }
    out.writeUInt32BE((crc^0xffffffff)>>>0,out.length-4);
    return out;
  };
  const header=Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height,4);
  header.set([8,6],8);
  const stride=width*4, rows=Buffer.alloc((stride+1)*height);
  for(let y=0;y<height;y++) rgba.copy(rows,y*(stride+1)+1,y*stride,(y+1)*stride);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}

function cli(args,files={}) {
  const cwd=mkdtempSync(join(tmpdir(),'content-review-'));
  try {
    for (const [name,bytes] of Object.entries(files)) writeFileSync(join(cwd,name),bytes);
    return spawnSync(process.execPath,[
      fileURLToPath(new URL('../scripts/content-cli.mjs',import.meta.url)),...args],{cwd,encoding:'utf8'});
  } finally {
    rmSync(cwd,{recursive:true,force:true});
  }
}

test('扫描提示低对比度细节，透明内容按白底合成，限定区域外变化不计入',t=>{
  const dir=mkdtempSync(join(tmpdir(),'visual-review-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const save=(file,bytes)=>{ const path=join(dir,file); writeFileSync(path,bytes); return path; };
  const a=image(), b=image([[0,0],[6,0]]);
  b.rgba[0]=245;
  b.rgba[6*4+3]=0;
  const left=save('a.png',png(a)),right=save('b.png',png(b));
  const args=['--design',left,'--runtime',right];
  const result=scan([...args]);
  assert.equal(result.scanned,128);
  assert.deepEqual(result.candidates.map(c=>c.id),['r1c1']);
  assert.ok(result.candidates[0].signals.includes('低对比度细节差异'));
  const box=[0.5,0,0.5,1];
  const regions=save('regions.json',JSON.stringify([{id:'right',design:box,runtime:box}]));
  assert.deepEqual(scan([...args,'--regions',regions]).candidates,[]);
  assert.throws(()=>scan([...args,'--runtime',right]));
  writeFileSync(regions,JSON.stringify([{id:'bad',design:box,runtime:[0,0,2,1]}]));
  assert.throws(()=>scan([...args,'--regions',regions]));
});

test('命令行实跑配对和复采，校验文件哈希、原始提示及脱敏结果',()=>{
  const files={tree:JSON.stringify(design('D','章节标题')),left:xml(node('chapter_label','PRIVATE_TITLE')),right:xml(node('chapter_label','OTHER_TITLE'))};
  const out=cli(['--tree','tree','--runtime-xml','left'],files);
  assert.equal(out.status,0,out.stderr);
  assert.equal(JSON.parse(out.stdout).suggestions[0].runtimeId,'n1');
  assert.doesNotMatch(out.stdout,/PRIVATE_TITLE/);
  files.a=png(image()); files.b=png(image([[0,0],[6,0]]));
  const repeat=cli(['--before','a','--after','b','--before-xml','left','--after-xml','right'],files);
  assert.equal(repeat.status,0,repeat.stderr);
  const result=JSON.parse(repeat.stdout);
  assert.equal(result.mode,'repeat');
  assert.equal(result.hashes.before,createHash('sha256').update(files.a).digest('hex'));
  assert.equal(result.rawCandidates.length,2);
  assert.deepEqual(result.valueRegions.map(x=>x.id),['r1c1']);
  assert.deepEqual(result.inspectRegions,['r1c2']);
  assert.doesNotMatch(repeat.stdout,/PRIVATE_TITLE|OTHER_TITLE/);
});
test('命令行拒绝混合模式、重复参数、缺文件和破损输入，不回显正文',()=>{
  const args=['--tree','t','--runtime-xml','x'];
  for(const a of [[...args,'--after','p'],[...args,'--tree','duplicate'],['--before','x'],args]){
    const out=cli(a,{t:'{"PRIVATE_MALFORMED"',x:'<bad/>'});
    assert.notEqual(out.status,0);assert.equal(out.stdout,'');
    assert.doesNotMatch(out.stderr,/PRIVATE_MALFORMED/);
  }
});

test('非整数网格边缘相邻框外的变化不能被同格文字吞掉',()=>{
  const before=image([],38,64),after=image([[0,0],[4,0]],38,64);
  const result=contentDelta(source,one(),before,after,grid('r1c1','r1c2'));
  assert.deepEqual(result.valueRegions,[]);
  assert.deepEqual(result.inspectRegions,['r1c1','r1c2']);
});
test('受保护的密码和不可见元素即使同名或显式配对也不触发文字合并',()=>{
  for(const flags of ['password="true"','visible-to-user="false"']){
    const a=one('chapter_label','X',flags),b=one('chapter_label','Y',flags);
    const t=design('d','chapter_label');
    assert.equal(suggestPairs(t,a).suggestions.length,0);
    assert.equal(suggestPairs(t,a,undefined,[{node:'d',resource:'chapter_label',basis:'人工确认归属'}]).suggestions.length,0);
    assert.deepEqual(delta(a,b).inspectRegions,['r1c1']);
  }
});
test('父层文本发生变化时不合并子层动态文字',()=>{
  const nested=s=>runtime(`<node resource-id="row" text="${s}" bounds="[0,0][32,64]">${node('chapter_label',s)}</node>`);
  assert.deepEqual(delta(nested('A'),nested('B')).inspectRegions,['r1c1']);
});

test('可变封面只提示内区，仍保留待查项，叠放角标或不明图片不作内容提示',()=>{
  const cover=node('manga_cover','','','ImageView','[0,0][12,24]');
  const sample=(raw)=>delta(runtime(raw),runtime(raw));
  assert.deepEqual(sample(cover).artworkHints,[{a:'n1',b:'n1',regions:['r1c1']}]);
  assert.deepEqual(sample(cover).inspectRegions,['r1c1']);
  assert.deepEqual(sample(cover+node('badge','','','ImageView')).artworkHints,[]);
  assert.deepEqual(sample(cover.replace('manga_cover','unrecognized')).artworkHints,[]);
  assert.deepEqual(sample(cover.replace('manga_cover','download_icon')).artworkHints,[]);
});

test('设计对照区同时覆盖文字与框外内容时标明混合，不能整区屏蔽',async()=>{
  const {locateContent}=await import('../scripts/content-review.mjs');
  const paired=suggestPairs(design('d','章节标题'),source);
  const areas={candidates:[{id:'x',runtime:[0,0,0.0625,0.03125]},{id:'y',runtime:[0,0,0.5,0.5]}]};
  assert.deepEqual(locateContent(areas,paired,source,32,64),[
    {check:'Vx',nodes:['d'],scope:'inside'},{check:'Vy',nodes:['d'],scope:'mixed'}]);
});
