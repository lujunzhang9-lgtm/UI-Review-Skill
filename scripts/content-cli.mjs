#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { parseAndroid } from './android-observations.mjs';
import { suggestPairs, contentDelta } from './content-review.mjs';
import { buildLayerPlan } from './layer-plan.mjs';
import { makeElementPlan } from './element-plan.mjs';
import { scan } from './visual-scan.mjs';
const help = [
  '按当前设计生成检查项  --tree tree.json [--node 1:2] [--roles roles.json]',
  '配对 Android 运行树时加  --runtime-xml hierarchy.xml [--bindings bindings.json]',
  '同视口复采分流：--before A.png --before-xml A.xml --after B.png --after-xml B.xml',
  '仅供定位。先核对状态与采集来源，所有候选均保留。请勿以截图比例换算开发设置。'
].join('\n');
const pairing=['tree','node','roles','runtime-xml','bindings'], repeat=['before','after','before-xml','after-xml'];
function file(path,max=32) {
  const meta=lstatSync(path);
  if(!meta.isFile()||!meta.size||meta.size>max*1024*1024)throw Error('请提供非空本地普通文件，大小上限 '+max+' MiB');
  return path;
}
function run() {
  const opts=Object.fromEntries([...pairing,...repeat].map(k=>[k,{type:'string'}]));
  const {values:v,tokens}=parseArgs({options:{...opts,help:{type:'boolean',short:'h'}},tokens:true});
  const keys=Object.keys(v);
  if(v.help && keys.length===1)return console.log(help);
  const hashes={};
  function load(k) {
    const bytes=readFileSync(file(v[k],k.endsWith('xml')?16:32));
    hashes[k]=createHash('sha256').update(bytes).digest('hex');
    const raw=bytes.toString('utf8');
    return k.endsWith('xml')?parseAndroid(raw):JSON.parse(raw);
  }
  if(tokens.length!==keys.length||keys.some(k=>!v[k]))throw Error('参数重复或缺少值');
  if(v.tree && keys.every(k=>pairing.includes(k))){
    const tree=load('tree'), roles=v.roles?load('roles'):[];
    if (!v['runtime-xml']) {
      if(v.bindings)throw Error('配对来源需搭配本次运行树');
      const elementPlan=makeElementPlan(buildLayerPlan(tree,v.node).layers,roles);
      return console.log(JSON.stringify({mode:'planning',hashes,elementPlan}));
    }
    const plan=suggestPairs(tree,load('runtime-xml'),v.node,v.bindings?load('bindings'):[],roles);
    return console.log(JSON.stringify({mode:'pairing',hashes,...plan}));
  }
  if(repeat.every(k=>v[k])&&keys.length===repeat.length) {
    const left=load('before-xml'),right=load('after-xml');
    let before,after;
    const diff=scan(['--design',file(v.before,128),'--runtime',file(v.after,128)],(a,b)=>{before=a;after=b;});
    hashes.before=diff.designSha256;hashes.after=diff.runtimeSha256;
    const result=contentDelta(left,right,before,after,diff);
    return console.log(JSON.stringify({mode:'repeat',hashes,...result,rawCandidates:diff.candidates,warnings:diff.warnings}));
  }
  throw Error(help);
}
try { run(); } catch(e) { console.error('分析失败',e instanceof SyntaxError?'输入 JSON 格式错误':e.message);process.exitCode=1; }
