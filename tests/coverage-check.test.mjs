import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkCoverage } from '../scripts/coverage-check.mjs';

const cli = fileURLToPath(new URL('../scripts/coverage-cli.mjs', import.meta.url));
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'ui-coverage-'));
  for (const name of ['layout.xml', 'icon.xml', 'build.txt']) writeFileSync(join(dir, name), 'test evidence');
  writeFileSync(join(dir, 'design.json'), JSON.stringify({ id: '1:2', type: 'FRAME' }));
  writeFileSync(join(dir, 'screen.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVR4nGP4DwYMEAoAU7oL9ZisIGcAAAAASUVORK5CYII=', 'base64'));
  const point = {
    id: 'P1', element: '返回图标和标题', type: 'icon_spacing', result: 'pass', validation_scope: 'visual', reason: '设计与运行边界一致',
    design: { node: '1:2', evidence: 'design.json', value: 8, unit: 'px', boundary: {
      from: { element: '返回图标', kind: 'icon_resource_frame' }, to: { element: '标题', kind: 'text_layout_frame' } } },
    runtime: { run_id: 'run-1', state_id: 's1', evidence: 'layout.xml', resource_evidence: 'icon.xml', source: 'runtime_layout', value: 8, unit: 'dp', boundary: {
      from: { element: '返回图标', kind: 'icon_resource_frame' }, to: { element: '标题', kind: 'text_layout_frame' } } }
  };
  const doc = { states: [{ id: 's1', feature: '功能', page: '页面', name: '正常', capture: {
    device: 'Test phone', package: 'com.example', version: '1', build_id: 'b1', target_build_id: 'b1', build_evidence: 'build.txt', build_match: 'verified', run_id: 'run-1', state_id: 's1', data_source: 'real', screenshot: 'screen.png' }, points: [point] }] };
  return { dir, path: join(dir, 'manifest.json'), doc, point };
}

test('空清单不能视为完成', async () => {
  const result = await checkCoverage({ states: [] }, join(tmpdir(), 'manifest.json'));
  assert.equal(result.complete, false);
  assert.match(result.problems[0].message, /没有登记/);
});

test('未检查不能视为完成，且始终提醒清单可能不完整', async () => {
  const f = fixture();
  try { f.point.result = 'unreviewed'; const result = await checkCoverage(f.doc, f.path); assert.equal(result.complete, false); assert.match(result.inventoryWarning, /不能证明状态清单完整/); }
  finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test('缺少截图、证据、版本或状态不一致阻止通过', async () => {
  const f = fixture();
  try {
    f.doc.states[0].capture.screenshot = 'missing.png';
    f.doc.states[0].capture.build_match = 'unknown';
    f.point.runtime.state_id = 'different';
    f.point.runtime.evidence = 'missing.xml';
    const result = await checkCoverage(f.doc, f.path);
    assert.equal(result.complete, false);
    for (const phrase of ['截图不存在', '对应关系未核实', '状态或版本不匹配', '运行测点证据不存在']) assert.ok(result.problems.some(p => p.message.includes(phrase)), phrase);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test('图标边界不一致或以可见图形和同宽估值代替资源框会被拒绝', async () => {
  const f = fixture();
  try {
    f.point.runtime.boundary.from.kind = 'visible_icon';
    f.point.runtime.source = 'screenshot_scaled';
    const result = await checkCoverage(f.doc, f.path);
    assert.equal(result.complete, false);
    assert.ok(result.problems.some(p => p.message.includes('边界语义不一致')));
    assert.ok(result.problems.some(p => p.message.includes('截图同宽估值')));
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test('模拟页面不证明真实服务结果', async () => {
  const f = fixture();
  try { f.doc.states[0].capture.data_source = 'simulated'; f.point.validation_scope = 'service'; assert.ok((await checkCoverage(f.doc, f.path)).problems.some(p => p.message.includes('模拟或混合页面只能核对视觉表现'))); }
  finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test('假 PNG、仅 URL 的设计证据、缺少本地版本关系证据都不能通过', async () => {
  const f = fixture();
  try {
    writeFileSync(join(f.dir, 'screen.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
    f.point.design.evidence = 'https://example.invalid/design';
    f.doc.states[0].capture.build_evidence = 'https://example.invalid/build';
    const result = await checkCoverage(f.doc, f.path);
    assert.equal(result.complete, false);
    for (const phrase of ['无法解码', '本地设计记录', '本地运行包版本']) assert.ok(result.problems.some(p => p.message.includes(phrase)), phrase);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test('交互测点需要证据，但不强制虚构数值和单位', async () => {
  const f = fixture();
  try {
    f.point.type = 'interaction';
    f.point.runtime.source = 'interaction_observation';
    delete f.point.design.value; delete f.point.design.unit;
    delete f.point.runtime.value; delete f.point.runtime.unit;
    assert.equal((await checkCoverage(f.doc, f.path)).complete, true);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test('完整证据的已登记测点可以通过，但不声称清单覆盖完整', async () => {
  const f = fixture();
  try { const result = await checkCoverage(f.doc, f.path); assert.equal(result.complete, true); assert.equal(result.counts.completed, 1); assert.match(result.inventoryWarning, /不能证明/); }
  finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test('CLI 初始化不会覆盖文件，检查有缺口退出码为 2', async () => {
  const f = fixture();
  try {
    let r = spawnSync(process.execPath, [cli, 'init', f.path], { encoding: 'utf8' });
    assert.equal(r.status, 0);
    const before = readFileSync(f.path, 'utf8');
    r = spawnSync(process.execPath, [cli, 'init', f.path], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.equal(readFileSync(f.path, 'utf8'), before);
    r = spawnSync(process.execPath, [cli, 'check', f.path, '--json'], { encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.equal(JSON.parse(r.stdout).complete, false);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});
