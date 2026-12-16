import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { readPng } from './coverage-check.mjs';

const text = t => typeof t==='string' && t.trim().length>0;
const validId = s => text(s) && /^[a-z0-9_.-]{1,100}$/i.test(s) && s!=='.' && s!=='..';
const digest = b => createHash('sha256').update(b).digest('hex');
const json = x => JSON.stringify(x,null,2)+'\n';
const check = (ok,message) => { if (!ok) throw new Error(message); };
const write = (path, data) => writeFileSync(path,data,{flag:'wx',mode:0o600});
function read(path,max=8) {
  const file=lstatSync(path);
  check(file.isFile() && file.size && file.size<=max*1024*1024,'需要非空本地普通文件，不超过 '+max+' MiB');
  return readFileSync(path);
}
function index(list,name,fn=x=>x?.id) {
  check(Array.isArray(list),name+' 应为数组');
  const found = new Map();
  for (const item of list) {
    const id=fn(item);
    check((fn===pair ? validId(item?.sampleId) && validId(item?.caseId) : validId(id)) && !found.has(id),name+' 标识无效或重复');
    found.set(id,item);
  }
  return found;
}
const pair = row => row?.sampleId+'/'+row?.caseId;
const readJson = path => JSON.parse(read(path));
function inputs(cases,samples) {
  const targets=index(cases,'评估项'), groups=index(samples,'样本');
  check(targets.size && groups.size,'至少提供一条评估项和一个样本');
  for (const c of targets.values()) check(['issue','clear'].includes(c.expected)&&text(c.check),'须填写预先核实的预期和核对依据');
  for (const s of groups.values()) {
    check(Array.isArray(s.caseIds) && s.caseIds.length && s.caseIds.length===new Set(s.caseIds).size &&
      s.caseIds.every(id=>targets.has(id)),'样本需关联有效、唯一且已核实的评估项');
  }
  return targets;
}

// Keep regression hints in the grading tool only, never in blind tasks.
export function selectBenchmark({cases,plan}) {
  const bank=index(readJson(cases).cases,'评估项');
  const {elements,verify}=readJson(plan).elementPlan??{};
  check(Array.isArray(elements)&&elements.every(e=>text(e?.element)),'请提供当前页面的 elementPlan');
  const types=new Set([...elements.map(e=>e.element),...Object.keys(verify??{})]);
  return {scope:'grader-only',candidates:[...bank.values()].filter(c=>types.has(c.element)&&text(c.appliesWhen))
    .map(({id,element,source,appliesWhen})=>({id,element,source,appliesWhen}))};
}

