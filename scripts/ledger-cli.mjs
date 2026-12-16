#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { initLedger, addState, addPoint, linkCapture, attachEvidence, confirmState, confirmBuild, confirmInventory, recordPoint, ledgerStatus, planReview, finishReview } from './ledger.mjs';

const help = `走查清单 CLI（本机 Node.js）
  init <新清单.json>
  confirm-inventory <清单.json> --reviewer 核对者 --scope 任务范围 --reason 人工核对说明 --design-key 设计文件标识 --design-evidence 本地设计证据 --requirements-status provided|not_provided|unavailable [--requirements-evidence 本地证据] [--requirements-reason 原因] [--user-confirmed true|false]
  add-state <清单.json> --id S1 --feature 功能 --page 页面 --state 状态 --package 包名 --data-source real|simulated|mixed|unknown
  add-point <清单.json> --state-id S1 --id P1 --element 元素 --type alignment|spacing|icon_spacing|size|color|typography|appearance|interaction|copy|other
  link-capture <清单.json> --state-id S1 --manifest <采集目录/manifest.json>
  attach-evidence <清单.json> --state-id S1 --kind video|other --file 文件 --data-source real|simulated|mixed|unknown --note 说明
  confirm-state <清单.json> --state-id S1 --reason 人工核对状态的依据
  plan-review <清单.json> --state-id S1 --design 设计.png --tree 设计树.json --first 初看.json --diff 扫描.json [--node 1:2] [--roles 角色依据.json] [--bindings 配对来源.json]
  finish-review <清单.json> --state-id S1 --reverse 反查.json --map 核对表.json [--layout 运行配对框.json]
  confirm-build <清单.json> --state-id S1 --build-id 实际包标识 --target-build-id 目标包标识 --evidence 本地依据 --reason 人工核对说明
  record-point <清单.json> --state-id S1 --id P1 --record <测点记录.json>
  status <清单.json> [--json]

混合页面用 --data-source mixed 登记，link-capture 从采集记录读取 dataNote。每个 pass 或 issue 的 runtime.data_source 填 real、simulated 或 mixed，runtime.data_note 可补充说明。
混合页面仅允许 visual 结论。核验真实服务请另建 real 状态，使用真实数据独立采集。
五轮文件参数相对清单目录。先看未标注原图，初看和反查分别写 {top,body,bottom,alignment:{left,right,centerY,margins},findings:[]}，各写 reviewer 和 blind:true。初看附 focus.edges、focus.details 各自的 {reviewer,blind,observation,findings:[]}。四份观察相互隔离。
plan-review 输出核对表 JSON；逐项填 point，有 presence 的填 matched/missing/replaced/excluded；组合测点 design.pair 按模板 pair 顺序记录，warning 另填补查 reason。
按 elementPlan 核实元素、未分类节点及样本。inventory 独立列出设计和实际子元素。scenarios.scope.basis 说明操作范围，按实际补充候选。不适用的候选仅留具体 skipReason。
用 scenario-cli.mjs --map 核对表.json 预览缺失、多出和过程提示。实际画面和原始数据先用 attach-evidence 关联，不能用单张图代替多步操作。
alignment 按 guide.members 顺序登记。用 layer-plan-cli.mjs --design 设计树.json --layout 运行配对框.json 预览偏移和缺口。
candidate 逐条填 classification、point、reason。issue 需问题编号，cleared 需通过依据，content 还需 contentNode、dataBasis 和 styleBasis。suspect、untested 保留缺口。按反查 findings 顺序填 reverse:[{label,classification,point,reason}]，再 finish-review 和 status。
只能关联符合采集器格式的记录；页面、状态、包名、数据来源及截图哈希须匹配，记录真实性仍需核验。
截图不等于检查通过，版本对应关系默认未知；confirm-build 仅记录人工确认，不能自动证明依据真实。已有检查结论的状态请另建复验状态。
confirm-inventory 仅记录人工核对；证据须在清单所在 evidence 目录中。需求 unavailable 会保留缺口；not_provided 须由用户明确确认并提供本地证据。
状态清单需根据设计和需求人工列全；本工具不读取 Figma、不自动判定缺陷或上传。`;

