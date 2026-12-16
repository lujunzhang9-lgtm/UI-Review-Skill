#!/usr/bin/env node
import { readFileSync, statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { compareGuides } from './alignment.mjs';
import { buildLayerPlan } from './layer-plan.mjs';

const usage = `用法：node scripts/layer-plan-cli.mjs --design <本地设计树.json> [--node <根节点ID>] [--layout <配对运行框.json> | --layout-template]
读取 figma-evidence 导出、Figma 节点树或精简树（id/n/t/ch/x/y/w/h），输出 JSON。
列出同级布局关系、跨区左右边线及同排中心线。精简树须声明 coordinateSpace 为 parent 或 absolute。
--layout-template 生成空白配对模板。--layout 预览配对框的偏移及缺口，仅供复核。正式对账还需核实状态、采集和资源证据。
检查 warnings 后须对照原图和运行页面，不能自动判定缺失或通过。`;

try {
  const { values } = parseArgs({ options: { 'layout-template': { type: 'boolean' }, layout: { type: 'string' }, design: { type: 'string' }, node: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
  if (values.help || process.argv.length === 2) console.log(usage);
  else {
    if (!values.design || (values.node !== undefined && !values.node.trim())) throw new Error('请提供有效的 --design 和可选的 --node');
    const info = statSync(values.design);
    if (!info.isFile() || info.size > 32 * 1024 * 1024) throw new Error('设计输入须为不超过 32 MiB 的本地 JSON 文件');
    const source = JSON.parse(readFileSync(values.design, 'utf8'));
    const plan = buildLayerPlan(source, values.node);
    if (values['layout-template']) {
      if (values.layout !== undefined || !plan.guides.length) throw new Error('请先核对单一根节点和坐标，生成配对模板时不要同时提供 --layout。');
      const ids = new Map([[plan.guides[0].rootId, 'layout_frame']]);
      for (const g of plan.guides) for (const m of g.members) ids.set(m.id, m.kind);
      const boxes = Array.from(ids, ([id, kind]) => ({ id, kind, x: null, y: null, width: null, height: null,
        ...(kind === 'icon_resource_frame' ? { resourceEvidence: '' } : {}) }));
      console.log(JSON.stringify({ rootId: plan.guides[0].rootId, state_id:'', run_id:'', source:'', sourceEvidence:'', unit:'', boxes }, null, 2));
    } else if (values.layout !== undefined) {
      const info = statSync(values.layout);
      if (!info.isFile() || info.size > 32 * 1024 * 1024) throw new Error('运行框输入应为不超过 32 MiB 的本地 JSON 文件');
      const layout = JSON.parse(readFileSync(values.layout, 'utf8'));
      plan.alignmentPreview = compareGuides(plan.guides, layout);
    }
    if (!values['layout-template']) console.log(JSON.stringify(plan, null, 2));
  }
} catch (error) { console.error(`图层检查清单生成失败：${error.message}`); process.exitCode = 1; }
