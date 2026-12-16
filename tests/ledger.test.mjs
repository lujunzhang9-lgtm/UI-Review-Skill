import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initLedger, loadLedger, addState, addPoint, linkCapture, attachEvidence, confirmState, confirmBuild, confirmInventory, recordPoint, ledgerStatus } from '../scripts/ledger.mjs';

const cli = fileURLToPath(new URL('../scripts/ledger-cli.mjs', import.meta.url));
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADklEQVR4nGP4DwYMEAoAU7oL9ZisIGcAAAAASUVORK5CYII=', 'base64');
const hash = x => createHash('sha256').update(x).digest('hex');
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'ui-ledger-test-'));
  const ledger = join(dir, 'ledger.json'), capdir = join(dir, 'capture'), manifest = join(capdir, 'manifest.json');
  await mkdir(capdir); await writeFile(join(capdir, 'screen.png'), png);
  const m = { schemaVersion: 1, source: 'android-adb', page: '下载', state: '已下载', package: 'com.example', dataSource: 'simulated', coverage: 'not_checked', result: 'captured_state_unverified', consistency: 'same_window_state_unverified', steps: { screenshot: { status: 'ok', file: 'screen.png', sha256: hash(png) }, foregroundBefore: { component: 'com.example/.MainActivity' }, lockState: { value: 'unlocked' }, model: { value: 'test model' }, packageVersion: { versionName: '1' } } };
  await writeFile(manifest, JSON.stringify(m));
  await initLedger(ledger);
  await addState(ledger, { id: 'S1', feature: '漫画', page: '下载', name: '已下载', package: 'com.example', data_source: 'simulated' });
  await addPoint(ledger, { state_id: 'S1', id: 'P1', element: '选框到标题', type: 'icon_spacing' });
  return { dir, ledger, capdir, manifest, m };
}
async function cleanup(f) { await rm(f.dir, { recursive: true, force: true }); }

test('增量添加状态与测点，初始化和重复编号不会覆盖已有内容', async () => {
  const f = await setup(); try {
    const before = await readFile(f.ledger, 'utf8');
    await assert.rejects(initLedger(f.ledger), { code: 'EEXIST' });
    await assert.rejects(addState(f.ledger, { id: 'S1', feature: '漫画', page: '下载', name: '已下载', package: 'com.example', data_source: 'simulated' }), /已存在/);
    await assert.rejects(addPoint(f.ledger, { state_id: 'S1', id: 'P1', element: 'x', type: 'size' }), /已存在/);
    assert.equal(await readFile(f.ledger, 'utf8'), before);
    await addPoint(f.ledger, { state_id: 'S1', id: 'P2', element: '按钮高度', type: 'size' });
    const doc = await loadLedger(f.ledger); assert.equal(doc.states[0].points.length, 2); assert.equal(doc.states[0].points[0].id, 'P1');
    assert.equal((await ledgerStatus(f.ledger)).complete, false);
  } finally { await cleanup(f); }
});

test('人工范围核对可持续记录和保留历史，来源证据改变后不再视为齐全', async () => {
  const f = await setup(); try {
    await writeFile(join(f.dir, 'design.json'), JSON.stringify({ node: '1:2' }));
    await writeFile(join(f.dir, 'requirements.txt'), 'TEST ONLY: requirement evidence');
    const input = { reviewer:'TEST ONLY reviewer', scope:'TEST ONLY 漫画范围', reason:'TEST ONLY 人工核对设计与需求', design_key:'TestOnly', design_evidence:'design.json', requirements_status:'provided', requirements_evidence:'requirements.txt' };
    const recorded = await confirmInventory(f.ledger, input);
    assert.equal(recorded.mode, 'manual_assertion'); assert.match(recorded.warning, /未自动核对/);
    await confirmInventory(f.ledger, { ...input, reason:'TEST ONLY 二次人工核对' });
    const doc = await loadLedger(f.ledger); assert.equal(doc.inventory_review.history.length, 1);
    assert.equal(doc.inventory_review.history[0].reason, 'TEST ONLY 人工核对设计与需求');
    assert.equal(doc.states[0].points[0].result, 'unreviewed');
    await writeFile(join(f.dir, 'requirements.txt'), 'TEST ONLY changed');
    assert.ok((await ledgerStatus(f.ledger)).problems.some(p => /需求来源证据已改变/.test(p.message)));
  } finally { await cleanup(f); }
});

