import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../scripts/feishu-delivery-cli.mjs', import.meta.url));
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGP4DwQACfsD/fteaysAAAAASUVORK5CYII=', 'base64');
const issue = { id: 'B01', page: 'List', kind: 'issue', problem: 'Too big', fix: 'Reduce it',
  image: 'compare.png', design: 'https://www.figma.com/design/ExampleFile/Demo?node-id=1-2' };
const pending = { id: 'U01', page: 'List', kind: 'pending', facts: 'No layout evidence',
  question: 'Confirm size?', image: 'compare.png' };
const sheet = { name: 'List', rows: [issue, pending] };
const review = { title: 'Demo', platform: 'Android', date: '2026-01-01', sheets: [sheet] };

function offline(t) {
  const root = mkdtempSync(join(tmpdir(), 'review-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'private files');
  mkdirSync(dir);
  const file = join(dir, 'review.json'), marker = join(root, 'called'), fake = join(root, 'lark-cli');
  writeFileSync(fake, '#!/bin/sh\n: > "$MARKER"\nexit 99\n', { mode: 0o700 });
  writeFileSync(join(dir, 'compare.png'), png);
  writeFileSync(join(dir, 'broken.png'), 'invalid image');
  writeFileSync(join(root, 'outside.png'), png);
  return (manifest, command, ...args) => {
    writeFileSync(file, JSON.stringify(manifest));
    const run = spawnSync(process.execPath, [cli, command, '--manifest', file, '--lark', fake, ...args],
      { cwd: root, env: { HOME: root, PATH: root, MARKER: marker }, encoding: 'utf8', timeout: 10000 });
    assert.ifError(run.error);
    assert.equal(existsSync(marker), false, 'unexpected Feishu call');
    assert.equal(run.signal, null);
    assert.doesNotMatch(run.stderr, /MODULE_NOT_FOUND|SyntaxError|ReferenceError|TypeError/);
    return run;
  };
}

test('preview resolves images relative to the manifest and needs no Feishu session', t => {
  const run = offline(t)(review, 'plan');
  assert.equal(run.status, 0, run.stderr);
});

test('require an explicit new workbook and reject existing targets or missing receipts offline', t => {
  const run = offline(t);
  assert.notEqual(run(review, 'create').status, 0);
  for (const target of ['--token', '--spreadsheet-token', '--sheet-id', '--url']) {
    assert.notEqual(run(review, 'create', '--confirm-new', target, 'example').status, 0);
  }
  assert.notEqual(run(review, 'verify').status, 0);
});

test('reject invalid evidence, credentials, duplicate IDs and unsupported fields before creating a sheet', t => {
  const run = offline(t);
  const change = patch => ({ ...review, sheets: [{ ...sheet, rows: [{ ...issue, ...patch }, pending] }] });
  for (const invalid of [
    { ...review, sheets: [sheet, { ...sheet, rows: [{ ...issue, id: 'B02' }] }] },
    { ...review, credentialPath: 'private.json' }, { ...review, sheets: [] },
    change({ image: 'broken.png' }), change({ image: '../outside.png' }), change({ id: pending.id }),
    change({ fix: '' }), change({ status: 'UI-验收通过' }), change({ owner: 'someone' }),
    change({ design: 'https://www.figma.com.example.invalid/design/ExampleFile/Demo?node-id=1-2' })
  ]) {
    assert.notEqual(run(invalid, 'plan').status, 0, JSON.stringify(invalid));
    assert.notEqual(run(invalid, 'create', '--confirm-new').status, 0, JSON.stringify(invalid));
  }
});

import { batches, checkRows, colors, gridLine, labels, loadPlan } from '../scripts/feishu-delivery.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'review-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const file = join(root,'review.json');
  writeFileSync(file,JSON.stringify(review));
  writeFileSync(join(root,'compare.png'),png);
  const [tab] = loadPlan(file).tabs;
  const [batch] = batches(tab);
  function pack(range, indices, cells) {
    return {ok:true,data:{revision:7,has_more:false,ranges:[{
      truncated:false,actual_range:range,row_indices:indices,col_indices:Array.from('ABCDEFGH'),cells
    }]}};
  }
  const head = pack('A1:H1',[1],[gridLine(tab.header,true)]);
  const body = pack('A2:H3',[2,3],tab.rows.map((r,i)=>{
    const cells = gridLine(r.values);
    cells[4].data_validation = {type:'list',items:[...labels],highlight_colors:[...colors],enable_highlight:true};
    cells[2].rich_text = [{type:'embed-image',image_token:'image'+i,image_width:1,image_height:1}];
    if (r.values[7]) cells[7].value = r.values[7];
    return cells;
  }));
  return {head,body,check:()=>checkRows(tab,batch,head,body,7)};
}

test('readback maps issue and pending evidence to the correct rows across batches', t=>{
  const f = fixture(t);
  assert.deepEqual(f.check().map(r=>r.token),['image0','image1']);
  assert.deepEqual([...batches({rows:Array(41)})].map(b=>b.range),['A2:H21','A22:H41','A42:H42']);
});

test('reject partial or changed results and unexpected formulas or developer edits', t=>{
  for (const alter of [
    f=>{ f.body.data.has_more=true; }, f=>{ f.body.data.revision++; },
    f=>{ f.head.data.ranges[0].cells[0][1].formula='=1'; },
    f=>{ f.body.data.ranges[0].truncated=true; }, f=>{ f.body.data.ranges[0].row_indices.reverse(); },
    (f,r)=>{ r[0][2].rich_text=[]; }, (f,r)=>{ r[0][2].rich_text[0].image_width=2; },
    (f,r)=>{ r[0][4].cell_styles.background_color='#F54B45'; },
    (f,r)=>{ r[0][4].data_validation.highlight_colors[0]='#FFFFFF'; },
    (f,r)=>{ r[1][4].value='UI-验收通过'; }, (f,r)=>{ r[0][3].value+='changed'; },
    (f,r)=>{ r[0][7].rich_text[0].link='https://example.invalid'; },
    (f,r)=>{ r[0][5].value='changed'; }, (f,r)=>{ r[1][6].value='changed'; }
  ]) {
    const f = fixture(t);
    alter(f,f.body.data.ranges[0].cells);
    assert.throws(f.check,Error);
  }
});
