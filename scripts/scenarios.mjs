// This module compares human-matched observations. It never infers an icon,
// an interaction or a layout box from a screenshot or an accessibility name.
import { comparePresence, presenceGaps } from './presence.mjs';

const steps = {
  tabs: ['few','fit','overflow','second','middle','last','return','many'],
  footer: ['short','long','scroll','end'],
  progress: ['start','middle','nearEnd','complete']
};
const hints = {
  tabs: /\btabs?\b|tab(?:list|bar|layout)|横向分组|分组标签|选项卡|横滑|横向滚动/i,
  footer: /(?:fixed|sticky).?(?:footer|bottom|action)|bottom.?(?:bar|action)|底栏|固定操作|吸底|底部固定/i,
  progress: /progress|uploading|downloading|进度|下载中|上传中/i
};
const names = {tabs:'横向分组',footer:'固定操作区',progress:'动态进度'};
const text = v => typeof v === 'string' && v.trim().length > 0;
const explained = v => {
  if (!text(v)) return false;
  const words = v.normalize('NFKC').replace(/[\s\p{P}\p{S}\p{Cf}]/gu,'');
  return /\p{L}/u.test(words) &&
    !/(?:未采集|没采到|没测|未实测|未覆盖|无法验证|证据不足|缺少证据|未找到|未触发|未测试|待确认|待核实|未核实|未验证|尚未验证|无法确认|暂未检查|待补证|待验证|未确认|未检查|无法判断|缺证据|无依据|未测|没采集|notverified|notchecked|notcaptured|untested|unverified|insufficientevidence)/i.test(words) &&
    !/^(?:不适用|没有|不涉及|无|无此项|无关|没有命中|无命中|无匹配|未命中|无候选|未查|未验|未测|待定|略|通过|跳过|无问题|符合预期|不需要|无需检查|未检查|未知|na|ok|none|pass|skip|todo|tbd|pending|unknown|notapplicable)$/i.test(words);
};
const finite = Number.isFinite;
const nonnegative = v => finite(v) && v >= 0;
const positive = v => finite(v) && v > 0;
const edgeSteps = new Set(['few','fit','overflow','last','return','many']);
const differs = (a,b) => Math.abs(a-b) > 0.5; // Flag for review only. Not a product tolerance.

// Names suggest where to look. Only a reviewer can decide whether a component
// actually follows one of these interaction patterns.
export function sceneLayers(template) {
  const elements=new Map((template.elementPlan?.elements??[]).map(e=>[e.node,e.element]));
  return (template.checks??[]).filter(t=>t.node && t.type==='appearance')
    .map(t=>({id:t.node,name:t.label,element:elements.get(t.node)??t.element}));
}
function candidates(layers) {
  return Object.fromEntries(Object.keys(steps).map(key => [key, layers
    .filter(n => hints[key].test(n.name) || (key==='progress' && n.element==='progress'))
    .map(n => n.id)]));
}

// The no-argument API remains the full sample library for existing adapters.
// Passing even an empty layer list asks for a review scoped to that page.
export function scenarioTemplate(layers, include = []) {
  if (!Array.isArray(include) || include.some(k=>!Object.hasOwn(steps,k)))
    throw new Error('场景类型应为 tabs、footer 或 progress');
  const matches = candidates(layers ?? []);
  const selected = Object.keys(steps).filter(key => layers===undefined || matches[key].length || include.includes(key));
  const scoped = layers!==undefined;
  const scenarios = scoped ? {scope:{basis:'', candidates:selected}} : {};
  for (const key of selected) {
    const list = steps[key];
    const samples = list.map(step => {
      const frame = {step, file:'', atMs:null};
      if (key === 'progress') return {...frame, task:'', percent:null, expected:[], observed:[],
        ...(step === 'nearEnd' ? {indicatorChange:''} : {})};
      if (key === 'footer') return {...frame, listBottom:null, barTop:null, buttonTop:null, buttonBottom:null,
        safeBottom:null, ...(['short','end'].includes(step) ? {lastBottom:null,usable:null} : {})};
      return {...frame, count:null, viewport:null, content:null, selected:null, offset:null, expectedOffset:null,
        ...(edgeSteps.has(step) ? {edge:[null,null]} : {}), contentMatches:null};
    });
    scenarios[key] = {hints:matches[key], skipReason:'', point:'', basis:'', sourceEvidence:'',
      ...(key === 'progress' ? (scoped ? {indicator:''} : {}) : {unit:'',unitsPerDesignUnit:null,scaleReason:''}),
      ...(key === 'tabs' ? {firstGap:null,lastGap:null} : key === 'footer' ? {topGap:null} : {}),
      samples, resolutions:{}};
  }
  return {inventory:{expected:[],observed:[],unverified:[],resolutions:[]},scenarios};
}