// The grader sees the answer key. The reviewer receives only the blind folder.
export function prepareBenchmark({cases,samples,out}) {
  const bank=readJson(cases).cases, manifest=readJson(samples);
  const mode=manifest.mode??'images';
  check(['images','synthetic'].includes(mode),'样本类型必须为 images 或 synthetic');
  inputs(bank,manifest.samples);
  const target=resolve(out), blind=join(target,'blind'), tasks=[], entries=[], pairs=new Set();
  mkdirSync(target,{mode:0o700}); // New, exclusively owned output. Never overwrite another run.
  try {
    mkdirSync(blind,{mode:0o700});
    for (const sample of manifest.samples) {
      const token=randomBytes(12).toString('hex'), task={id:token}, hashes={};
      if (mode==='images') {
        for (const role of ['design','runtime']) {
          check(text(sample[role]) && !/^\w+:\/\//.test(sample[role]),'每个图片样本都要提供两张未标注本地 PNG');
          const src=resolve(dirname(samples),sample[role]);
          const bytes=read(src,128);
          task[role]=token+'-'+role+'.png';
          const dst=join(blind,task[role]);
          write(dst,bytes);
          readPng(dst);
          hashes[role]=digest(bytes);
        }
        const fingerprint=hashes.design+hashes.runtime;
        check(!pairs.has(fingerprint),'重复的图片对请合并为同一个样本，避免重复计分');
        pairs.add(fingerprint);
      }
      tasks.push(task);
      entries.push({id:sample.id,token,caseIds:sample.caseIds,hashes});
    }
    const payload=json({tasks:tasks.sort((a,b)=>a.id.localeCompare(b.id))});
    write(join(blind,'tasks.json'),payload);
    write(join(target,'key.json'),json({version:1,mode,manifestHash:digest(payload),cases:bank,samples:entries}));
    return {mode,samples:entries.length,blind:'blind/tasks.json'};
  } catch (err) { rmSync(target,{recursive:true,force:true}); throw err; }
}

function verifiedPacket(key) {
  const pack=readJson(key), dir=join(dirname(key),'blind');
  check(pack.version===1 && ['images','synthetic'].includes(pack.mode),'无效的评估包');
  const targets=inputs(pack.cases,pack.samples);
  const manifest=read(join(dir,'tasks.json'));
  check(digest(manifest)===pack.manifestHash,'盲查清单已改变');
  const tasks=index(JSON.parse(manifest).tasks,'盲查任务');
  check(tasks.size===pack.samples.length && index(pack.samples,'盲查编号',s=>s.token).size===tasks.size,'样本与盲查任务数量不符');
  for (const s of pack.samples) {
    const task=tasks.get(s.token);
    check(task,'样本未关联本轮任务');
    if (pack.mode==='images') for (const role of ['design','runtime']) {
      const file=s.token+'-'+role+'.png';
      check(task[role]===file && digest(read(join(dir,file),128))===s.hashes[role],'评估图片与盲查包不符');
    }
  }
  return {pack,tasks,targets};
}

const roles=['top','edges','details','reverse'];
export function mergeBenchmark(options) {
  const {tasks}=verifiedPacket(options.key);
  const files=new Set(), contents=new Set();
  const results=new Map([...tasks.keys()].map(id=>[id,{id,complete:true,findings:[],sources:[]}]));
  for (const role of roles) {
    const path=options[role];
    check(text(path),'缺少独立盲查输入 '+role);
    const stat=lstatSync(path,{bigint:true}), file=stat.dev+'/'+stat.ino;
    check(!files.has(file),'四轮盲查不能复用同一个文件');
    files.add(file);
    const raw=readJson(path), records=index(raw.reviews,role+' 独立观察');
    check(raw.blind===true && records.size===tasks.size,role+' 须声明独立盲查并覆盖每个任务');
    const canonical=[];
    for (const row of results.values()) {
      const r=records.get(row.id);
      check(r?.complete===true && Array.isArray(r.findings) && r.findings.every(text),
        role+' 缺本轮完整观察或任务编号不匹配');
      canonical.push(r.findings.map(v=>v.trim().normalize('NFKC')).sort());
      r.findings.forEach((v,finding)=>{row.findings.push(v);row.sources.push({role,finding});});
    }
    contents.add(digest(JSON.stringify(canonical)));
  }
  const reviews=[...results.values()];
  check(contents.size>1 || reviews.every(r=>!r.findings.length),'四份非空观察完全相同，需核实独立来源');
  return {blind:true,roles,reviews};
}

export function scoreBenchmark({key,reviews,judgments}) {
  const {pack,tasks,targets}=verifiedPacket(key);
  const raw=readJson(reviews), observations=index(raw.reviews,'独立观察'), verdicts=index(readJson(judgments).judgments,'评分',pair);
  const counts={tp:0,fn:0,fp:0,tn:0,pendingIssues:0,pendingControls:0};
  const measured=new Set(), unassigned=[], pending=[], misses=[], falseAlarms=[];
  const rated = new Set();
  for (const [id,r] of observations) {
    check(tasks.has(id) && typeof r.complete==='boolean' && Array.isArray(r.findings) && r.findings.every(text),'盲查记录缺同轮编号、完整性或观察原文');
  }
  for (const s of pack.samples) {
    const r=observations.get(s.token);
    for (const caseId of s.caseIds) {
      const id=pair({sampleId:s.id,caseId}), correct=targets.get(caseId).expected;
      const v=verdicts.get(id); verdicts.delete(id);
      const result=v?.verdict;
      check(!v || ['clear','issue','untested'].includes(result),'评分须为 issue、clear 或 untested');
      if (result!=='issue') check(v?.finding===undefined,'无异常或未测项不能引用问题编号');
      if (!v || result==='untested' || !r || (!r.complete && result==='clear')) {
        counts[correct==='issue'?'pendingIssues':'pendingControls']++;
        pending.push(id); continue;
      }
      if (result==='issue') {
        const ref=s.token+'/'+v.finding;
        check(Number.isSafeInteger(v.finding) && v.finding>=0 && v.finding<r.findings.length && !rated.has(ref),'每条报错需关联同张图的一条独立观察，不能越界或重复使用');
        rated.add(ref);
      }
      measured.add(caseId);
      if (correct==='issue') {
        if (result==='issue') counts.tp++; else {counts.fn++;misses.push(id);}
      } else if (result==='clear') counts.tn++; else {counts.fp++;falseAlarms.push(id);}
    }
    r?.findings.forEach((_,i)=>{if (!rated.has(s.token+'/'+i)) unassigned.push({sampleId:s.id,finding:i});});
  }
  check(!verdicts.size,'评分引用了未登记的样本或评估项');
  const {tp,fn,fp,tn,pendingIssues,pendingControls}=counts, tested=tp+fn+fp+tn;
  const mode=pack.mode==='synthetic'?'synthetic':raw.blind===true?'images-blind-declared':'images-review';
  return {mode,counts,samples:pack.samples.length,tested,planned:tested+pending.length,
    coverage:tested/(tested+pending.length),catalogCoverage:measured.size/targets.size,
    missRate:pendingIssues || !(tp+fn) ? null : fn/(tp+fn),
    falsePositiveRate:pendingControls || !(fp+tn) ? null : fp/(fp+tn),
    pending,misses,falseAlarms,unassigned,
    note:'比率仅针对已登记评估点。缺同类样本或该类未查完时返回 null。未归类观察需另行审阅。图片来源、盲查隔离及问题归类靠人工核实，合成校验不计作图片盲测。'};
}
