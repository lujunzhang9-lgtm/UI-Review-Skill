// Candidate selection only. Actual layout, styling and interaction still need evidence.
import {compareAndroid} from './android-observations.mjs';
import {buildLayerPlan} from './layer-plan.mjs';

import { clean, semantic, protectsChildren, kindOf, makeElementPlan, dataFormatMatches } from './element-plan.mjs';
export { contentKind } from './element-plan.mjs';
const explained = s => typeof s==='string' && /\p{L}/u.test(s) &&
  !/^(?:无|未测|内容不同|数据不同|不适用|正常|待确认|未知|跳过|通过|ok|na|todo|none|pass)$/i.test(clean(s));
function groupBy(nodes, field) {
  const index=new Map();
  for (const n of nodes) {
    const k=field(n);
    if (!k) continue;
    if (!index.has(k)) index.set(k,[]);
    index.get(k).push(n);
  }
  return index;
}

// No user text is returned. Match by explicit source reference, resource name,
// known roles, or a unique static caption. Never pair duplicates by array order.
export function suggestPairs(tree, runtime, node, bindings=[], roles=[]) {
  const {layers}=buildLayerPlan(tree,node);
  const elementPlan=makeElementPlan(layers,roles);
  const elements=new Map(elementPlan.elements.map(item=>[item.node,item]));
  const lookup=new Map(layers.map(l=>[l.id,l]));
  if(!Array.isArray(bindings)) throw Error('bindings 须为设计节点与资源的配对数组');
  const override=new Map();
  for(const b of bindings) {
    if(!lookup.has(b?.node) || override.has(b.node) || !b.resource || typeof b.resource!=='string' ||
        !explained(b.basis) || (b.runtimeId!==undefined && typeof b.runtimeId!=='string'))
      throw Error('配对缺节点、资源名、来源说明或重复登记');
    override.set(b.node,b);
  }
  const byId=groupBy(runtime,r=>r.resource), byName=groupBy(runtime,r=>clean(r.resource)),
    byRole=groupBy(runtime,r=>semantic(r.resource)),
    byCaption=groupBy(runtime.filter(r=>r.role==='text' && r.text && !r.state?.password),r=>clean(r.text));
  const matches=[], unresolved=[];
  for(const l of layers) {
    const b=override.get(l.id), name=clean(l.name);
    let candidates=[], via;
    if(b) {
      via='binding'; candidates=byId.get(b.resource)??[];
      if(b.runtimeId) candidates=candidates.filter(r=>r.id===b.runtimeId);
    } else if(l.name!==l.id && byName.has(name)) {
      via='resource'; candidates=byName.get(name);
    } else if(byRole.has(semantic(l.name))) {
      via='role'; candidates=byRole.get(semantic(l.name));
    } else if(l.type==='TEXT' && name.length>=2 && l.name!==l.id && !/^\d+$/.test(name) && byCaption.has(name)) {
      via='caption'; candidates=byCaption.get(name);
    }
    const filtered=candidates.filter(r=>r.box?.length===4&&r.box.every(Number.isFinite)&&r.box[0]>=0&&r.box[1]>=0&&
      r.box[2]>r.box[0]&&r.box[3]>r.box[1]&&!r.state?.password && r.state?.['visible-to-user']!==false &&
      (l.type==='TEXT' ? r.role==='text' : r.role!=='text' && (l.type!=='VECTOR' || r.role==='image')));
    if(filtered.length!==1) {
      unresolved.push({node:l.id,reason:candidates.length>1?'ambiguous':candidates.length?'role-mismatch':'unpaired',count:candidates.length});
      continue;
    }
    const r=filtered[0];
    const entry=elements.get(l.id), actual=kindOf(r.resource,r.role);
    const left=semantic(l.name),right=semantic(r.resource);
    const mismatch=left && right && left!==right;
    const kind=entry.kind==='protected'||actual==='protected'||mismatch||/ImageButton$/.test(r.className)
      ? 'protected' : entry.kind===actual ? actual : 'review';
    matches.push({node:l.id,runtimeId:r.id,via,kind,element:entry.element,verify:l.checks,
      needsResourceFrame:entry.element==='icon'||l.type==='VECTOR'||(r.role==='image'&&kind!=='artwork')});
  }
  const collisions=groupBy(matches,m=>m.runtimeId);
  const suggestions=matches.filter(m=>{
    if(collisions.get(m.runtimeId).length===1)return true;
    unresolved.push({node:m.node,reason:'conflict',count:collisions.get(m.runtimeId).length});return false;
  });
  const taken=new Set(suggestions.map(m=>m.runtimeId));
  return {elementPlan,suggestions,unresolved,unmatchedRuntime:runtime.filter(r=>!taken.has(r.id)).map(r=>r.id)};
}

