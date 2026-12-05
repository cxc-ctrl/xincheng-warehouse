import type {OrderLine} from './model';
import {ignoredOrderCode,readImportIgnoreRules} from './order-scope';

export const ORDER_SKU_MISMATCH_REASON='销售编码与订单规格不一致';
type Proposal={suggested_code:string;suggested_name:string};
type ProductName={code:string;name:string;stock_mode:string;tracking_enabled:number;supply_mode:string|null;linked:number};
type Catalog={products:Map<string,ProductName>;byName:Map<string,ProductName[]>};

export function normalizeOrderSkuSpec(value:string){
 return value.normalize('NFKC').trim().toLowerCase()
  .replace(/^规格(?:型号|名称)\s*:\s*/,'')
  .replace(/[‐‑‒–—−]/g,'-').replace(/【/g,'[').replace(/】/g,']').replace(/\s+/g,'');
}

export function isSpecificOrderSkuSpec(value:string){
 const name=normalizeOrderSkuSpec(value);
 const descriptive=name.replace(/标准|常规|通用|普通|基础|默认|随机|混合|混搭|小号|中号|大号|特大|加大|加厚|正方|圆形|长方|规格|型号|款式|尺寸|颜色|数量|直径|黑色|白色|红色|蓝色|透明|单款|套餐|单品/g,'');
 return name.length>=6&&/[\p{Script=Han}]{2,}/u.test(descriptive.replace(/(?:款|型|号|厘米|公分|毫米|套|个|件|枚|贴|张|份)+/g,''));
}

export function isOrderSkuMismatch(conflict:{reason:string}|null|undefined){
 return conflict?.reason===ORDER_SKU_MISMATCH_REASON;
}

export function readSkuMismatchProposal(conflict:{reason:string;payload:string}|null|undefined):Proposal|null{
 if(!conflict||!isOrderSkuMismatch(conflict))return null;
 try{
  const proposal=JSON.parse(conflict.payload)?.sku_mismatch;
  return typeof proposal?.suggested_code==='string'&&proposal.suggested_code&&typeof proposal?.suggested_name==='string'
   ?{suggested_code:proposal.suggested_code,suggested_name:proposal.suggested_name}:null;
 }catch{return null;}
}

const catalogsByBatch=new WeakMap<D1PreparedStatement[],Map<string,Promise<Catalog>>>();
async function readCatalog(d:D1Database,scope:string):Promise<Catalog>{
 const rows=(await d.prepare(`SELECT p.code,p.name,p.stock_mode,p.tracking_enabled,json_extract(f.config,'$.variant.supply_mode') AS supply_mode,
  EXISTS(SELECT 1 FROM stock_rules r JOIN physical_stocks s ON s.scope=r.scope AND s.code=r.stock_code
   WHERE r.scope=p.scope AND r.sales_code=p.code AND s.archived=0) AS linked
  FROM products p LEFT JOIN product_supply_profiles f ON f.scope=p.scope AND f.code=p.code WHERE p.scope=?`).bind(scope).all<ProductName>()).results;
 const ignores=await readImportIgnoreRules(d,scope),byName=new Map<string,ProductName[]>();
 for(const row of rows){
  if(row.tracking_enabled!==1||row.stock_mode==='recipe'&&!row.linked||row.supply_mode==='打印定制'||row.supply_mode==='定制订单'||ignoredOrderCode(row.code,ignores))continue;
  const name=normalizeOrderSkuSpec(row.name),matches=byName.get(name)??[];
  matches.push(row);byName.set(name,matches);
 }
 return {products:new Map(rows.map(row=>[row.code,row])),byName};
}

export async function readOrderSkuMismatch(d:D1Database,scope:string,line:Pick<OrderLine,'code'|'spec'>,batch?:D1PreparedStatement[]){
 if(!line.code||!isSpecificOrderSkuSpec(line.spec))return null;
 let pending:Promise<Catalog>;
 if(batch){
  const cached=catalogsByBatch.get(batch)??new Map<string,Promise<Catalog>>();
  catalogsByBatch.set(batch,cached);
  pending=cached.get(scope)??readCatalog(d,scope);
  cached.set(scope,pending);
 }else pending=readCatalog(d,scope);
 const catalog=await pending,spec=normalizeOrderSkuSpec(line.spec),product=catalog.products.get(line.code),matches=catalog.byName.get(spec);
 if(!product||normalizeOrderSkuSpec(product.name)===spec||matches?.length!==1)return null;
 const [match]=matches;
 return match.code!==line.code?{incomingCode:line.code,suggestedCode:match.code,suggestedName:match.name}:null;
}