test('人工范围核对必须保留两侧有效哈希，缺失或内容变化均为缺口', async () => {
  const f = await setup(); try {
    await writeFile(join(f.dir,'design.json'),JSON.stringify({node:'1:2'}));
    await writeFile(join(f.dir,'requirement.txt'),'TEST ONLY requirement');
    await confirmInventory(f.ledger,{reviewer:'TEST ONLY',scope:'TEST ONLY',reason:'TEST ONLY manual review',design_key:'TestOnly',design_evidence:'design.json',requirements_status:'provided',requirements_evidence:'requirement.txt'});
    const original=JSON.parse(await readFile(f.ledger,'utf8'));
    for(const [side, phrase] of [['design','设计来源证据哈希'],['requirements','需求来源证据哈希']]) {
      const modified=structuredClone(original);delete modified.inventory_review[side].evidence_sha256;
      await writeFile(f.ledger,JSON.stringify(modified));
      const result=await ledgerStatus(f.ledger);assert.equal(result.complete,false);assert.ok(result.problems.some(p=>p.message.includes(phrase)));
    }
    await writeFile(f.ledger,JSON.stringify(original));
    await writeFile(join(f.dir,'design.json'),JSON.stringify({node:'changed'}));
    assert.ok((await ledgerStatus(f.ledger)).problems.some(p=>/设计来源证据已改变/.test(p.message)));
    await writeFile(join(f.dir,'design.json'),JSON.stringify({node:'1:2'}));
    await writeFile(join(f.dir,'requirement.txt'),'TEST ONLY changed');
    assert.ok((await ledgerStatus(f.ledger)).problems.some(p=>/需求来源证据已改变/.test(p.message)));
  } finally { await cleanup(f); }
});

test('需求缺失须由用户明确确认；不可访问可记录但不能当成齐全', async () => {
  const f = await setup(); try {
    await writeFile(join(f.dir, 'design.json'), JSON.stringify({ node:'1:2' }));
    await writeFile(join(f.dir, 'user-confirmation.txt'), 'TEST ONLY explicit user instruction');
    const input = { reviewer:'TEST ONLY', scope:'TEST ONLY scope', reason:'TEST ONLY 人工核对', design_key:'TestOnly', design_evidence:'design.json', requirements_status:'not_provided', requirements_evidence:'user-confirmation.txt', requirements_reason:'TEST ONLY 用户说明无文档' };
    const before = await readFile(f.ledger, 'utf8');
    await assert.rejects(confirmInventory(f.ledger,input), /明确确认/); assert.equal(await readFile(f.ledger, 'utf8'), before);
    await confirmInventory(f.ledger,{...input,explicit_user_confirmation:true});
    assert.equal((await loadLedger(f.ledger)).inventory_review.requirements.explicit_user_confirmation,true);
    const recorded = await confirmInventory(f.ledger,{...input, requirements_status:'unavailable', requirements_reason:'TEST ONLY 当前无权限'});
    assert.match(recorded.warning,/仍有缺口/);
    const status = await ledgerStatus(f.ledger); assert.equal(status.complete,false); assert.ok(status.problems.some(p=>/不可访问/.test(p.message)));
  } finally { await cleanup(f); }
});

test('人工来源证据仅允许清单所在 evidence 目录内的普通文件', async () => {
  const f = await setup(); try {
    await writeFile(join(f.dir, 'design.json'), JSON.stringify({ node:'1:2' }));
    await writeFile(join(f.dir, 'requirement.txt'), 'TEST ONLY');
    await symlink(f.dir, join(f.dir, 'escape'), 'dir');
    const input = { reviewer:'TEST ONLY',scope:'TEST ONLY scope',reason:'TEST ONLY manual',design_key:'TestOnly',design_evidence:'design.json',requirements_status:'provided',requirements_evidence:'requirement.txt' };
    const before = await readFile(f.ledger,'utf8');
    await assert.rejects(confirmInventory(f.ledger,{...input,design_evidence:'../outside'}), /证据必须/);
    await assert.rejects(confirmInventory(f.ledger,{...input,design_evidence:'escape/requirement.txt'}), /符号链接/);
    await assert.rejects(confirmInventory(f.ledger,{...input,requirements_evidence:join(f.dir, 'requirement.txt')}), /证据必须/);
    assert.equal(await readFile(f.ledger,'utf8'),before);
  } finally { await cleanup(f); }
});