const intersects=(a,b)=>a[0]<b[2]&&b[0]<a[2]&&a[1]<b[3]&&b[1]<a[3];
const contains=(a,b)=>a[0]<=b[0]&&a[1]<=b[1]&&a[2]>=b[2]&&a[3]>=b[3];
function eligible(n,all,w,h,kind='value') {
  if(/ImageButton$/.test(n.className)||n.state?.password||n.state?.['visible-to-user']===false||!n.resource||
    (kind==='value'&&!n.text)||kindOf(n.resource,n.role)!==kind)return false;
  const [x,y,r,b]=n.box;
  if(x<0||y<0||r>w||b>h||x>=r||y>=b)return false;
  const parents=new Set();
  let p=n.parent;
  while(p!=null&&all.has(p)&&!parents.has(p)) {parents.add(p);p=all.get(p).parent;}
  for(const o of all.values()) {
    if(o===n||!intersects(n.box,o.box))continue;
    if(!parents.has(o.id)||!contains(o.box,n.box)||protectsChildren(o.resource)||o.role==='control'||o.state?.password)return false;
  }
  return true;
}
function stableAncestors(a,b,left,right,paired) {
  while(a.parent!=null||b.parent!=null) {
    const p=paired.get(a.parent);
    if(!p||p.b!==b.parent||p.boundsChanged||p.stateChanged||p.descriptionChanged||p.textChanged)return false;
    a=left.get(a.parent);b=right.get(b.parent);
    if(!a||!b)return false;
  }
  return true;
}