function checkTabs(s, rows, gap, flag, readings) {
  if (![s.firstGap,s.lastGap].every(nonnegative)) gap('缺首末项设计边距');
  const series = ['overflow','second','middle','last','return'];
  const base = rows.overflow;
  for (const [step,r] of Object.entries(rows)) {
    if (!Number.isSafeInteger(r.count) || r.count<1 || !positive(r.viewport) || !positive(r.content)) {
      gap(step+' 缺条数、可视宽或完整内容宽'); continue;
    }
    const excess = r.content-r.viewport;
    if (step === 'few' ? excess >= -0.5 : step === 'fit' ? Math.abs(excess)>0.5 : excess<=0.5)
      gap(step+' 实际内容宽度未覆盖所需样本');
    if (series.includes(step) && base && (r.count<4 || r.count!==base.count ||
        differs(r.viewport,base.viewport) || differs(r.content,base.content))) gap(step+' 切组须在同一溢出样本和视口下进行，至少四组');
    if (step==='many' && base && (r.count<=base.count || excess<=base.content-base.viewport))
      gap('many 大量样本须比初次溢出的样本有更多分组和更大滚动范围');
    if (!Number.isSafeInteger(r.selected) || r.selected<1 || r.selected>r.count ||
        typeof r.contentMatches!=='boolean') gap(step+' 缺实际选中序号或关联内容核对');
    else if (!r.contentMatches || (step==='middle' ? r.selected<=2 || r.selected>=r.count :
        r.selected !== (step==='last'?r.count:step==='second'?2:1))) flag(step,'selection','选中位置或关联内容不符');
    if (!nonnegative(r.offset) || !nonnegative(r.expectedOffset)) gap(step+' 缺操作后的实际与预期滚动量');
    else {
      if (differs(r.offset,r.expectedOffset)) flag(step,'offset','滚动位置与参照不同');
      if (r.offset > Math.max(0,excess)+0.5 || r.expectedOffset > Math.max(0,excess)+0.5)
        gap(step+' 滚动量超出稳定的可滚动范围，请核实坐标系');
      const prev = rows[series[series.indexOf(step)-1]];
      if (prev && finite(prev.offset)) readings[step+'.move'] = r.offset-prev.offset;
      if (step==='return' && base && differs(r.offset,base.offset)) flag(step,'return','返回首项后起点改变');
    }
    if (edgeSteps.has(step)) {
      if (!Array.isArray(r.edge) || r.edge.length!==2 || !r.edge.every(finite)) gap(step+' 缺完整标签外框与容器的对应边');
      else {
        const actual = r.edge[1]-r.edge[0];
        readings[step+'.inset'] = actual;
        const target = step==='last' ? s.lastGap : s.firstGap;
        if (nonnegative(target) && positive(s.unitsPerDesignUnit) && differs(actual,target*s.unitsPerDesignUnit))
          flag(step,'inset','首项或末项边距与设计不同');
        if (actual < 0) flag(step,'clip','标签越过容器边界');
      }
    }
  }
}
function checkFooter(s, rows, gap, flag, readings) {
  if (!nonnegative(s.topGap)) gap('缺固定操作区顶部设计留白');
  for (const [step,r] of Object.entries(rows)) {
    if (![r.listBottom,r.barTop,r.buttonTop,r.buttonBottom,r.safeBottom].every(finite) || r.buttonBottom<=r.buttonTop) {
      gap(step+' 缺列表可视区、固定操作区、按钮实框或安全区边界'); continue;
    }
    const top = r.buttonTop-r.barTop;
    readings[step] = {listToBar:r.barTop-r.listBottom,barToButton:top,buttonToSafe:r.safeBottom-r.buttonBottom};
    if (nonnegative(s.topGap) && positive(s.unitsPerDesignUnit) && differs(top,s.topGap*s.unitsPerDesignUnit)) flag(step,'top','固定操作区内部顶部留白与设计不同');
    if (r.listBottom>r.barTop) flag(step,'overlap','列表可视区与固定操作区重叠');
    if (r.buttonBottom>r.safeBottom) flag(step,'safe','按钮越过安全边界');
    if (step==='short'||step==='end') {
      if (!finite(r.lastBottom) || typeof r.usable!=='boolean') gap(step+' 末行完整性或可操作性未测');
      else if (!r.usable || r.lastBottom>Math.min(r.listBottom,r.barTop)) flag(step,'last','末行可能被挡或无法操作');
    }
  }
}
function checkProgress(s, rows, gap, flag, readings) {
  // Legacy maps describe the indicator in expected per frame. Scoped maps
  // also identify the exact design element that should track the task.
  let previous = -1;
  for (const [step,r] of Object.entries(rows)) {
    if (!text(r.task) || r.task!==rows.start?.task) gap(step+' 须在原页面跟踪同一任务');
    if (!nonnegative(r.percent) || r.percent>100 || r.percent <= previous ||
        (step==='complete' ? r.percent!==100 : r.percent>=100)) gap(step+' 缺有序的实际进度，需两个递增的非零中间时刻');
    previous = r.percent;
    try {
      const diff = comparePresence(r.expected,r.observed);
      if (text(s.indicator) && ['middle','nearEnd'].includes(step) && !r.expected.includes(s.indicator))
        gap(step+' 设计清单缺少指定的进度元素 '+s.indicator);
      if (!r.expected.length && !r.observed.length && !explained(r.emptyReason)) gap(step+' 缺状态子元素或明确的空态依据');
      readings[step] = diff;
      for (const id of diff.missing) flag(step,'missing.'+id,'缺少 '+id);
      for (const id of diff.extra) flag(step,'extra.'+id,'多出 '+id);
    } catch (e) { gap(step+' '+e.message); }
    if (step==='nearEnd') {
      if (!['advanced','static','missing','indeterminate','mismatch'].includes(r.indicatorChange))
        gap('未核实中间两帧的进度显示与实际进度的关系');
      else if (r.indicatorChange!=='advanced') flag(step,'change','设计要求的进度显示缺失、未跟随实际进度或只显示等待动画');
    }
  }
}