try {
  const [cmd, path, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === '--help' || cmd === '-h') { console.log(help); process.exit(0); }
  if (!path || path.startsWith('--')) throw new Error('请指定清单文件');
  const opts = {};
  while (rest.length) {
    const raw = rest.shift();
    if (!raw.startsWith('--') || raw === '--' || Object.hasOwn(opts, raw.slice(2))) throw new Error('参数格式错误或重复');
    const key = raw.slice(2);
    if (key === 'json') { opts[key] = true; continue; }
    if (!rest.length || rest[0].startsWith('--')) throw new Error(`${raw} 缺少值`);
    opts[key] = rest.shift();
  }
  const allowed = {
    'plan-review': ['state-id','design','tree','first','diff','node','bindings','roles'], 'finish-review': ['state-id','reverse','map','layout'],
    init: [], 'confirm-inventory': ['reviewer','scope','reason','design-key','design-evidence','requirements-status','requirements-evidence','requirements-reason','user-confirmed'], 'add-state': ['id', 'feature', 'page', 'state', 'package', 'data-source'],
    'add-point': ['state-id', 'id', 'element', 'type'], 'link-capture': ['state-id', 'manifest'], 'attach-evidence': ['state-id', 'kind', 'file', 'data-source', 'note'],
    'confirm-state': ['state-id', 'reason'], 'confirm-build': ['state-id', 'build-id', 'target-build-id', 'evidence', 'reason'], 'record-point': ['state-id', 'id', 'record'], status: ['json']
  };
  if (!Object.hasOwn(allowed, cmd) || Object.keys(opts).some(k => !allowed[cmd].includes(k))) throw new Error('未知命令或参数');
  if (cmd === 'plan-review' || cmd === 'finish-review') {
    const run = cmd === 'plan-review' ? planReview : finishReview;
    console.log(JSON.stringify(await run(path, { ...opts, state_id: opts['state-id'] }), null, 2));
  }
  if (cmd === 'init') { await initLedger(path); console.log('清单已创建，尚无任何通过结论。'); }
  if (cmd === 'confirm-inventory') {
    if (opts['user-confirmed'] !== undefined && !['true','false'].includes(opts['user-confirmed'])) throw new Error('--user-confirmed 须为 true 或 false');
    const result = await confirmInventory(path, { reviewer:opts.reviewer, scope:opts.scope, reason:opts.reason, design_key:opts['design-key'], design_evidence:opts['design-evidence'], requirements_status:opts['requirements-status'], requirements_evidence:opts['requirements-evidence'], requirements_reason:opts['requirements-reason'], explicit_user_confirmation:opts['user-confirmed']==='true' });
    console.log(JSON.stringify(result, null, 2));
  }
  if (cmd === 'add-state') { await addState(path, { id: opts.id, feature: opts.feature, page: opts.page, name: opts.state, package: opts.package, data_source: opts['data-source'] }); console.log('状态已登记，未验收。'); }
  if (cmd === 'add-point') { await addPoint(path, { state_id: opts['state-id'], id: opts.id, element: opts.element, type: opts.type }); console.log('测点已登记，未检查。'); }
  if (cmd === 'link-capture') { const result = await linkCapture(path, { state_id: opts['state-id'], manifest: opts.manifest }); console.log(JSON.stringify(result, null, 2)); }
  if (cmd === 'attach-evidence') { await attachEvidence(path, { state_id: opts['state-id'], kind: opts.kind, file: opts.file, data_source: opts['data-source'], note: opts.note }); console.log('附加证据已关联，未自动检查或确认状态。'); }
  if (cmd === 'confirm-state') { await confirmState(path, { state_id: opts['state-id'], reason: opts.reason }); console.log('已记录人工状态确认；测点仍需单独检查。'); }
  if (cmd === 'confirm-build') { await confirmBuild(path, { state_id: opts['state-id'], build_id: opts['build-id'], target_build_id: opts['target-build-id'], evidence: opts.evidence, reason: opts.reason }); console.log('已记录人工版本确认；请确保依据真实，测点仍需单独检查。'); }
  if (cmd === 'record-point') { if (!opts.record) throw new Error('缺少 --record'); const record = JSON.parse(await readFile(opts.record, 'utf8')); await recordPoint(path, { state_id: opts['state-id'], id: opts.id, record }); console.log('测点记录已保存。'); }
  if (cmd === 'status') {
    const result = await ledgerStatus(path);
    if (opts.json) console.log(JSON.stringify(result, null, 2));
    else { console.log(`已登记状态 ${result.counts.states}，测点 ${result.counts.points}，材料缺口 ${result.counts.gaps}。`); for (const x of result.problems) console.log(`- ${x.where}：${x.message}`); console.log(result.inventoryWarning); }
    if (!result.complete) process.exitCode = 2;
  }
} catch (error) { console.error(`操作未完成：${error.message}`); process.exitCode = 1; }
