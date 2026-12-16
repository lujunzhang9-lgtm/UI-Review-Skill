import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkCoverage } from '../scripts/coverage-check.mjs';
import {
  initLedger, loadLedger, addState, addPoint, linkCapture, confirmState,
  confirmBuild, recordPoint, ledgerStatus, confirmInventory, planReview, finishReview
} from '../scripts/ledger.mjs';

// Synthetic white square and a tiny two-layer design. No device or account needed.
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC', 'base64');
const hash = createHash('sha256').update(image).digest('hex');
const note = 'First row simulated, other rows real';
const state = { state_id: 'S1' };
async function fixture(t, source = 'mixed', dataNote = note) {
  const root = await mkdtemp(join(tmpdir(), 'mixed-source-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = name => join(root, name);
  const json = (name, data) => writeFile(file(name), JSON.stringify(data));
  const path = file('ledger.json');
  const app = 'org.example.demo';
  await initLedger(path);
  await addState(path, { id: 'S1', feature: 'List', page: 'Cards', name: 'Default', package: app, data_source: source });
  await writeFile(file('screen.png'), image);
  await writeFile(file('build.txt'), 'test fixture build');
  const bounds = { x: 0, y: 0, width: 1, height: 1 };
  await json('tree.json', { id: '1:1', type: 'FRAME', ...bounds, coordinateSpace: 'parent',
    children: [{ id: '1:2', type: 'RECTANGLE', ...bounds }] });
  await json('manifest.json', {
    schemaVersion: 1, package: app, source: 'android-adb', page: 'Cards', state: 'Default',
    coverage: 'not_checked', dataSource: source, ...(source === 'mixed' && { dataNote }),
    consistency: 'same_window_state_unverified', result: 'captured_state_unverified',
    steps: {
      lockState: { value: 'unlocked' }, foregroundBefore: { component: app + '/.Main' },
      packageVersion: { versionName: 'demo' }, screenshot: { status: 'ok', file: 'screen.png', sha256: hash }
    }
  });
  const { run_id } = await linkCapture(path, { ...state, manifest: file('manifest.json') });
  await confirmState(path, { ...state, reason: 'Test fixture shows default list' });
  await confirmBuild(path, { ...state, build_id: 'demo', target_build_id: 'demo', evidence: file('build.txt'), reason: 'Fixture build' });
  const record = (origin, scope = 'visual') => ({
    result: 'pass', validation_scope: scope, reason: 'Synthetic test',
    design: { evidence: 'tree.json', node: '1:1', value: 'visible', unit: 'none' },
    runtime: { ...state, run_id, evidence: 'screen.png', source: 'rendered_verified', value: 'visible', unit: 'none',
      ...(origin !== undefined && { data_source: origin }) }
  });
  const add = (id, type = 'appearance') => addPoint(path, { ...state, id, type, element: 'Card' });
  const save = (id, record) => recordPoint(path, { ...state, id, record });
  return { path, json, add, record, save };
}

test('mixed visual evidence supports per-point sources through final review', async t => {
  const { path, json, add, record, save } = await fixture(t);
  await json('brief.json', { scope: 'Synthetic list' });
  await confirmInventory(path, { reviewer: 'Demo', scope: 'List', reason: 'Only one state',
    design_key: 'Example', design_evidence: 'tree.json', requirements_status: 'provided', requirements_evidence: 'brief.json' });
  const alignment = { left: 'One card starts at the left', right: 'No right inset',
    centerY: 'Single rectangle centered', margins: 'Uniform outer frame' };
  await json('first.json', { top: 'Top', body: 'Body', bottom: 'Bottom', findings: [], alignment,
    reviewer: 'screen', blind: true, focus: {
      edges: { reviewer: 'edges', blind: true, observation: 'The card fills the frame', findings: [] },
      details: { reviewer: 'details', blind: true, observation: 'Solid fill without an overlay', findings: [] }
    } });
  await json('reverse.json', { top: 'Header', body: 'Content', bottom: 'Footer', findings: [],
    alignment: { left: 'Back to the frame origin', right: 'Ends at the pixel boundary',
      centerY: 'No adjacent elements to compare', margins: 'No padding around the square' },
    reviewer: 'reverse', blind: true });
  await json('diff.json', { mode: 'grid', scanned: 128, candidates: [], designSha256: hash, runtimeSha256: hash });
  const map = await planReview(path, { ...state, design: 'screen.png', tree: 'tree.json', first: 'first.json', diff: 'diff.json', node: '1:1' });
  Object.assign(map.inventory, { expected: ['card'], observed: ['card'] });
  map.scenarios.scope.basis = 'A static rectangle has no interactive controls';
  for (const [i, check] of map.checks.entries()) {
    check.point = 'P' + i;
    if ('presence' in check) check.presence = 'matched';
    await add(check.point, check.type);
    const point = record(['real', 'simulated', 'mixed'][i % 3]);
    point.design.node = check.node;
    point.runtime.data_note = 'Demo row ' + i;
    if (check.type === 'size') {
      Object.assign(point.design, { value: 1, unit: 'px' });
      Object.assign(point.runtime, { value: 1, unit: 'dp', source: 'runtime_layout' });
    }
    if (check.type === 'color') {
      Object.assign(point.design, { value: '#EEEEEE', unit: 'hex' });
      Object.assign(point.runtime, { value: '#FFFFFF', unit: 'hex' });
      Object.assign(point, { result: 'issue', issue_id: 'D01', reason: 'Different fill' });
    }
    await save(check.point, point);
  }
  await json('map.json', map);
  await finishReview(path, { ...state, reverse: 'reverse.json', map: 'map.json' });
  const status = await ledgerStatus(path);
  assert.equal(status.complete, true, JSON.stringify(status.problems));
  assert.equal(status.counts.completed, 5);
  const data = await loadLedger(path);
  assert.equal(data.states[0].capture.data_note, note);
  assert.equal(data.states[0].captures[0].data_note, note);
});

test('mixed manifest requires a nonempty short note', async t => {
  for (const bad of [null, '  ', 'a\nb', 'a'.repeat(301)]) {
    await assert.rejects(fixture(t, 'mixed', bad), /混合数据说明/);
  }
});

test('unknown origin, malformed point notes and mixed service conclusions are rejected atomically', async t => {
  const { path, add, record, save } = await fixture(t);
  await add('P1');
  const before = await readFile(path, 'utf8');
  for (const result of ['pass', 'issue']) {
    for (const origin of [undefined, 'unknown', 'invalid']) {
      await assert.rejects(save('P1', { ...record(origin), result, issue_id: 'D1' }), /runtime.data_source/);
    }
    for (const origin of ['real', 'simulated', 'mixed']) {
      await assert.rejects(save('P1', { ...record(origin, 'service'), result, issue_id: 'D1' }), /真实服务/);
    }
  }
  const bad = record('mixed');
  bad.runtime.data_note = 'multiline\ntext';
  await assert.rejects(save('P1', bad), /测点数据说明/);
  assert.equal(await readFile(path, 'utf8'), before);
  await save('P1', { result: 'blocked', reason: 'Need independent data' });
  assert.equal((await checkCoverage(await loadLedger(path), path)).complete, false);
});

test('source and note cannot be relabelled in the active capture or its history', async t => {
  const { path, add, record, save, json } = await fixture(t);
  await add('P1');
  const original = await loadLedger(path);
  for (const key of ['data_note', 'data_source']) {
    const doc = structuredClone(original);
    doc.states[0].capture[key] = key === 'data_note' ? 'Rewritten' : 'real';
    await json('ledger.json', doc);
    await assert.rejects(save('P1', record('real', 'service')), /混合数据说明|采集数据来源/);
    assert.ok((await ledgerStatus(path)).problems.some(p => /最近一次关联/.test(p.message)));
    doc.states[0].captures[0][key] = doc.states[0].capture[key];
    await json('ledger.json', doc);
    assert.ok((await ledgerStatus(path)).problems.some(p => /采集证据失效/.test(p.message)));
  }
});

test('legacy real and simulated captures keep their existing rules, unknown remains unverified', async t => {
  for (const source of ['real', 'simulated', 'unknown']) {
    const { path, add, record, save } = await fixture(t, source);
    await add('P1');
    if (source === 'unknown') {
      await assert.rejects(save('P1', record()), /未知来源/);
      continue;
    }
    await save('P1', record());
    if (source === 'real') await save('P1', record(undefined, 'service'));
    else await assert.rejects(save('P1', record(undefined, 'service')), /真实服务/);
    assert.equal((await checkCoverage(await loadLedger(path), path)).complete, true);
  }
});
