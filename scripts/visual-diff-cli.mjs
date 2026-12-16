#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { readPng } from './coverage-check.mjs';

const help = `用法：node scripts/visual-diff-cli.mjs --design 设计.png --runtime 运行.png [--regions 区域.json]
输入非交错 8 位 RGB/RGBA PNG，透明部分按白底合成。默认扫描全图 8 列 × 16 行。
提供 --regions 时只比较所列区域：[{"id":"footer","design":[0.5,0.94,0.5,0.05],"runtime":[0.5,0.93,0.5,0.05]}]
每个框为各自原图的 [左,上,宽,高] 比例（0~1）；两侧独立框选同一组元素和周边留白。
只输出待查看的差异区域，不测量控件，不判断通过或缺陷。无候选时仍需目视复核。`;

function regions(path) {
  if (!path) return Array.from({ length: 128 }, (_, index) => {
    const row = Math.floor(index / 8), column = index % 8;
    const box = [column / 8, row / 16, 1 / 8, 1 / 16];
    return { id: `r${row + 1}c${column + 1}`, design: box, runtime: box };
  });
  if (statSync(path).size > 1024 * 1024) throw new Error('区域文件过大');
  const input = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(input) || !input.length || input.length > 512) throw new Error('需填写 1~512 个区域');
  const ids = new Set();
  return input.map(item => {
    const id = typeof item?.id === 'string' ? item.id.trim() : '';
    if (!id || ids.has(id)) throw new Error('区域 id 缺失或重复');
    ids.add(id);
    for (const box of [item.design, item.runtime]) {
      if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite)
        || box[0] < 0 || box[1] < 0 || box[2] <= 0 || box[3] <= 0
        || box[0] + box[2] > 1 || box[1] + box[3] > 1) throw new Error(`${id} 区域坐标无效`);
    }
    return { id, design: item.design, runtime: item.runtime };
  });
}

function loadImage(path) {
  const info = statSync(path);
  if (!info.isFile() || info.size > 128 * 1024 * 1024) throw new Error('请提供不超过 128 MB 的本机 PNG');
  const image = readPng(path);
  const sha256 = createHash('sha256').update(readFileSync(path)).digest('hex');
  if (statSync(path).mtimeMs !== info.mtimeMs) throw new Error('扫描时图片发生变化，请重试');
  return { ...image, sha256 };
}

function compare(design, runtime, region) {
  const columns = Math.min(96, Math.ceil(design.width * region.design[2]), Math.ceil(runtime.width * region.runtime[2]));
  const rows = Math.min(96, Math.ceil(design.height * region.design[3]), Math.ceil(runtime.height * region.runtime[3]));
  function sample(image, box, column, row, rgb) {
    const left = (box[0] + column / columns * box[2]) * image.width;
    const top = (box[1] + row / rows * box[3]) * image.height;
    rgb.fill(0);
    for (const offsetY of [0.25, 0.75]) for (const offsetX of [0.25, 0.75]) {
      const posX = Math.min(image.width - 1, Math.floor(left + offsetX * box[2] * image.width / columns));
      const posY = Math.min(image.height - 1, Math.floor(top + offsetY * box[3] * image.height / rows));
      const index = 4 * (posY * image.width + posX);
      const alpha = image.rgba[index + 3] / 255;
      for (let channel = 0; channel < 3; channel++) rgb[channel] += (255 + (image.rgba[index + channel] - 255) * alpha) / 4;
    }
  }
  const expected = [0, 0, 0], actual = [0, 0, 0];
  let subtle = 0, strong = 0, designOnWhite = 0, runtimeOnWhite = 0;
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    sample(design, region.design, column, row, expected);
    sample(runtime, region.runtime, column, row, actual);
    const contrast = Math.max(Math.abs(expected[0] - actual[0]), Math.abs(expected[1] - actual[1]), Math.abs(expected[2] - actual[2]));
    if (contrast < 4) continue;
    const designMin = Math.min(...expected), runtimeMin = Math.min(...actual);
    if (contrast >= 24) strong++;
    else subtle++;
    if (designMin < 250 && runtimeMin >= 253) designOnWhite++;
    if (runtimeMin < 250 && designMin >= 253) runtimeOnWhite++;
  }
  const total = columns * rows;
  const signals = [];
  if (strong / total >= 0.002) signals.push('局部色差');
  if (subtle / total >= 0.01) signals.push('低对比度细节差异');
  if (designOnWhite / total >= 0.004) signals.push('设计有色，运行近白');
  if (runtimeOnWhite / total >= 0.004) signals.push('运行有色，设计近白');
  return signals;
}

function scan(args) {
  const options = {};
  while (args.length) {
    const flag = args.shift(), value = args.shift();
    if (!['--design', '--runtime', '--regions'].includes(flag) || Object.hasOwn(options, flag)
      || !value || value.startsWith('--')) throw new Error('参数无效、重复或缺少值');
    options[flag] = value;
  }
  if (!options['--design'] || !options['--runtime']) throw new Error('请同时提供设计图和运行图');
  const areas = regions(options['--regions']);
  const design = loadImage(options['--design']), runtime = loadImage(options['--runtime']);
  const warnings = ['坐标仅用于定位。内容、状态、滚动位置、宽高比或渲染不同都可能产生差异；不能据此断定缺陷、间距或通过。无候选仍需目视复核。'];
  const aspect = (image, box) => image.width * box[2] / (image.height * box[3]);
  const candidates = [];
  for (const area of areas) {
    if (options['--regions'] && (area.design[2] * design.width < 1 || area.design[3] * design.height < 1
      || area.runtime[2] * runtime.width < 1 || area.runtime[3] * runtime.height < 1)) throw new Error(`${area.id} 取景范围过小，请扩大区域`);
    const ratio = aspect(design, area.design) / aspect(runtime, area.runtime);
    if (ratio > 1.05 || ratio < 1 / 1.05) {
      if (options['--regions']) warnings.push(`${area.id}：两侧区域宽高比相差较大，请核对取景。`);
      else if (area === areas[0]) warnings.push('原图宽高比相差较大，请按同一组件或模块另选区域比较。');
    }
    const signals = compare(design, runtime, area);
    if (signals.length) candidates.push({ ...area, signals });
  }
  if (!options['--regions'] && candidates.length > areas.length / 2) {
    warnings.push('超过半数区域有差异，整屏定位可能失效。请先核对状态、视口及整体偏移，再用 --regions 对齐分区复核。');
  }
  return { mode: options['--regions'] ? 'regions' : 'grid', designSha256: design.sha256,
    runtimeSha256: runtime.sha256, scanned: areas.length, candidates, warnings };
}

try {
  const args = process.argv.slice(2);
  if (args.length === 1 && ['-h', '--help'].includes(args[0])) console.log(help);
  else console.log(JSON.stringify(scan(args)));
} catch (error) { console.error(`图像对照失败：${error.message}`); process.exitCode = 1; }
