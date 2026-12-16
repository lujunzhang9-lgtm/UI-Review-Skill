#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { checkCoverage } from './coverage-check.mjs';
import { reviewProblems } from './ledger.mjs';

const template = {
  schema_version: 1,
  description: '请按实际功能、页面、状态和测点填表；采集截图不代表验收通过。',
  states: [{
    id: 'state-1', feature: '待填写', page: '待填写', name: '待填写',
    capture: { device: '', package: '', version: '', build_id: '', target_build_id: '', build_match: 'unknown', build_evidence: '', run_id: '', state_id: 'state-1', data_source: '', screenshot: '' },
    points: [{ id: 'point-1', element: '待填写', type: 'spacing', result: 'unreviewed', validation_scope: 'visual',
      design: { node: '', evidence: '', value: null, unit: 'px', boundary: { from: { element: '', kind: '' }, to: { element: '', kind: '' } } },
      runtime: { run_id: '', state_id: '', evidence: '', source: '', value: null, unit: 'dp', boundary: { from: { element: '', kind: '' }, to: { element: '', kind: '' } } }, reason: '' }]
  }]
};

function usage() {
  console.log('用法：node scripts/coverage-cli.mjs init <新清单.json> | check <清单.json> [--json]');
  console.log('混合页面的 capture.data_source 填 mixed，capture.data_note 说明数据构成，逐项填写 runtime.data_source。混合数据仅用于视觉核对。');
  console.log('init 不覆盖文件；check 仅查已登记测点与五轮材料。正式交付还需 ledger-cli.mjs status 核对来源、构建和采集完整性。');
}

try {
  const [command, path, ...args] = process.argv.slice(2);
  if (!command || command === '--help' || command === '-h') usage();
  else if (command === 'init' && path && args.length === 0) {
    writeFileSync(path, `${JSON.stringify(template, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    console.log(`已创建 ${path}；所有测点默认为未检查。`);
  } else if (command === 'check' && path && (args.length === 0 || (args.length === 1 && args[0] === '--json'))) {
    const document = JSON.parse(readFileSync(path, 'utf8'));
    const result = await checkCoverage(document, path);
    if (Array.isArray(document?.states)) {
      const gaps = await reviewProblems(document, path);
      result.problems.push(...gaps);
      result.counts.gaps += gaps.length;
      if (gaps.length) result.complete = false;
    }
    if (args[0] === '--json') console.log(JSON.stringify(result, null, 2));
    else {
      console.log(`状态 ${result.counts.states}，测点 ${result.counts.points}，已提供结论和材料 ${result.counts.completed}，材料缺口 ${result.counts.gaps}。`);
      for (const problem of result.problems) console.log(`- ${problem.where}：${problem.message}`);
      console.log(result.inventoryWarning);
    }
    if (!result.complete) process.exitCode = 2;
  } else { usage(); process.exitCode = 1; }
} catch (error) { console.error(`检查失败：${error.message}`); process.exitCode = 1; }
