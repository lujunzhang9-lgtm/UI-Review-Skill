#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { selectBenchmark, prepareBenchmark, mergeBenchmark, scoreBenchmark } from './benchmark.mjs';
const help = `本地案例回归\n  select --cases 案例库.json --plan 页面计划.json  仅供评分人筛选
  prepare --cases 案例库.json --samples 样本.json --out 新目录
  merge --key 新目录/key.json --top t.json --edges e.json --details d.json --reverse r.json
  score --key 新目录/key.json --reviews 盲查观察.json --judgments 评分.json
仅交给独立审阅者 blind 子目录，图片请预先核实为无圈注、可在本地使用的原图。
仅评价预先标注的测点。退出码 2 表示仍有未测项，0 不表示 UI 全部通过。`;
try {
  const [mode,...args]=process.argv.slice(2);
  if (!mode || mode==='--help' || mode==='-h') console.log(help);
  else {
    const commands=new Map([
      ['select',[selectBenchmark,['cases','plan']]],
      ['prepare',[prepareBenchmark,['cases','samples','out']]],
      ['merge',[mergeBenchmark,['key','top','edges','details','reverse']]],
      ['score',[scoreBenchmark,['key','reviews','judgments']]]
    ]);
    const [execute,fields]=commands.get(mode)??[null,[]];
    if (!fields.length) throw new Error(help);
    const {values}=parseArgs({args,options:Object.fromEntries(fields.map(k=>[k,{type:'string'}]))});
    if (fields.some(k=>!values[k]?.trim())) throw new Error(help);
    const result=execute(values);
    console.log(JSON.stringify(result,null,2));
    if (result.pending?.length) process.exitCode=2;
  }
} catch (e) { console.error(e instanceof SyntaxError?'输入 JSON 格式错误':e.message); process.exitCode=1; }
