import test from 'node:test';
import assert from 'node:assert/strict';
import { comparePresence, presenceGaps } from '../scripts/presence.mjs';

const capture = { state_id:'sheet', run_id:'run1' };
const inventory = {
  expected:['chapter.title','chapter.progress','chapter.status'],
  observed:['chapter.status','chapter.title','chapter.spinner'],
  resolutions:[{ id:'chapter.progress', point:'P1' }, { id:'chapter.spinner', point:'P2' }]
};
const points = ['章节状态缺少进度环','章节行多出等待动画'].map((reason,i) => ({
  id:'P'+(i+1), type:'appearance', result:'issue', issue_id:'I'+(i+1), reason, runtime:capture
}));
const gaps = (change, ps=points, cap=capture) => presenceGaps({...inventory,...change},ps,cap);

test('独立清点进度环与文案，双向列出差异并允许顺序不同', () => {
  assert.deepEqual(comparePresence(inventory.expected,inventory.observed), {missing:['chapter.progress'],extra:['chapter.spinner']});
  assert.deepEqual(gaps({}),[]);
  assert.deepEqual(gaps({observed:[...inventory.expected].reverse(),resolutions:[]}),[]);
  const pending = gaps({resolutions:[]});
  assert.match(pending.join(), /缺失元素 chapter.progress/);
  assert.match(pending.join(), /多出元素 chapter.spinner/);
});

test('两侧清单必须为无歧义的字符串 ID 数组，不能静默去重', () => {
  for (const invalid of [undefined, {}, [''], [' '], ['\u200b'], ['id '], ['a','a'], [null], [1]]) {
    assert.throws(()=>comparePresence(invalid,[]));
    assert.throws(()=>comparePresence([],invalid));
    assert.ok(gaps({expected:invalid}).length);
  }
  assert.ok(presenceGaps(null,[],capture).length);
  assert.ok(gaps({resolutions:null}).length);
});

test('单侧空清单仍逐条处理，两侧均空需说明，未核实元素保留缺口', () => {
  assert.deepEqual(gaps({expected:['chapter.progress'], observed:[], resolutions:[inventory.resolutions[0]]}),[]);
  assert.deepEqual(gaps({expected:[], observed:['chapter.spinner'], resolutions:[inventory.resolutions[1]]}),[]);
  const empty = {expected:[],observed:[],resolutions:[]};
  assert.ok(gaps(empty).length);
  assert.deepEqual(gaps({...empty,reason:'本状态仅展示纯色背景，无前景图层'}),[]);
  assert.match(gaps({unverified:['控件树未展示图标，画面尚未核对']}).join(),/未核实/);
});

test('逐项排除须说明实际设计或状态依据，不能替未测项写通过', () => {
  const omit = reason => gaps({resolutions:[inventory.resolutions[0],{id:'chapter.spinner',reason}]});
  for (const reason of ['','   ','N/A','不适用。','符合预期','待确认','未采集到进度环','运行树未展开，无法确认','未测','OK','——']) assert.ok(omit(reason).length);
  assert.deepEqual(omit('设计说明规定等待期间可以显示系统进度动画'),[]);
  assert.ok(gaps({resolutions:[{...inventory.resolutions[0],reason:'此图标在这个状态下隐藏'}, inventory.resolutions[1]]}).length);
});

test('每项差异使用独立且有明确依据的外观问题测点', () => {
  const [first,second] = inventory.resolutions;
  for (const resolutions of [[first],[first,second,second],[first,{...second,point:'P1'}],[first,second,{id:'chapter.title',point:'P3'}]]) {
    assert.ok(gaps({resolutions}).length);
  }
  for (const change of [{result:'pass'},{result:'blocked'},{type:'spacing'},{issue_id:''},{reason:'无'}]) {
    assert.ok(gaps({},[{...points[0], ...change},points[1]]).length);
  }
  assert.ok(gaps({},[...points,points[0]]).length);
});

test('拒绝借用其他页面状态或不同轮次的图标证据', () => {
  for (const key of ['state_id','run_id']) {
    assert.ok(gaps({[key]:'other'}).length);
    assert.ok(gaps({},points,{...capture,[key]:'other'}).length);
    assert.ok(gaps({},[{...points[0],runtime:{}},points[1]],{}).length);
  }
});
