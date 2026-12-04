import {appendDigitImport} from './digit-color-actions';
import {digitSignature} from './digit-colors';
import type {OrderLine} from './model';
import {sourceNeedsReview} from './order-sources';
import {appendSupplyImport} from './product-center-sync';
import {needsReplacementReview} from './replacement-review';

type Candidate = OrderLine & {
 updated_at:number;
 choice_at:number;
 choice_reason:string;
 choice_color:string;
 choice_signature:string;
};

// Only reasons emitted by the old balance guards. Print suggestions and other
// review reasons may contain “库存不足”, so a generic substring is unsafe here.
const eligible = `f.status='pending' AND f.fixed_groups='' AND COALESCE(f.ignore_cutoff,0)=0
 AND (f.reason IN ('库存不足，请人工核对','对应版面库存不足，请核对实际发货') OR f.reason LIKE '对应颜色库存不足：%')
 AND o.status IN ('已发货','已完成') AND o.review=0 AND o.shipped_at IS NOT NULL
 AND o.shipped_qty=o.quantity AND o.quantity>0 AND o.deducted_qty=0
 AND NOT EXISTS(SELECT 1 FROM order_stocks x WHERE x.scope=o.scope AND x.order_key=o.key)
 AND NOT EXISTS(SELECT 1 FROM order_returns x WHERE x.scope=o.scope AND x.order_key=o.key)
 AND NOT EXISTS(SELECT 1 FROM movements x WHERE x.scope=o.scope AND x.reference=o.key AND x.delta<>0)
 AND NOT EXISTS(SELECT 1 FROM manual_outbound_links x WHERE x.scope=o.scope AND x.order_id=o.order_id AND x.sales_code=o.code)
 AND NOT EXISTS(SELECT 1 FROM order_conflicts x WHERE x.scope=o.scope AND x.order_key=o.key)
 AND NOT EXISTS(SELECT 1 FROM import_conflict_groups x WHERE x.scope=o.scope AND x.order_key=o.key AND x.status='pending')
 AND NOT EXISTS(SELECT 1 FROM work_order_exclusions x WHERE x.scope=o.scope AND x.shop=o.shop AND x.order_id=o.order_id)
 AND NOT EXISTS(SELECT 1 FROM print_jobs x WHERE x.scope=o.scope AND x.shop=o.shop AND x.order_id=o.order_id
  AND (COALESCE(x.accounting_mode,'whole')<>'sku' OR EXISTS(SELECT 1 FROM json_each(x.member_keys) WHERE value=o.key)))`;

// Start with the few shortage choices before checking the wider movement ledger.
const candidateJoin = 'FROM digit_fulfillments f CROSS JOIN orders o ON o.scope=f.scope AND o.key=f.order_key';

export async function readHistoricalShortages(d:D1Database,scope:string){
 const rows=(await d.prepare(`SELECT o.*,f.updated_at AS choice_at,f.reason AS choice_reason,f.color AS choice_color,
  f.signature AS choice_signature ${candidateJoin} WHERE o.scope=? AND ${eligible} ORDER BY o.shipped_at,o.key`).bind(scope).all<Candidate>()).results;
 return rows.filter(o=>o.choice_signature===digitSignature(o)&&!sourceNeedsReview(o)&&!needsReplacementReview(o));
}