test('关联同页面同状态同包同来源的采集记录，仍未确认和未检查', async () => {
  const f = await setup(); try {
    await linkCapture(f.ledger, { state_id: 'S1', manifest: f.manifest });
    const s = (await loadLedger(f.ledger)).states[0];
    assert.equal(s.capture.package, 'com.example'); assert.equal(s.capture.build_match, 'unknown');
    assert.equal(s.capture.state_verified, false); assert.equal(s.capture.data_source, 'simulated');
    assert.equal(s.points[0].result, 'unreviewed'); assert.equal(s.captures.length, 1); assert.equal(s.capture.screenshot, 'capture/screen.png');
    assert.equal((await ledgerStatus(f.ledger)).complete, false);
    await assert.rejects(linkCapture(f.ledger, { state_id: 'S1', manifest: f.manifest }), /已关联/);
  } finally { await cleanup(f); }
});

test('同一状态可持续追加不同采集记录，保留旧截图和原始记录', async () => {
  const f = await setup(); try {
    await linkCapture(f.ledger, { state_id: 'S1', manifest: f.manifest });
    const next = join(f.dir, 'capture2'); await mkdir(next); await writeFile(join(next, 'screen.png'), png);
    const manifest2 = join(next, 'manifest.json'); await writeFile(manifest2, JSON.stringify({ ...f.m, startedAt: 'next capture' }));
    await linkCapture(f.ledger, { state_id: 'S1', manifest: manifest2 });
    const s = (await loadLedger(f.ledger)).states[0];
    assert.equal(s.captures.length, 2); assert.equal(s.captures[0].screenshot, 'capture/screen.png'); assert.equal(s.capture.screenshot, 'capture2/screen.png');
    assert.equal(s.points[0].result, 'unreviewed'); assert.equal((await ledgerStatus(f.ledger)).complete, false);
  } finally { await cleanup(f); }
});

test('附加录屏可登记且不会替代截图，通过哈希检查后续文件修改', async () => {
  const f = await setup(); try {
    const video = join(f.dir, 'video.mp4'); await writeFile(video, 'test-video');
    await attachEvidence(f.ledger, { state_id: 'S1', kind: 'video', file: video, data_source: 'simulated', note: '切换录屏' });
    const s = (await loadLedger(f.ledger)).states[0]; assert.equal(s.additional_evidence[0].file, 'video.mp4'); assert.equal(s.points[0].result, 'unreviewed');
    await assert.rejects(attachEvidence(f.ledger, { state_id: 'S1', kind: 'video', file: video, data_source: 'real', note: '不同来源' }), /来源/);
    await writeFile(video, 'altered-video'); assert.ok((await ledgerStatus(f.ledger)).problems.some(x => /附加证据失效/.test(x.message)));
  } finally { await cleanup(f); }
});

test('版本关系必须明确人工确认且有本地证据，不同标识拒绝；篡改版本依据会报警', async () => {
  const f = await setup(); try {
    await linkCapture(f.ledger, { state_id: 'S1', manifest: f.manifest });
    const evidence = join(f.dir, 'build.txt'); await writeFile(evidence, 'test build record');
    const input = { state_id: 'S1', build_id: 'b1', target_build_id: 'b2', evidence, reason: '核对打包记录' };
    await assert.rejects(confirmBuild(f.ledger, input), /不一致/);
    await confirmBuild(f.ledger, { ...input, target_build_id: 'b1' });
    const s = (await loadLedger(f.ledger)).states[0]; assert.equal(s.capture.build_match, 'verified'); assert.equal(s.capture.build_evidence, 'build.txt'); assert.equal(s.capture.build_confirmation.mode, 'manual_assertion');
    await writeFile(evidence, 'changed'); assert.ok((await ledgerStatus(f.ledger)).problems.some(x => /版本依据/.test(x.message)));
  } finally { await cleanup(f); }
});

