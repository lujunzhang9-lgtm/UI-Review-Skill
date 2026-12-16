#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';
import { batches, check, checkRows, colors, gridLine, labels, loadPlan, sha, widths } from './feishu-delivery.mjs';

const usage = [
  'node scripts/feishu-delivery-cli.mjs doctor',
  'node scripts/feishu-delivery-cli.mjs plan --manifest REVIEW.json',
  'node scripts/feishu-delivery-cli.mjs create --manifest REVIEW.json --confirm-new',
  'node scripts/feishu-delivery-cli.mjs verify --manifest REVIEW.json',
  '可选 --lark 指定受信任的 lark-cli 可执行文件绝对路径。默认 plan 仅在本机检查。',
  'create 仅新建独立表，随即回读。verify 只读原交付回执对应的表。详见 references/feishu-delivery.md。'
].join('\n');
const scopes = ['sheets:spreadsheet:create','sheets:spreadsheet:read','sheets:spreadsheet:write_only',
  'drive:file:upload','docs:document.media:upload','docs:document.media:download'];
const reads = ['workbook-info','sheet-info','cells-get','revision-get'];
const writes = ['workbook-create','sheet-create','sheet-rename','cells-set','cols-resize','rows-resize','dim-freeze','dropdown-set','cells-set-image'];
const validId = s => typeof s === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(s);
const out = data => console.log(JSON.stringify(data, null, 2));

function client(lark, mode, cwd) {
  function call(args, input, raw = false) {
    const r = spawnSync(lark, args, {cwd, encoding:'utf8', timeout:60000, maxBuffer:8*1024*1024,
      windowsHide:true, input:input === undefined ? '' : JSON.stringify(input)});
    const action = args.slice(0,2).join(' ');
    check(!r.error && r.status === 0, action + ' 未完成。检查 CLI 版本、用户登录、权限和网络，见 references/feishu-setup.md。');
    if (raw) return r.stdout;
    try { return JSON.parse(r.stdout); }
    catch { throw new Error(action + ' 未返回完整 JSON。'); }
  }
  function doctor() {
    const version = call(['--version'],undefined,true).match(/\d+\.\d+\.\d+/)?.[0];
    for (const op of [...reads,...writes]) call(['sheets','+'+op,'--help'],undefined,true);
    const user = call(['auth','status','--json']).identities?.user;
    const granted = new Set(String(user?.scope || '').split(/[\s,]+/));
    return {version, userAvailable:user?.available===true, scopesToCheck:scopes.filter(k=>!granted.has(k)),
      note:'本机登录与命令检查。等效授权可能可用，实际权限以飞书请求为准。'};
  }
  function sheets(op, args = [], input) {
    check(reads.includes(op) || (mode==='create' && writes.includes(op)), '禁止该操作。');
    const reply = call(['sheets','+'+op,'--as','user','--format','json', ...args], input);
    check(reply.ok === true && reply.data && reply.identity === 'user', op + ' 未成功或执行身份不匹配。');
    return reply.data;
  }
  function compare({token,hash,location}) {
    const name = 'check.png', path = join(cwd,name);
    call(['api','GET','/open-apis/drive/v1/medias/'+token+'/download','--output',name,'--as','user'],undefined,true);
    check(existsSync(path) && sha(readFileSync(path)) === hash, location + ' 的云端图片与原文件不一致。');
    rmSync(path);
  }
  return {doctor, sheets, compare, cwd};
}

function validateBook(book, plan) {
  check(book?.title === plan.title && validId(book.spreadsheet_token), '表格名称或文档标识不匹配。');
  const url = new URL(book.url);
  check(url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.search && !url.hash &&
    /(^|\.)(feishu\.cn|larksuite\.com)$/.test(url.hostname) && url.pathname === '/sheets/'+book.spreadsheet_token,
    '请核实飞书返回的表格地址，已停止。');
}
function workbook(api, book) {
  const request = (op,args=[],sid,input) => api.sheets(op,['--spreadsheet-token',book.spreadsheet_token,
    ...(sid ? ['--sheet-id',sid] : []),...args],input);
  function info() {
    const data = request('workbook-info');
    const sheets = data.sheets?.sheets ?? data.sheets;
    check(data.token === book.spreadsheet_token && data.title === book.title && Array.isArray(sheets) &&
      sheets.every(s=> validId(s.sheet_id)) && new Set(sheets.map(s=>s.sheet_id)).size === sheets.length,
      '工作簿身份或分页信息不一致。');
    return {sheets,revision:data.revision};
  }
  function cells(sid, range) {
    const data = request('cells-get',['--range',range,'--include','value,style,data_validation,formula','--max-chars','500000'],sid);
    check([data, ...(data.ranges || [])].every(r => r.sheet_id === undefined || r.sheet_id === sid),
      '飞书返回的工作表标识与请求不符。');
    return data;
  }
  return {request,info,cells};
}
function matchTabs(info, plan) {
  const result = plan.tabs.map(t => info.sheets.find(s=>s.sheet_name===t.name));
  check(info.sheets.length === result.length && result.every(s=>s && !s.is_hidden && s.resource_type==='sheet'),
    '分页名称、可见性或数量与清单不符。');
  return result;
}

