#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { inspectFeishuReadback, parseRows } from './feishu-readback.mjs';

const execute = promisify(execFile);
const usage = `只读回查飞书走查表指定范围，不修改飞书：
node scripts/feishu-readback-cli.mjs --lark PATH --token SPREADSHEET_ID --sheet-id SHEET_ID --range A2:H20
仅检查已读取字段和图片元信息，不证明图片内容、全部行或视觉验收通过。`;

function parse(argv) {
  if (argv.length === 1 && ['--help','-h'].includes(argv[0])) return null;
  const options = {};
  const allowed = new Set(['lark','token','sheet-id','range']);
  while (argv.length) {
    const key = argv.shift();
    if (!key?.startsWith('--') || !allowed.has(key.slice(2)) || !argv.length || argv[0].startsWith('--')) throw new Error('参数无效或缺少值。');
    const name = key.slice(2);
    if (Object.hasOwn(options,name)) throw new Error(`参数重复：--${name}`);
    options[name] = argv.shift();
  }
  for (const name of allowed) if (!options[name]) throw new Error(`缺少参数：--${name}`);
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(options.token) || !/^[A-Za-z0-9_-]{1,200}$/.test(options['sheet-id'])) throw new Error('表格 token 或工作表标识无效。');
  if (options.lark.includes('\0') || options.lark.startsWith('-')) throw new Error('lark-cli 路径无效。');
  parseRows(options.range);
  return options;
}

async function readCells(options, range) {
  const args = ['sheets','+cells-get','--spreadsheet-token',options.token,'--sheet-id',options['sheet-id'],'--range',range,'--include','value,style,data_validation','--max-chars','500000','--format','json'];
  let stdout;
  try { ({ stdout } = await execute(options.lark,args,{ encoding:'utf8', maxBuffer:8 * 1024 * 1024, timeout:30000, windowsHide:true })); }
  catch { throw new Error('飞书只读请求失败、超时或输出过大；请检查登录、权限和范围。'); }
  try { return JSON.parse(stdout); }
  catch { throw new Error('飞书返回内容不是完整 JSON，无法核验。'); }
}

try {
  const options = parse(process.argv.slice(2));
  if (!options) console.log(usage);
  else {
    // Sequential reads allow a revision comparison; both commands are read-only.
    const header = await readCells(options,'A1:H1');
    const body = await readCells(options,options.range);
    const result = inspectFeishuReadback(header,body,options.range);
    console.log(JSON.stringify(result,null,2));
    if (result.findings.length) process.exitCode = 2;
  }
} catch (error) { console.error(`回读未完成：${error.message}`); process.exitCode = 1; }