test('不同状态、包名、数据来源或窗口发生变化时拒绝关联且保留原清单', async () => {
  const f = await setup(); try {
    const original = await readFile(f.ledger, 'utf8');
    for (const [field, value, message] of [['page', '详情', /页面或状态/], ['state', '加载中', /页面或状态/], ['package', 'com.other', /App 与/], ['dataSource', 'real', /数据来源/], ['consistency', 'window_changed', /窗口发生变化/]]) {
      await writeFile(f.manifest, JSON.stringify({ ...f.m, [field]: value }));
      await assert.rejects(linkCapture(f.ledger, { state_id: 'S1', manifest: f.manifest }), message);
      assert.equal(await readFile(f.ledger, 'utf8'), original);
    }
  } finally { await cleanup(f); }
});

test('截图被篡改、路径逃逸或符号链接不能被关联；关联后篡改可检测', async () => {
  const f = await setup(); try {
    const capture = { state_id: 'S1', manifest: f.manifest };
    await writeFile(join(f.capdir, 'screen.png'), 'altered');
    await assert.rejects(linkCapture(f.ledger, capture), /哈希不匹配/);
    await writeFile(join(f.capdir, 'screen.png'), png);
    await writeFile(f.manifest, JSON.stringify({ ...f.m, steps: { ...f.m.steps, screenshot: { ...f.m.steps.screenshot, file: '../screen.png' } } }));
    await assert.rejects(linkCapture(f.ledger, capture), /采集文件/);
    await writeFile(f.manifest, JSON.stringify(f.m));
    await linkCapture(f.ledger, capture);
    await writeFile(join(f.capdir, 'screen.png'), 'altered');
    const status = await ledgerStatus(f.ledger); assert.equal(status.complete, false); assert.ok(status.problems.some(x => /证据失效/.test(x.message)));
    await assert.rejects(confirmState(f.ledger, { state_id: 'S1', reason: '核对画面' }), /哈希不匹配/);
  } finally { await cleanup(f); }
});

test('采集不会改测点结论；即使确认状态，没有版本和两侧测量证据仍不能通过', async () => {
  const f = await setup(); try {
    await linkCapture(f.ledger, { state_id: 'S1', manifest: f.manifest });
    const record = { result: 'pass', reason: '尝试通过' };
    await assert.rejects(recordPoint(f.ledger, { state_id: 'S1', id: 'P1', record }), /尚未人工确认/);
    await confirmState(f.ledger, { state_id: 'S1', reason: '截图中已看到已下载页面' });
    await assert.rejects(recordPoint(f.ledger, { state_id: 'S1', id: 'P1', record }), /不能记录已完成/);
    const state = (await loadLedger(f.ledger)).states[0]; assert.equal(state.points[0].result, 'unreviewed'); assert.equal(state.capture.state_verified, true);
    await recordPoint(f.ledger, { state_id: 'S1', id: 'P1', record: { result: 'blocked', reason: '未取得真实图标框' } });
    const blocked = (await loadLedger(f.ledger)).states[0].points[0]; assert.equal(blocked.result, 'blocked'); assert.equal(blocked.history[0].result, 'unreviewed');
    assert.equal((await ledgerStatus(f.ledger)).complete, false);
  } finally { await cleanup(f); }
});

