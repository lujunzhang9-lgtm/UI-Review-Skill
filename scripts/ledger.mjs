import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, lstat, realpath, rename, unlink } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { readPng, checkCoverage } from './coverage-check.mjs';
import { scenarioTemplate, scenarioGaps, sceneLayers } from './scenarios.mjs';
import { parseAndroid } from './android-observations.mjs';
import { suggestPairs, locateContent } from './content-review.mjs';
import { reviewTemplate, reviewGaps, classificationSummary } from './review.mjs';

const digest = b => createHash('sha256').update(b).digest('hex');
const text = (value, label) => {
  if (typeof value !== 'string' || !value.trim() || value.length > 300 || /[\x00-\x1f]/.test(value)) throw new Error(`${label} 不能为空或包含控制字符`);
  return value.trim();
};
const narrative = (value, label) => {
  if (typeof value !== 'string' || !value.trim() || value.length > 1000 || /[\x00-\x1f]/.test(value)) throw new Error(`${label} 不能为空或包含控制字符`);
  return value.trim();
};
const id = (v, label) => { v = text(v, label); if (!/^[\w.-]{1,100}$/.test(v)) throw new Error(`${label} 只能包含字母、数字、下划线、点和短横线`); return v; };
const dataSources = ['real', 'simulated', 'mixed', 'unknown'];
const pointTypes = ['alignment', 'spacing', 'icon_spacing', 'size', 'color', 'typography', 'appearance', 'interaction', 'copy', 'other'];
const format = () => ({ schema_version: 1, description: '逐项登记页面状态和测点；采集不等于验收。', states: [] });

