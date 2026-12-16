// Offline seeds for an isolated adapter. Never write observations or evidence.
function generalFields() {
  return {
    text:['', '短标题', '一段很长的动态文案，用来检查窄屏换行、省略以及旁边的操作是否仍然可见', 'New arrivals', 'أحدث الإضافات'],
    avatar:[null, 'fixture-avatar-square', 'fixture-avatar-wide', 'fixture-avatar-unavailable'],
    image:[null, 'fixture-image-wide', 'fixture-image-tall', 'fixture-image-unavailable'],
    count:[0, 1, 99, 100, 1234567],
    price:['0.00', '9.90', '1234567.89'],
    time:[null, '2026-01-01T00:00:00Z', '2026-12-31T23:59:59Z'],
    tags:[[], ['精选'], ['精选', '一条比较长的标签', 'New', '更多']],
    list:[0, 1, 6, 7, 24],
    progress:[{kind:'upload',percent:[0,35,93,100]}, {kind:'playback',percent:[0,45,99,100]}],
    form:[{state:'empty',value:''}, {state:'focused',value:'abc'}, {state:'invalid',value:'?'}, {state:'valid',value:'示例'}],
    button:['enabled', 'pressed', 'disabled', 'loading']
  };
}

const record = obj=>obj!==null && typeof obj==='object' && !Array.isArray(obj);
const bounded = (values,max=100)=>Array.isArray(values) && values.length>0 && values.length<=max;
const textValue = value=>typeof value==='string' && value.length<=1024;
const mediaKey = key=>key===null || (typeof key==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(key));
const integer = value=>Number.isSafeInteger(value) && value>=0;
const kind = value=>typeof value==='string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(value);
const fieldChecks = {
  text:textValue, avatar:mediaKey, image:mediaKey, count:integer,
  price:v=>typeof v==='string' && /^-?\d{1,15}(?:\.\d{1,6})?$/.test(v),
  time:v=>v===null || (record(v)&&Object.keys(v).length===1&&integer(v.seconds)) || (typeof v==='string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v) &&
    Number.isFinite(Date.parse(v)) && new Date(v).toISOString()===v.slice(0,-1)+'.000Z'),
  tags:v=>Array.isArray(v) && v.length<=50 && v.every(s=>textValue(s) && s.trim() && s.length<=128),
  list:v=>integer(v) && v<=10000,
  progress:v=>record(v) && Object.keys(v).length===2 && kind(v.kind) && bounded(v.percent) &&
    v.percent.every(p=>Number.isFinite(p) && p>=0 && p<=100),
  form:v=>record(v) && Object.keys(v).length===2 && kind(v.state) && textValue(v.value),
  button:kind
};
function checkFields(keys) {
  if (!keys.length || new Set(keys).size!==keys.length) throw new Error('fields 须至少选择一个字段且不能重复');
  for (const key of keys) if (!Object.hasOwn(fieldChecks,key)) throw new Error('未知字段 '+key);
}

// Old saved chapter configs remain readable. Newly created templates are general.
export function sampleTemplate(profile='general', fields) {
  if (profile==='manga' && fields===undefined) return mangaTemplate();
  if (profile!=='general') throw new Error('仅支持 general 或 manga，--fields 仅可用于 general');
  const defaults=generalFields();
  const keys=fields===undefined ? Object.keys(defaults) : fields;
  if (!Array.isArray(keys)) throw new Error('fields 请选择字段数组');
  checkFields(keys);
  return {profile,fields:Object.fromEntries(keys.map(key=>[key,defaults[key]]))};
}

export function sampleFromPlan(plan) {
  const fields=plan?.sampleFields;
  if(!Array.isArray(fields)||!fields.length||!fields.every(k=>typeof k==='string'&&Object.hasOwn(fieldChecks,k)))
    throw Error('计划没有可用样本字段。先核实未识别元素，或用 --fields 选择本次需要的字段。');
  const result=sampleTemplate('general',fields);
  if(result.fields.time && plan.timeKinds!==undefined) {
    if(!Array.isArray(plan.timeKinds)||!plan.timeKinds.every(k=>k==='calendar'||k==='duration'))throw Error('请核实时间类型');
    if(plan.timeKinds.includes('duration')){
      const calendar=plan.timeKinds.includes('calendar')?result.fields.time:[];
      result.fields.time=[...calendar,...[0,59,60,3599,3600].map(seconds=>({seconds}))];
    }
  }
  if(result.fields.progress){
    const kinds=plan.progressKinds??[];
    if(!Array.isArray(kinds)||!kinds.every(k=>['playback','upload','download'].includes(k))||
      new Set(kinds).size!==kinds.length)throw Error('请核实页面计划中的进度类型');
    const tasks=kinds.length?kinds:['task'];
    result.fields.progress=tasks.map(kind=>({kind,percent:[0,35,93,100]}));
  }
  return result;
}