export async function reconcileHistoricalShortage(d:D1Database,scope:string,o:Candidate,now=Date.now()):Promise<'deducted'|'counted'|'skipped'>{
 const rid=crypto.randomUUID();
 const guard='NOT EXISTS(SELECT 1 FROM receipts WHERE scope=? AND id=?)';
 const statements:D1PreparedStatement[]=[d.prepare(`SELECT CASE WHEN NOT EXISTS(SELECT 1 ${candidateJoin}
  WHERE o.scope=? AND o.key=? AND o.updated_at=? AND f.updated_at=? AND f.reason=? AND f.signature=? AND ${eligible})
  THEN json('缺货订单已更新') ELSE 1 END`).bind(scope,o.key,o.updated_at,o.choice_at,o.choice_reason,o.choice_signature)];
 // Reconstruct the normal dispatch route. No ERP or finance fields are imported.
 const supply=await appendSupplyImport(d,statements,scope,o,o,now,rid,guard,false);
 const cost=supply.handled?supply.cost:await appendDigitImport(d,statements,scope,o,o,now,rid,guard,false);
 if(!supply.handled&&cost===undefined)return 'skipped';

 const disposition=`SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM digit_fulfillments
  WHERE scope=? AND order_key=? AND status='auto' AND updated_at=? AND (?='' OR color=?) AND ignore_cutoff=0)
  THEN 'route' ELSE (SELECT CASE
    WHEN COUNT(*)=0 OR SUM(CASE WHEN r.sales_code<>? OR p.code IS NULL OR p.stock_mode<>'recipe' OR p.tracking_enabled<>1
      OR p.recipe_at IS NULL OR p.recipe_at>? OR s.code IS NULL OR s.archived=1 OR s.quantity IS NULL
      OR s.count_at IS NULL OR s.count_at<COALESCE(p.tracking_at,0) OR r.per_unit<=0
      OR COALESCE(r.allocated_qty,?)<=0 THEN 1 ELSE 0 END)>0 THEN 'route'
    WHEN MIN(s.count_at)>=? THEN 'counted'
    WHEN MAX(s.count_at)>=? THEN 'mixed'
    ELSE 'eligible' END
    FROM order_effective_rules r
    LEFT JOIN physical_stocks s ON s.scope=r.scope AND s.code=r.stock_code
    LEFT JOIN products p ON p.scope=r.scope AND p.code=r.sales_code
    WHERE r.scope=? AND r.order_key=?) END`;
 const routeArgs=[scope,o.key,now,o.choice_color,o.choice_color,o.code,o.shipped_at,o.shipped_qty,
  o.shipped_at,o.shipped_at,scope,o.key];
 const dispositionIndex=statements.length;
 statements.push(d.prepare(`${disposition} AS historical_shortage_disposition`).bind(...routeArgs));
 statements.push(d.prepare(`SELECT CASE WHEN (${disposition}) NOT IN('eligible','counted')
  THEN json('库存关联或盘点起算已变化') ELSE 1 END`).bind(...routeArgs));

 // At this point all parts are on the same side of the shipment cutoff. A
 // later count already absorbs that shipment, so preserve costs and balances.
 const includedInCount=`EXISTS(SELECT 1 FROM order_effective_rules r
  JOIN physical_stocks s ON s.scope=r.scope AND s.code=r.stock_code
  WHERE r.scope=? AND r.order_key=? AND s.count_at>=?)`;
 const cutoffArgs=[scope,o.key,o.shipped_at];
 statements.push(d.prepare(`UPDATE digit_fulfillments SET reason='该笔发货已计入后续盘点，无需再次扣减库存'
  WHERE scope=? AND order_key=? AND ${includedInCount} AND ${guard}`).bind(scope,o.key,...cutoffArgs,scope,rid));
 // The normal order trigger posts the stock and movement records for shipments
 // after the count. Require a full deduction, or no deduction at all if counted.
 statements.push(d.prepare(`UPDATE orders SET unit_cost_snapshot=COALESCE(unit_cost_snapshot,?),reset=0,updated_at=?
  WHERE scope=? AND key=? AND NOT ${includedInCount} AND ${guard}`).bind(cost??null,now,scope,o.key,...cutoffArgs,scope,rid));
 statements.push(d.prepare(`SELECT CASE WHEN ${includedInCount} THEN CASE WHEN
  EXISTS(SELECT 1 FROM order_stocks WHERE scope=? AND order_key=?) OR
  EXISTS(SELECT 1 FROM movements WHERE scope=? AND reference=? AND delta<>0)
  THEN json('已计入盘点的订单不能重新扣减') ELSE 1 END
  WHEN EXISTS(SELECT 1 FROM order_effective_rules r
  LEFT JOIN order_stocks s ON s.scope=r.scope AND s.order_key=r.order_key AND s.stock_code=r.stock_code
  WHERE r.scope=? AND r.order_key=? AND (s.stock_code IS NULL OR ABS(s.deducted_qty-COALESCE(r.allocated_qty,?)*r.per_unit)>0.00000001))
  THEN json('扣减记录未完整生成') ELSE 1 END`).bind(...cutoffArgs,scope,o.key,scope,o.key,scope,o.key,o.shipped_qty));
 try{
  const results=await d.batch<{historical_shortage_disposition:string}>(statements);
  return results[dispositionIndex].results[0].historical_shortage_disposition==='counted'?'counted':'deducted';
 }catch(error){
  if(error instanceof Error&&/malformed JSON|JSON parse/i.test(error.message))return 'skipped';
  throw error;
 }
}
