// Classification is a prompt for inspection. Never use it to hide a scan region
// or to infer a runtime layout box. Do not copy user text into the plan.
export const clean = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
const checks = {
  text:'字体、字重、颜色、行高、行数、省略和相邻元素',
  avatar:'裁切、蒙版、比例、角标、缺图和加载失败',
  image:'宽高比、圆角、裁切、遮罩、叠层和占位图',
  count:'计数来源、单位、缩写、分隔符、对齐和溢出',
  price:'实际金额、币种、精度、原价和现价的层级',
  time:'来源、时区、日期格式、补零和对齐',
  tags:'首尾边距、间距、选中态与切换后的位置',
  list:'空态、行距、分隔线、滚动范围和末项可见性',
  progress:'任务、进度样式、数值变化、失败和完成状态',
  form:'标签、占位、焦点、光标、输入、报错和键盘遮挡',
  button:'文案、图标、热区、禁用、加载和点击结果',
  icon:'资源框、位置、图形、颜色、间距和热区',
  layout:'容器边界、内外间距、跨区域对齐和遮挡',
  status:'呈现条件、提示、角标、装饰和状态切换',
  unknown:'对照当前设计和运行页面逐项确认用途及样式'
};
const sampleTypes=new Set(['text','avatar','image','count','price','time','tags','list','progress','form','button']);
const values=new Set(['text','count','price','time']);
const media=new Set(['avatar','image']);
const bitmap=new Set(['IMAGE','RECTANGLE','ELLIPSE','FRAME','INSTANCE','COMPONENT']);
const roles=new Map();
function register(element,examples) {
  for(const row of examples){
    const [key,...aliases]=row.split('|');
    for(const alias of [key,...aliases])roles.set(clean(alias),{element,key});
  }
}
// Each row is one narrowly scoped meaning for cross-language pairing.
// Broader families are used for planning only, never for binding a node.
register('text',[
  'nickname|usernickname|profilenickname|displayname|昵称|用户昵称|个人昵称|显示名称',
  'username|用户名|用户名称','author|authorname|bookauthor|作者名|作者昵称|作者',
  'productname|producttitle|skuname|商品名称|商品名|商品标题|产品名称',
  'videotitle|videoname|视频标题|视频名称','articletitle|articlename|文章标题|文章名称',
  'filename|文件名|文件名称','itemtitle|itemname|列表标题|项目名称',
  'domain|sitedomain|域名|站点域名','artistname|歌手名','songtitle|songname|歌曲名称|歌名',
  'booktitle|bookname|书名','mangatitle|manganame|comictitle|comicname|漫画名称|漫画标题',
  'chaptertitle|chaptername|chapterlabel|章节标题|章节名称'
]);
register('avatar',['avatar|useravatar|profileavatar|avatarimage|头像|用户头像|个人头像','authoravatar|作者头像']);
register('image',[
  'cover|coverimage|封面','productimage|productphoto|商品图片|商品图|产品图片',
  'thumbnail|thumb|缩略图','poster|海报','bannerimage|banner|横幅图片',
  'videocover|videoposter|视频封面','articlecover|文章封面','bookcover|书籍封面',
  'mangacover|comiccover|漫画封面','chapterimage|漫画正文','artwork|配图'
]);
register('count',[
  'viewcount|views|浏览量|浏览数','playcount|播放量','likecount|likes|点赞数',
  'followercount|followers|粉丝数','membercount|成员数','commentcount|评论数',
  'filecount|文件数','itemcount|数量','capacity|容量','availablespace|剩余容量|可用空间'
]);
register('price',['price|productprice|skuprice|价格|商品价格|商品价','originalprice|原价',
  'saleprice|现价|促销价','memberprice|会员价|会员价格','totalprice|总价','amount|金额']);
register('time',['date|日期','time|时间','publishdate|发布日期','chapterdate|章节日期',
  'updatedate|更新日期','publishtime|发布时间','createtime|创建时间','duration|videoduration|时长|视频时长|总时长','playtime|playbacktime|elapsedtime|播放时间|已播放时长']);