// A sample can use a distinct image or a time position within a registered recording.
export function inspectScenarios(scenarios, layers = []) {
  const gaps = [], signals = [], readings = {}, evidence = [];
  const scoped = scenarios != null && Object.hasOwn(scenarios,'scope');
  const scope = scenarios?.scope;
  const required = new Set();
  if (scoped) {
    if (!explained(scope?.basis)) gaps.push('须在 scope.basis 说明本状态设计、需求与实际页面中的适用操作，未命中名称不能代替核实');
    if (!Array.isArray(scope?.candidates) || scope.candidates.some(k=>!Object.hasOwn(steps,k)))
      gaps.push('scope.candidates 缺失或包含未知场景');
    else for (const key of scope.candidates) required.add(key);
    for (const [key,ids] of Object.entries(candidates(layers))) if (ids.length) required.add(key);
  }
  for (const key of Object.keys(scenarios ?? {})) {
    if (key!=='scope' && !Object.hasOwn(steps,key)) gaps.push('未知场景 '+key+'，请使用对应模板或单独登记交互测点');
  }
  for (const [key,sequence] of Object.entries(steps)) {
    if (scoped && !required.has(key) && !Object.hasOwn(scenarios,key)) continue;
    const s = scenarios?.[key];
    const gap = message => gaps.push(names[key]+' · '+message);
    const flag = (step,code,message) => signals.push({key,id:step+'.'+code,message});
    if (!s || Array.isArray(s) || typeof s!=='object') { gap('缺少适用性核对'); continue; }
    if (Object.hasOwn(s,'skipReason') && s.skipReason!=='') {
      if (!explained(s.skipReason))
        gap('须说明不涉及此功能的实际依据，缺证据保留未完成');
      if (Object.keys(s).some(k=>!['hints','skipReason'].includes(k))) gap('排除时请仅保留 skipReason 和可选 hints，不能掩盖已填写的实测项');
      continue;
    }
    if (key==='progress' && (scoped || Object.hasOwn(s,'indicator')) && !text(s.indicator))
      gap('缺设计指定的进度元素 ID，如进度条、百分比或进度环');
    if (!explained(s.basis) || !text(s.sourceEvidence)) gap('缺设计或交互参照及本次原始布局或任务进度证据');
    if (key!=='progress' && (!['dp','pt','csspx'].includes(s.unit) || !positive(s.unitsPerDesignUnit) || !explained(s.scaleReason)))
      gap('缺实际布局单位、适配比例或依据');
    if (!Array.isArray(s.samples) || s.samples.length!==sequence.length ||
        sequence.some((step,i)=>s.samples[i]?.step!==step)) { gap('缺关键步骤或顺序错误，应按 '+sequence.join(' → ')); continue; }
    const used = new Set(), rows = {};
    let lastTime = -1;
    for (const row of s.samples) {
      const {file,atMs,step} = row;
      const frameKey = /\.png$/i.test(file) ? file : file+'#'+atMs;
      if (!text(file) || !Number.isSafeInteger(atMs) || atMs<0 || atMs<=lastTime || used.has(frameKey))
        gap(step+' 缺可追溯画面或时间未递增');
      lastTime=atMs; used.add(frameKey); rows[step]=row;
    }
    evidence.push({key,source:s.sourceEvidence,frames:s.samples.map(({file,atMs})=>({file,atMs}))});
    readings[key]={};
    ({tabs:checkTabs,footer:checkFooter,progress:checkProgress})[key](s,rows,gap,flag,readings[key]);
  }
  return {gaps,signals,readings,evidence};
}

