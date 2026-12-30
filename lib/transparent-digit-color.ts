import {withoutInvoiceAnnotations} from './digit-invoice-remarks';
import {orderDigitSize} from './digit-remark-rules';
import type {OrderLine} from './model';
import {parseNumberRange} from './paper-plan';

type Line=Pick<OrderLine,'buyer_remark'|'seller_remark'>&Partial<Pick<OrderLine,'spec'|'title'>>;
type Scope='transparent'|'other'|'unscoped';
type Reading={colors:string[];instructions:string[];uncertain:boolean;unscopedBackground:boolean;scopedColor:boolean};

const colors='玫瑰红|玫红|咖啡|黑|白|红|篮|蓝|黄|绿|紫|橙|橘|粉|金|银|灰|棕|褐|咖|青';
const shade='(?:深|浅|亮|荧光|纯|正|天|墨|酒)?';
const writtenColor=new RegExp(`(${shade})(${colors})\\s*(?:色(?:的)?(?:数字|字体|字|圈|边|底)?|数字|字体|字|圈|边|底|子)|(?:^|[=:、]|要|用|换成|改成|改为|印|做|发|透明(?:底|款)?)\\s*(${shade})(${colors})(?=$|\\s|[、:：]|谢谢|就行|即可|\\d+份)`,'g');
const namedGoods=/不透明(?:数字贴|款)?|(?:普通|常规|彩色|合成纸|纸质)(?:数字贴|号码贴|款)?|透明(?:数字贴|号码贴|款|底)?/g;
const canonical:Record<string,string>={篮:'蓝',橘:'橙',咖:'咖啡',褐:'咖啡',棕:'咖啡',玫瑰红:'玫红'};
const shippingOrPackaging=/^(?:的)?\s*(?:包装|纸箱|胶带|快递袋|袋子|盒子|礼盒|卡片|杯套)/;
const negative=/(?:不要|不需要|不用|别|不发|不是|非|不能|排除)\s*(?:用|印|做|发|选|改成|换成)?\s*$/;
const coloredBackground=new RegExp(`(?:${colors})\\s*(?:色)?底`);

function cleanRemark(raw:string){
 return withoutInvoiceAnnotations(raw)
  .replace(/【[^【】|]*\|\s*(?:20\d{2}[-/])?\d{1,2}[-/]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?\s*】/g,' ')
  .replace(/\[\s*运单(?:号)?[:：][^\]\r\n]*\]/g,' ')
  .replace(/^\s*(?:快递)?运单(?:号)?\s*[:：][^\r\n]*/gm,' ')
  .replace(/(?:不要|别)(?:发|弄|搞)错(?:了)?|(?:不用|不要|无需|不)改颜色|颜色(?:不用|无需|不)改/g,' ');
}

function clauseColors(text:string){
 const positive=new Set<string>(),excluded=new Set<string>();let end=0;
 for(const hit of text.matchAll(writtenColor)){
  const next=hit.index!+hit[0].length;
  if(shippingOrPackaging.test(text.slice(next))){end=next;continue;}
  const raw=hit[2]??hit[4],prefix=text.slice(end,hit.index!)+(hit[4]?hit[0].slice(0,hit[0].length-(hit[3]+hit[4]).length):'');
  const color=raw==='黑'?'黑':(hit[1]??hit[3])+(canonical[raw]??raw);
  (negative.test(prefix)?excluded:positive).add(color);
  end=next;
 }
 return {positive:[...positive],excluded:[...excluded]};
}

