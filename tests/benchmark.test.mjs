import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { prepareBenchmark, mergeBenchmark, scoreBenchmark } from '../scripts/benchmark.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVR4nGP4DwYMEAoAU7oL9ZisIGcAAAAASUVORK5CYII=', 'base64');
const catalogFile = fileURLToPath(new URL('../references/benchmark-cases.json', import.meta.url));
test('catalog preserves historical IDs, pairs controls by element and labels synthetic examples', () => {
  const { cases: rows, sources } = JSON.parse(readFileSync(catalogFile));
  const byId = new Map(rows.map(c => [c.id, c]));
  assert.equal(byId.size, rows.length);
  const original = ['return-alignment', 'footer-arrow', 'cover-stack', 'search-icons', 'caret', 'first-inset',
    'progress-ring', 'footer-top', 'icon-frame', 'font-weight', 'title-gap', 'reader-spacing', 'footer-divider',
    'checkbox', 'tab-jump', 'label-overlap'];
  for (const id of original) assert.equal(byId.get(id)?.source, 'historical', id);
  const groups = new Set(['text', 'avatar', 'image', 'count', 'price', 'time', 'tags', 'list', 'progress',
    'form', 'button', 'icon', 'layout', 'status']);
  assert.deepEqual(new Set(rows.map(c => c.element)), groups);
  for (const c of rows) {
    assert.ok(['historical', 'synthetic'].includes(c.source) && sources[c.source]?.trim(), c.id);
    assert.ok(c.appliesWhen?.trim() && c.check?.trim(), c.id);
    const control = c.id.endsWith('-ok');
    assert.equal(c.expected, control ? 'clear' : 'issue', c.id);
    const other = byId.get(control ? c.id.slice(0, -3) : c.id + '-ok');
    assert.ok(other && other.check !== c.check, c.id);
    for (const field of ['element', 'source', 'scenario', 'appliesWhen']) assert.equal(c[field], other[field], c.id);
  }
  for (const scenario of ['头像', '会员', '商品', '搜索', '播放器', '表单', '上传']) {
    assert.ok(rows.some(c => c.source === 'synthetic' && c.scenario === scenario && c.expected === 'issue'), scenario);
  }
});

test('full catalog can be prepared without exposing criteria and uses the live coverage denominator', t => {
  const f = fixture(t, 'synthetic');
  const out = join(f.dir, 'catalog');
  const samples = f.save('catalog-samples.json', {mode:'synthetic', samples:[
    {id:'sample-a', caseIds:['return-alignment']}, {id:'sample-b', caseIds:['avatar-mask-ok']}
  ]});
  prepareBenchmark({cases:catalogFile, samples, out});
  const key = join(out, 'key.json');
  const pack = JSON.parse(readFileSync(key));
  const {tasks} = JSON.parse(readFileSync(join(out, 'blind', 'tasks.json')));
  assert.deepEqual(tasks, pack.samples.map(s => ({id:s.token})).sort((a,b) => a.id.localeCompare(b.id)));
  const reviews = f.save('catalog-reviews.json', {reviews:[
    {id:pack.samples[0].token, complete:true, findings:['The resource frame is misaligned']},
    {id:pack.samples[1].token, complete:true, findings:[]}
  ]});
  const judgments = f.save('catalog-judgments.json', {judgments:[
    {sampleId:'sample-a', caseId:'return-alignment', verdict:'issue', finding:0},
    {sampleId:'sample-b', caseId:'avatar-mask-ok', verdict:'clear'}
  ]});
  const result = scoreBenchmark({key, reviews, judgments});
  assert.equal(result.mode, 'synthetic');
  assert.equal(result.counts.tp, 1);
  assert.equal(result.counts.tn, 1);
  assert.equal(result.catalogCoverage, 2 / JSON.parse(readFileSync(catalogFile)).cases.length);
});

const cases = [{id:'missing-ring',expected:'issue',check:'Missing progress graphic'},
  {id:'changed-title',expected:'clear',check:'Data difference only'}, {id:'other',expected:'issue',check:'Another case'}];