export function scenarioGaps(map, state, layers) {
  const {gaps,signals,evidence} = inspectScenarios(map?.scenarios,layers);
  const cap = state.capture;
  gaps.push(...presenceGaps(map?.inventory,state.points,cap));
  const points = new Map(state.points.map(p=>[p.id,p]));
  const used = new Set();
  const matched = p => p && p.runtime?.run_id===cap.run_id && p.runtime?.state_id===cap.state_id &&
    explained(p.reason) && (p.result==='pass'||(p.result==='issue'&&text(p.issue_id)));
  for (const {key} of evidence) {
    const s=map.scenarios[key], point=points.get(s.point);
    if (!matched(point) || point.type!=='interaction' || used.has(point.id))
      gaps.push(names[key]+' 需独立的同次交互测点并说明核对结果');
    else used.add(point.id);
    const expected = new Set(signals.filter(t=>t.key===key).map(t=>t.id));
    if (Object.keys(s.resolutions ?? {}).some(id=>!expected.has(id))) gaps.push(names[key]+' 处置与本次提示不匹配');
    for (const id of expected) {
      const r=s.resolutions?.[id], p=points.get(r?.point);
      if (!(matched(p) && p.result==='issue' && !text(r?.reason)) && !(explained(r?.reason) && !r?.point))
        gaps.push(names[key]+' '+id+' 须关联本次问题或明确说明排除依据');
    }
  }
  return {gaps,evidence};
}
