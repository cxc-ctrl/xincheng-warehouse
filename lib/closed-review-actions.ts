import {deductionBasis,returnBasis,isClosedReview,outcomes,type Outcome} from './closed-review';
import {sourceDetails} from './order-sources';
import type {OrderLine} from './model';

type Part={order_key:string;stock_code:string;deducted_qty:number;reset:number};
type ClosedLine=OrderLine&{updated_at:number;reset:number};

// Run in the same guarded batch as the order review and its receipt. No synthetic return.
export async function appendClosedDecision(b:Record<string,any>,o:ClosedLine,d:D1Database,scope:string,now:number,rid:string,ss:D1PreparedStatement[],guard:string,acceptInBatch=false){
 const outcome=b.outcome as Outcome;
 if(!isClosedReview(o)||!Object.hasOwn(outcomes,outcome)||o.closed_outcome)throw Error('关闭状态已变更或已经核实，请刷新');
 const key=o.key,unshipped=outcome==='unmade'||outcome==='printed';
 const usePrior=outcome==='returned'&&typeof b.priorReturns==='string';
 if(usePrior){
  const previous=(await d.prepare('SELECT order_key,kind,code,quantity,damaged,at FROM order_returns WHERE scope=? AND order_key=?').bind(scope,key).all<import('./order-policy').OrderReturn>()).results;
  if(!previous.length||returnBasis(previous)!==b.priorReturns||b.items?.length)throw Error('退货记录已变化，请刷新后按已有记录核实');
  ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND (SELECT count(*) FROM order_returns WHERE scope=? AND order_key=?)<>? THEN json('退货记录已变化') ELSE 1 END`).bind(scope,rid,scope,key,previous.length));
 }
 const eligible=`SELECT 1 FROM orders x WHERE x.scope=? AND x.key=? AND x.updated_at=? AND x.review=1 AND x.closed_outcome IS NULL
 AND NOT EXISTS(SELECT 1 FROM order_conflicts WHERE scope=x.scope AND order_key=x.key)
 AND NOT EXISTS(SELECT 1 FROM import_conflict_groups WHERE scope=x.scope AND order_key=x.key AND status='pending')
 ${usePrior?'':'AND NOT EXISTS(SELECT 1 FROM order_returns WHERE scope=x.scope AND order_key=x.key)'}
 ${unshipped?'AND NOT EXISTS(SELECT 1 FROM manual_outbound_links WHERE scope=x.scope AND order_key=x.key)':''}`;
 // Combined reviews still have the old status and conflict until the batch runs.
 // Always recheck the new state inside the transaction below.
 if(!acceptInBatch&&!await d.prepare(eligible).bind(scope,key,o.updated_at).first())throw Error('请先核实导入冲突、手动出库或已登记退货，不能重复处理');
 ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND NOT EXISTS(${eligible}) THEN json('核对记录已变化') ELSE 1 END`).bind(scope,rid,scope,key,o.updated_at));
 if(unshipped&&sourceDetails(o)?.shipment_confirmed)throw Error('已有人工确认的实发记录，请先核实出库');
 if(!unshipped&&!o.shipped_qty)throw Error('没有实发记录，请先确认实际出库');
 const printedSQL=`EXISTS(SELECT 1 FROM print_jobs j WHERE scope=? AND shop=? AND order_id=? AND (accounting_mode='whole' OR EXISTS(SELECT 1 FROM json_each(j.member_keys) WHERE value=?))) OR EXISTS(SELECT 1 FROM digit_fulfillments WHERE scope=? AND order_key=? AND status='print')`;
 const args=[scope,o.shop,o.order_id,key,scope,key];
 const printed=!!(await d.prepare('SELECT ('+printedSQL+') AS flag').bind(...args).first<{flag:number}>())?.flag;
 if(printed!==b.printed||usePrior&&printed||(!printed&&outcome==='printed'))throw Error('打印方式不符，请刷新后重新选择');
 ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND (${printedSQL})<>? THEN json('打印方式已变化') ELSE 1 END`).bind(scope,rid,...args,Number(printed)));
 const parts=(await d.prepare('SELECT * FROM order_stocks WHERE scope=? AND order_key=? AND deducted_qty>0').bind(scope,key).all<Part>()).results;
 if(deductionBasis(o,parts)!==b.deductions)throw Error('扣减明细有变化，请刷新后核对');
 ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND ((SELECT COUNT(*) FROM order_stocks WHERE scope=? AND order_key=? AND deducted_qty>0)<>? OR NOT EXISTS(SELECT 1 FROM orders WHERE scope=? AND key=? AND deducted_qty=? AND reset=?)) THEN json('出库已变化') ELSE 1 END`).bind(scope,rid,scope,key,parts.length,scope,key,o.deducted_qty??0,o.reset));
 const note=outcomes[outcome]+(usePrior?' · 沿用已登记退货，不重复入库':'')+(b.note?' · '+b.note:'');
 if(unshipped){
  const restore=async(kind:'physical'|'product',code:string,n:number,reset:number)=>{
   if(!n)return;
   if(printed||reset)throw Error('扣库与打印或盘点记录不一致，请先核对库存流水');
   const table=kind==='physical'?'physical_stocks':'products';
   const active=`SELECT unit FROM ${table} WHERE scope=? AND code=? AND quantity IS NOT NULL AND count_at<? AND ${kind==='physical'?'archived=0':"stock_mode='direct' AND tracking_enabled=1"}`;
   const params=[scope,code,o.shipped_at??o.order_time];
   const stock=await d.prepare(active).bind(...params).first<{unit:string}>();
   if(!stock)throw Error(code+' 已重新盘点、停用或尚未确认库存，请先核对流水');
   ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND NOT EXISTS(${active}) THEN json('盘点已变化') ELSE 1 END`).bind(scope,rid,...params));
   if(kind==='physical')ss.push(
    d.prepare(`SELECT CASE WHEN ${guard} AND NOT EXISTS(SELECT 1 FROM order_stocks WHERE scope=? AND order_key=? AND stock_code=? AND deducted_qty=? AND reset=0) THEN json('实物扣减已变化') ELSE 1 END`).bind(scope,rid,scope,key,code,n),
    d.prepare(`UPDATE order_stocks SET deducted_qty=0,reset=1,updated_at=? WHERE scope=? AND order_key=? AND stock_code=? AND ${guard}`).bind(now,scope,key,code,scope,rid));
   ss.push(d.prepare(`UPDATE ${table} SET quantity=quantity+?,updated_at=? WHERE scope=? AND code=? AND ${guard}`).bind(n,now,scope,code,scope,rid),
    d.prepare(`INSERT INTO movements(scope,id,code,kind,type,delta,note,at,reference,unit) SELECT ?,?,?,?,'未发货冲回',?,?,?,?,? WHERE ${guard}`).bind(scope,crypto.randomUUID(),code,kind,n,o.order_id+' · '+note,now,key,stock.unit,scope,rid));
  };
  if(parts.length&&o.deducted_qty)throw Error('同时存在成品和实物扣减，请核对流水');
  for(const p of parts)await restore('physical',p.stock_code,p.deducted_qty,p.reset);
  await restore('product',o.code,o.deducted_qty??0,o.reset);
 }
 const stockReturn=outcome==='returned'&&!printed;
 if(stockReturn&&!usePrior&&(!Array.isArray(b.items)||!b.items.length))throw Error('请填写本次实际收到的退货数量');
 if(!stockReturn&&b.items?.length)throw Error('该核对结果不能登记退货入库');
 ss.push(d.prepare(`UPDATE orders SET closed_outcome=?,${unshipped?'shipped_qty=0,deducted_qty=0,reset=1,':''}review=0,updated_at=? WHERE scope=? AND key=? AND ${guard}`).bind(outcome,now,scope,key,scope,rid));
 return {stockReturn,note,usePrior};
}
