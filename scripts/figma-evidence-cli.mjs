#!/usr/bin/env node
import { importFigmaEvidence } from './figma-evidence.mjs';

const help = `用法：node scripts/figma-evidence-cli.mjs import --input <MCP导出JSON> --output <新证据JSON> --file-key <文件key> --node-id <节点ID>
输入 JSON：{fileKey,nodeId,readAt,versionId:null,response:{readAt,nodes:[...]}}。
读取时间须为 UTC，输出不会覆盖已有文件。本工具不联网、不读凭据、不认证来源真实性。`;

try {
  const args = process.argv.slice(2);
  if (!args.length || (args.length === 1 && ['--help', '-h'].includes(args[0]))) console.log(help);
  else {
    if (args.shift() !== 'import') throw new Error('只支持 import 命令');
    const opts = {};
    const allowed = new Set(['input', 'output', 'file-key', 'node-id']);
    while (args.length) {
      const flag = args.shift();
      const key = flag?.startsWith('--') ? flag.slice(2) : '';
      if (!allowed.has(key) || Object.hasOwn(opts, key) || !args.length || args[0].startsWith('--')) throw new Error('参数无效或重复');
      opts[key] = args.shift();
    }
    if ([...allowed].some((key) => !opts[key])) throw new Error('参数不完整');
    const result = await importFigmaEvidence(opts.input, opts.output, opts['file-key'], opts['node-id']);
    console.log(JSON.stringify(result, null, 2));
  }
} catch (error) { console.error(`设计证据导入失败：${error.message}`); process.exitCode = 1; }
