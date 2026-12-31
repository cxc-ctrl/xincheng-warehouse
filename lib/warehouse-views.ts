import {isConfirmedPrint} from './order-review-filters';
import {isValid} from './model';
import {readWorkOrderExclusions} from './work-order-exclusions';
import type {DigitFulfillment} from './digit-colors';
import {manualStockCost} from './manual-stock-cost';
import {readHistoricalCountedKeys} from './historical-counted-orders';
import {isUnmatchedOrder,missingOrderSku,pendingPrintCostLines,pendingStockCostLines} from './order-review-filters';
import {enrichPrinting,type PrintAccountingJob} from './printing-actions';
import {uncountedInventory} from './uncounted-inventory';
import {readAlertPolicy} from './stock-alert-policy';
import type {AlertDemandContext} from './alert-demand';
import type {DigitVariant} from './digit-colors';
import {supplyProducts} from './product-supply-view';
import {readShopData} from './shop-actions';
import {readCostSettings} from './fulfillment-actions';
import {readDigitConditions} from './warehouse-digit-conditions';
import {readRemarkRules} from './digit-remark-actions';
import {readNamedPrintRules} from './named-print-actions';
import {readOrderRefresh} from './order-refresh';
import {cutoffTime} from './order-policy';
import {needsDigitShipmentReview} from './order-issues';
import {buildStockAlerts,type StockAlertSnapshot} from './stock-alerts';
import type {Purchase} from './purchasing';
import {withRecipeStockCountReuse} from './recipe-stock-count';
import {warehouseCatalog,inventoryLedger,recipeStock,stockReadiness,summarize,type Product,type PhysicalStock,type StockRule,type OrderLine} from './model';

export const WAREHOUSE_VIEWS=['receiving','ignoreRules','dashboard','stockAlerts','products','paper','purchasing','digitRules','history','shops','printing','import','analysis','freightCheck','all','order','reviewDetail','inventoryExport'] as const;
export type WarehouseView=typeof WAREHOUSE_VIEWS[number];
export type DashboardSummary={stockAlerts:StockAlertSnapshot;skuCount:number;categories:number;counted:number;link:number;count:number;uncounted:number;excludedUncounted?:number;qty:number;orderCount:number;alerts:number;reviews:number;stagedConflicts:number;costReviews:number;unmatched:number;orderAttention:number;top:{code:string;name:string;qty:number}[];movements:{id:string;code:string;name:string;type:string;delta:number;unit:string;note:string;at:number}[];asOf:number};
type SummaryOrder=OrderLine&{digit_status?:string;has_waybill?:number};