async function regularFile(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('只接受普通文件，不能使用符号链接');
  return readFile(path);
}
async function inventoryEvidence(root, value) {
  value = text(value, '来源证据路径');
  const absolute = resolve(root, value), name = relative(root, absolute);
  if (!name || name === '..' || name.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || name.startsWith('/')) throw new Error('来源证据必须放在清单所在的 evidence 目录内');
  let current = root;
  for (const part of name.split(/[\\/]/)) {
    if (!part || part === '.' || part === '..') throw new Error('来源证据路径无效');
    current = join(current, part);
    if ((await lstat(current)).isSymbolicLink()) throw new Error('来源证据不可使用符号链接');
  }
  const info = await lstat(current);
  if (!info.isFile() || info.size < 1 || info.size > 32 * 1024 * 1024) throw new Error('来源证据必须是非空普通文件且不超过 32 MiB');
  return { evidence: name.split('\\').join('/'), evidence_sha256: digest(await regularFile(current)) };
}
function validate(doc) {
  if (!doc || doc.schema_version !== 1 || !Array.isArray(doc.states)) throw new Error('清单格式无效；原文件未修改');
  const ids = new Set();
  for (const state of doc.states) {
    if (!state || typeof state.id !== 'string' || !Array.isArray(state.points) || ids.has(state.id)) throw new Error('清单状态格式或编号无效；原文件未修改');
    ids.add(state.id);
    const points = new Set();
    for (const point of state.points) {
      if (!point || typeof point.id !== 'string' || points.has(point.id)) throw new Error('清单测点格式或编号无效；原文件未修改');
      points.add(point.id);
    }
  }
  return doc;
}
export async function initLedger(path) {
  const file = await open(resolve(path), 'wx', 0o600);
  try { await file.writeFile(`${JSON.stringify(format(), null, 2)}\n`); await file.sync(); } finally { await file.close(); }
}
export async function loadLedger(path) {
  return validate(JSON.parse((await regularFile(resolve(path))).toString('utf8')));
}
async function update(path, mutate) {
  path = resolve(path);
  path = join(await realpath(dirname(path)), basename(path));
  const lockPath = `${path}.lock`;
  const lock = await open(lockPath, 'wx', 0o600).catch(e => { if (e.code === 'EEXIST') throw new Error('清单正在修改或锁文件存在，请先检查锁文件'); throw e; });
  let temporary;
  try {
    const original = await regularFile(path);
    const doc = validate(JSON.parse(original.toString('utf8')));
    const result = await mutate(doc, dirname(path));
    validate(doc);
    temporary = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);
    const f = await open(temporary, 'wx', 0o600);
    try { await f.writeFile(`${JSON.stringify(doc, null, 2)}\n`); await f.sync(); } finally { await f.close(); }
    if (digest(await regularFile(path)) !== digest(original)) throw new Error('清单已被其他程序修改；本次更新已取消');
    await rename(temporary, path);
    temporary = null;
    return result;
  } finally {
    if (temporary) await unlink(temporary).catch(() => {});
    await lock.close();
    await unlink(lockPath).catch(() => {});
  }
}
function findState(doc, stateId) {
  const found = doc.states.find(s => s.id === stateId);
  if (!found) throw new Error('状态编号不存在');
  return found;
}
function verifyCaptureState(state, manifest, capture) {
  if (manifest.page !== state.page || manifest.state !== state.name) throw new Error('采集页面或状态名称与清单不一致');
  if (manifest.package !== state.expected?.package) throw new Error('采集 App 与清单目标不一致');
  if (manifest.dataSource !== state.expected?.data_source || (capture && capture.data_source !== manifest.dataSource)) throw new Error('采集数据来源与清单不一致');
  if (manifest.dataSource === 'mixed') {
    const note = text(manifest.dataNote, '混合数据说明');
    if (capture && note !== capture.data_note) throw new Error('混合数据说明与采集记录不一致');
  }
}
export async function confirmInventory(path, input) {
  const reviewer = text(input.reviewer, '核对者');
  const scope = narrative(input.scope, '走查范围');
  const reason = narrative(input.reason, '人工核对说明');
  const fileKey = text(input.design_key, '设计文件标识');
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(fileKey)) throw new Error('设计文件标识无效');
  const status = input.requirements_status === 'available' ? 'provided' : input.requirements_status;
  if (!['provided', 'not_provided', 'unavailable'].includes(status)) throw new Error('需求来源须为 provided、not_provided 或 unavailable');
  const reqReason = status === 'provided' ? (input.requirements_reason ? narrative(input.requirements_reason, '需求说明') : '') : narrative(input.requirements_reason, '需求说明');
  if (status === 'not_provided' && input.explicit_user_confirmation !== true) throw new Error('无需求文档或仅按设计验收必须有用户明确确认');
  if (status !== 'unavailable' && !input.requirements_evidence) throw new Error('必须提供需求文档或用户明确确认的本地证据');
  return update(path, async (doc, ledgerDir) => {
    const design = await inventoryEvidence(ledgerDir, input.design_evidence);
    const requirements = { status, reason: reqReason };
    if (status !== 'unavailable') Object.assign(requirements, await inventoryEvidence(ledgerDir, input.requirements_evidence));
    if (status === 'not_provided') requirements.explicit_user_confirmation = true;
    if (doc.inventory_review != null && (typeof doc.inventory_review !== 'object' || Array.isArray(doc.inventory_review) || (doc.inventory_review.history !== undefined && !Array.isArray(doc.inventory_review.history)))) throw new Error('已有人工核对记录格式无效，未修改清单');
    const previous = doc.inventory_review;
    const history = previous ? [...(previous.history || []), Object.fromEntries(Object.entries(previous).filter(([key]) => key !== 'history'))] : [];
    doc.inventory_review = { mode: 'manual_assertion', reviewer, scope, reason, confirmed_at: new Date().toISOString(), design: { file_key: fileKey, ...design }, requirements, history };
    return { recorded: true, mode: 'manual_assertion', requirements_status: status, warning: status === 'unavailable' ? '需求不可访问，业务规则仍有缺口；本工具未自动核对任何来源。' : '仅记录人工核对声明；本工具未自动核对来源真伪或保证状态列全。' };
  });
}
export async function addState(path, input) {
  const stateId = id(input.id, '状态编号');
  const feature = text(input.feature, '功能');
  const page = text(input.page, '页面');
  const name = text(input.name, '状态');
  const pkg = text(input.package, '目标 App 包名');
  if (!/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(pkg)) throw new Error('目标 App 包名无效');
  if (!dataSources.includes(input.data_source)) throw new Error('数据来源须为 real、simulated、mixed 或 unknown');
  return update(path, doc => {
    if (doc.states.some(s => s.id === stateId)) throw new Error('状态编号已存在');
    doc.states.push({ id: stateId, feature, page, name, expected: { package: pkg, data_source: input.data_source }, capture: { state_id: stateId, build_match: 'unknown' }, captures: [], points: [] });
  });
}
export async function addPoint(path, input) {
  const stateId = id(input.state_id, '状态编号');
  const pointId = id(input.id, '测点编号');
  const element = text(input.element, '元素');
  if (!pointTypes.includes(input.type)) throw new Error('不支持的测点类型');
  return update(path, doc => {
    const state = findState(doc, stateId);
    if (state.points.some(p => p.id === pointId)) throw new Error('该状态内测点编号已存在');
    state.points.push({ id: pointId, element, type: input.type, result: 'unreviewed', validation_scope: 'visual', design: { node: '', evidence: '', value: null, unit: '', boundary: { from: { element: '', kind: '' }, to: { element: '', kind: '' } } }, runtime: { run_id: '', state_id: stateId, evidence: '', source: '', value: null, unit: '', boundary: { from: { element: '', kind: '' }, to: { element: '', kind: '' } } }, reason: '' });
  });
}
async function fileInCaptureDir(dir, step) {
  if (!step || step.status !== 'ok' || typeof step.file !== 'string' || basename(step.file) !== step.file || !/^[a-f0-9]{64}$/.test(step.sha256 || '')) throw new Error('采集文件或哈希记录缺失');
  const path = join(dir, step.file);
  const data = await regularFile(path);
  if (digest(data) !== step.sha256) throw new Error('采集文件哈希不匹配，可能已被修改');
  if (data.length < 24 || !data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) || data.toString('ascii', 12, 16) !== 'IHDR') throw new Error('采集截图不是有效 PNG');
  return realpath(path);
}
export async function linkCapture(path, input) {
  const stateId = id(input.state_id, '状态编号');
  const manifestPath = resolve(text(input.manifest, '采集 manifest'));
  return update(path, async (doc, ledgerDir) => {
    const state = findState(doc, stateId);
    if (!state.expected?.package || !dataSources.includes(state.expected?.data_source)) throw new Error('此状态没有可核对的 App 包名或数据来源');
    const raw = await regularFile(manifestPath);
    const m = JSON.parse(raw.toString('utf8'));
    if (m.schemaVersion !== 1 || m.source !== 'android-adb' || m.coverage !== 'not_checked') throw new Error('不是受支持的采集器记录');
    verifyCaptureState(state, m);
    if (!m.steps?.foregroundBefore?.component?.startsWith(`${m.package}/`)) throw new Error('采集时前台 App 无法匹配目标');
    if (m.steps?.lockState?.value !== 'unlocked') throw new Error('采集时手机解锁状态无法确认');
    if (m.consistency === 'window_changed') throw new Error('采集期间前台窗口发生变化，不能关联');
    if (state.review || state.points.some(p => p.result !== 'unreviewed')) throw new Error('状态已有检查结论或首轮记录，请另建复验状态以保留旧结论，不能用新截图覆盖');
    const screenshot = await fileInCaptureDir(dirname(manifestPath), m.steps?.screenshot);
    const hash = digest(raw);
    if (!Array.isArray(state.captures)) state.captures = [];
    if (state.captures.some(c => c.manifest_sha256 === hash)) throw new Error('此采集记录已关联');
    const run = `capture-${hash.slice(0, 20)}`;
    const version = m.steps?.packageVersion;
    state.capture = { device: m.steps?.model?.value || 'unknown', package: m.package,
      version: version?.versionName || version?.versionCode || 'unknown', build_id: '', target_build_id: '', build_match: 'unknown', build_evidence: '',
      run_id: run, state_id: stateId, data_source: m.dataSource, screenshot: relative(ledgerDir, screenshot),
      collector_manifest: await realpath(manifestPath), manifest_sha256: hash, screenshot_sha256: m.steps.screenshot.sha256,
      capture_status: m.result || 'partial', consistency: m.consistency || 'not_verified', state_verified: false };
    if (m.dataSource === 'mixed') state.capture.data_note = m.dataNote.trim();
    state.captures.push({ ...state.capture });
    for (const point of state.points) { point.runtime.run_id = ''; point.runtime.state_id = stateId; }
    return { screenshot, run_id: run, status: m.result === 'captured_state_unverified' ? 'captured_state_unverified' : 'partial', warning: '仅关联采集证据，页面状态与版本对应关系尚未验证，所有测点仍未检查。' };
  });
}
export async function confirmState(path, input) {
  const stateId = id(input.state_id, '状态编号'), reason = text(input.reason, '状态确认依据');
  return update(path, async (doc, ledgerDir) => {
    const state = findState(doc, stateId), cap = state.capture;
    if (!cap?.collector_manifest || digest(await regularFile(cap.collector_manifest)) !== cap.manifest_sha256) throw new Error('采集记录缺失或已被修改');
    const m = JSON.parse((await regularFile(cap.collector_manifest)).toString('utf8'));
    verifyCaptureState(state, m, cap);
    if (await fileInCaptureDir(dirname(cap.collector_manifest), m.steps?.screenshot) !== await realpath(resolve(ledgerDir, cap.screenshot)) || m.steps.screenshot.sha256 !== cap.screenshot_sha256) throw new Error('关联截图已变化');
    cap.state_verified = true;
    cap.state_confirmation = { reason, at: new Date().toISOString(), mode: 'manual_assertion' };
  });
}
export async function confirmBuild(path, input) {
  const stateId = id(input.state_id, '状态编号');
  const buildId = text(input.build_id, '运行包标识');
  const target = text(input.target_build_id, '目标包标识');
  const reason = text(input.reason, '人工核对依据');
  if (buildId !== target) throw new Error('运行包与目标包标识不一致，不能确认');
  const originalEvidence = resolve(text(input.evidence, '版本关联证据'));
  const source = await regularFile(originalEvidence);
  const evidence = await realpath(originalEvidence);
  if (!source.length) throw new Error('版本关联证据为空');
  const evidenceSha = digest(source);
  return update(path, async (doc, ledgerDir) => {
    const state = findState(doc, stateId), cap = state.capture;
    if (!cap?.collector_manifest || digest(await regularFile(cap.collector_manifest)) !== cap.manifest_sha256) throw new Error('采集记录缺失或已被修改');
    if (!cap.version || cap.version === 'unknown') throw new Error('未读到运行包版本，无法人工关联');
    if (digest(await regularFile(evidence)) !== evidenceSha) throw new Error('版本依据在核对期间发生变化');
    cap.build_id = buildId; cap.target_build_id = target; cap.build_match = 'verified';
    cap.build_evidence = relative(ledgerDir, evidence); cap.build_evidence_sha256 = evidenceSha;
    cap.build_confirmation = { reason, at: new Date().toISOString(), mode: 'manual_assertion' };
  });
}
export async function attachEvidence(path, input) {
  const stateId = id(input.state_id, '状态编号');
  if (!['video', 'other'].includes(input.kind)) throw new Error('附加证据类型须为 video 或 other');
  if (!dataSources.includes(input.data_source)) throw new Error('数据来源须为 real、simulated、mixed 或 unknown');
  const note = text(input.note, '证据说明'), original = resolve(text(input.file, '证据文件'));
  const bytes = await regularFile(original);
  if (!bytes.length) throw new Error('证据文件为空');
  const absolute = await realpath(original), sha = digest(bytes);
  return update(path, async (doc, ledgerDir) => {
    const state = findState(doc, stateId);
    if (state.expected?.data_source !== input.data_source) throw new Error('证据数据来源与清单不一致');
    if (digest(await regularFile(absolute)) !== sha) throw new Error('证据在关联期间发生变化');
    if (!Array.isArray(state.additional_evidence)) state.additional_evidence = [];
    if (state.additional_evidence.some(e => e.sha256 === sha)) throw new Error('该证据已关联');
    state.additional_evidence.push({ file: relative(ledgerDir, absolute), sha256: sha, kind: input.kind, data_source: input.data_source, note, linked_at: new Date().toISOString() });
  });
}
export async function recordPoint(path, input) {
  const stateId = id(input.state_id, '状态编号'), pointId = id(input.id, '测点编号');
  const record = input.record;
  const allowed = ['result', 'validation_scope', 'design', 'runtime', 'reason', 'issue_id'];
  if (!record || typeof record !== 'object' || Array.isArray(record) || Object.keys(record).some(k => !allowed.includes(k))) throw new Error('测点记录格式无效或包含不支持字段');
  if (!['unreviewed', 'pass', 'issue', 'blocked', 'not_applicable'].includes(record.result)) throw new Error('测点结论无效');
  return update(path, async (doc, ledgerDir) => {
    const state = findState(doc, stateId), index = state.points.findIndex(p => p.id === pointId);
    if (index < 0) throw new Error('测点编号不存在');
    const previous = state.points[index];
    const { history = [], ...old } = previous;
    const next = { ...old, ...record, history: [...history, old] };
    state.points[index] = next;
    if (record.result === 'pass' || record.result === 'issue') {
      const cap = state.capture;
      if (cap?.state_verified !== true || !cap.state_confirmation?.reason) throw new Error('尚未人工确认采集画面与目标状态匹配');
      if (cap.build_match === 'verified' && (!cap.build_confirmation?.reason || digest(await regularFile(resolve(ledgerDir, cap.build_evidence))) !== cap.build_evidence_sha256)) throw new Error('人工版本确认或版本依据缺失、已改变');
      if (!cap?.collector_manifest || digest(await regularFile(cap.collector_manifest)) !== cap.manifest_sha256) throw new Error('采集记录缺失或已被修改');
      const m = JSON.parse((await regularFile(cap.collector_manifest)).toString('utf8'));
      verifyCaptureState(state, m, cap);
      if (await fileInCaptureDir(dirname(cap.collector_manifest), m.steps?.screenshot) !== await realpath(resolve(ledgerDir, cap.screenshot)) || m.steps.screenshot.sha256 !== cap.screenshot_sha256) throw new Error('关联截图已变化');
      const checked = await checkCoverage(doc, resolve(path));
      const location = `状态 ${stateId} / ${pointId}`;
      const problems = checked.problems.filter(p => p.where === location || p.where === `状态 ${stateId}`);
      if (problems.length) throw new Error(`不能记录已完成：${problems.map(p => p.message).join('；')}`);
    }
    if (['blocked', 'not_applicable'].includes(record.result) && !text(record.reason, '原因')) throw new Error('必须填写原因');
  });
}
async function reviewInputs(root, files) {
  const inputs = {};
  for (const [key, ref] of Object.entries(files)) {
    const actual = await inventoryEvidence(root, ref.evidence);
    if (actual.evidence_sha256 !== ref.evidence_sha256) throw new Error(key+' 走查材料已改变，须重新核实。');
    if (key !== 'design') inputs[key] = JSON.parse(await regularFile(resolve(root, ref.evidence)));
  }
  return inputs;
}