test('人工确认状态和版本，补齐对应设计与运行测点证据后才可记录结论', async () => {
  const f = await setup(); try {
    await linkCapture(f.ledger, { state_id: 'S1', manifest: f.manifest });
    await confirmState(f.ledger, { state_id: 'S1', reason: '核对截图中的下载页' });
    await writeFile(join(f.dir, 'build.txt'), '人工核对的打包记录');
    await confirmBuild(f.ledger, { state_id: 'S1', build_id: 'b1', target_build_id: 'b1', evidence: join(f.dir, 'build.txt'), reason: '核对构建标识' });
    await writeFile(join(f.dir, 'design.json'), JSON.stringify({ id: '1:2' }));
    await writeFile(join(f.dir, 'user-confirmation.txt'), 'TEST ONLY explicit user instruction');
    await confirmInventory(f.ledger, { reviewer:'TEST ONLY', scope:'TEST ONLY scope', reason:'TEST ONLY manual design review', design_key:'TestOnly', design_evidence:'design.json', requirements_status:'not_provided', requirements_evidence:'user-confirmation.txt', requirements_reason:'TEST ONLY user said no requirements document', explicit_user_confirmation:true });
    await writeFile(join(f.dir, 'layout.xml'), '测试运行布局证据'); await writeFile(join(f.dir, 'icon.xml'), '测试图标资源框证据');
    const state = (await loadLedger(f.ledger)).states[0];
    const boundary = { from: { element: '图标', kind: 'icon_resource_frame' }, to: { element: '标题', kind: 'text_layout_frame' } };
    await recordPoint(f.ledger, { state_id: 'S1', id: 'P1', record: { result: 'pass', reason: '边界和单位已核对', validation_scope: 'visual', design: { node: '1:2', evidence: 'design.json', value: 8, unit: 'px', boundary }, runtime: { run_id: state.capture.run_id, state_id: 'S1', evidence: 'layout.xml', resource_evidence: 'icon.xml', source: 'runtime_layout', value: 8, unit: 'dp', boundary } } });
    const checked = await ledgerStatus(f.ledger);
    assert.equal(checked.counts.completed, 1);
    assert.equal(checked.complete, false);
    assert.equal(checked.problems.length, 1);
    assert.match(checked.problems[0].message, /五轮/);
    assert.match(checked.inventoryWarning, /不能证明状态清单完整/);
    await assert.rejects(linkCapture(f.ledger, { state_id: 'S1', manifest: f.manifest }), /已有检查结论/);
    await writeFile(join(f.dir, 'capture', 'screen.png'), 'changed'); assert.equal((await ledgerStatus(f.ledger)).complete, false);
  } finally { await cleanup(f); }
});

test('损坏的清单、符号链接和已有锁不会被覆盖或自动清理', async () => {
  const f = await setup(); try {
    const before = '{坏数据'; await writeFile(f.ledger, before);
    await assert.rejects(addPoint(f.ledger, { state_id: 'S1', id: 'P3', element: 'a', type: 'size' }));
    assert.equal(await readFile(f.ledger, 'utf8'), before);
    const link = join(f.dir, 'link.json'); await symlink(f.ledger, link);
    await assert.rejects(loadLedger(link), /普通文件/);
    await writeFile(`${f.ledger}.lock`, 'existing');
    await assert.rejects(addPoint(f.ledger, { state_id: 'S1', id: 'P3', element: 'a', type: 'size' }), /锁文件/);
    assert.equal(await readFile(`${f.ledger}.lock`, 'utf8'), 'existing');
  } finally { await cleanup(f); }
});

test('CLI 清单状态显示缺口并以状态码 2 返回', async () => {
  const f = await setup(); try {
    const r = spawnSync(process.execPath, [cli, 'status', f.ledger, '--json'], { encoding: 'utf8' });
    assert.equal(r.status, 2); assert.equal(JSON.parse(r.stdout).complete, false);
    const bad = spawnSync(process.execPath, [cli, 'add-point', f.ledger, '--state-id', 'S1', '--id', 'P2', '--element', '按钮', '--type', 'size', '--evil', 'x'], { encoding: 'utf8' });
    assert.equal(bad.status, 1); assert.equal((await loadLedger(f.ledger)).states[0].points.length, 1);
  } finally { await cleanup(f); }
});

test('CLI 人工范围确认必须由调用者显式提供依据和用户确认', async () => {
  const f = await setup(); try {
    await writeFile(join(f.dir,'design.json'),JSON.stringify({id:'1:2'}));
    await writeFile(join(f.dir,'user.txt'),'TEST ONLY user explicitly confirmed');
    const args = [cli,'confirm-inventory',f.ledger,'--reviewer','TEST ONLY','--scope','TEST ONLY scope','--reason','TEST ONLY checked manually','--design-key','TestOnly','--design-evidence','design.json','--requirements-status','not_provided','--requirements-evidence','user.txt','--requirements-reason','TEST ONLY user said no document'];
    let r=spawnSync(process.execPath,args,{encoding:'utf8'});assert.equal(r.status,1);assert.equal((await loadLedger(f.ledger)).inventory_review,undefined);
    r=spawnSync(process.execPath,[...args,'--user-confirmed','true'],{encoding:'utf8'});assert.equal(r.status,0);assert.match(r.stdout,/未自动核对/);
    assert.equal((await loadLedger(f.ledger)).inventory_review.mode,'manual_assertion');
  } finally { await cleanup(f); }
});