function readRemark(raw:string,order:Line,mixed:boolean):Reading{
 const positive=new Set<string>(),excluded=new Set<string>(),instructions=new Set<string>();
 let uncertain=false,unscopedBackground=false,scopedColor=false,nextScope:Scope='unscoped';
 const size=orderDigitSize({spec:order.spec??'',title:order.title??''}),range=parseNumberRange(order.spec??'')||parseNumberRange(order.title??'');
 function readPart(text:string,scope:Scope){
  if(mixed&&scope==='other')return false;
  const relevant=clauseColors(text),maybeColor=/(?:换|改|混|多种|不同|指定|其他|别的)(?:个|种)?颜色|(?:颜色|色号)(?:待定|待确认|随机|看图|[:：])|(?:指定|需要|请用)色号/.test(text);
  if(!relevant.positive.length&&!relevant.excluded.length&&!maybeColor)return false;
  if(mixed){
   const requestedSizes=[...text.matchAll(/(\d+(?:\.\d+)?)\s*(?:cm|厘米|公分)/gi)].map(m=>Number(m[1])),requestedRange=parseNumberRange(text);
   const differentSize=size!=null&&requestedSizes.length>0&&!requestedSizes.includes(size);
   if(differentSize)return true;
   const differentRange=range&&requestedRange&&(range.start!==requestedRange.start||range.end!==requestedRange.end);
   if(scope==='unscoped'&&coloredBackground.test(text)){unscopedBackground=true;return true;}
   if(scope==='unscoped'||differentRange){
    if(relevant.excluded.length||relevant.positive.some(c=>c!=='黑')||maybeColor)uncertain=true;
    return true;
   }
  }
  for(const color of relevant.positive)positive.add(color);
  for(const color of relevant.excluded)excluded.add(color);
  if(scope==='transparent'&&relevant.positive.length)scopedColor=true;
  instructions.add(text.trim());
  if(maybeColor&&!relevant.positive.length||/(?:待确认|待定|二选一|或)/.test(text))uncertain=true;
  return true;
 }
 for(const rawClause of cleanRemark(raw).split(/[,，;；。！!?？\n\r]+/)){
  const clause=rawClause.trim();if(!clause)continue;
  const markers=[...clause.matchAll(namedGoods)];
  if(!markers.length){readPart(clause,nextScope);nextScope='unscoped';continue;}
  const first=markers[0],prefix=clause.slice(0,first.index);
  const trailingMaterial=markers.length===1&&/^(?:透明底)$/.test(first[0])&&/(?:色|字|圈)\s*$/.test(prefix);
  if(!trailingMaterial)readPart(prefix,'unscoped');
  for(const [index,marker] of markers.entries()){
   const scope:Scope=marker[0].startsWith('透明')?'transparent':'other';
   const part=clause.slice(trailingMaterial?0:marker.index,markers[index+1]?.index);
   nextScope=readPart(part,scope)?'unscoped':scope;
  }
 }
 if([...excluded].some(c=>positive.has(c))||excluded.size>0&&positive.size===0)uncertain=true;
 return {colors:[...positive],instructions:[...instructions],uncertain,unscopedBackground,scopedColor};
}

export function transparentDigitColor(order:Line,mixedOrder=false):{status:'stock'|'print'|'pending';color:string;reason:string}{
 const buyer=readRemark(order.buyer_remark??'',order,mixedOrder),seller=readRemark(order.seller_remark??'',order,mixedOrder);
 const buyerCustom=buyer.colors.filter(c=>c!=='黑'),sellerCustom=seller.colors.filter(c=>c!=='黑');
 const disagree=buyer.colors.length>0&&seller.colors.length>0&&(buyerCustom.length!==sellerCustom.length||buyerCustom.some(c=>!sellerCustom.includes(c)));
 const backgroundUnclear=(buyer.unscopedBackground||seller.unscopedBackground)&&!buyer.scopedColor&&!seller.scopedColor;
 const needsColorCheck=buyer.uncertain||seller.uncertain||disagree||backgroundUnclear;
 const nonBlack=[...new Set([...buyerCustom,...sellerCustom])];
 if(nonBlack.includes('白'))return {status:'stock',color:'',reason:''};
 if(nonBlack.length){
  let color=[...new Set([...buyer.instructions,...seller.instructions])].join('；');
  if(needsColorCheck){
   const remarks=[[buyer,'买家备注'],[seller,'卖家备注']] as const;
   const instructions=remarks.flatMap(([remark,label])=>remark.instructions.length?[label+'：'+remark.instructions.join('、')]:[]);
   color=[...instructions,'打印前核对颜色'].join('；');
  }
  const reason='数字贴自动转打印：透明数字贴备注要求'+nonBlack.map(c=>c+'色').join('、')+(needsColorCheck?'；打印前核对颜色':'');
  return {status:'print',color,reason};
 }
 if(needsColorCheck)return {status:'pending',color:'',reason:'透明数字贴备注颜色要求需核对'};
 return {status:'stock',color:'',reason:''};
}
