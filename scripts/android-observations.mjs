// Strict UIAutomator XML subset. Do not persist the returned private text or
// treat accessibility rectangles as icon resources, glyphs or touch targets.
const LIMIT = 16 * 1024 * 1024, MAX_NODES = 10000;
const invalid = () => { throw new Error('Android 布局文件无效或存在不支持的 XML 结构，请重新采集。'); };
const entities = {amp:'&', quot:'"', apos:"'", lt:'<', gt:'>'};
function decode(value) {
  return value.replace(/&(#x[\da-fA-F]+|#\d+|amp|quot|apos|lt|gt);|&/g, (_,ref) => {
    if (!ref) invalid();
    if (ref[0] !== '#') return entities[ref];
    const cp = ref[1] === 'x' ? parseInt(ref.slice(2),16) : Number(ref.slice(1));
    if (![9,10,13].includes(cp) && !(cp>=32 && cp<=0xd7ff || cp>=0xe000 && cp<=0xfffd || cp>=0x10000 && cp<=0x10ffff)) invalid();
    return String.fromCodePoint(cp);
  });
}
function roleOf(name,state) {
  if (/Image(?:View|Button)$/.test(name)) return 'image';
  if (/(?:CheckBox|RadioButton|Button|Switch|EditText|SeekBar|ProgressBar|Spinner|Toggle|CheckedTextView)$/.test(name) || state.checkable) return 'control';
  if (/TextView$/.test(name)) return 'text';
  if (/(?:Layout|ViewGroup|ScrollView|RecyclerView|ListView|GridView|ViewPager2?)$/.test(name)) return 'container';
  return 'unknown';
}
const boxOk = box => Array.isArray(box) && box.length === 4 &&
  box.every(n => Number.isSafeInteger(n) && Math.abs(n) <= 2147483647) &&
  box[2]>=box[0] && box[3]>=box[1];
const flags = ['checked','selected','enabled','focused','checkable','clickable','focusable','long-clickable','scrollable','password','visible-to-user'];

