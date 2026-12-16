// Only inspect values that the read-only Lark CLI actually returned.
const HEADERS = ['时间', '页面位置', '截图', '修改说明', '开发设计修复状态', '修复人', '开发备注', '设计稿链接'];
export const STATUS = new Map([
  ['Dev-已修复-待设计验收', '#BACFFD'], ['Dev-未开始修复', '#FCB1D9'],
  ['Dev-暂不修复（见备注）', '#FAD455'], ['UI-页面还需调整', '#F64A45'],
  ['UI-验收通过', '#8EE086']
]);
const COLS = ['A','B','C','D','E','F','G','H'];
const text = x => typeof x === 'string' ? x.trim() : '';
const content = cell => text(cell?.value);

export function parseRows(range) {
  const match = /^A(\d+):H(\d+)$/.exec(range ?? '');
  if (!match) throw new Error('数据范围必须为 A2:H20 形式，覆盖完整 A–H 列。');
  const from = Number(match[1]), to = Number(match[2]);
  if (from < 2 || to < from || to - from > 199 || to > 99999) throw new Error('数据范围必须从第 2 行开始或更后，单次最多读取 200 行。');
  return { from, to };
}

function extract(response, expected, from, to) {
  if (!response || response.ok !== true || !response.data || response.data.has_more !== false || !Array.isArray(response.data.ranges) || response.data.ranges.length !== 1)
    throw new Error('飞书读取失败或返回分页/截断，无法完整核验。');
  const range = response.data.ranges[0];
  if (!range || range.truncated !== false || range.actual_range !== expected || !Array.isArray(range.col_indices) || JSON.stringify(range.col_indices) !== JSON.stringify(COLS))
    throw new Error('飞书返回范围或列索引与请求不一致，无法可靠定位。');
  const expectedRows = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  if (JSON.stringify(range.row_indices) !== JSON.stringify(expectedRows) || !Array.isArray(range.cells) || range.cells.length !== expectedRows.length || range.cells.some(row => !Array.isArray(row) || row.length !== 8))
    throw new Error('飞书返回行索引或单元格不完整，无法可靠定位。');
  return { rows: range.cells, revision: response.data.revision };
}