function generalSamples(config) {
  const {fields}=config;
  if (Object.keys(config).some(k=>k!=='profile' && k!=='fields') || !record(fields))
    throw new Error('通用配置只接受 profile 和 fields 对象');
  checkFields(Object.keys(fields));
  const datasets={};
  for (const [key,values] of Object.entries(fields)) {
    if (!bounded(values) || !values.every(fieldChecks[key])) throw new Error(key+' 样本格式或范围无效，每个字段需 1–100 组');
    if (key==='list' && values.reduce((a,b)=>a+b,0)>20000) throw new Error('list 总条数不能超过 20000');
    if (key==='progress') {
      if (new Set(values.map(v=>v.kind)).size!==values.length) throw new Error('progress 任务类型不能重复');
      datasets[key]=values.flatMap(({kind,percent})=>percent.map((value,i)=>({
        task:'fixture-'+kind, kind, step:i+1, percent:value
      })));
      continue;
    }
    datasets[key]=values.map((value,i)=>{
      const id=key+'-'+(i+1);
      if (key==='list') return {id,items:Array.from({length:value},(_,j)=>({id:'item-'+(j+1)}))};
      if (key==='time' && record(value)) return {id,seconds:value.seconds};
      if (key==='form') return {id,state:value.state,value:value.value};
      if (key==='button') return {id,state:value};
      if (key==='avatar' || key==='image') return {id,assetKey:value};
      return {id,value};
    });
  }
  return {profile:'general',dataSource:'simulated',purpose:'fixture-only',datasets};
}

export function createSampleData(config) {
  if (!record(config)) throw new Error('请提供设计参数对象');
  if (config.profile==='general') return generalSamples(config);
  if (Object.hasOwn(config,'profile') && config.profile!=='manga') throw new Error('未知 profile');
  const {profile,...legacy}=config;
  return mangaSamples(legacy);
}

function mangaTemplate() {
  return {
    chapters:300, perGroup:50, visibleRows:7, viewport:360, tabWidths:[56,60],
    firstGap:16, lastGap:16, gap:8,
    titles:['Short', 'A deliberately long chapter title for testing truncation and wrapping at narrow widths', '第七章 · 雨后的车站', 'Capítulo especial', 'مغامرة جديدة']
  };
}

