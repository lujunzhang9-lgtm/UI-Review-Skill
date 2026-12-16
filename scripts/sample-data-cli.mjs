#!/usr/bin/env node
import {readFileSync,lstatSync,writeFileSync} from 'node:fs';
import {parseArgs} from 'node:util';
import {createSampleData,sampleTemplate,sampleFromPlan} from './sample-data.mjs';

const usage = `用法
node scripts/sample-data-cli.mjs --template --plan 页面计划.json [--out 新文件.json]
node scripts/sample-data-cli.mjs --template [--profile general|manga] [--fields text,avatar,price] [--out 新文件.json]
node scripts/sample-data-cli.mjs --config 设计参数.json [--out 新文件.json]
默认通用模板，可选字段 ${Object.keys(sampleTemplate('general').fields).join(',')}
仅生成隔离测试数据，不操作设备，不生成验收证据。`;
try {
  const {values:v} = parseArgs({options:{
    template:{type:'boolean'},profile:{type:'string'},fields:{type:'string'},
    plan:{type:'string'},config:{type:'string'},out:{type:'string'},help:{type:'boolean',short:'h'}
  }});
  if(v.help || process.argv.length===2) console.log(usage);
  else {
    if(Boolean(v.template)===(v.config!==undefined) || v.out==='' || v.config==='' ||
        (!v.template && (v.fields!==undefined || v.profile!==undefined))) throw new Error(usage);
    if(v.plan!==undefined&&(!v.plan||!v.template||v.fields!==undefined||v.profile!==undefined))throw new Error(usage);
    if(v.plan) {
      const info=lstatSync(v.plan);
      if(!info.isFile()||info.size>32*1024*1024)throw Error('页面计划须为不超过 32 MiB 的 JSON 文件');
    }
    if(v.config) {
      const info=lstatSync(v.config);
      if (!info.isFile() || info.size>1024*1024) throw new Error('设计参数须为不超过 1 MiB 的 JSON 文件');
    }
    const result=v.plan ? sampleFromPlan(JSON.parse(readFileSync(v.plan,'utf8')).elementPlan) : v.template
      ? sampleTemplate(v.profile ?? 'general',v.fields?.split(',').map(key=>key.trim()))
      : createSampleData(JSON.parse(readFileSync(v.config,'utf8')));
    const json=JSON.stringify(result,null,v.template?2:0)+'\n';
    if(v.out) writeFileSync(v.out,json,{flag:'wx',mode:0o600});
    else process.stdout.write(json);
  }
} catch(e) { console.error(e instanceof SyntaxError?'输入 JSON 格式错误':e.message); process.exitCode=1; }