async function loadPlan(root, state) {
  const review = state.review;
  const cap = state.capture;
  if (!review?.sources) throw new Error('缺少五轮走查记录，请先执行 plan-review。');
  if (!cap?.state_verified || !cap.run_id || review.run_id !== cap.run_id ||
      digest(await regularFile(resolve(root, cap.screenshot))) !== cap.screenshot_sha256) {
    throw new Error('运行截图或状态与首轮记录不匹配。');
  }
  const inputs = await reviewInputs(root, review.sources);
  const template = reviewTemplate(inputs, review.node, review.sources.design.evidence_sha256, cap.screenshot_sha256);
  const manifest=await regularFile(cap.collector_manifest);
  if (digest(manifest)!==cap.manifest_sha256) throw new Error('原始采集记录已变更。');
  const step=JSON.parse(manifest).steps?.hierarchy;
  template.pairing={status:'manual',reason:'未取得同次有效运行树，逐项人工核实。'};
  if(step?.status==='ok') {
    if(!step.file||basename(step.file)!==step.file)throw Error('运行树证据路径无效。');
    const path=join(dirname(cap.collector_manifest),step.file);
    const info=await lstat(path);
    if(!info.isFile()||info.size>16*1024*1024)throw Error('需要有效的本轮 Android 布局原件。');
    const xml=await regularFile(path);
    if (digest(xml)!==step.sha256)throw Error('采集布局已改变，不可使用其他状态的控件。');
    let nodes;
    try { nodes=parseAndroid(xml.toString('utf8')); }
    catch { template.pairing.reason='无法解析本次运行树，请手动核实每项运行证据。'; }
    if(nodes) {
      const {elementPlan: _plan,...pairing}=suggestPairs(inputs.tree,nodes,review.node,inputs.bindings,inputs.roles);
      template.pairing={status:'suggested',...pairing};
      const picture=await regularFile(resolve(root,cap.screenshot));
      if(picture.length<24||digest(picture)!==cap.screenshot_sha256)throw Error('无效的采集原图。');
      template.contentHints=locateContent(inputs.diff,pairing,nodes,picture.readUInt32BE(16),picture.readUInt32BE(20));
      for(const item of pairing.unresolved) {
        if(item.reason==='unpaired') continue;
        const task=template.checks.find(t=>t.node===item.node&&t.type==='appearance');
        if(task)task.matchBasis='';
      }
    }
  }
  if(inputs.bindings!==undefined && template.pairing.status!=='suggested') throw Error('指定了配对来源，但无法读取同次运行树。');
  return { template, first: inputs.first };
}