register('icon',['back|返回|返回按钮|返回图标|goback|navigateup|closedownload','more|更多|更多操作|更多图标|overflow|moremenu',
  'refresh|刷新|刷新按钮|reload','settings|设置|设置按钮|setting','download|下载|下载图标','search|搜索|搜索图标|searchicon',
  'clear|清除|清空|清除图标|cleartext','checkbox|选择框|复选框|勾选框|chapterpicked','playicon|播放图标','caret|光标|输入光标|textcursor|闪烁条']);
register('button',['playbutton|播放按钮','loginbutton|登录按钮','submitbutton|提交按钮','cancel|取消','login|登录','submit|提交','edit|编辑','save|保存','retry|重试','selectall|全选','finish|完成','delete|删除','confirm|确认']);
register('progress',['progressring|circularprogress|进度环|圆形进度','playbackprogress|playprogress|播放进度','uploadprogress|上传进度','downloadprogress|下载进度','progressbar|进度条']);
register('form',['input|输入框','password|passwordinput|密码|密码框','searchinput|searchfield|搜索框','usernameinput|账号输入框']);
register('layout',['header|标题栏','page|页面','footer|底栏','fixedfooter|底部固定区','divider|分隔线','toolbar|工具栏']);
register('tags',['tags|标签|标签组','tabs|选项卡|页签','filters|筛选标签|筛选项']);
register('list',['list|列表','searchresults|搜索结果','grid|网格']);
register('status',['membershipbadge|会员标识|会员角标','emptystate|空状态|空态','loading|加载中','error|错误提示','downloading|下载中','downloaded|已下载']);
const families=[
  ['button',/button|^btn|按钮|confirmdownload|checkdownload|selectall|bookmark|action|提交|重试/],
  ['icon',/icon|^ic(?:back|more|search|close|play|refresh)|checkbox|chevron|arrow|caret|toggle|图标|勾选|开关|箭头|光标|复选|单选/],
  ['status',/status|badge|mask|overlay|placeholder|error|loading|spinner|状态|角标|蒙[层版]|占位|遮罩|徽章|报错|提示/],
  ['form',/input|textfield|edittext|password|searchbar|^form|输入框|表单|密码|搜索框/],
  ['progress',/progress|seekbar|进度/],
  ['layout',/divider|toolbar|container|layout|separator|footer|header|分隔|容器|导航栏|标题栏|底栏|布局/],
  ['tags',/tab(?:s|list|bar|layout)?$|^tab(?:item|group)|chips$|标签组|筛选标签|分组标签|选项卡/],
  ['list',/list$|recyclerview|列表$/]
];
function info(name) {
  const last=String(name??'').normalize('NFKC').replace(/^.*?:id\//,'');
  const raw=clean(last);
  const key=clean(last.replace(/^(?:tv|iv|img|txt|textView|imageView)(?=[A-Z])/,'').replace(/^(?:tv|iv|img|txt|textview|imageview)[_\-.\s]+/i,''));
  const direct=roles.get(key);
  if(direct)return direct;
  const icon=/^(?:icon|ic)[_\-.\s/]+/i.test(last)||/^(?:icon|ic)[A-Z]/.test(last);
  const alias=roles.get(key.replace(/^(?:icon|ic)\d*/,'').replace(/\d+$/,''));
  if(alias?.element==='icon')return alias;
  if(icon)return {element:'icon'};
  if(/^(?:title|标题|headertitle|页面标题|主标题|副标题|subtitle)$/.test(key))
    return {element:'text',fixed:true,key:/^(?:title|标题|headertitle)$/.test(key)?'title':undefined};
  const control=families.find(([,re])=>re.test(raw));
  if(control)return {element:control[0]};
  return {element:'unknown'};
}
export const semantic = name => info(name).key;
const protectedParents=new Set(['button','form','icon','progress','status','tags']);
export const protectsChildren = name => protectedParents.has(info(name).element);
function kind(element,type) {
  if(values.has(element))return type==='TEXT'?'value':'review';
  if(media.has(element))return bitmap.has(type)?'artwork':'review';
  return element==='unknown'?'review':'protected';
}
export function kindOf(name,role) {
  const match=info(name);
  if(match.fixed || role==='control')return 'protected';
  return kind(match.element,role==='text'?'TEXT':role==='image'?'IMAGE':'UNKNOWN');
}
export function dataFormatMatches(a,b) {
  const l=info(a.resource),r=info(b.resource);
  if(!l.key||l.key!==r.key||!a.text?.trim()||!b.text?.trim())return false;
  if(l.element==='text')return true;
  // Keep all punctuation, grouping, currency, units, digit system and precision.
  // A changed number of digits is intentionally sent for review too.
  return /[0-9]/.test(a.text)&&a.text.length===b.text.length&&
    a.text.split('').every((c,i)=>c===b.text[i]||(/[0-9]/.test(c)&&/[0-9]/.test(b.text[i])));
}
function roleMap(layers,custom) {
  if(!Array.isArray(custom))throw Error('roles 应为按设计节点登记的数组');
  const index=new Map(layers.map(l=>[l.id,l])),result=new Map();
  for(const row of custom) {
    const layer=index.get(row?.node);
    if(!layer||result.has(row.node)||typeof row.element!=='string'||!Object.hasOwn(checks,row.element)||
       row.element==='unknown'||typeof row.basis!=='string'||!/\p{L}/u.test(row.basis)||
       /^(?:无|未知|未测|通过|正常|待确认|不适用|跳过|未核实|ok|na|todo|none|pass|unknown)$/i.test(clean(row.basis)))
      throw Error('角色需包含本页唯一节点、有效类别及具体依据');
    if(layer.isMask || info(layer.name).element!=='unknown'||kind(row.element,layer.type)==='review')
      throw Error('只能补充用途未知且类型相符的节点，不能更改已识别的元素或蒙版');
    result.set(row.node,row.element);
  }
  return result;
}
export function makeElementPlan(layers,custom=[]) {
  const explicit=roleMap(layers,custom),byId=new Map(layers.map(l=>[l.id,l]));
  const matches=new Map(layers.map(l=>[l.id, info(l.name)]));
  const progressKinds=new Set(),timeKinds=new Set(),supplemental=new Set();
  const elements=layers.map(layer=>{
    const match=matches.get(layer.id);
    const element=layer.isMask?'status':explicit.get(layer.id)??match.element;
    if(element==='progress'&&['playbackprogress','uploadprogress','downloadprogress'].includes(match.key))
      progressKinds.add(match.key.slice(0,-8));
    if(element==='icon'&&['checkbox','caret'].includes(match.key))supplemental.add('form');
    if(element==='time')timeKinds.add(['playtime','duration'].includes(match.key)?'duration':'calendar');
    const source=layer.isMask?'mask':explicit.has(layer.id)?'assigned':element==='unknown'?'review':'name';
    let category=match.fixed?'protected':kind(element,layer.type);
    // A caption inside a button, an input or a status cannot disappear as data.
    let parent=byId.get(layer.parent),depth=0;
    while(parent){
      if(++depth>256)throw Error('图层关系异常或深度超限');
      const outer=explicit.get(parent.id)??matches.get(parent.id).element;
      if(parent.isMask||protectedParents.has(outer)){
        if(category==='value'||category==='artwork')category='protected';
        break;
      }
      parent=byId.get(parent.parent);
    }
    return {node:layer.id,element,kind:category,source};
  });
  const types=[...new Set([...elements.map(e=>e.element),...supplemental])];
  const sampleFields=types.filter(t=>sampleTypes.has(t)&&(!values.has(t)&&!media.has(t)||
    elements.some(e=>e.element===t&&['value','artwork'].includes(e.kind))));
  return {elements,sampleFields,progressKinds:[...progressKinds],timeKinds:[...timeKinds],
    verify:Object.fromEntries(types.map(t=>[t,checks[t]])),
    unclassified:elements.filter(e=>e.element==='unknown'||e.kind==='review').map(e=>e.node)};
}
export function contentKind(layer) {
  const k=makeElementPlan([layer]).elements[0].kind;
  return k==='value'||k==='artwork'?k:null;
}
