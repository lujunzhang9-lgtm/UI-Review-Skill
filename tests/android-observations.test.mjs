import test from 'node:test';
import assert from 'node:assert/strict';
import {parseAndroid,compareAndroid} from '../scripts/android-observations.mjs';
const hierarchy=content=>'<hierarchy rotation="0">'+content+'</hierarchy>';
const make=(resource,text='',extra='',className='TextView',bounds='[2,1][48,20]')=>
  `<node resource-id="sample.app:id/${resource}" class="android.widget.${className}" text="${text}" bounds="${bounds}" ${extra}/>`;
const group=(id,inner,y=0,index=0)=>
  `<node resource-id="${id}" class="android.widget.FrameLayout" bounds="[0,${y}][80,${y+40}]" index="${index}">${inner}</node>`;
const nodes=xs=>parseAndroid(hierarchy(group('',xs)));
const slot=(i,label='Chapter',offset=0)=>group('row',make('title',label)+make('date','Tuesday'),i*40+offset,i);
const diff=(a,b)=>compareAndroid(nodes(a),nodes(b));

test('读取安卓层级、合法转义、完整布局边界和原生状态',()=>{
  const list=parseAndroid("\ufeff<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>"+
    hierarchy(group('',make('title','A &amp; B &gt; 1 &#x1F600; &quot;x&quot; &#x4e66; &#10;','selected="false" enabled="true" content-desc="&apos;chapter&apos;"')+
      make('logo','','clickable="true"','ImageView')+make('flag','','checked="true"','CheckBox')+make('none','','','View','[-5,0][2,22]'))));
  assert.deepEqual(list.map(n=>n.role),['container','text','image','control','unknown']);
  assert.equal(new Set(list.map(n=>n.id)).size,list.length);
  assert.equal(list[0].parent,null);
  assert.equal(list[1].parent,list[0].id);
  assert.equal(list[1].resource,'title');
  assert.equal(list[1].text,'A & B > 1 😀 "x" 书 \n');
  assert.equal(list[1].description,"'chapter'");
  assert.deepEqual(list[1].box,[2,1,48,20]);
  assert.deepEqual(list[1].state,{selected:false,enabled:true});
  assert.equal(list[3].state.checked,true);
});

test('七行同槽位标题和日期变化可定位，不把换内容误读为移位或取消选中',()=>{
  const view=(prefix,sel)=>Array.from({length:7},(_,i)=>group('row',
    make('title',prefix+i)+make('date',prefix+'-time')+
    make('check','','checked="'+(i===sel)+'" content-desc="'+prefix+i+'"','CheckBox'),i*40,i)).join('');
  const out=diff(view('a',0),view('b',2));
  assert.equal(out.pairs.filter(p=>p.textChanged&&!p.boundsChanged).length,14);
  assert.equal(out.pairs.filter(p=>p.stateChanged).length,2);
  assert.equal(out.pairs.filter(p=>p.descriptionChanged).length,7);
  assert.equal(out.pairs.length,29);
  assert.deepEqual(out.unmatchedA,[]);
  assert.deepEqual(out.unmatchedB,[]);
  assert.ok(!JSON.stringify(out).includes('-time'));
});

test('唯一控件独立核对位置与状态，原文相同仍能提示错位',()=>{
  const a=make('title','Test','enabled="true"');
  const b=make('title','Test','enabled="false"','TextView','[2,2][48,21]');
  const out=diff(a,b).pairs.at(-1);
  assert.equal(out.textChanged,false);
  assert.equal(out.stateChanged,true);
  assert.equal(out.boundsChanged,true);
});

test('组数量、位置、顺序、槽位或重复坐标异常时保留整组及其子层未配对',()=>{
  const list=slot(0)+slot(1);
  for(const other of [slot(0),slot(0)+slot(1,'B',1),slot(1)+slot(0),slot(0)+slot(0),list.replace('index="1"','index="0"')]){
    const out=diff(list,other);
    assert.equal(out.pairs.length,1);
    assert.equal(out.unmatchedA.length,6);
    assert.ok(out.unmatchedB.length>=3);
  }
  assert.equal(diff(slot(0)+slot(0),slot(0)+slot(0)).pairs.length,1);
});

test('跨容器不借用同名控件，替换图形、匿名叶子和密码字段不能匹配',()=>{
  const a=group('header',make('title','X'))+group('body',make('copy','Y'));
  const b=group('header',make('copy','Y'))+group('body',make('title','X'));
  assert.equal(diff(a,b).unmatchedA.length,2);
  assert.equal(diff(make('img'),make('img','','','ImageView')).unmatchedA.length,1);
  assert.equal(diff(make('title'),make('title').replace('sample.app:id/','android:id/')).unmatchedA.length,1);
  assert.equal(diff(make(''),make('')).unmatchedA.length,1);
  const password=make('field','private_field','password="true" content-desc="private_field"','EditText');
  assert.ok(!JSON.stringify(nodes(password)).includes('private_field'));
  assert.equal(diff(password,password).unmatchedA.length,1);
});

test('非法 XML、外部实体、重复属性、非法布尔值及损坏边界一律拒绝，不回显原文',()=>{
  for(const input of [null,'',42,'<html/>','<!DOCTYPE hierarchy>'+hierarchy(make('a')),
      '<hierarchy/>','<hierarchy><node/></hierarchy>',hierarchy('<node bounds="[0,0][1,1]">'),
      hierarchy('<node bounds="[0,0][1,1]" bounds="[0,0][1,1]"/>'),hierarchy('<nested/>'),
      hierarchy(make('title','&bad;')),hierarchy(make('title','a & b')),hierarchy(make('title','&#xD800;')),
      hierarchy(make('title','\u0001')),hierarchy(make('title','private_field','enabled="yes"')),
      hierarchy(make('title','','','TextView','[4,0][3,9]')),hierarchy(make('title','','','TextView','[1,2][3,9999999999999]')),
      hierarchy(make('a'))+'garbage',hierarchy(make('a'))+hierarchy(make('b'))]){
    assert.throws(()=>parseAndroid(input),e=>e.message.includes('布局')&&!e.message.includes('private_field'));
  }
});
test('限制超大输入、节点数和深度，拒绝重复 ID、断链和空树',()=>{
  assert.throws(()=>parseAndroid(' '.repeat(16*1024*1024+1)));
  assert.throws(()=>parseAndroid(hierarchy('<node bounds="[0,0][1,1]">'.repeat(257)+'</node>'.repeat(257))));
  assert.throws(()=>parseAndroid(hierarchy('<node bounds="[0,0][1,1]"/>'.repeat(10001))));
  const a=nodes(make('name'));
  assert.throws(()=>compareAndroid([],a));
  assert.throws(()=>compareAndroid([...a,a[1]],a));
  assert.throws(()=>compareAndroid(a,[a[1]]));
});
