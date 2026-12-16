#!/usr/bin/env node
import { readFileSync, statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { buildLayerPlan } from './layer-plan.mjs';

const usage = `用法：node scripts/layer-plan-cli.mjs --design <本地设计树.json> [--node <根节点ID>]
读取 figma-evidence 导出、Figma 节点树或精简树（id/n/t/ch/x/y/w/h），输出 JSON。
仅列出设计候选图层和同级布局关系。相交不证明叠层可见；边界不一定是图标资源框。
检查 warnings 后须对照原图和运行页面，不能自动判定缺失或通过。`;

try {
  const { values } = parseArgs({ options: { design: { type: 'string' }, node: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
  if (values.help || process.argv.length === 2) console.log(usage);
  else {
    if (!values.design || (values.node !== undefined && !values.node.trim())) throw new Error('请提供有效的 --design 和可选的 --node');
    const info = statSync(values.design);
    if (!info.isFile() || info.size > 32 * 1024 * 1024) throw new Error('设计输入须为不超过 32 MiB 的本地 JSON 文件');
    const source = JSON.parse(readFileSync(values.design, 'utf8'));
    console.log(JSON.stringify(buildLayerPlan(source, values.node), null, 2));
  }
} catch (error) { console.error(`图层检查清单生成失败：${error.message}`); process.exitCode = 1; }