const maxChapters = 10000;
const valid = (n,min,max) => Number.isFinite(n) && n>=min && n<=max;
function mangaSamples(config) {
  const {chapters,perGroup,visibleRows,viewport,tabWidths,firstGap,lastGap,gap,titles} = config;
  const unknown = Object.keys(config).find(k=>!Object.hasOwn(mangaTemplate(),k));
  if (unknown!==undefined) throw new Error('未知参数 '+unknown);
  for (const [key,n] of Object.entries({chapters,perGroup,visibleRows})) {
    if (!Number.isSafeInteger(n) || !valid(n,key==='chapters'?0:1,maxChapters))
      throw new Error(key+' 需要有效整数，最大为 '+maxChapters);
  }
  if (!valid(viewport,1,10000) || ![firstGap,lastGap,gap].every(n=>valid(n,0,10000)) ||
      !Array.isArray(tabWidths) || !tabWidths.length || tabWidths.length>maxChapters ||
      !tabWidths.every(n=>valid(n,1,10000))) throw new Error('请核对视口、标签宽度和间距，需使用同一单位');
  if (!Array.isArray(titles) || titles.length<1 || titles.length>100 ||
      !titles.every(s=>typeof s==='string' && s.trim() && s.length<=256)) throw new Error('请提供 1–100 个有效标题，每个最长 256 个字符');

  const warnings=[];
  if (new Set(titles.map(t=>t.length)).size<2) warnings.push('标题长度单一，需补充长短文案对照');
  if (perGroup<3) warnings.push('同组不足三章，进度任务在后续分组，需切到 sample-3 所在组');
  // Derive each width from the supplied tab sequence. Reuse its last width for later tabs.
  const widths=[0];
  for(let i=0;i<Math.ceil(maxChapters/perGroup);i++)
    widths.push((i ? widths[i]+gap : firstGap+lastGap) + tabWidths[Math.min(i,tabWidths.length-1)]);
  let nearest=1;
  for(let i=2;i<widths.length;i++)
    if(Math.abs(widths[i]-viewport)<Math.abs(widths[nearest]-viewport)) nearest=i;
  const excess = widths.findIndex((w,i)=>i>0 && w>viewport+0.5);
  const overflow = excess<0 ? null : Math.max(4,excess);
  if (widths[1]>=viewport-0.5) warnings.push('单个标签也无法留出余量，少量样本未覆盖');
  if (Math.abs(widths[nearest]-viewport)>0.5) warnings.push('fit 仅为最接近一屏的样本，不能代替恰满实测');
  if (excess>0 && excess<4) warnings.push('初次溢出不足四组，另用 firstOverflow 查临界状态，用 overflow 检查切组');
  if (visibleRows>=perGroup) warnings.push('每组条数不超过可见行数，分组内长列表滚动仍需另测');
  const shortCount=Math.min(2,visibleRows,perGroup);
  const totalFor = n=>n==null || n<1 || n>=widths.length ? null : Math.min(maxChapters,n*perGroup);
  const counts={
    empty:0, requested:chapters, short:shortCount, long:Math.min(maxChapters,Math.max(4,visibleRows*3)),
    few:widths[1]<viewport-0.5 ? totalFor(widths[2]<viewport-0.5?2:1) : null,
    fit:totalFor(nearest),
    ...(excess>0 && excess<4 ? {firstOverflow:totalFor(excess)} : {}),
    overflow:totalFor(overflow),
    many:overflow==null || overflow+1>=widths.length ? null : totalFor(Math.min(widths.length-1,Math.max(overflow*3,Math.ceil(chapters/perGroup))))
  };
  const datasets={};
  for (const [key,count] of Object.entries(counts)) {
    if (count==null) {warnings.push(key+' 无可用数据，需调整样本配置或补充测试'); continue;}
    const groups=Math.ceil(count/perGroup);
    const list=Array.from({length:count},(_,i)=>({
      id:'sample-'+(i+1), title:titles[i%titles.length], number:i+1,
      date:'2026-01-'+String(i%28+1).padStart(2,'0'),
      status:key==='short'?'available':i===1?'downloaded':i===2?'downloading':'available',
      ...(i===2?{task:'sample-task',percent:35}:{})
    }));
    datasets[key]={chapters:list,groups:Array.from({length:groups},(_,i)=>({from:i*perGroup+1,to:Math.min(count,(i+1)*perGroup)})),
      estimatedContent:widths[groups],estimatedExcess:widths[groups]-viewport};
  }
  const tabs=datasets.overflow?.groups.length;
  return {
    dataSource:'simulated',purpose:'fixture-only',warnings,datasets,
    actions:{
      tabs:tabs?[['few',1],['fit',1],['overflow',1],['second',2],['middle',Math.max(3,Math.ceil(tabs/2))],['last',tabs],['return',1],['many',1]]
        .map(([step,select])=>({step,dataset:['few','fit','many'].includes(step)?step:'overflow',select}))
        .filter(a=>Object.hasOwn(datasets,a.dataset)):[],
      footer:['short','long','scroll','end'].map(step=>({step,dataset:step==='short'?'short':'long'}))
    },
    progress:['start','middle','nearEnd','complete'].map((step,i)=>({
      dataset:'long',chapter:'sample-3',task:'sample-task',step,percent:[0,35,93,100][i],
      status:i===3?'downloaded':'downloading'
    })),
    files:[1,3].map(n=>({id:'collection-'+n,items:Array.from({length:n},(_,i)=>({id:'item-'+n+'-'+i,coverKey:'fixture-cover-'+(i+1)}))}))
  };
}
