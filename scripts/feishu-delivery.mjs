import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { readPng } from './coverage-check.mjs';
import { inspectFeishuReadback, STATUS } from './feishu-readback.mjs';

export const sha = data => createHash('sha256').update(data).digest('hex');
export const widths = { A:108, B:155, C:510, D:358, E:238, F:146, G:178, H:236 };
export const labels = [...STATUS.keys()], colors = [...STATUS.values()];
export function check(ok, message) { if (!ok) throw new Error(message); }

function fields(o, allowed) {
  check(o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every(k => allowed.includes(k)),
    '清单包含未知字段或对象格式不正确，请核对模板。');
}
function text(value, label, limit = 300) {
  check(typeof value === 'string' && value === value.trim() && value.length && value.length <= limit &&
    !/[\u0000-\u001f\u007f]|^[=+@-]|物理像素|(?:Bearer\s+\S+|(?:access_token|refresh_token|app_secret|password)\s*[:=])/i.test(value),
    label + ' 缺失、过长、含不适合交付的内容或首尾空白。');
  return value;
}
function unique(seen, key) {
  const k = key.normalize('NFKC').toLowerCase();
  check(!seen.has(k), '工作表名或问题编号重复。');
  seen.add(k);
}

function screenshot(base, name) {
  text(name, 'image', 500);
  check(!isAbsolute(name) && !name.split(/[\\/]/).includes('..') && /\.png$/i.test(name), 'image 仅允许清单目录内的相对 PNG 路径。');
  const path = realpathSync(resolve(base, name));
  const rel = relative(base, path);
  check(rel && !isAbsolute(rel) && !rel.startsWith('..' + sep) && statSync(path).isFile() &&
    statSync(path).size <= 20 * 1024 * 1024, '图片超出清单目录、不是文件或超过 20 MiB。');
  const hash = sha(readFileSync(path));
  const {width, height} = readPng(path);
  check(sha(readFileSync(path)) === hash, '校验时图片被更改。');
  return {path, hash, width, height};
}

