#!/usr/bin/env node
import { readFileSync,statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { inspectScenarios,scenarioTemplate,sceneLayers } from './scenarios.mjs';
import { comparePresence } from './presence.mjs';
const help = `用法：node scripts/scenario-cli.mjs --map <核对表.json> | --template [--include tabs,footer,progress]
按本页设计、需求和运行证据写明 scenarios.scope.basis。候选需实测或说明具体 skipReason。
仅为实际涉及的操作选取模板，例如 --template --include progress。进度元素 ID 按稿填写，可为条、百分比或环。
预览双向清点和适用操作的差异。数值按实际运行单位。
预览仅提供复核线索，不读取手机、不自动判缺陷。正式对账还须 finish-review 和 status 核实证据。`;
try {
  const {values} = parseArgs({options:{map:{type:'string'},template:{type:'boolean'},include:{type:'string'},help:{type:'boolean',short:'h'}}});
  if (values.help || process.argv.length===2) console.log(help);
  else if (values.template && !values.map) {
    const include = values.include?.split(',').map(k=>k.trim()) ?? [];
    console.log(JSON.stringify(scenarioTemplate([],include),null,2));
  }
  else {
    if (!values.map || values.template || values.include!==undefined) throw new Error(help);
    const info = statSync(values.map);
    if (!info.isFile() || info.size>32*1024*1024) throw new Error('核对表应为不超过 32 MiB 的本地 JSON');
    const map=JSON.parse(readFileSync(values.map,'utf8'));
    const inventory=comparePresence(map.inventory?.expected,map.inventory?.observed);
    const layers = sceneLayers(map);
    const {gaps,signals,readings}=inspectScenarios(map.scenarios,layers);
    if (map.inventory?.unverified?.length) gaps.push('存在未核实的子元素');
    if (!map.inventory.expected.length && !map.inventory.observed.length && !map.inventory.reason?.trim()) gaps.push('缺少元素清点依据');
    console.log(JSON.stringify({inventory,readings,signals,gaps},null,2));
    if (gaps.length) process.exitCode=2;
  }
} catch (e) { console.error(e.message); process.exitCode=1; }