export function parseAndroid(xml) {
  if (typeof xml !== 'string' || xml.length>LIMIT || Buffer.byteLength(xml)>LIMIT ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u.test(xml)) invalid();
  let i=xml.startsWith('\ufeff')?1:0;
  function take(re) {
    re.lastIndex=i;
    const result=re.exec(xml);
    if (result) i=re.lastIndex;
    return result;
  }
  const ws=()=>take(/[ \t\n\r]+/y);
  take(/<\?xml\s+version\s*=\s*(?:"1\.0"|'1\.0')(?:\s+encoding\s*=\s*(?:"[Uu][Tt][Ff]-8"|'[Uu][Tt][Ff]-8'))?(?:\s+standalone\s*=\s*(?:"(?:yes|no)"|'(?:yes|no)'))?\s*\?>/y);
  const nodes=[], stack=[];
  let opened=false, closed=false;
  while (i<xml.length) {
    ws();
    if (i===xml.length) break;
    if (closed) invalid();
    const end=take(/<\/(hierarchy|node)\s*>/y);
    if (end) {
      if (!opened || (end[1]==='node') !== !!stack.length) invalid();
      if (stack.length) stack.pop(); else closed=true;
      continue;
    }
    const tag=take(/<(hierarchy|node)(?=[\s/>])/y);
    if (!tag || (tag[1]==='hierarchy') === opened) invalid();
    const attr=Object.create(null);
    let count=0, terminator;
    while (i<xml.length) {
      const sep=ws();
      if ((terminator=take(/\/?>/y))) break;
      const a=take(/([A-Za-z_][A-Za-z0-9_.:-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y);
      if (!sep || !a || ++count>128 || Object.hasOwn(attr,a[1])) invalid();
      attr[a[1]]=decode(a[2]??a[3]);
    }
    if (!terminator) invalid();
    if (!opened) {
      if (terminator[0]!=='>' || (attr.rotation!==undefined && !/^[0-3]$/.test(attr.rotation))) invalid();
      opened=true; continue;
    }
    if (nodes.length>=MAX_NODES || stack.length>=256) invalid();
    const box=/^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(attr.bounds)?.slice(1).map(Number);
    if (!boxOk(box) || (attr.index!==undefined && !/^\d{1,9}$/.test(attr.index))) invalid();
    const state={};
    for (const k of flags) {
      if (!(k in attr)) continue;
      if (attr[k]!=='true' && attr[k]!=='false') invalid();
      state[k]=attr[k]==='true';
    }
    const className=attr.class||'', resourceId=attr['resource-id']||'';
    const node={id:'n'+(nodes.length+1),parent:stack.at(-1)??null,index:attr.index===undefined?null:Number(attr.index),
      resource:resourceId.slice(resourceId.lastIndexOf('/')+1),resourceId,className,packageName:attr.package||'',
      role:roleOf(className,state), box, state, text:state.password?'':attr.text||'',
      description:state.password?'':attr['content-desc']||''};
    nodes.push(node);
    if (terminator[0]==='>') stack.push(node.id);
  }
  if (!closed || !nodes.length) invalid();
  return nodes;
}

function children(nodes) {
  if (!Array.isArray(nodes) || !nodes.length || nodes.length>MAX_NODES) invalid();
  const tree=new Map([[null,new Map()]]);
  for (const n of nodes) {
    if (!n || typeof n.id!=='string' || !n.id || tree.has(n.id) || !tree.has(n.parent) ||
        typeof n.resource!=='string' || !boxOk(n.box) || !n.state || typeof n.state!=='object') invalid();
    tree.set(n.id,new Map());
    const siblings=tree.get(n.parent);
    if (!siblings.has(n.resource)) siblings.set(n.resource,[]);
    siblings.get(n.resource).push(n);
  }
  return tree;
}
const sameBox=(a,b)=>a.box.every((n,i)=>n===b.box[i]);
const sameType=(a,b)=>a.className===b.className && a.role===b.role && a.packageName===b.packageName && a.resourceId===b.resourceId;
const changed=(a,b)=>[...new Set([...Object.keys(a),...Object.keys(b)])].some(k=>a[k]!==b[k]);

// These are layout slots, never identities of business records. A shifted,
// reordered or ambiguous repeated group and all its children stay unmatched.
export function compareAndroid(leftNodes,rightNodes) {
  const left=children(leftNodes), right=children(rightNodes);
  const pairs=[], parents=[[null,null]], seenA=new Set(), seenB=new Set();
  for (const [pa,pb] of parents) {
    for (const [resource,group] of left.get(pa)) {
      const other=right.get(pb).get(resource);
      if (!other || group.length!==other.length || !group.every((x,i)=>sameType(x,other[i]))) continue;
      if (group.length>1 || !resource) {
        if (!group.every((x,i)=>x.index===other[i].index && sameBox(x,other[i]) &&
            x.box[2]>x.box[0] && x.box[3]>x.box[1])) continue;
        if (new Set(group.map(x=>x.box.join(','))).size!==group.length) continue;
        const indexed=group.filter(x=>x.index!=null);
        if (indexed.length && (indexed.length!==group.length || new Set(indexed.map(x=>x.index)).size!==group.length)) continue;
      }
      for (const [i,a] of group.entries()) {
        const b=other[i];
        if (a.state.password || b.state.password) continue;
        if (!resource && (!left.get(a.id).size || !right.get(b.id).size)) continue;
        pairs.push({a:a.id,b:b.id,textChanged:a.text!==b.text,boundsChanged:!sameBox(a,b),
          stateChanged:changed(a.state,b.state),descriptionChanged:a.description!==b.description});
        seenA.add(a.id); seenB.add(b.id);
        parents.push([a.id,b.id]);
      }
    }
  }
  const rest=(nodes,seen)=>nodes.filter(n=>!seen.has(n.id)).map(n=>n.id);
  return {pairs,unmatchedA:rest(leftNodes,seenA),unmatchedB:rest(rightNodes,seenB)};
}