// Compare *two captures of the same viewport*. No screenshot normalization,
// no attempt to use screen glyphs as layout measurements. Preserve every cell.
export function contentDelta(left,right,before,after,diff) {
  const {width:w,height:h}=before;
  if(!w||!h||w!==after.width||h!==after.height||diff.mode!=='grid'||diff.scanned!==128)
    throw Error('需要同一视口的两次运行原图与全屏扫描，尺寸不一致时请按模块复核');
  const relation=compareAndroid(left,right);
  const a=new Map(left.map(n=>[n.id,n])),b=new Map(right.map(n=>[n.id,n]));
  const paired=new Map(relation.pairs.map(p=>[p.a,p]));
  const slots=[], changes=[], artwork=[];
  for(const p of relation.pairs) {
    const x=a.get(p.a), y=b.get(p.b);
    if(!p.textChanged&&!p.boundsChanged&&!p.stateChanged&&!p.descriptionChanged) {
      // A bitmap may include baked-in badges or text. Keep these cells in the
      // inspection queue even when both XML frames and the resource agree.
      if(kindOf(x.resource,x.role)==='artwork' && stableAncestors(x,y,a,b,paired) &&
         eligible(x,a,w,h,'artwork') && eligible(y,b,w,h,'artwork'))
        artwork.push({a:x.id,b:y.id,box:x.box});
      continue;
    }
    if(p.textChanged&&!p.boundsChanged&&!p.stateChanged&&!p.descriptionChanged&&
       dataFormatMatches(x,y)&&stableAncestors(x,y,a,b,paired)&&eligible(x,a,w,h)&&eligible(y,b,w,h)) {
      slots.push({a:x.id,b:y.id,box:x.box});
    } else changes.push(p);
  }
  const cells=new Map();
  for(const c of diff.candidates) cells.set(c.id,{id:c.id,slots:new Set(),outside:false});
  const byRow=Array.from({length:16},()=>[]);
  for(const s of slots)for(let j=0;j<16;j++)if(s.box[1]<(j+1)*h/16&&s.box[3]>j*h/16)byRow[j].push(s);
  for(let j=0;j<16;j++)for(let i=0;i<8;i++) {
    const cell=cells.get('r'+(j+1)+'c'+(i+1));
    if(!cell)continue;
    const row=byRow[j];
    for(let y=Math.floor(j*h/16);y<Math.ceil((j+1)*h/16);y++) {
      for(let x=Math.floor(i*w/8);x<Math.ceil((i+1)*w/8);x++) {
        const u=(y*w+x)*4,L=before.rgba,R=after.rgba;
        if(L[u]===R[u]&&L[u+1]===R[u+1]&&L[u+2]===R[u+2]&&L[u+3]===R[u+3])continue;
        const s=row.find(({box:t})=>x>=t[0]&&y>=t[1]&&x<t[2]&&y<t[3]);
        if(s)cell.slots.add(s.a);else cell.outside=true;
      }
    }
  }
  const valueRegions=[],inspectRegions=[];
  for(const cell of cells.values()) {
    if(!cell.outside&&cell.slots.size)valueRegions.push({id:cell.id,slots:[...cell.slots]});
    else inspectRegions.push(cell.id);
  }
  const groups=new Map();
  for(const c of valueRegions)for(const id of c.slots) {
    const resource=a.get(id).resource;
    if(!groups.has(resource))groups.set(resource,{slots:new Set(),regions:new Set()});
    const g=groups.get(resource);g.slots.add(id);g.regions.add(c.id);
  }
  const valueGroups=Array.from(groups.values(),g=>({slots:[...g.slots],regions:[...g.regions]}));
  const artworkHints=[];
  for(const item of artwork) {
    const regions=diff.candidates.filter(c=>{
      const m=/^r(\d+)c(\d+)$/.exec(c.id);
      if(!m)return false;
      const i=Number(m[2]),j=Number(m[1]);
      return contains(item.box, [Math.floor((i-1)*w/8),Math.floor((j-1)*h/16),Math.ceil(i*w/8),Math.ceil(j*h/16)]);
    }).map(c=>c.id);
    if(regions.length)artworkHints.push({a:item.a,b:item.b,regions});
  }
  return {scanned:diff.scanned,candidates:diff.candidates.length,valueRegions,valueGroups,artworkHints,inspectRegions,
    slots:slots.map(({a,b})=>({a,b})),changes,unmatchedA:relation.unmatchedA,unmatchedB:relation.unmatchedB,
    mustVerify:['文字与任务数据一致','字号、字重、行高和颜色','对齐、截断、遮挡和图文间距','图片裁切、圆角、蒙层、角标及叠层'],
    warning:'仅归组同一位置的可变文字候选。图片提示仍须完整检查。须核对同版同页面、显示条件及样式，所有原始提示仍须处置。'};
}

// A region may contain both data and controls. Restrict hints to independently
// matched slots; only classify the component after its own checks are complete.
export function locateContent(diff,pairing,nodes,width,height) {
  const byId=new Map(nodes.map(n=>[n.id,n]));
  const data=pairing.suggestions.filter(s=>['value','artwork'].includes(s.kind));
  const regions=[];
  for(const c of diff.candidates){
    const r=c.runtime;
    if(!Array.isArray(r)||r.length!==4||!r.every(Number.isFinite)||
       r[0]<0||r[1]<0||r[2]<=0||r[3]<=0||r[0]+r[2]>1||r[1]+r[3]>1)continue;
    const area=[Math.floor(r[0]*width),Math.floor(r[1]*height),
      Math.ceil((r[0]+r[2])*width),Math.ceil((r[1]+r[3])*height)];
    const hits=data.filter(s=>intersects(area,byId.get(s.runtimeId).box));
    if(!hits.length)continue;
    const item=byId.get(hits[0].runtimeId);
    const isolated=hits.length===1 && contains(item.box,area) && eligible(item,byId,width,height,hits[0].kind);
    regions.push({check:'V'+c.id,nodes:hits.map(s=>s.node),scope:isolated?'inside':'mixed'});
  }
  return regions;
}