export function loadPlan(filename) {
  const file = realpathSync(filename), base = dirname(file);
  check(statSync(file).isFile() && statSync(file).size <= 4 * 1024 * 1024, '清单过大或不是文件。');
  const input = JSON.parse(readFileSync(file, 'utf8'));
  fields(input, ['title','date','platform','sheets']);
  const {title, date, platform, sheets} = input;
  text(title, 'title', 100);
  check(typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0,10) === date, '日期须为有效的 YYYY-MM-DD。');
  check(['Android','iOS','H5'].includes(platform), '平台应为 Android、iOS 或 H5。');
  check(Array.isArray(sheets) && sheets.length, '请至少提供一个非空工作表。');
  const names = new Set(), ids = new Set(), hashes = [];
  const heading = platform === 'H5' ? 'H5 运行页面' : platform + ' 真机';
  const header = ['时间','页面位置','截图（左：设计稿　右：' + heading + '，双击放大）','修改说明','开发设计修复状态（必选）','修复人（必填）','开发备注','设计稿链接'];
  const tabs = sheets.map((s, n) => {
    fields(s, ['name','rows']);
    unique(names, text(s.name, '工作表名称', 30));
    check(!/[\\/?*:[\]]/.test(s.name), '工作表名含特殊字符。');
    check(Array.isArray(s.rows) && s.rows.length && s.rows.length < 200, '每个工作表需要 1–199 条记录。');
    const rows = s.rows.map((r,i) => {
      const pos = '第 ' + (n+1) + ' 页第 ' + (i+2) + ' 行';
      try {
        const pending = r?.kind === 'pending';
        check(pending || ['issue','design'].includes(r?.kind), 'kind 须为 issue、design 或 pending。');
        fields(r, ['id','kind','page','image','design', ...(pending ? ['facts','question'] : ['problem','fix'])]);
        const id = text(r.id, 'id', 40);
        check(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(id), '编号只允许英文字母、数字、点、横线或下划线。');
        unique(ids, id);
        const page = text(r.page, 'page', 80);
        const desc = pending ? id + '（待确认）\n' + text(r.facts,'facts') + '\n' + text(r.question,'question') :
          id + '\n哪里错了：' + text(r.problem,'problem') + '\n怎么改：' + text(r.fix,'fix');
        check(!/已撤回|误报撤回|撤回误报/.test(desc) && (pending || !/待确认|待核实|待判断|未采集|缺少设计|设计稿未找到|设计稿未覆盖|未找到对应|复现|补充证据/.test(desc)),
          '请分开记录确认问题和待确认项，删除过程说明。');
        const design = r.design === undefined && pending ? '' : text(r.design,'design', 500);
        check(!design || /^https:\/\/www\.figma\.com\/(?:design|file)\/[a-z0-9_-]+(?:\/[^?#\s\\]*)?\?node-id=\d+(?:-|:|%3A)\d+$/i.test(design),
          '请使用 Figma 节点链接，仅保留 node-id 参数。');
        const image = screenshot(base, r.image);
        hashes.push(image.hash);
        const status = pending ? '' : r.kind === 'issue' ? 'Dev-未开始修复' : 'UI-页面还需调整';
        return {id, image, values:[date,page,'',desc,status,'','',design]};
      } catch (e) { throw new Error(pos + '：' + (e.code ? '无法读取图片。' : e.message)); }
    });
    return {name:s.name, rows, header};
  });
  return {title, tabs, digest:sha(JSON.stringify([input,hashes])), dir:file+'.feishu'};
}

export function gridLine(values, header = false) {
  return values.map((value, j) => {
    const alert = j === 4 || j === 5;
    const cell_styles = header ? {
      font_size:13, font_weight:'bold', horizontal_alignment:'center', vertical_alignment:'middle', word_wrap:'auto-wrap',
      background_color:alert ? '#F54B45' : '#EDE3FC', font_color:alert ? '#FFF358' : '#673AB7'
    } : {
      font_size:j === 3 ? 14 : 13, word_wrap:[1,3].includes(j) ? 'auto-wrap' : 'word-clip',
      horizontal_alignment:[0,2].includes(j) ? 'center' : 'left', vertical_alignment:'middle',
      font_color:j === 7 ? '#155AC3' : '#1F2329', background_color:'#FFFFFF'
    };
    if (!header && j === 7 && value) return {cell_styles, rich_text:[{type:'link', link:value, text:value}]};
    return value ? {cell_styles,value} : {cell_styles};
  });
}

// Keep each call below the CLI's response and argument limits.
export function* batches(tab) {
  for (let start=0; start<tab.rows.length; start+=20) {
    const rows = tab.rows.slice(start,start+20);
    yield {rows, from:start+2, range:'A'+(start+2)+':H'+(start+1+rows.length)};
  }
}

export function checkRows(tab, batch, head, body, revision) {
  const result = inspectFeishuReadback(head, body, batch.range);
  check(result.revision === revision, '回读期间版本变化，请重新执行 verify。');
  check(!result.findings.length, '回读未通过 ' + result.findings.map(f => (f.row ?? '-') + '/' + f.code).join(', '));
  const header = head.data.ranges[0].cells[0];
  check(header.every((c,j) => !c.formula && c.value === tab.header[j]), '表头不一致。');
  return body.data.ranges[0].cells.map((cells,i) => {
    const row = batch.rows[i], location = '第 ' + (batch.from+i) + ' 行';
    cells.forEach((c,j) => {
      const rich = c.rich_text || [];
      check(!c.formula && (c.value ?? '') === row.values[j] && (j === 2 ||
        (j === 7 && row.values[7] ? rich.length === 1 && rich[0].type === 'link' &&
          rich[0].link === row.values[7] : !rich.length)), location + ' 的 ' + 'ABCDEFGH'[j] + ' 列与清单不符。');
    });
    check(cells[4].cell_styles?.background_color?.toUpperCase() === '#FFFFFF', location + ' 状态格底色不符。');
    const v = cells[4].data_validation;
    check(v.items.length === labels.length && v.highlight_colors.length === colors.length, location + ' 下拉选项不一致。');
    const images = cells[2].rich_text;
    check(images.length === 1 && images[0].image_width === row.image.width && images[0].image_height === row.image.height &&
      /^[a-zA-Z0-9_-]+$/.test(images[0].image_token), location + ' 截图数量或尺寸不符。');
    return {token:images[0].image_token, hash:row.image.hash, location};
  });
}