async function catalog(d:D1Database,scope:string,images=true,includeImages=true){
 const r=await d.batch([d.prepare('SELECT * FROM products WHERE scope=? ORDER BY category,name,code').bind(scope),d.prepare('SELECT * FROM physical_stocks WHERE scope=? ORDER BY name,code').bind(scope),d.prepare('SELECT sales_code,stock_code,per_unit FROM stock_rules WHERE scope=? ORDER BY sales_code,stock_code').bind(scope)]);
 let products=r[0].results as Product[];
 if(images)products=await supplyProducts(d,scope,products,includeImages);
 else {
  const profiles=(await d.prepare("SELECT code,json_extract(config,'$.variant.supply_mode') supply_mode,json_extract(config,'$.variant.cost_mode') cost_mode FROM product_supply_profiles WHERE scope=?").bind(scope).all<{code:string;supply_mode:string;cost_mode:string}>()).results;
  const map=new Map(profiles.map(p=>[p.code,p]));products=(await withRecipeStockCountReuse(d,scope,products)).map(p=>({...p,...map.get(p.code)}));
 }
 return {products,physical:r[1].results as PhysicalStock[],rules:r[2].results as StockRule[]};
}
async function digitConfig(d:D1Database,scope:string){return {digitConditions:await readDigitConditions(d,scope),digitRemarkRules:await readRemarkRules(d,scope),digitVariants:(await d.prepare('SELECT base_code,color,stock_code,size,start,end,available_end FROM digit_stock_variants WHERE scope=?').bind(scope).all()).results};}
async function movements(d:D1Database,scope:string,limit=300){return (await d.prepare('SELECT * FROM movements WHERE scope=? ORDER BY at DESC LIMIT ?').bind(scope,limit).all()).results;}
// Stock demand and review flags require every order, but not notes, money,
// freight bills or printing estimate snapshots. Keep actual digit-board routes.
async function stockOrders(d:D1Database,scope:string,includePrintCosts=false,queue=false){
 const reviewFields=queue?'o.cost,o.unit_cost_snapshot,o.source_details,o.amount,o.source_updated_at,':includePrintCosts?`o.cost,o.unit_cost_snapshot,
  EXISTS(SELECT 1 FROM order_waybills w WHERE w.scope=o.scope AND w.order_key=o.key) AS has_waybill,`:'';
 const r=await d.batch([
  d.prepare("SELECT o.key,o.code,o.shop,o.order_id,o.title,o.spec,o.buyer_remark,o.seller_remark,o.remarks_available,o.quantity,o.status,o.order_time,o.shipped_at,o.shipped_qty,o.review,o.closed_outcome,o.closed_return_ratio,"+reviewFields+"o.manual_stock_cost_cents,o.manual_stock_cost_basis,o.cutoff_ack_at,o.deducted_qty,CASE WHEN f.status='print' OR (j.order_id IS NOT NULL AND (COALESCE(j.accounting_mode,'whole')!='sku' OR EXISTS(SELECT 1 FROM json_each(j.member_keys) WHERE value=o.key))) THEN 'print' ELSE 'stock' END fulfillment_mode,f.status digit_status FROM orders o LEFT JOIN digit_fulfillments f ON f.scope=o.scope AND f.order_key=o.key LEFT JOIN print_jobs j ON j.scope=o.scope AND j.shop=o.shop AND j.order_id=o.order_id WHERE o.scope=? ORDER BY o.order_time DESC").bind(scope),
  d.prepare("SELECT r.order_key,r.stock_code,1.0*r.per_unit*COALESCE(r.allocated_qty,o.quantity)/o.quantity AS per_unit,COALESCE(r.allocated_qty,o.quantity)*r.per_unit quantity FROM digit_fulfillment_rules r JOIN digit_fulfillments f ON f.scope=r.scope AND f.order_key=r.order_key JOIN orders o ON o.scope=r.scope AND o.key=r.order_key WHERE r.scope=? AND f.status IN('auto','manual')").bind(scope),
  d.prepare('SELECT order_key FROM order_conflicts WHERE scope=?').bind(scope),
  d.prepare('SELECT import_test_mode FROM warehouse_settings WHERE scope=?').bind(scope),
  d.prepare("SELECT order_key FROM import_conflict_groups WHERE scope=? AND status='pending'").bind(scope),
  ...(includePrintCosts?[d.prepare('SELECT shop,order_id,accounting_mode,member_keys,note,status,cost_cents,basis,needs_review FROM print_jobs WHERE scope=?').bind(scope)]:[])
 ]);
 const parts=new Map<string,{stock_code:string;per_unit:number;quantity:number}[]>();
 for(const raw of r[1].results as {order_key:string;stock_code:string;per_unit:number;quantity:number}[]){const {order_key,...item}=raw,a=parts.get(order_key)??[];a.push(item);parts.set(order_key,a);}
 if(queue){
  const manual=await d.prepare("SELECT order_key,stock_code,1.0*quantity/allocated_qty AS per_unit,quantity FROM manual_outbound_parts WHERE scope=?").bind(scope).all<{order_key:string;stock_code:string;per_unit:number;quantity:number}>();
  for(const {order_key,...item} of manual.results){const list=parts.get(order_key)??[];list.push(item);parts.set(order_key,list);}
 }
 const historical=await readHistoricalCountedKeys(d,scope);
 const orders=(r[0].results as SummaryOrder[]).map(o=>({...o,historical_counted:historical.has(o.key),...(o.digit_status||parts.has(o.key)?{stock_items:parts.get(o.key)??[]}:{})}));
 return {orders:r[5]?enrichPrinting(orders,r[5].results as PrintAccountingJob[],false):orders,conflicts:r[2].results as {order_key:string}[],importConflicts:r[4].results as {order_key:string}[],importTestMode:(r[3].results[0] as {import_test_mode?:number}|undefined)?.import_test_mode===1};
}
export function dashboardSummary(c:{products:Product[];physical:PhysicalStock[];rules:StockRule[]},s:{orders:SummaryOrder[];conflicts:{order_key:string}[];importConflicts?:{order_key:string}[];importTestMode:boolean},recent:any[],now=Date.now(),purchases:Purchase[]=[],policy?:AlertDemandContext):DashboardSummary{
 const smap=new Map(c.physical.map(s=>[s.code,s])),bySku=new Map<string,StockRule[]>();for(const r of c.rules){const a=bySku.get(r.sales_code)??[];a.push(r);bySku.set(r.sales_code,a);}
 const products=c.products.map(p=>recipeStock(p,bySku.get(p.code)??[],smap)),pmap=new Map(products.map(p=>[p.code,p])),warehouse=warehouseCatalog(c.products,c.physical,c.rules),ledger=inventoryLedger(c.products,c.physical,c.rules);
 const states=warehouse.products.map(p=>stockReadiness(p,bySku.get(p.code)??[],smap)),stats=summarize(products,s.orders,30,now),conflicts=new Set(s.conflicts.map(c=>c.order_key));
 // Exclude digit stickers only from this ranking, before selecting its five rows.
 const digitCodes=new Set([...products.filter(p=>/数字贴|数码贴/.test(p.name+' '+p.category)).map(p=>p.code),...(policy?.variants??[]).flatMap(v=>[v.base_code,v.stock_code])]);
 const reviewOrders=s.orders.filter(o=>o.review===1||o.fulfillment_mode!=='print'&&manualStockCost(o)===null||needsDigitShipmentReview(o,o.digit_status==='pending'&&!o.historical_counted)||conflicts.has(o.key)||cutoffTime(o,pmap.has(o.code)?[pmap.get(o.code)!]:[],c.physical,bySku.get(o.code)??[],s.importTestMode)!=null);
 const costReviews=new Set([
  ...pendingPrintCostLines(s.orders).values(),
  ...pendingStockCostLines(s.orders,pmap,new Set(s.orders.filter(o=>o.digit_status==='pending').map(o=>o.key))),
 ]);
 const reviewKeys=new Set([...reviewOrders.map(o=>o.key),...costReviews,...s.orders.filter(missingOrderSku).map(o=>o.key)]);
 const stagedConflicts=s.importConflicts??[];
 const unmatchedOrders=s.orders.filter(o=>isUnmatchedOrder(o,pmap)),unmatched=unmatchedOrders.length;
 const orderAttention=new Set([...reviewKeys,...stagedConflicts.map(group=>group.order_key),...unmatchedOrders.map(o=>o.key)]).size;
 const stockAlerts=buildStockAlerts(c.products,c.physical,c.rules,s.orders,purchases,now,policy);
 return {stockAlerts:{...stockAlerts,otherRows:[],ignoredRows:[],partial:true},skuCount:warehouse.products.length,categories:new Set(warehouse.products.map(p=>p.category)).size,counted:stats.counted,link:states.filter(s=>s.label==='待关联'||s.label==='关联需修复').length,count:states.filter(s=>s.label.includes('盘点')).length,uncounted:uncountedInventory(c.products,c.physical,c.rules,policy?.variants,policy?.conditions).length,excludedUncounted:0,qty:stats.qty,orderCount:s.orders.length,alerts:stockAlerts.rows.length,reviews:reviewKeys.size,stagedConflicts:stagedConflicts.length,costReviews:costReviews.size,unmatched,orderAttention,top:[...stats.sales.entries()].filter(([code,s])=>s.qty>0&&!digitCodes.has(code)).sort((a,b)=>b[1].qty-a[1].qty).slice(0,5).map(([code,s])=>({code,name:pmap.get(code)?.name||code||'未填编码',qty:s.qty})),movements:recent.map(m=>({...m,name:(m.kind==='physical'?smap.get(m.code)?.name:pmap.get(m.code)?.name)||m.code,unit:m.unit||(m.kind==='physical'?smap.get(m.code)?.unit:pmap.get(m.code)?.unit)||''})),asOf:now};
}
// Retain complete order groups for cost and review classification. Only settled
// groups with no issues are omitted. Broad filters request the full history.
// SQLite increments total_changes for writes on this connection, data_version
// for commits on other connections. Never reuse a list across either boundary.
const recentQueue=new WeakMap<D1Database,{scope:string;user:string;revision:string;until:number;data:Awaited<ReturnType<typeof buildReviewQueue>>}>();
async function queueRevision(d:D1Database){
 const row=await d.prepare("SELECT total_changes() AS writes,data_version AS version FROM pragma_data_version").first<{writes:number;version:number}>();
 return row?row.writes+':'+row.version:null;
}
export async function readReviewQueue(d:D1Database,scope:string,user:string){
 const revision=await queueRevision(d),last=recentQueue.get(d);
 if(revision&&last?.scope===scope&&last.user===user&&last.revision===revision&&last.until>Date.now())return last.data;
 const data=await buildReviewQueue(d,scope,user);
 if(revision&&revision===await queueRevision(d))recentQueue.set(d,{scope,user,revision,until:Date.now()+30000,data});
 return data;
}
async function buildReviewQueue(d:D1Database,scope:string,user:string){
 const c=await catalog(d,scope,true,false),s=await stockOrders(d,scope,true,true);
 const pm=new Map(c.products.map(p=>[p.code,p])),bySku=new Map<string,StockRule[]>();
 for(const r of c.rules){const list=bySku.get(r.sales_code)??[];list.push(r);bySku.set(r.sales_code,list);}
 const costs=new Set(pendingPrintCostLines(s.orders).values());
 const stockCosts=pendingStockCostLines(s.orders,pm,new Set(s.orders.filter(o=>o.digit_status==='pending').map(o=>o.key)));
 const conflicts=new Set(s.conflicts.map(x=>x.order_key));
 const group=(o:OrderLine)=>JSON.stringify([o.shop,o.order_id]);
 const keep=new Set<string>();
 for(const o of s.orders){
  const p=pm.get(o.code);
  if(o.review||o.digit_status==='pending'||o.manual_stock_cost_cents!=null||conflicts.has(o.key)||
     costs.has(o.key)||stockCosts.has(o.key)||missingOrderSku(o)||isUnmatchedOrder(o,pm)||
     cutoffTime(o,p?[p]:[],c.physical,bySku.get(o.code)??[],s.importTestMode)!=null)keep.add(group(o));
 }
 const orders=s.orders.filter(o=>keep.has(group(o))),keys=new Set(orders.map(o=>o.key));
 const ids=JSON.stringify([...keys]);
 const r=await d.batch([
  d.prepare("SELECT order_key,status,color,reason,updated_at FROM digit_fulfillments WHERE scope=? AND (status='print' OR order_key IN (SELECT value FROM json_each(?)))").bind(scope,ids),
  d.prepare("SELECT * FROM order_conflicts WHERE scope=? ORDER BY created_at DESC").bind(scope),
  d.prepare("SELECT os.order_key,os.sales_code,os.stock_code,os.deducted_qty,COALESCE((SELECT unit FROM physical_stocks WHERE scope=os.scope AND code=os.stock_code),(SELECT unit FROM movements WHERE scope=os.scope AND code=os.stock_code AND reference=os.order_key AND unit!='' LIMIT 1),'张') AS unit FROM order_stocks os WHERE os.scope=? AND os.order_key IN (SELECT value FROM json_each(?))").bind(scope,ids)
 ]);
 const historical=new Set(orders.filter(o=>o.historical_counted).map(o=>o.key));
 const choices=r[0].results as DigitFulfillment[];
 const omitted={all:s.orders.length-orders.length,valid:0,print:0};
 for(const o of s.orders)if(!keys.has(o.key)&&isValid(o.status))omitted.valid++;
 const existing=new Set(s.orders.map(o=>o.key));
 for(const f of choices)if(!keys.has(f.order_key)&&existing.has(f.order_key)&&isConfirmedPrint(f))omitted.print++;
 return {user,...c,products:c.products.map(p=>({...p,images:[]})),orders,omitted,importTestMode:s.importTestMode,
  conflicts:r[1].results,orderStocks:r[2].results,
  digitFulfillments:choices.filter(f=>keys.has(f.order_key)).map(f=>({...f,historical_counted:historical.has(f.order_key)})),
  ...await digitConfig(d,scope),workOrderExclusions:await readWorkOrderExclusions(d,scope)};
}
export async function readFastWarehouseView(d:D1Database,scope:string,user:string,view:WarehouseView,key?:string){
 if(view==='dashboard'||view==='stockAlerts'){
  const c=await catalog(d,scope,false),s=await stockOrders(d,scope,view==='dashboard'),shops=await readShopData(d,scope,0,false);
  const purchases=(await d.prepare("SELECT * FROM purchase_orders WHERE scope=? AND status='pending'").bind(scope).all<Purchase>()).results;
  const policy={...await readAlertPolicy(d,scope),...await digitConfig(d,scope)};const context={...policy,variants:policy.digitVariants as DigitVariant[],conditions:policy.digitConditions,remarkRules:policy.digitRemarkRules};
  const common={user,shopPending:shops.shopPending,shopHeldTotal:shops.shopHeldTotal};
  if(view==='dashboard')return {...common,dashboard:dashboardSummary(c,s,await movements(d,scope,5),Date.now(),purchases,context)};
  return {...common,...c,...await readCostSettings(d,scope),stockAlerts:buildStockAlerts(c.products,c.physical,c.rules,s.orders,purchases,Date.now(),context)};
 }
 if(view==='reviewDetail'){
  if(!key||key.length>1000)throw new Error('订单标识无效');
  const orderRefresh=await readOrderRefresh(d,scope,{key},true);
  const settings=await d.prepare('SELECT import_test_mode FROM warehouse_settings WHERE scope=?').bind(scope).first<{import_test_mode:number}>();
  return {user,orderRefresh,importTestMode:settings?.import_test_mode===1};
 }
 if(view==='ignoreRules')return {user};
 if(view==='shops')return {user,...await readShopData(d,scope,0,false)};
 if(['products','paper','purchasing','digitRules','history','inventoryExport','order'].includes(view)){
  const c=await catalog(d,scope);if(view==='inventoryExport')return c;
  const settings=await d.prepare('SELECT import_test_mode FROM warehouse_settings WHERE scope=?').bind(scope).first<{import_test_mode:number}>();
  const shops=await readShopData(d,scope,0,false);
  const result:Record<string,unknown>={user,...c,...await readCostSettings(d,scope),importTestMode:settings?.import_test_mode===1,shopPending:shops.shopPending,shopHeldTotal:shops.shopHeldTotal};
  if(view==='products')Object.assign(result,await stockOrders(d,scope),await digitConfig(d,scope));
  if(view==='digitRules'||view==='order')Object.assign(result,await digitConfig(d,scope),await readNamedPrintRules(d,scope));
  if(view==='history')Object.assign(result,{movements:await movements(d,scope),batches:(await d.prepare('SELECT * FROM batches WHERE scope=? ORDER BY created_at DESC LIMIT 30').bind(scope).all()).results});
  if(view==='order'){if(!key||key.length>1000)throw new Error('订单标识无效');Object.assign(result,{orderRefresh:await readOrderRefresh(d,scope,{key})});}
  return result;
 }
 return null;
}
// Full-domain calculations run before trimming. Monetary allocations and
// snapshots are unchanged; only unrelated payload sections are omitted.
export function projectWarehouseView(data:Record<string,any>,view:WarehouseView){
 if(view==='all')return data;
 const out={...data};
 // Resolved order routes are already embedded in orders.stock_items. Full exports
 // and scoped edit responses retain the raw rule rows.
 delete out.digitOrderRules;
 if(view==='analysis')for(const key of ['digitFulfillments','digitVariants','orderStocks','printJobs','printEvents','printCatalog','printRules','printRuleLinks','printRuleMatches','movements','batches'])delete out[key];
 if(view==='import'){
  out.products=data.products.map((p:Product)=>({...p,images:[]}));
  for(const key of ['printJobs','printEvents','printCatalog','printRules','printRuleLinks','printRuleMatches','movements','batches'])delete out[key];
  out.digitFulfillments=data.digitFulfillments.map(({signature,fixed_groups,...rest}:Record<string,unknown>)=>rest);
 }
 if(view!=='printing'&&view!=='analysis'&&view!=='import')out.printJobs=data.printJobs.map((j:any)=>{const {estimate_snapshot,...rest}=j;return rest;});
 if(view!=='analysis'&&view!=='freightCheck'){delete out.freightBills;delete out.freightImports;delete out.freightPeriods;delete out.shopAssignments;delete out.productLifecycle;delete out.inventoryReceipts;}
 if(view==='freightCheck'){for(const key of ['printJobs','printEvents','digitOrderRules','digitFulfillments','orderStocks','printRuleMatches'])delete out[key];}
 return out;
}
