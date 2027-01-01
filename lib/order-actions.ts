import {appendClosedDecision} from './closed-review-actions';
import {canCombineClose} from './closed-review';
import {appendEntryRecord} from './inventory-entry-actions';
import {sourceDetails,sourceNeedsReview,validateSource} from './order-sources';
import {ignoredOrderCode,readImportIgnoreRules} from './order-scope';
import {appendSupplyImport} from './product-center-sync';
import {appendAutoPrintAccounting} from './print-accounting';
import {resolveMissingImportSku} from './missing-order-sku';
import {appendPrintingImport} from './printing-actions';
import {financeFields,appendOrderFinance} from './freight-actions';
import {appendDigitImport} from './digit-color-actions';
import {isValid,type OrderLine} from './model';
import {importDecision,orderFingerprint,type OrderConflict} from './order-policy';
import {MAX_RECIPE_STOCKS} from './recipe-limits';
import {eligibleRecipeStockCount} from './recipe-stock-count';
import {isUnpaidWithoutExecution,unpaidImportKind,unpaidHistorySQL,unpaidHistoryArgs} from './unpaid-order-import';
import {needsReplacementReview} from './replacement-review';
import {readOutboundLink,attachOutboundHistory} from './manual-outbound';
import {ORDER_SKU_MISMATCH_REASON,isOrderSkuMismatch,isSpecificOrderSkuSpec,normalizeOrderSkuSpec,readOrderSkuMismatch,readSkuMismatchProposal} from './order-sku-mismatch';
type Validators={str:(v:unknown,max?:number)=>string;qty:(v:unknown,allowZero?:boolean)=>number;cost:(v:unknown)=>number|null;timestamp:(v:unknown)=>number};
const costSql=`SELECT COALESCE(p.cost,CASE WHEN p.stock_mode='recipe' AND EXISTS(SELECT 1 FROM stock_rules WHERE scope=p.scope AND sales_code=p.code) AND NOT EXISTS(SELECT 1 FROM stock_rules r LEFT JOIN physical_stocks s ON s.scope=r.scope AND s.code=r.stock_code WHERE r.scope=p.scope AND r.sales_code=p.code AND (s.cost IS NULL OR s.archived=1)) THEN (SELECT SUM(s.cost*r.per_unit) FROM stock_rules r JOIN physical_stocks s ON s.scope=r.scope AND s.code=r.stock_code WHERE r.scope=p.scope AND r.sales_code=p.code)+p.packing_cost ELSE NULL END) AS value FROM products p WHERE p.scope=? AND p.code=?`;
export function appendCostSnapshot(d:D1Database,ss:D1PreparedStatement[],scope:string,code:string,now:number,rid:string,guard:string){
 ss.push(d.prepare(`UPDATE orders SET unit_cost_snapshot=(${costSql}),updated_at=? WHERE scope=? AND code=? AND shipped_qty>0 AND unit_cost_snapshot IS NULL AND NOT EXISTS(SELECT 1 FROM digit_fulfillments f WHERE f.scope=orders.scope AND f.order_key=orders.key) AND ${guard}`).bind(scope,code,now,scope,code,scope,rid));
}
function appendShipmentRebase(d:D1Database,ss:D1PreparedStatement[],scope:string,key:string,at:number,shipped:number,now:number,rid:string,guard:string){
 // Adjust only active, confirmed inventories. Pending/retired components keep history.
 const sameRoute=`r.scope=order_stocks.scope AND r.order_key=order_stocks.order_key
  AND r.sales_code=order_stocks.sales_code AND r.stock_code=order_stocks.stock_code`;
 const routeStock=`FROM order_effective_rules r JOIN physical_stocks s ON s.scope=r.scope AND s.code=r.stock_code
  JOIN products p ON p.scope=r.scope AND p.code=r.sales_code WHERE ${sameRoute}`;
 ss.push(d.prepare(`UPDATE order_stocks SET deducted_qty=CASE WHEN EXISTS(
   SELECT 1 ${routeStock} AND s.count_at<? AND p.recipe_at<=? AND (s.count_at>=COALESCE(p.tracking_at,0) OR ?>=p.tracking_at))
   THEN (SELECT COALESCE(r.allocated_qty,?)*r.per_unit FROM order_effective_rules r WHERE ${sameRoute}) ELSE 0 END,
   reset=0,updated_at=? WHERE scope=? AND order_key=? AND EXISTS(
   SELECT 1 ${routeStock} AND s.archived=0 AND p.tracking_enabled=1 AND s.quantity IS NOT NULL AND ${eligibleRecipeStockCount('s','p')})
   AND ${guard}`).bind(at,at,at,shipped,now,scope,key,scope,rid));
 ss.push(d.prepare(`UPDATE orders SET deducted_qty=CASE WHEN EXISTS(SELECT 1 FROM products WHERE scope=orders.scope AND code=orders.code AND stock_mode='direct' AND tracking_enabled=1 AND quantity IS NOT NULL AND count_at>=COALESCE(tracking_at,0)) THEN CASE WHEN (SELECT count_at FROM products WHERE scope=orders.scope AND code=orders.code)<? THEN shipped_qty ELSE 0 END ELSE deducted_qty END,reset=0,updated_at=? WHERE scope=? AND key=? AND ${guard}`).bind(at,now,scope,key,scope,rid));
}
function guardOrder(d:D1Database,ss:D1PreparedStatement[],scope:string,o:OrderLine,rid:string,guard:string){
 ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND NOT EXISTS(SELECT 1 FROM orders WHERE scope=? AND key=? AND status=? AND quantity=? AND order_time=? AND amount IS ? AND cost IS ? AND shipped_at IS ? AND source_updated_at IS ? AND shipped_qty=? AND cutoff_ack_at IS ? AND buyer_remark=? AND seller_remark=? AND source_details=? AND closed_outcome IS ? AND review=?) THEN json('订单已更新，请刷新后重试') ELSE 1 END`).bind(scope,rid,scope,o.key,o.status,o.quantity,o.order_time,o.amount,o.cost,o.shipped_at??null,o.source_updated_at??null,o.shipped_qty??0,o.cutoff_ack_at??null,o.buyer_remark??'',o.seller_remark??'',o.source_details??'',o.closed_outcome??null,o.review??0));
}

async function siblingSkuMismatch(d:D1Database,scope:string,o:OrderLine){
 if(!o.code||!isSpecificOrderSkuSpec(o.spec))return false;
 const rows=(await d.prepare(`SELECT c.reason,c.payload FROM orders previous
  JOIN order_conflicts c ON c.scope=previous.scope AND c.order_key=previous.key
  WHERE previous.scope=? AND previous.shop=? AND previous.order_id=? AND previous.key<>? AND c.reason=?`)
  .bind(scope,o.shop,o.order_id,o.key,ORDER_SKU_MISMATCH_REASON).all<OrderConflict>()).results;
 const spec=normalizeOrderSkuSpec(o.spec);
 return rows.some(row=>{
  if(readSkuMismatchProposal(row)?.suggested_code!==o.code)return false;
  const candidate=JSON.parse(row.payload) as OrderLine;
  return typeof candidate.spec==='string'&&normalizeOrderSkuSpec(candidate.spec)===spec;
 });
}

async function hasConfirmedSkuRoute(d:D1Database,scope:string,o:OrderLine,old:OrderLine|null){
 if((old?.shipped_qty??0)>0||(old?.deducted_qty??0)>0)return true;
 return !!await d.prepare(`SELECT 1 WHERE EXISTS(SELECT 1 FROM digit_fulfillments
  WHERE scope=? AND order_key=? AND (status IN('manual','print') OR fixed_groups<>''))
  OR EXISTS(SELECT 1 FROM print_jobs j WHERE j.scope=? AND j.shop=? AND j.order_id=?
   AND (j.accounting_mode<>'sku' OR ? IN(SELECT value FROM json_each(j.member_keys))))
  OR EXISTS(SELECT 1 FROM order_stocks WHERE scope=? AND order_key=?)
  OR EXISTS(SELECT 1 FROM order_returns WHERE scope=? AND order_key=?)
  OR EXISTS(SELECT 1 FROM movements WHERE scope=? AND reference=? AND delta<>0)
  OR EXISTS(SELECT 1 FROM order_sku_matches WHERE scope=? AND target_key=?)`)
  .bind(scope,o.key,scope,o.shop,o.order_id,o.key,scope,o.key,scope,o.key,scope,o.key,scope,o.key).first();
}

// Plan the exact paired raw lines before writing either key. Incoming rows
// are pre-read together, so a later sibling cannot rely on prior writes.
const stagedSkuMismatchSiblings=new WeakMap<D1PreparedStatement[],Set<string>>();
export async function planOrderSkuMismatchSiblings(d:D1Database,scope:string,lines:OrderLine[],ss:D1PreparedStatement[]){
 const bySpec=new Map<string,OrderLine[]>();
 for(const o of lines){
  if(!o||typeof o.key!=='string'||typeof o.shop!=='string'||typeof o.order_id!=='string'||typeof o.code!=='string'||
    !o.code||typeof o.spec!=='string'||!isSpecificOrderSkuSpec(o.spec))continue;
  const key=JSON.stringify([o.shop,o.order_id,normalizeOrderSkuSpec(o.spec)]),group=bySpec.get(key)??[];
  group.push(o);bySpec.set(key,group);
 }
 const peers=[...bySpec.values()].filter(group=>new Set(group.map(o=>o.code)).size>1);
 if(!peers.length)return;
 const ignored=await readImportIgnoreRules(d,scope),hold=new Set<string>();
 for(const group of peers)for(const o of group){
  if(ignoredOrderCode(o.code,ignored)||isUnpaidWithoutExecution(o))continue;
  if((await resolveMissingImportSku(d,scope,o)).key!==o.key)continue;
  const proposal=await readOrderSkuMismatch(d,scope,o,ss),target=group.find(p=>p.code===proposal?.suggestedCode);
  if(!target)continue;
  const old=await d.prepare('SELECT * FROM orders WHERE scope=? AND key=?').bind(scope,o.key).first<OrderLine>();
  if(old?.source_updated_at&&o.source_updated_at&&o.source_updated_at<old.source_updated_at)continue;
  if(await d.prepare('SELECT 1 FROM manual_outbound_links WHERE scope=? AND order_key=?').bind(scope,o.key).first()||
    await hasConfirmedSkuRoute(d,scope,o,old))continue;
  hold.add(target.key);
 }
 stagedSkuMismatchSiblings.set(ss,hold);
}

function appendSkuMismatchHold(d:D1Database,ss:D1PreparedStatement[],scope:string,o:OrderLine,old:OrderLine|undefined,
 proposal:{suggested_code:string;suggested_name:string}|null,heldInput:OrderLine|null,now:number,rid:string,batch:string,guard:string){
 let held=old;
 if(heldInput){
  held={...heldInput,amount:heldInput.amount??old?.amount??null,cost:heldInput.cost??old?.cost??null,shipped_at:heldInput.shipped_at??old?.shipped_at??null,
   source_updated_at:heldInput.source_updated_at??old?.source_updated_at??null,shipped_qty:0,cutoff_ack_at:old?.cutoff_ack_at??null};
  appendOrderFinance(d,scope,heldInput,now,rid,ss,guard);
  ss.push(d.prepare(`INSERT INTO orders(scope,key,order_id,shop,platform,code,title,spec,quantity,status,order_time,amount,cost,
   deducted_qty,review,reset,batch_id,updated_at,shipped_at,source_updated_at,shipped_qty,buyer_remark,seller_remark,remarks_available,source_details)
   SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,0,1,1,?,?,?,?,0,?,?,?,? WHERE ${guard}
   ON CONFLICT(scope,key) DO UPDATE SET title=excluded.title,spec=excluded.spec,quantity=excluded.quantity,status=excluded.status,
     order_time=excluded.order_time,amount=excluded.amount,cost=excluded.cost,reset=1,review=1,batch_id=excluded.batch_id,
     updated_at=excluded.updated_at,shipped_at=excluded.shipped_at,source_updated_at=excluded.source_updated_at,
     buyer_remark=excluded.buyer_remark,seller_remark=excluded.seller_remark,remarks_available=excluded.remarks_available,source_details=excluded.source_details`)
   .bind(scope,held.key,held.order_id,held.shop,held.platform,held.code,held.title,held.spec,held.quantity,held.status,held.order_time,
    held.amount,held.cost,batch,now,held.shipped_at,held.source_updated_at,held.buyer_remark,held.seller_remark,
    Number(held.remarks_available),held.source_details,scope,rid));
 }
 if(!held)throw Error('未找到待核对订单');
 ss.push(d.prepare(`INSERT INTO order_conflicts(scope,order_key,payload,reason,fingerprint,created_at) SELECT ?,?,?,?,?,? WHERE ${guard}
  ON CONFLICT(scope,order_key) DO UPDATE SET payload=excluded.payload,reason=excluded.reason,fingerprint=excluded.fingerprint,created_at=excluded.created_at
  WHERE order_conflicts.payload<>excluded.payload OR order_conflicts.reason<>excluded.reason OR order_conflicts.fingerprint<>excluded.fingerprint`)
  .bind(scope,o.key,JSON.stringify({...o,sku_mismatch:proposal}),ORDER_SKU_MISMATCH_REASON,orderFingerprint(held),now,scope,rid));
}

export async function appendOrderImport(raw:OrderLine&{shared_order_remarks?:boolean},d:D1Database,scope:string,now:number,rid:string,batch:string,ss:D1PreparedStatement[],guard:string,v:Validators,force=false,ignoreCutoff=false,confirmSourceShipment=false,releaseStaged=false){
 const {str,qty,cost,timestamp}=v;
 if(ignoredOrderCode(raw.code,await readImportIgnoreRules(d,scope)))return;
 if(typeof raw.shop!=="string"||!raw.shop.trim())throw new Error("店铺编码为空，请先在店铺配置的暂存订单中补齐店铺");
 let o:OrderLine={...financeFields(raw),key:str(raw.key,1000),order_id:str(raw.order_id),shop:str(raw.shop),platform:str(raw.platform,30),code:str(raw.code),title:str(raw.title,1000),spec:str(raw.spec,1000),quantity:qty(raw.quantity,false),status:str(raw.status,40),order_time:timestamp(raw.order_time),amount:cost(raw.amount),cost:cost(raw.cost),shipped_at:raw.shipped_at==null?null:timestamp(raw.shipped_at),source_updated_at:raw.source_updated_at==null?null:timestamp(raw.source_updated_at),buyer_remark:raw.buyer_remark===undefined?undefined:str(raw.buyer_remark,4000),seller_remark:raw.seller_remark===undefined?undefined:str(raw.seller_remark,4000),remarks_available:raw.remarks_available===undefined?undefined:raw.remarks_available?1:0};
 if(!o.order_id||o.key!==JSON.stringify([o.shop,o.order_id,o.code||'未填编码:'+o.title+':'+o.spec]))throw new Error('订单明细标识与商家编码不一致');
 const sourceKey=o.key;
 o=await resolveMissingImportSku(d,scope,o);
 const alias=o.key!==sourceKey;
 if(alias&&ignoredOrderCode(o.code,await readImportIgnoreRules(d,scope)))return;
 ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND (SELECT target_key FROM order_sku_matches WHERE scope=? AND source_key=?) IS NOT ?
  THEN json('订单已人工关联编码，请重新导入') ELSE 1 END`).bind(scope,rid,scope,sourceKey,alias?o.key:null));
 if(!releaseStaged){if(await d.prepare("SELECT 1 FROM import_conflict_groups WHERE scope=? AND order_key=? AND status='pending'").bind(scope,o.key).first()){if(force)throw Error('请先在导入冲突暂存区核对该商品');return;}ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND EXISTS(SELECT 1 FROM import_conflict_groups WHERE scope=? AND order_key=? AND status='pending') THEN json('该商品刚被暂存为冲突，请刷新后核对') ELSE 1 END`).bind(scope,rid,scope,o.key));}
 if(o.shipped_at!=null&&(o.shipped_at<o.order_time||o.shipped_at>now+60000)||o.source_updated_at!=null&&o.source_updated_at>now+60000)throw new Error('发货时间或更新时间无效');
 if(await d.prepare('SELECT 1 FROM work_order_exclusions WHERE scope=? AND shop=? AND order_id=?').bind(scope,o.shop,o.order_id).first())return;
 ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND EXISTS(SELECT 1 FROM work_order_exclusions WHERE scope=? AND shop=? AND order_id=?) THEN json('该订单已标记工单定制，请重新导入以跳过') ELSE 1 END`).bind(scope,rid,scope,o.shop,o.order_id));
 const old=await d.prepare('SELECT * FROM orders WHERE scope=? AND key=?').bind(scope,o.key).first<OrderLine>();
 o.source_details=validateSource(raw,old??undefined,confirmSourceShipment);
 const detail=sourceDetails(o);
 const duplicate=await d.prepare("SELECT shop FROM orders WHERE scope=? AND order_id=? AND shop<>? AND (?=1 OR source_details<>'') LIMIT 1").bind(scope,o.order_id,o.shop,detail?1:0).first<{shop:string}>();
 if(duplicate)throw Error('订单 '+o.order_id+' 已在店铺 '+duplicate.shop+' 导入，请关联原店铺，避免重复扣库存');
 ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND EXISTS(SELECT 1 FROM orders WHERE scope=? AND order_id=? AND shop<>? AND (?=1 OR source_details<>'')) THEN json('跨来源订单已存在，请关联原店铺') ELSE 1 END`).bind(scope,rid,scope,o.order_id,o.shop,detail?1:0));
 if(detail){
  ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND EXISTS(SELECT 1 FROM order_source_shops WHERE scope=? AND source='xiaohongshu' AND source_shop=? AND (shop<>? OR platform<>?)) THEN json('小红书店铺关联已变化，请重新上传') ELSE 1 END`).bind(scope,rid,scope,detail.shop_name,o.shop,o.platform));
  ss.push(d.prepare(`INSERT INTO order_source_shops(scope,source,source_shop,platform,shop) SELECT ?,'xiaohongshu',?,?,? WHERE ${guard} ON CONFLICT(scope,source,source_shop) DO NOTHING`).bind(scope,detail.shop_name,o.platform,o.shop,scope,rid));
 }
 if(old&&old.platform!==o.platform)throw new Error('同店铺编码和订单号的平台发生变化，请核对ERP店铺编码与平台，原订单和库存保持不变');
 o.buyer_remark??=old?.buyer_remark??'';o.seller_remark??=old?.seller_remark??'';o.remarks_available??=old?.remarks_available??0;
 const unpaidCandidate=isUnpaidWithoutExecution(o)||!!old&&isUnpaidWithoutExecution(old);
 const history=unpaidCandidate?!!(await d.prepare(`SELECT (${unpaidHistorySQL}) present`).bind(...unpaidHistoryArgs(scope,o)).first<{present:number}>())?.present:true;
 const unpaidKind=unpaidImportKind(old??undefined,o,history);
 if(unpaidKind)ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND (${unpaidHistorySQL}) THEN json('订单已有出库或打印记录，请刷新核对') ELSE 1 END`).bind(scope,rid,...unpaidHistoryArgs(scope,o)));
 if(unpaidKind==='skip')return;
 const outbound=await readOutboundLink(d,scope,o,rid,ss,guard);
 if(outbound&&(outbound.platform!==o.platform||outbound.quantity!==o.quantity))throw Error('订单 '+o.order_id+' · '+o.code+' 与手动出库的平台或数量不一致（已出库 '+outbound.quantity+'，导入 '+o.quantity+'），请核对出库记录和订单原表');
 if(!old&&!alias&&!outbound&&(stagedSkuMismatchSiblings.get(ss)?.has(o.key)||await siblingSkuMismatch(d,scope,o)))return;
 const importBasis=outbound&&old?{...o,shipped_at:old.shipped_at}:o;
 let decision=force?'apply':importDecision(old??undefined,importBasis);if(decision==='ignore')return;
 if(unpaidKind==='cancel')decision='apply';
 if(old?.closed_outcome&&(!['已关闭','已取消'].includes(o.status)||old.quantity!==o.quantity||old.spec!==o.spec)){
  if(force)throw Error('这条明细已经确认发货结果，请核实原处理记录，不能直接覆盖');
  decision='conflict';
 }
 if(old)guardOrder(d,ss,scope,old,rid,guard);
 else ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND EXISTS(SELECT 1 FROM orders WHERE scope=? AND key=?) THEN json('订单已由另一批次录入，请刷新重试') ELSE 1 END`).bind(scope,rid,scope,o.key));
 const priorMismatch=old?await d.prepare(`SELECT * FROM order_conflicts WHERE scope=? AND order_key=? AND reason=?`)
  .bind(scope,o.key,ORDER_SKU_MISMATCH_REASON).first<OrderConflict>():null;
 const detected=!alias&&!outbound?await readOrderSkuMismatch(d,scope,o,ss):null;
 const mismatch=!!priorMismatch||!!detected&&!await hasConfirmedSkuRoute(d,scope,o,old);
 if(mismatch){
  if(force&&!releaseStaged)throw Error('请先确认正确的销售SKU，再处理该订单');
  const proposal=detected?{suggested_code:detected.suggestedCode,suggested_name:detected.suggestedName}:readSkuMismatchProposal(priorMismatch);
  const noShipment=old&&(old.shipped_qty??0)===0&&(old.deducted_qty??0)===0;
  const shippingOnly=noShipment&&decision==='conflict'&&['未发货','待发货','已付款'].includes(old.status)&&isValid(o.status)
   &&o.shipped_at!=null&&(old.shipped_at==null||old.shipped_at===o.shipped_at)&&old.quantity===o.quantity&&old.order_time===o.order_time
   &&normalizeOrderSkuSpec(old.spec)===normalizeOrderSkuSpec(o.spec)&&!sourceNeedsReview(o);
  // The incoming shipment can become the held fact without accepting a
  // disputed amount or cost. The complete ERP candidate stays in the conflict.
  const heldInput=!old||noShipment&&decision==='apply'?o:shippingOnly?{
   ...o,amount:old.amount,cost:old.cost,refund_amount:undefined,net_amount:undefined,
  }:null;
  appendSkuMismatchHold(d,ss,scope,o,old??undefined,proposal,heldInput,now,rid,batch,guard);
  return;
 }
 ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND EXISTS(SELECT 1 FROM order_conflicts WHERE scope=? AND order_key=? AND reason=?)
  THEN json('已有销售编码与规格待核对，请刷新') ELSE 1 END`).bind(scope,rid,scope,o.key,ORDER_SKU_MISMATCH_REASON));
 if(decision==='conflict'){
  ss.push(d.prepare(`INSERT INTO order_conflicts(scope,order_key,payload,reason,fingerprint,created_at) SELECT ?,?,?,?,?,? WHERE ${guard} ON CONFLICT(scope,order_key) DO UPDATE SET payload=excluded.payload,reason=excluded.reason,fingerprint=excluded.fingerprint,created_at=excluded.created_at`).bind(scope,o.key,JSON.stringify(o),'本次数据与已保存订单不同，缺少可确认先后顺序的更新时间；已保留原订单和库存。',orderFingerprint(old!),now,scope,rid));return;
 }
 appendOrderFinance(d,scope,o,now,rid,ss,guard);
 // Keep confirmed physical and printing decisions on later ERP exports. Refresh money only.
 if(old?.closed_outcome){
  ss.push(d.prepare(`UPDATE orders SET amount=COALESCE(?,amount),cost=COALESCE(?,cost),source_updated_at=COALESCE(?,source_updated_at),updated_at=? WHERE scope=? AND key=? AND ${guard}`).bind(o.amount??null,o.cost??null,o.source_updated_at??null,now,scope,o.key,scope,rid));
  const saved={...old,amount:o.amount??old.amount,cost:o.cost??old.cost,source_updated_at:o.source_updated_at??old.source_updated_at};
  ss.push(d.prepare(`UPDATE order_conflicts SET fingerprint=? WHERE scope=? AND order_key=? AND ${guard}`).bind(orderFingerprint(saved),scope,o.key,scope,rid));
  return;
 }
 const execution=(detail?.shipment_confirmed||releaseStaged&&confirmSourceShipment)&&o.shipped_at&&!isValid(o.status)?{...o,status:'已发货'}:o;
 const awaitingReplacement=!outbound&&!old?.shipped_qty&&isValid(execution.status)&&needsReplacementReview(o);
 const wholePrint=!awaitingReplacement&&!outbound&&await appendPrintingImport(d,scope,execution,old??undefined,now,rid,ss,guard);
 const supply=wholePrint||outbound||awaitingReplacement?{handled:false,cost:undefined}:await appendSupplyImport(d,ss,scope,execution,old??undefined,now,rid,guard,ignoreCutoff,raw.shared_order_remarks===true);
 const digitCost=outbound?outbound.unit_cost:wholePrint||awaitingReplacement?null:supply.handled?supply.cost:await appendDigitImport(d,ss,scope,execution,old??undefined,now,rid,guard,ignoreCutoff);
 const testImport=ignoreCutoff&&isValid(o.status);
 const shipped=Math.max(old?.shipped_qty??0,isValid(execution.status)&&!awaitingReplacement?o.quantity:0),shipAt=outbound&&shipped?Math.max(outbound.fulfilled_at,o.order_time):o.shipped_at??old?.shipped_at??null,stockAt=shipAt??o.order_time;
 const snapshot=wholePrint?null:old?.unit_cost_snapshot??(shipped&&digitCost!==undefined?digitCost:shipped?(await d.prepare(costSql).bind(scope,o.code).first<{value:number|null}>())?.value:null)??null;
 const review=supply.review||awaitingReplacement||(sourceNeedsReview(o)&&(!old||sourceDetails(old)?.after_sale!==detail?.after_sale||sourceDetails(old)?.status!==detail?.status))||old?.review===1||!!(old?.shipped_qty&&((!isValid(o.status)&&old.status!==o.status)||o.quantity<old.quantity))?1:0;
 ss.push(d.prepare(`INSERT INTO orders(scope,key,order_id,shop,platform,code,title,spec,quantity,status,order_time,amount,cost,deducted_qty,review,reset,batch_id,updated_at,shipped_at,source_updated_at,shipped_qty,unit_cost_snapshot,buyer_remark,seller_remark,remarks_available)
 SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,COALESCE((SELECT CASE WHEN ?=1 AND stock_mode='direct' AND tracking_enabled=1 AND count_at>=COALESCE(tracking_at,0) AND quantity IS NOT NULL AND (?=1 OR count_at<?) THEN ? ELSE 0 END FROM products WHERE scope=? AND code=?),0),?,0,?,?,?,?,?,?,?,?,?
 WHERE ${guard}
 ON CONFLICT(scope,key) DO UPDATE SET title=excluded.title,spec=excluded.spec,buyer_remark=excluded.buyer_remark,seller_remark=excluded.seller_remark,remarks_available=excluded.remarks_available,quantity=excluded.quantity,status=excluded.status,order_time=excluded.order_time,amount=excluded.amount,cost=excluded.cost,reset=0,batch_id=excluded.batch_id,updated_at=excluded.updated_at,review=excluded.review,shipped_at=excluded.shipped_at,source_updated_at=COALESCE(excluded.source_updated_at,orders.source_updated_at),shipped_qty=excluded.shipped_qty,unit_cost_snapshot=COALESCE(orders.unit_cost_snapshot,excluded.unit_cost_snapshot),deducted_qty=MAX(orders.deducted_qty,excluded.deducted_qty)`)
 .bind(scope,o.key,o.order_id,o.shop,o.platform,o.code,o.title,o.spec,o.quantity,o.status,o.order_time,o.amount??old?.amount??null,o.cost??old?.cost??null,wholePrint||supply.holdStock?0:1,testImport?1:0,stockAt,outbound?0:shipped,scope,o.code,review,batch,now,shipAt,o.source_updated_at??null,shipped,snapshot,o.buyer_remark,o.seller_remark,Number(o.remarks_available),scope,rid));
 ss.push(d.prepare(`UPDATE orders SET source_details=? WHERE scope=? AND key=? AND ${guard}`).bind(o.source_details,scope,o.key,scope,rid));
 if(wholePrint)ss.push(d.prepare(`UPDATE orders SET deducted_qty=0,reset=1,unit_cost_snapshot=NULL WHERE scope=? AND key=? AND NOT EXISTS(SELECT 1 FROM print_jobs j WHERE j.scope=orders.scope AND j.shop=orders.shop AND j.order_id=orders.order_id AND j.accounting_mode='sku') AND ${guard}`).bind(scope,o.key,scope,rid));
 // A print line has its own future cost basis; neither ERP cost nor the
 // finished-stock cost snapshot is a confirmed printing cost.
 ss.push(d.prepare(`UPDATE orders SET unit_cost_snapshot=NULL WHERE scope=? AND key=? AND EXISTS(SELECT 1 FROM digit_fulfillments f WHERE f.scope=orders.scope AND f.order_key=orders.key AND f.status='print') AND NOT EXISTS(SELECT 1 FROM print_jobs j WHERE j.scope=orders.scope AND j.shop=orders.shop AND j.order_id=orders.order_id AND j.accounting_mode='sku') AND ${guard}`).bind(scope,o.key,scope,rid));
 if(outbound&&shipped&&!old?.shipped_qty)attachOutboundHistory(d,scope,o,outbound,now,rid,ss,guard);
 if(old&&!outbound&&!testImport&&!wholePrint&&!supply.holdStock&&(old.shipped_at??old.order_time)!==stockAt)appendShipmentRebase(d,ss,scope,o.key,stockAt,shipped,now,rid,guard);
 // A later accepted update must not strand a pending conflict with a stale fingerprint.
 const saved={...o,amount:o.amount??old?.amount??null,cost:o.cost??old?.cost??null,shipped_at:shipAt,source_updated_at:o.source_updated_at??old?.source_updated_at??null,shipped_qty:shipped,cutoff_ack_at:old?.cutoff_ack_at??null};
 ss.push(d.prepare(`UPDATE order_conflicts SET fingerprint=? WHERE scope=? AND order_key=? AND ${guard}`).bind(orderFingerprint(saved),scope,o.key,scope,rid));
 if(unpaidKind==='cancel')ss.push(d.prepare(`DELETE FROM order_conflicts WHERE scope=? AND order_key=? AND ${guard}`).bind(scope,o.key,scope,rid));
}
export async function appendOrderReview(b:Record<string,any>,d:D1Database,scope:string,now:number,rid:string,ss:D1PreparedStatement[],guard:string,v:Validators,batchReview=false){
 const key=v.str(b.key,1000),o=await d.prepare('SELECT * FROM orders WHERE scope=? AND key=?').bind(scope,key).first<OrderLine&{updated_at:number;reset:number}>();
 if(!o||v.str(b.fingerprint,12000)!==orderFingerprint(o))throw new Error('订单已变化，请刷新后核对');
 guardOrder(d,ss,scope,o,rid,guard);
 const audit=(note:string)=>ss.push(d.prepare(`INSERT INTO movements(scope,id,code,kind,type,delta,note,at,reference,unit) SELECT ?,?,?,'order','订单核对',0,?,?,?,'份' WHERE ${guard}`).bind(scope,crypto.randomUUID(),o.code,note,now,key,scope,rid));
 const combined=b.mode==='accept_closed';
 let closing=o;
 if(combined||b.mode==='accept'||b.mode==='keep'){
  const c=await d.prepare('SELECT * FROM order_conflicts WHERE scope=? AND order_key=?').bind(scope,key).first<OrderConflict>();
  if(!c||c.created_at!==b.conflict_at||c.payload!==b.conflict_payload||c.fingerprint!==orderFingerprint(o))throw new Error('待核对数据已更新，请刷新');
  if(isOrderSkuMismatch(c))throw Error('请先确认正确的销售SKU，再处理该订单');
  ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND NOT EXISTS(SELECT 1 FROM order_conflicts WHERE scope=? AND order_key=? AND payload=? AND created_at=?) THEN json('待核对数据已更新，请刷新') ELSE 1 END`).bind(scope,rid,scope,key,c.payload,c.created_at));
  if(combined||b.mode==='accept'){
   if(combined&&!canCombineClose(o,c.payload))throw Error('订单发货信息有变化，请先单独核对本次数据');
   const accepted=JSON.parse(c.payload) as OrderLine;
   if(combined)closing={...o,status:accepted.status,review:1,updated_at:now,source_details:accepted.source_details??o.source_details};
   await appendOrderImport(accepted,d,scope,now,rid,'人工核对',ss,guard,v,true);
  }
  ss.push(d.prepare(`DELETE FROM order_conflicts WHERE scope=? AND order_key=? AND ${guard}`).bind(scope,key,scope,rid));
  // The print eligibility check must see the resolution in this transaction.
  await appendAutoPrintAccounting(d,scope,[b.mode==='keep'?o:JSON.parse(c.payload)],now,rid,ss,guard,true);
  audit((b.mode==='keep'?'保留原订单数据':'采用本次订单数据')+'；原数据 '+orderFingerprint(o)+'；待核对数据 '+c.payload);
  if(!combined)return;
  ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND NOT EXISTS(SELECT 1 FROM orders WHERE scope=? AND key=? AND status=? AND shipped_qty=? AND updated_at=?) THEN json('订单关闭状态或发货数量变化') END`).bind(scope,rid,scope,key,closing.status,o.shipped_qty,now));
  b={...b,mode:'closed'};
 }
 const closingReturn=b.mode==='closed'&&b.outcome==='returned';
 if(b.mode==='closed'){
  const result=await appendClosedDecision({...b,note:v.str(b.note??'',900)},closing,d,scope,now,rid,ss,guard,combined);
  if(!result.stockReturn){audit(result.note+' · 原实发 '+(o.shipped_qty??0)+' 份');return;}
  b={...b,mode:'return',items:result.usePrior?[]:b.items,note:result.note};
 }
 if(b.mode==='not_shipped'){
  if(!['已关闭','已取消'].includes(o.status)||!o.review||sourceDetails(o)?.shipment_confirmed)throw Error('请刷新，当前明细不适用未发货核对');
  const eligible=`SELECT 1 FROM orders x WHERE x.scope=? AND x.key=? AND x.review=1 AND COALESCE(x.deducted_qty,0)=0
   AND NOT EXISTS(SELECT 1 FROM order_stocks s WHERE s.scope=x.scope AND s.order_key=x.key AND s.deducted_qty>0)
   AND NOT EXISTS(SELECT 1 FROM order_returns r WHERE r.scope=x.scope AND r.order_key=x.key)
   AND NOT EXISTS(SELECT 1 FROM manual_outbound_links m WHERE m.scope=x.scope AND m.order_key=x.key)
   AND NOT EXISTS(SELECT 1 FROM order_conflicts c WHERE c.scope=x.scope AND c.order_key=x.key)`;
  if(!await d.prepare(eligible).bind(scope,key).first())throw Error('请先核实扣库、手工出库、退货或导入冲突，不能直接确认未发货');
  ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND NOT EXISTS(${eligible}) THEN json('出库记录已变化，请刷新') ELSE 1 END`).bind(scope,rid,scope,key));
  ss.push(d.prepare(`UPDATE orders SET shipped_qty=0,review=0,updated_at=? WHERE scope=? AND key=? AND ${guard}`).bind(now,scope,key,scope,rid));
  audit('确认未发货，仅本明细；原发货数量 '+(o.shipped_qty??0)+'，原发货时间 '+(o.shipped_at??'无')+'。保留原始时间及已有成本，不调整库存。');
  return;
 }
 if(b.mode==='source_shipment'){
  const detail=sourceDetails(o);if(!detail||isValid(o.status)||!o.shipped_at||detail.shipment_confirmed)throw Error('这条订单没有待确认的历史出库');
  if(await d.prepare('SELECT 1 FROM order_conflicts WHERE scope=? AND order_key=?').bind(scope,key).first())throw Error('请先处理导入数据冲突');
  await appendOrderImport(o,d,scope,now,rid,'人工确认小红书出库',ss,guard,v,true,false,true);
  audit('确认小红书已关闭/取消订单确实发货，按实际发货及盘点截止时间记录出库；不自动回补退货。');return;
 }
 if(b.mode==='included'){
  const r=await d.prepare(`SELECT MAX(at) AS value FROM (SELECT count_at AS at FROM products WHERE scope=? AND code=? AND stock_mode='direct' AND tracking_enabled=1 AND quantity IS NOT NULL UNION ALL SELECT s.count_at FROM order_effective_rules r JOIN physical_stocks s ON s.scope=r.scope AND s.code=r.stock_code JOIN products p ON p.scope=r.scope AND p.code=r.sales_code WHERE r.scope=? AND r.order_key=? AND s.archived=0 AND p.tracking_enabled=1 AND s.quantity IS NOT NULL) WHERE at>=?`).bind(scope,o.code,scope,o.key,o.order_time).first<{value:number|null}>();
  if(r?.value==null||o.shipped_at!=null)throw new Error('没有待确认的跨盘点订单');
  ss.push(d.prepare(`UPDATE orders SET cutoff_ack_at=?,updated_at=? WHERE scope=? AND key=? AND ${guard}`).bind(r.value,now,scope,key,scope,rid));audit('确认该订单发货已包含在当前盘点结果中，不额外扣库存。');return;
 }
 if(b.mode==='shipment'){
  const at=v.timestamp(b.shipped_at);if(at>now+60000||at<o.order_time)throw new Error('请填写下单之后、当前时间之前的实际发货时间');
  const shipped=o.shipped_qty??(isValid(o.status)?o.quantity:0);if(!shipped)throw new Error('这条订单尚无有效发货数量');
  ss.push(d.prepare(`UPDATE orders SET shipped_at=?,updated_at=? WHERE scope=? AND key=? AND ${guard}`).bind(at,now,scope,key,scope,rid));
  if(!await d.prepare('SELECT 1 FROM manual_outbound_links WHERE scope=? AND order_key=?').bind(scope,key).first())appendShipmentRebase(d,ss,scope,key,at,shipped,now,rid,guard);audit('补录实际发货时间：'+new Date(at).toISOString()+'；按实物盘点时间校正扣减。');return;
 }
 if(b.mode!=='return')throw new Error('不支持的核对操作');
 if(!combined&&await d.prepare('SELECT order_key FROM order_conflicts WHERE scope=? AND order_key=?').bind(scope,key).first())throw new Error('请先处理订单数据冲突');
 const note=v.str(b.note,1000);if(!note)throw new Error('请填写核对或退货说明');
 if(Array.isArray(b.items)&&b.items.length&&await d.prepare("SELECT 1 FROM print_jobs j WHERE scope=? AND shop=? AND order_id=? AND (accounting_mode='whole' OR EXISTS(SELECT 1 FROM json_each(j.member_keys) WHERE value=?))").bind(scope,o.shop,o.order_id,o.key).first())throw new Error('整单打印不回补现货库存，请只保存核对说明');
 if(!Array.isArray(b.items)||b.items.length>MAX_RECIPE_STOCKS)throw new Error('退货明细无效');
 const at=v.timestamp(b.at??now);if(at>now+60000||at<o.order_time)throw new Error('退货时间无效');
 const outbound=await d.prepare('SELECT items FROM manual_outbound_links WHERE scope=? AND order_key=?').bind(scope,key).first<{items:string}>();
 const actualItems=outbound?JSON.parse(outbound.items) as import('./manual-outbound').OutboundItem[]:null;
 const seen=new Set<string>(),entryItems:any[]=[];
 for(const item of b.items){
  const code=v.str(item.code),kind=item.kind;if(!['physical','product'].includes(kind)||seen.has(kind+code))throw new Error('退货实物无效或重复');seen.add(kind+code);
  const n=v.qty(item.quantity),damaged=v.qty(item.damaged??0);if(n+damaged<=0)throw Error('请填写完好或损坏退回数量');const table=kind==='physical'?'physical_stocks':'products';
  const stock=await d.prepare(`SELECT quantity,count_at,unit FROM ${table} WHERE scope=? AND code=? ${kind==='physical'?'AND archived=0':"AND stock_mode='direct' AND tracking_enabled=1"}`).bind(scope,code).first<{quantity:number|null;count_at:number|null;unit:string}>();
  if(!stock||stock.quantity==null)throw new Error('退货前请先确认这条实物的库存：'+code);
  const rule=kind==='physical'?await d.prepare('SELECT per_unit,allocated_qty FROM order_effective_rules WHERE scope=? AND order_key=? AND stock_code=?').bind(scope,o.key,code).first<{per_unit:number;allocated_qty:number|null}>():null;
  const max=actualItems?(o.shipped_qty?actualItems.find(i=>i.kind===kind&&i.code===code)?.quantity??0:0):kind==='physical'&&rule?(rule.allocated_qty??o.shipped_qty??0)*rule.per_unit:(kind==='product'&&code===o.code?o.shipped_qty??0:0);
  const returned=await d.prepare('SELECT COALESCE(SUM(quantity+damaged),0) AS n FROM order_returns WHERE scope=? AND order_key=? AND kind=? AND code=?').bind(scope,key,kind,code).first<{n:number}>();
  if(n+damaged+(returned?.n??0)>max)throw new Error('退货数量超过该订单尚可退回的数量：'+code);
  ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND (?+COALESCE((SELECT SUM(quantity+damaged) FROM order_returns WHERE scope=? AND order_key=? AND kind=? AND code=?),0)>? OR NOT EXISTS(SELECT 1 FROM ${table} WHERE scope=? AND code=? AND quantity IS NOT NULL AND count_at IS ?)) THEN json('退货超出已发数量或库存已变化，请刷新') ELSE 1 END`).bind(scope,rid,n+damaged,scope,key,kind,code,max,scope,code,stock.count_at));
  ss.push(d.prepare(`INSERT INTO order_returns(scope,id,order_key,code,kind,quantity,at,damaged) SELECT ?,?,?,?,?,?,?,? WHERE ${guard}`).bind(scope,crypto.randomUUID(),key,code,kind,n,at,damaged,scope,rid));
  entryItems.push({kind,code,unit:stock.unit,quantity:n,damaged});
  if(damaged)ss.push(d.prepare(`INSERT INTO movements(scope,id,code,kind,type,delta,note,at,effective_at,reference,unit) SELECT ?,?,?,?,'损坏退回',0,?,?,?,?,? WHERE ${guard}`).bind(scope,crypto.randomUUID(),code,kind,'订单 '+o.order_id+'；损坏退回 '+damaged+stock.unit+'，不回补、不重复扣库；'+note,now,at,key,stock.unit,scope,rid));
  ss.push(d.prepare(`UPDATE ${table} SET quantity=quantity+CASE WHEN count_at<? THEN ? ELSE 0 END,updated_at=? WHERE scope=? AND code=? AND ${guard}`).bind(at,n,now,scope,code,scope,rid));
  if(n)ss.push(d.prepare(`INSERT INTO movements(scope,id,code,kind,type,delta,note,at,effective_at,reference,unit) SELECT ?,?,?,?,'退货入库',?,?,?,?,?,? WHERE ${guard}`).bind(scope,crypto.randomUUID(),code,kind,n,'订单 '+o.order_id+'；'+note+(at<=(stock.count_at??0)?'；不晚于盘点截止，数量已包含在盘点中':''),now,at,key,stock.unit,scope,rid));
 }
 if(closingReturn||entryItems.length&&(o.closed_outcome==='sent'||o.closed_outcome==='returned')){
  // Only prorate an order-line cost when every component was returned at the same ratio.
  const expected=actualItems??(await d.prepare('SELECT stock_code AS code,COALESCE(allocated_qty,?)*per_unit AS quantity FROM order_effective_rules WHERE scope=? AND order_key=?').bind(o.shipped_qty??0,scope,key).all<{code:string;quantity:number}>()).results;
  const totals=expected.length?expected:[{code:o.code,quantity:o.shipped_qty??0}];
  // Read all receipts inside this batch, after inserts, including concurrently committed returns.
  ss.push(d.prepare(`WITH ratios AS (
   SELECT 1.0*COALESCE((SELECT SUM(r.quantity) FROM order_returns r WHERE r.scope=? AND r.order_key=? AND r.code=json_extract(i.value,'$.code') AND r.kind=json_extract(i.value,'$.kind')),0)
     /NULLIF(json_extract(i.value,'$.quantity'),0) AS ratio FROM json_each(?) i
  ) UPDATE orders SET closed_outcome='returned',closed_return_ratio=(
   SELECT CASE WHEN COUNT(ratio)=COUNT(*) AND MIN(ratio)=MAX(ratio) AND MIN(ratio) BETWEEN 0 AND 1 THEN MIN(ratio) END FROM ratios
  ) WHERE scope=? AND key=? AND ${guard}`).bind(scope,key,JSON.stringify(totals.map(r=>({code:r.code,quantity:r.quantity,kind:'kind' in r?r.kind:expected.length?'physical':'product'}))),scope,key,scope,rid));
 }
 if(entryItems.length)appendEntryRecord(d,ss,scope,rid,guard,'退货入库',o.order_id,key,entryItems,note,String(b.operator||'仓库管理员'),at,now,batchReview?crypto.randomUUID():rid);
 ss.push(d.prepare(`UPDATE orders SET review=0,updated_at=? WHERE scope=? AND key=? AND ${guard}`).bind(now,scope,key,scope,rid));audit(note+(b.items.length?'；已登记实际退货入库。':'；本次无需库存回补。'));
}