function writeNew(api, plan, book) {
  const wb = workbook(api,book);
  const first = wb.info().sheets;
  check(first.length === 1, '新表没有唯一的默认工作表。');
  if (first[0].sheet_name !== plan.tabs[0].name)
    wb.request('sheet-rename',['--title',plan.tabs[0].name],first[0].sheet_id);
  for (const t of plan.tabs.slice(1)) wb.request('sheet-create',['--title',t.name]);
  const tabs = matchTabs(wb.info(),plan);
  plan.tabs.forEach((t,k) => {
    const sid = tabs[k].sheet_id, last = t.rows.length+1;
    const send = (op,args,input) => wb.request(op,args,sid,input);
    const put = (range,grid) => send('cells-set',['--range',range,'--allow-overwrite=false','--cells','-'],grid);
    put('A1:H1',[gridLine(t.header,true)]);
    for (const b of batches(t)) put(b.range, b.rows.map(r=>gridLine(r.values)));
    send('cols-resize',['--widths',JSON.stringify(widths)]);
    send('rows-resize',['--heights',JSON.stringify({'1':46,[last===2?'2':'2:'+last]:576})]);
    send('dim-freeze',['--dimension','column','--count','2']);
    send('dropdown-set',['--range','E2:E'+last,'--options',JSON.stringify(labels),'--colors',JSON.stringify(colors)]);
    t.rows.forEach((row,i)=>{
      const number = i+2, target = 'C'+number, address = 'A'+number+':H'+number;
      const bytes = readFileSync(row.image.path);
      check(sha(bytes)===row.image.hash,'预检后图片已改变。');
      const name = 'review-'+(k+1)+'-'+number+'.png';
      writeFileSync(join(api.cwd,name), bytes, {flag:'wx',mode:0o600});
      // Re-read this row immediately before upload. Image writes lack an atomic empty-cell condition.
      const data = wb.cells(sid,address), range = data.ranges?.[0];
      check(data.has_more===false && range?.truncated===false && range.actual_range===address &&
        range.cells.length===1 && range.col_indices?.join('')==='ABCDEFGH','图片写入前无法确认目标行。');
      const line = range.cells[0];
      check(range.row_indices?.[0]===number && line[3]?.value===row.values[3] && line[2] &&
        line[2].value == null && !line[2].rich_text?.length && !line[2].formula, target+' 非空或记录已改变。');
      const upload = send('cells-set-image',['--range',target,'--image',name]);
      check(upload.set_cell_range?.updated_cells_count===1, target+' 写入图片未得到确认。');
      rmSync(join(api.cwd,name));
    });
  });
}