function fixture(t,mode='images',caseIds=['missing-ring','changed-title']) {
  const dir=mkdtempSync(join(tmpdir(),'benchmark-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const save=(name,data)=>{const file=join(dir,name);writeFileSync(file,Buffer.isBuffer(data)?data:JSON.stringify(data));return file;};
  const out=join(dir,'trial'),sampleId='source-sample';
  const s={id:sampleId,caseIds};
  if (mode==='images') Object.assign(s,{design:save('answer-design.png',png),runtime:save('answer-runtime.png',png)});
  const plan={out,cases:save('cases.json',{cases}),samples:save('samples.json',{mode,samples:[s]})};
  prepareBenchmark(plan);
  const key=join(out,'key.json');
  const token=JSON.parse(readFileSync(key)).samples[0].token;
  const observation={id:token,complete:true,findings:['An icon is missing']};
  const found={sampleId,caseId:caseIds[0],verdict:'issue',finding:0};
  const clear={sampleId,caseId:caseIds[1],verdict:'clear'};
  const args=(judgments,observations=[observation],blind=false)=>({key,
    reviews:save('observations.json',{blind,reviews:observations}),judgments:save('judgments.json',{judgments})});
  return {dir,save,plan,out,token,key,observation,found,clear,args,score:(...a)=>scoreBenchmark(args(...a))};
}
test('blind packet contains only anonymous file pairs, preserves original PNGs and refuses overwriting',t=>{
  const f=fixture(t), root=join(f.out,'blind');
  assert.deepEqual(readdirSync(root).sort(),[f.token+'-design.png',f.token+'-runtime.png','tasks.json'].sort());
  const tasks=readFileSync(join(root,'tasks.json'),'utf8');
  assert.doesNotMatch(tasks,/answer|source-sample|missing-ring|changed-title|issue|clear|expected/);
  assert.deepEqual(readFileSync(join(root,f.token+'-runtime.png')),png);
  assert.throws(()=>prepareBenchmark(f.plan),/EEXIST/);
  assert.equal(f.score([f.found,f.clear]).mode,'images-review');
  assert.equal(f.score([f.found,f.clear],[f.observation],true).mode,'images-blind-declared');
  writeFileSync(join(root,f.token+'-runtime.png'),'edited');
  assert.throws(()=>f.score([f.found,f.clear]),/图片/);
});
test('score synthetic cases independently and count true and false positives and misses',t=>{
  const f=fixture(t,'synthetic');
  const full=f.score([f.found,f.clear],[f.observation],true);
  assert.equal(full.mode,'synthetic');
  assert.deepEqual(full.counts,{tp:1,tn:1,fp:0,fn:0,pendingIssues:0,pendingControls:0});
  assert.equal(full.coverage,1);assert.equal(full.catalogCoverage,2/3);
  assert.equal(full.falsePositiveRate,0); assert.equal(full.missRate,0);
  const bad=f.score([{...f.found,caseId:f.clear.caseId},{...f.clear,caseId:f.found.caseId}]);
  assert.equal(bad.missRate,1); assert.equal(bad.falsePositiveRate,1);
  assert.equal(bad.misses.length,1);assert.equal(bad.falseAlarms.length,1);
});
test('no baseline, omitted reviews and partial observations do not inflate accuracy',t=>{
  const f=fixture(t,'synthetic');
  for(const row of [f.score([]),f.score([f.found,f.clear],[])]) {
    assert.equal(row.coverage,0);assert.equal(row.pending.length,2);
    assert.equal(row.missRate,null); assert.equal(row.falsePositiveRate,null);
    assert.equal(row.tested,0);
  }
  const partial=f.score([f.found,f.clear],[{...f.observation,complete:false}]);
  assert.equal(partial.tested,1); assert.equal(partial.falsePositiveRate,null);
  assert.equal(partial.counts.tn,0);
  const issue=fixture(t,'synthetic',['missing-ring']);
  assert.equal(issue.score([issue.found]).falsePositiveRate,null);
  const all=fixture(t,'synthetic',['missing-ring','changed-title','other']);
  const half=all.score([all.found,all.clear]);
  assert.equal(half.missRate,null);assert.equal(half.coverage,2/3);
  assert.equal(all.score([all.clear]).unassigned.length,1);
});
test('unknown targets, answer reuse and fabricated observations are rejected',t=>{
  const f=fixture(t,'synthetic');
  for (const js of [[f.found,f.found],[{...f.found,finding:10}],[f.found,{...f.found,caseId:f.clear.caseId}],
    [{...f.clear,caseId:'not-listed'}],[{...f.clear,verdict:'fine'}]]) assert.throws(()=>f.score(js));
  assert.throws(()=>f.score([f.found],[{...f.observation,id:'old-round'}]));
  assert.throws(()=>f.score([],[f.observation,f.observation]));
});
test('CLI reports exit 2 for uncovered targets and 0 for complete grading despite misses',t=>{
  const f=fixture(t,'synthetic');
  const run=v=>spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/benchmark-cli.mjs',import.meta.url)),
    'score',...Object.entries(f.args(v)).flatMap(([k,path])=>['--'+k,path])],{encoding:'utf8'});
  const missing=run([]);assert.equal(missing.status,2);assert.equal(JSON.parse(missing.stdout).coverage,0);
  const bad=run([f.clear,{...f.clear,caseId:f.found.caseId}]);
  assert.equal(bad.status,0);assert.equal(JSON.parse(bad.stdout).missRate,1);
  assert.equal(run([f.found,f.found]).status,1);
});
test('invalid or duplicate input images leave no half-ready blind packet',t=>{
  const f=fixture(t,'synthetic'),out=join(f.dir,'never');
  const sample={id:'try',caseIds:['missing-ring'],design:f.save('d.png',png),runtime:f.save('r.png',png)};
  for(const samples of [[sample,{...sample,id:'try2'}],[{...sample,runtime:f.save('bad.png',Buffer.from('no'))}],[{...sample,caseIds:['never']}]]){
    assert.throws(()=>prepareBenchmark({...f.plan,out,samples:f.save('bad-samples.json',{samples})}));
    assert.ok(!readdirSync(f.dir).includes('never'));
  }
});