export async function planReview(path, input) {
  return update(path, async (doc, root) => {
    const state = findState(doc, id(input.state_id, '状态编号'));
    const sources = {};
    for (const key of ['first','design','tree','diff']) sources[key] = await inventoryEvidence(root, input[key]);
    if(input.bindings!==undefined)sources.bindings=await inventoryEvidence(root,input.bindings);
    if(input.roles!==undefined)sources.roles=await inventoryEvidence(root,input.roles);
    const plan = { run_id: state.capture.run_id, node: input.node, sources };
    if (state.review) {
      const { run_id, node, sources: existing } = state.review;
      if (JSON.stringify({ run_id, node, sources: existing }) !== JSON.stringify(plan)) throw new Error('已有首轮记录，不能覆盖；更换原图或基准请另建复验状态。');
    } else state.review = plan;
    const { template } = await loadPlan(root, state);
    const extra = scenarioTemplate(sceneLayers(template));
    extra.inventory.run_id = state.capture.run_id;
    extra.inventory.state_id = state.id;
    return {...template,...extra};
  });
}

// Require registered, distinct frames or ordered positions in a recording.
// Identity, job progress and design intent remain human checks.
async function scenarioProofs(root, state, evidence, files) {
  const cap = state.capture;
  const registered = new Map((state.additional_evidence || []).map(a=>[a.file,a]));
  registered.set(cap.screenshot,{file:cap.screenshot,kind:'other',sha256:cap.screenshot_sha256,data_source:cap.data_source});
  const forbidden = new Set([cap.manifest_sha256,cap.build_evidence_sha256,
    ...[...Object.values(files),...Object.values(state.review.sources)].map(f=>f.evidence_sha256)]);
  const saved = new Map();
  async function verify(file, isFrame) {
    if (saved.has(file)) {
      if (saved.get(file).isFrame !== isFrame) throw new Error('原始数值证据不能与画面共用文件');
      return saved.get(file);
    }
    const a = registered.get(file);
    if (!a || a.data_source!==cap.data_source) throw new Error('场景材料须先用 attach-evidence 关联同一状态和数据来源：'+file);
    const proof = await inventoryEvidence(root,file);
    const hash = proof.evidence_sha256;
    if (hash!==a.sha256 || forbidden.has(hash) || (!isFrame && hash===cap.screenshot_sha256))
      throw new Error('操作证据已变更或复用了非运行材料：'+file);
    const bytes = await regularFile(resolve(root,proof.evidence));
    if (digest(bytes)!==hash) throw new Error('验证期间场景材料发生变化');
    const video = a.kind==='video';
    const isMP4 = bytes.length>=24 && bytes.toString('ascii',4,8)==='ftyp';
    const isPNG = bytes.length>=24 && bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) && bytes.toString('ascii',12,16)==='IHDR';
    if (isFrame) {
      if (video ? !isMP4 : !isPNG) throw new Error('须关联实际 PNG 关键帧或 MP4/MOV 录屏：'+file);
      if (!video) readPng(resolve(root,proof.evidence));
    } else {
      if (video || isPNG || isMP4 || a.kind!=='other') throw new Error('布局和任务进度须另附真实数据证据');
      if (/\.json$/i.test(file) || /^\s*(?:\{|\[)/.test(bytes.subarray(0,128).toString())) {
        const data = JSON.parse(bytes);
        if (!data || typeof data!=='object' || !Object.keys(data).length ||
            (data.run_id!==undefined && data.run_id!==cap.run_id) ||
            (data.state_id!==undefined && data.state_id!==state.id) ||
            (data.build_id!==undefined && data.build_id!==cap.build_id))
          throw new Error('场景原始记录为空或与当前状态、构建、采集不符');
      }
    }
    const item = {...proof,video,isFrame};
    saved.set(file,item);
    return item;
  }
  for (const segment of evidence) {
    await verify(segment.source,false);
    const pictures = new Set();
    for (const row of segment.frames) {
      const proof = await verify(row.file,true);
      const frame = proof.evidence_sha256+(proof.video ? '#'+row.atMs : '');
      if (pictures.has(frame)) throw new Error('同一画面不能代替多个操作阶段，请补采关键帧或标记录屏时间');
      pictures.add(frame);
    }
  }
  return [...saved.values()];
}

// Bind both the mapping and its raw sources. The chosen resource bounds still
// require a reviewer: the accessibility tree may expose only the touch area.
async function checkFinal(root, state, template, first, files) {
  const { reverse, map, layout } = await reviewInputs(root, files);
  const errors = reviewGaps(template, first, reverse, map, state.points, {
    layout, capture: state.capture, layoutPath: files.layout?.evidence, treePath: state.review.sources.tree.evidence
  });
  const proofs = [];
  if (layout) {
    const cap = state.capture;
    const manifestBytes = await regularFile(cap.collector_manifest);
    if (digest(manifestBytes) !== cap.manifest_sha256) throw new Error('原始采集记录已变更。');
    const hierarchy = JSON.parse(manifestBytes).steps?.hierarchy;
    const forbidden = new Set([cap.screenshot_sha256, cap.manifest_sha256, cap.build_evidence_sha256,
      ...[...Object.values(files), ...Object.values(state.review.sources)].map(f => f.evidence_sha256)]);
    const paths = new Set([layout.sourceEvidence]);
    for (const b of layout.boxes) if (b.kind === 'icon_resource_frame' && b.resourceEvidence) paths.add(b.resourceEvidence);
    for (const path of paths) {
      const proof = await inventoryEvidence(root, path);
      if (forbidden.has(proof.evidence_sha256)) throw new Error('须引用真实运行布局，不能复用截图、设计树、配对文件或其他走查材料。');
      const raw = await regularFile(resolve(root, proof.evidence));
      if (digest(raw) !== proof.evidence_sha256) throw new Error('检查期间原始布局已改变。');
      const linked = hierarchy?.status === 'ok' && hierarchy.sha256 === proof.evidence_sha256;
      let identified = false;
      if (/\.json$/i.test(proof.evidence) || /^\s*(?:\{|\[)/.test(raw.subarray(0,128).toString())) {
        const data = JSON.parse(raw);
        if (!data || typeof data !== 'object') throw new Error('缺少有效布局数据。');
        if ((data.run_id !== undefined && data.run_id !== cap.run_id) ||
            (data.state_id !== undefined && data.state_id !== state.id)) throw new Error('原始布局证据来自其他采集或状态。');
        identified = data.run_id === cap.run_id && data.state_id === state.id;
      }
      if (!linked && !identified) narrative(layout.bindingReason, '未自动匹配的原始布局须记录同状态核实依据 bindingReason');
      proofs.push(proof);
    }
  }
  const scenarios = scenarioGaps(map,state,sceneLayers(template));
  errors.push(...scenarios.gaps);
  const scenariosChecked = scenarios.gaps.length ? [] : await scenarioProofs(root,state,scenarios.evidence,files);
  return { reverse, errors, proofs, scenariosChecked, classifications: classificationSummary(map) };
}

export async function finishReview(path, input) {
  return update(path, async (doc, root) => {
    const state = findState(doc, id(input.state_id, '状态编号'));
    const { template, first } = await loadPlan(root, state);
    const files = { reverse: await inventoryEvidence(root, input.reverse), map: await inventoryEvidence(root, input.map) };
    if (input.layout !== undefined) files.layout = await inventoryEvidence(root, input.layout);
    const { reverse, errors, proofs, scenariosChecked, classifications } = await checkFinal(root, state, template, first, files);
    if (errors.length) throw new Error('五轮对账仍有 '+errors.length+' 处缺口：'+errors.slice(0,8).join('；'));
    state.review.final = files;
    state.review.alignment_proofs = proofs;
    state.review.scenario_proofs = scenariosChecked;
    return { classifications, reconciled: template.checks.length + reverse.findings.length, note: '核对表已登记，仍须执行 status 检查来源、版本与测点证据。' };
  });
}

export async function reviewProblems(doc, path) {
  const problems = [];
  const root = await realpath(dirname(resolve(path)));
  for (const state of doc.states) {
    const where = '状态 '+state.id+' / 五轮复核';
    try {
      const { template, first } = await loadPlan(root, state);
      if (!state.review.final) throw new Error('缺少独立反向复审和逐项对账，请执行 finish-review。');
      const { errors, proofs, scenariosChecked } = await checkFinal(root, state, template, first, state.review.final);
      if (JSON.stringify(proofs) !== JSON.stringify(state.review.alignment_proofs ?? [])) throw new Error('原始布局或图标资源框证据已改变，请重新核实。');
      if (!errors.length && JSON.stringify(scenariosChecked)!==JSON.stringify(state.review.scenario_proofs ?? [])) throw new Error('操作过程、原始布局或任务进度证据已变化，请重新核实。');
      for (const message of errors) problems.push({ where, message });
    } catch (error) { problems.push({ where, message: error.message }); }
  }
  return problems;
}

export async function ledgerStatus(path) {
  const doc = await loadLedger(path);
  const result = await checkCoverage(doc, resolve(path));
  const integrity = await reviewProblems(doc, path);
  try {
    const i = doc.inventory_review, root = await realpath(dirname(resolve(path)));
    if (!i || i.mode !== 'manual_assertion' || !i.reviewer || !i.scope || !i.reason || !Number.isFinite(Date.parse(i.confirmed_at)) || !i.design?.file_key) throw new Error('缺少人工范围和设计来源核对记录');
    const design = await inventoryEvidence(root, i.design.evidence);
    if (!/^[a-f0-9]{64}$/.test(i.design.evidence_sha256 || '')) throw new Error('缺少有效的设计来源证据哈希');
    if (i.design.evidence_sha256 !== design.evidence_sha256) throw new Error('设计来源证据已改变');
    if (i.requirements?.status === 'unavailable') throw new Error('需求文档不可访问，业务规则存在覆盖缺口');
    if (i.requirements?.status === 'not_provided' && (i.requirements.explicit_user_confirmation !== true || !i.requirements.reason)) throw new Error('没有需求文档未经用户明确确认');
    if (!['provided','not_provided'].includes(i.requirements?.status)) throw new Error('需求来源尚未确认');
    const requirement = await inventoryEvidence(root, i.requirements.evidence);
    if (!/^[a-f0-9]{64}$/.test(i.requirements.evidence_sha256 || '')) throw new Error('缺少有效的需求来源证据哈希');
    if (i.requirements.evidence_sha256 !== requirement.evidence_sha256) throw new Error('需求来源证据已改变');
  } catch (e) { integrity.push({ where: '人工范围核对', message: e.message }); }
  for (const state of doc.states) {
    if (state.points.some(p => p.result === 'pass' || p.result === 'issue') && (state.capture?.state_verified !== true || !state.capture?.state_confirmation?.reason)) integrity.push({ where: `状态 ${state.id}`, message: '有已完成结论，但采集画面与状态尚未人工确认' });
    const cap = state.capture;
    if (cap?.build_match === 'verified') try {
      if (!cap.build_confirmation?.reason || digest(await regularFile(resolve(dirname(resolve(path)), cap.build_evidence))) !== cap.build_evidence_sha256) throw new Error('记录不匹配');
    } catch { integrity.push({ where: `状态 ${state.id}`, message: '人工版本确认或版本依据缺失、已改变' }); }
  }
  for (const state of doc.states) for (const cap of state.captures || []) {
    try {
      const raw = await regularFile(cap.collector_manifest);
      if (digest(raw) !== cap.manifest_sha256) throw new Error('采集记录已改变');
      const m = JSON.parse(raw.toString('utf8'));
      verifyCaptureState(state, m, cap);
      const photo = await fileInCaptureDir(dirname(cap.collector_manifest), m.steps?.screenshot);
      if (photo !== await realpath(resolve(dirname(resolve(path)), cap.screenshot)) || m.steps.screenshot.sha256 !== cap.screenshot_sha256) throw new Error('截图关联信息不一致');
    } catch (e) { integrity.push({ where: `状态 ${state.id}`, message: `采集证据失效：${e.message}` }); }
  }
  for (const state of doc.states) for (const entry of state.additional_evidence || []) {
    try {
      if (digest(await regularFile(resolve(dirname(resolve(path)), entry.file))) !== entry.sha256) throw new Error('文件哈希已改变');
    } catch (e) { integrity.push({ where: `状态 ${state.id}`, message: `附加证据失效：${e.message}` }); }
  }
  return { ...result, complete: result.complete && integrity.length === 0, problems: [...result.problems, ...integrity], counts: { ...result.counts, gaps: result.counts.gaps + integrity.length } };
}