function verify(api, plan, book) {
  const wb = workbook(api,book), info = wb.info();
  const tabs = matchTabs(info,plan), revision = info.revision;
  const sheets = plan.tabs.map((t,k)=>{
    const sid = tabs[k].sheet_id, last = t.rows.length+1;
    const layout = wb.request('sheet-info',['--include','frozen,row_heights,col_widths,merges,hidden_rows,hidden_cols','--range','A1:H'+last],sid);
    const matches = (row,h) => layout.row_heights?.some(item=>{
      const [a,b=a] = item.rows.split(':').map(Number);
      return a <= row && b >= row && item.height===h;
    });
    check(layout.sheet_id===sid && layout.range==='A1:H'+last && layout.revision===revision && layout.frozen_columns===2 &&
      !layout.merged_cells?.length && !layout.hidden_rows?.length && !layout.hidden_columns?.length &&
      matches(1,46) && t.rows.every((_,i)=>matches(i+2,576)) &&
      Object.entries(widths).every(([col,w])=>layout.column_widths?.some(c=>c.cols===col+':'+col && c.width===w)),
      '分页布局或版本与预期不符，请核对行高、列宽、冻结和可见性。');
    const head = {ok:true,data:wb.cells(sid,'A1:H1')};
    let matched = 0;
    for (const b of batches(t)) {
      const body = {ok:true,data:wb.cells(sid,b.range)};
      for (const image of checkRows(t,b,head,body,revision)) { api.compare(image); matched++; }
    }
    return {name:t.name, url:book.url+'?sheet='+sid, rows:t.rows.length, imagesMatched:matched};
  });
  check(wb.request('revision-get').revision===revision,'核验期间版本变化，请只读重试 verify。');
  return {url:book.url,revision,sheets,verified:true,visualReview:'还需打开表格核对图片清晰度、圈注和遮挡。'};
}

function main(argv) {
  if (argv.length===0 || (argv.length===1 && ['-h','--help'].includes(argv[0]))) return console.log(usage);
  const mode = argv[0].startsWith('--') ? 'plan' : argv.shift();
  check(['plan','doctor','create','verify'].includes(mode),'未知命令，请查看 --help。');
  const {values, tokens} = parseArgs({args:argv,tokens:true,options:{
    manifest:{type:'string'},lark:{type:'string'},'confirm-new':{type:'boolean'}
  }});
  check(tokens.length===Object.keys(values).length, '参数重复。');
  check((mode==='create')===Boolean(values['confirm-new']), '仅获准新建独立表时使用 create 和 --confirm-new。');
  check(values.lark === undefined || isAbsolute(values.lark),'--lark 需要绝对路径。');
  check(mode==='doctor' ? !values.manifest : Boolean(values.manifest),'需要指定 --manifest，doctor 除外。');
  const plan = mode==='doctor' ? null : loadPlan(values.manifest);
  if (mode==='plan') return out({mode, title:plan.title, sheets:plan.tabs.map(t=>({
    name:t.name, entries:t.rows.map(r=>({id:r.id,description:r.values[3],status:r.values[4]}))
  })),receiptExists:existsSync(plan.dir)});
  const receipt = plan && join(plan.dir,'receipt.json');
  if (mode==='create') check(!existsSync(plan.dir),'已有交付记录或建表请求，禁止重复创建。请先查回执并使用 verify。');
  if (mode==='verify') check(existsSync(receipt),'缺少建表回执，请先检查上次交付结果。');
  const tmp = mkdtempSync(join(tmpdir(),'ui-review-'));
  try {
    const api = client(values.lark || 'lark-cli',mode,tmp);
    if (mode==='doctor') {
      const result = api.doctor();
      out(result);
      if (!result.userAvailable) process.exitCode = 1;
      return;
    }
    let book;
    if (mode==='create') {
      check(api.doctor().userAvailable,'请先按安装指南完成飞书用户登录。');
      // Reserve the manifest before any write. A timeout may still have created a workbook.
      mkdirSync(plan.dir,{mode:0o700});
      const created = api.sheets('workbook-create',['--title',plan.title]).spreadsheet;
      validateBook(created,plan);
      book = {title:created.title,spreadsheet_token:created.spreadsheet_token,url:created.url};
      writeFileSync(receipt,JSON.stringify({digest:plan.digest,book}),{flag:'wx',mode:0o600});
      console.error('已新建独立表，尚未完成校验。若中断，请查看清单旁的回执，勿重复新建。');
      writeNew(api,plan,book);
    } else {
      const saved = JSON.parse(readFileSync(receipt,'utf8'));
      check(saved.digest===plan.digest,'交付清单或图片发生变化，请使用原交付材料。');
      book = saved.book;
      validateBook(book,plan);
    }
    out(verify(api,plan,book));
  } finally { rmSync(tmp,{recursive:true,force:true}); }
}

try { main(process.argv.slice(2)); }
catch (error) {
  const message = error instanceof SyntaxError ? 'JSON 格式无效。' :
    error.code || error instanceof TypeError ? '参数、文件或返回结构异常，请检查 --help 和交付回执。' : error.message;
  console.error('未完成：'+message);
  process.exitCode = 1;
}