/** A structural readback, never a visual or content-correctness acceptance. */
export function inspectFeishuReadback(headerResponse, bodyResponse, bodyRange) {
  const { from, to } = parseRows(bodyRange);
  const header = extract(headerResponse, 'A1:H1', 1, 1);
  const body = extract(bodyResponse, bodyRange, from, to);
  if (!Number.isInteger(header.revision) || !Number.isInteger(body.revision) || header.revision !== body.revision)
    throw new Error('表格读取期间版本变化或版本未知，无法当作同一次回读；请重试。');
  const findings = [];
  const add = (row, code, message) => findings.push({ row, code, message });
  header.rows[0].forEach((cell, idx) => {
    if (!content(cell).startsWith(HEADERS[idx])) add(1, 'header_mismatch', `${COLS[idx]} 列表头与预期不符，请核对用户当前模板。`);
    const colors = idx === 4 || idx === 5 ? ['#F54B45','#FFF358'] : ['#EDE3FC','#673AB7'];
    const style = cell.cell_styles;
    if (!style || text(style.background_color).toUpperCase() !== colors[0] || text(style.font_color).toUpperCase() !== colors[1]) add(1, 'header_style', `${COLS[idx]} 列表头颜色不同或未读取，请核对当前模板。`);
  });
  const counts = { rows_read: body.rows.length, nonempty_rows: 0, images_metadata_present: 0, pending_rows: 0, withdrawn_rows: 0, other_rows: 0, owners_present: 0, developer_notes_present: 0 };
  const rows = [];
  body.rows.forEach((cells, index) => {
    const row = from + index;
    // F/G may be developer-owned; return presence only, never their content.
    const [date,page,image,description,status,owner,note,design] = cells;
    const hasAny = cells.some(c => c && (content(c) || (Array.isArray(c.rich_text) && c.rich_text.length)));
    if (!hasAny) return;
    counts.nonempty_rows++;
    const desc = content(description);
    const withdrawn = /已撤回|误报撤回|撤回误报/.test(desc);
    const pending = !withdrawn && /待确认|待核实|待判断|未采集|缺少设计|设计稿未找到|设计稿未覆盖|未找到对应/.test(desc);
    if (withdrawn) counts.withdrawn_rows++; else if (pending) counts.pending_rows++; else counts.other_rows++;
    const cellHasData = c => c && ((typeof c.value === 'string' ? c.value.trim().length > 0 : c.value != null) || Boolean(c.rich_text?.length));
    const ownerPresent = Boolean(cellHasData(owner));
    const notePresent = Boolean(cellHasData(note));
    if (ownerPresent) counts.owners_present++;
    if (notePresent) counts.developer_notes_present++;
    if (!content(date)) add(row,'date_missing','缺少时间。');
    if (!content(page)) add(row,'page_missing','缺少页面位置。');
    if (!desc) add(row,'description_missing','缺少问题或待确认说明。');
    if (!pending && !withdrawn && desc && (!desc.includes('哪里错了') || !desc.includes('怎么改'))) add(row,'description_incomplete','确认问题应同时写哪里错了和怎么改；是否适用请人工确认。');
    if (desc.includes('物理像素')) add(row,'forbidden_word','说明含不适合交付的单位表述。');
    const images = Array.isArray(image?.rich_text) ? image.rich_text.filter(x => x?.type === 'embed-image' && text(x.image_token) && Number(x.image_width) > 0 && Number(x.image_height) > 0) : [];
    if (!images.length) add(row,'image_metadata_missing','截图列缺少可识别的单元格图片元信息；若为其他附件类型需人工核实。');
    else counts.images_metadata_present++;
    const validation = status?.data_validation;
    if (!validation || validation.type !== 'list' || validation.enable_highlight !== true || !Array.isArray(validation.items) || !Array.isArray(validation.highlight_colors)) {
      add(row,'dropdown_unverified','未读到原生彩色状态下拉配置。');
    } else if ([...STATUS].some(([label,color]) => { const i = validation.items.indexOf(label); return i < 0 || text(validation.highlight_colors[i]).toUpperCase() !== color; })) {
      add(row,'dropdown_mismatch','状态选项或颜色与预期不同，请核对当前模板。');
    }
    const statusValue = content(status);
    if (!pending && !withdrawn && !statusValue) add(row,'status_missing','确认问题没有填写修复状态。');
    if (pending && statusValue) add(row,'pending_status','待确认项已有修复状态，请核对实际进度，勿自动改写。');
    if (statusValue && !STATUS.has(statusValue)) add(row,'status_unknown','状态值不在预期选项中，请核对当前模板。');
    const link = content(design);
    if (!pending && !withdrawn && !/^https:\/\/www\.figma\.com\/(design|file)\//i.test(link)) add(row,'design_link_missing','确认问题的设计稿链接缺失或不是可识别的 Figma 链接。');
    const hrefs = design?.rich_text?.filter(x => x?.type === 'link') ?? [];
    if (hrefs.length && (hrefs.length !== 1 || hrefs[0].link !== link)) add(row,'design_link_mismatch','设计链接显示值和实际目标不一致。');
    rows.push({ row, classification: withdrawn ? '已撤回（按文字提示）' : pending ? '待确认（按文字提示）' : '待人工分类', screenshot_metadata: Boolean(images.length), status_present: Boolean(statusValue), owner_present: ownerPresent, developer_note_present: notePresent, design_link_present: Boolean(link) });
  });
  if (!counts.nonempty_rows) add(null,'no_rows','范围内没有读取到问题或待确认记录。');
  return { revision: body.revision, range: bodyRange, counts, rows, findings,
    limitations: ['只检查请求范围内已读到的字段和材料形式，不能证明其他行或全部功能已覆盖。', '图片仅检查单元格图片元信息；图片是否可打开、内容、两侧是否同状态、圈注、清晰度、比例及遮挡均需另行核验。', '本工具不判断视觉差异、不核验设计或设备证据真实性，也不会写入飞书或标记通过；表中已有状态或已撤回项均不能替代复验。', '表头、状态和颜色依用户实际模板可能不同，差异仅提示人工核对；行分类是文字提示，需人工确认；开发负责人及备注只统计是否有内容。'] };
}