const roles=['top','edges','details','reverse'];
function reviewInputs(f,make) {
  return {key:f.key,...Object.fromEntries(roles.map(role=>[role,f.save(role+'.json',
    {blind:true,reviews:[{...f.observation,findings:make(role)}]})]))};
}
test('merge keeps role and original order, including observations shared by two reviewers, and is scoreable',t=>{
  const f=fixture(t);
  const files=reviewInputs(f,role=>role==='top'?[' first ','shared']:role==='edges'?['shared']:[role]);
  const cli=spawnSync(process.execPath,[fileURLToPath(new URL('../scripts/benchmark-cli.mjs',import.meta.url)),
    'merge', ...Object.entries(files).flatMap(([name,path])=>['--'+name,path])],{encoding:'utf8'});
  assert.equal(cli.status,0,cli.stderr);
  const raw=JSON.parse(cli.stdout), merged=raw.reviews[0];
  assert.deepEqual(merged.findings,[' first ','shared','shared','details','reverse']);
  assert.deepEqual(merged.sources,[{role:'top',finding:0},{role:'top',finding:1},
    {role:'edges',finding:0},{role:'details',finding:0},{role:'reverse',finding:0}]);
  assert.equal(raw.blind,true);
  assert.doesNotMatch(cli.stdout,/source-sample|missing-ring|expected/);
  const args=f.args([{...f.found,finding:4},f.clear]);
  const result=scoreBenchmark({...args,reviews:f.save('merged.json',raw)});
  assert.equal(result.mode,'images-blind-declared');assert.equal(result.counts.tp,1);
  assert.equal(result.unassigned.length,4);
});
test('merge rejects reused files and copied nonempty inputs, but accepts four independently empty observations',t=>{
  const f=fixture(t,'synthetic');
  const cloned=reviewInputs(f,role=>role==='edges'?['b',' a ']:['a','b']);
  assert.throws(()=>mergeBenchmark(cloned),/完全相同/);
  const empty=reviewInputs(f,()=>[]);
  assert.deepEqual(mergeBenchmark(empty).reviews[0].findings,[]);
  assert.throws(()=>mergeBenchmark({...empty,reverse:empty.top}),/复用/);
});
test('merge rejects missing, unfinished, non-blind, duplicate and mismatched observations',t=>{
  const f=fixture(t,'synthetic'), files=reviewInputs(f,role=>[role]);
  assert.throws(()=>mergeBenchmark({...files,edges:undefined}),/缺少/);
  for (const bad of [{blind:false,reviews:[f.observation]},{blind:true,reviews:[]},
    {blind:true,reviews:[{...f.observation,complete:false}]},
    {blind:true,reviews:[{...f.observation,id:'wrong'}]},
    {blind:true,reviews:[f.observation,f.observation]}]) {
    assert.throws(()=>mergeBenchmark({...files,details:f.save('bad.json',bad)}));
  }
});
