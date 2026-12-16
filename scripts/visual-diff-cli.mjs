#!/usr/bin/env node
import { scan } from './visual-scan.mjs';

const help = `用法：node scripts/visual-diff-cli.mjs --design 设计.png --runtime 运行.png [--regions 区域.json]
输入非交错 8 位 RGB/RGBA PNG，透明部分按白底合成。默认扫描全图 8 列 × 16 行。
提供 --regions 时只比较所列区域：[{"id":"footer","design":[0.5,0.94,0.5,0.05],"runtime":[0.5,0.93,0.5,0.05]}]
每个框为各自原图的 [左,上,宽,高] 比例（0~1）；两侧独立框选同一组元素和周边留白。
只输出待查看的差异区域，不测量控件，不判断通过或缺陷。无候选时仍需目视复核。`;


try {
  const args = process.argv.slice(2);
  if (args.length === 1 && ['-h', '--help'].includes(args[0])) console.log(help);
  else console.log(JSON.stringify(scan(args)));
} catch (error) { console.error(`图像对照失败：${error.message}`); process.exitCode = 1; }
