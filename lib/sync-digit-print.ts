import type {OrderLine} from './model';
import {remarkColor} from './digit-colors';
import {guardRemarkRules,readRemarkRules} from './digit-remark-actions';
import {printRange} from './print-size-rules';
import {transparentDigitColor} from './transparent-digit-color';
import {guardDigitConditions,readDigitConditions} from './warehouse-digit-conditions';

type Variant={sku:string;name:string;supply_mode:string;pack_qty:number};
type Candidate=OrderLine&{mixed:number;choice_at:number;job_at:number;chosen:string;updated_at:number};
type Board={color:string;size:number;start:number;end:number};
const layout=`SELECT json_group_array(json_object('color',color,'size',size,'start',start,'end',end)) snapshot
 FROM (SELECT v.color,v.size,v.start,v.end FROM digit_stock_variants v
 JOIN physical_stocks s ON s.scope=v.scope AND s.code=v.stock_code
 WHERE v.scope=? AND s.archived=0 ORDER BY v.color,v.size,v.start,v.end)`;

// Only reclassify previously priced automatic members. Never create a new
// print job or transfer a stocked line as a side effect of a catalog update.
export async function keepDigitPrintOnSync(d:D1Database,scope:string,variants:Variant[],now:number,rid:string,ss:D1PreparedStatement[],guard:string){
 const names=new Map(variants.filter(v=>v.supply_mode==='现货'&&/数字贴/.test(v.name)).map(v=>[v.sku,v]));
 if(!names.size)return;
 const orders=(await d.prepare(`SELECT o.*,f.color chosen,f.updated_at choice_at,j.updated_at job_at,
  EXISTS(SELECT 1 FROM orders x WHERE x.scope=o.scope AND x.shop=o.shop AND x.order_id=o.order_id AND x.key<>o.key) mixed
  FROM orders o JOIN digit_fulfillments f ON o.scope=f.scope AND o.key=f.order_key
  JOIN print_jobs j USING(scope,shop,order_id)
  WHERE o.scope=? AND o.code IN(SELECT value FROM json_each(?))
   AND o.status IN ('已发货','已完成') AND o.review=0 AND o.quantity>0 AND o.shipped_qty=o.quantity AND o.deducted_qty=0
   AND o.manual_stock_cost_cents IS NULL AND o.remarks_available=1
   AND f.status='print' AND f.reason='产品中心数码打印自动归入核算，无需仓库安排生产' AND f.fixed_groups=''
   AND f.signature=json_array(coalesce(o.buyer_remark,''),coalesce(o.seller_remark,''),o.spec,o.quantity,json('true'))
   AND j.accounting_mode='sku' AND j.cost_source='rule' AND j.status='done' AND j.cost_cents>0 AND j.needs_review=0
   AND o.key IN(SELECT value FROM json_each(j.member_keys))
   AND json_array(o.key,o.code,o.title,o.spec,o.quantity,coalesce(o.buyer_remark,''),coalesce(o.seller_remark,'')) IN(SELECT value FROM json_each(j.basis))
   AND NOT EXISTS(SELECT 1 FROM order_conflicts x WHERE x.scope=o.scope AND x.order_key=o.key)
   AND NOT EXISTS(SELECT 1 FROM import_conflict_groups x WHERE x.scope=o.scope AND x.order_key=o.key AND x.status='pending')
   AND NOT EXISTS(SELECT 1 FROM manual_outbound_links x WHERE x.scope=o.scope AND x.order_key=o.key)
   AND NOT EXISTS(SELECT 1 FROM order_returns x WHERE x.scope=o.scope AND x.order_key=o.key)
   AND NOT EXISTS(SELECT 1 FROM order_stocks x WHERE x.scope=o.scope AND x.order_key=o.key AND x.deducted_qty>0)`)
  .bind(scope,JSON.stringify([...names.keys()])).all<Candidate>()).results;
 if(!orders.length)return;
 await guardRemarkRules(d,ss,scope,rid,guard);
 await guardDigitConditions(d,ss,scope,rid,guard);
 const rules=await readRemarkRules(d,scope),conditions=await readDigitConditions(d,scope);
 const snapshot=(await d.prepare(layout).bind(scope).first<{snapshot:string}>())!.snapshot;
 const boards:Board[]=JSON.parse(snapshot);
 ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND (${layout})<>? THEN json('数字版面已变更，请重新同步') END`).bind(scope,rid,scope,snapshot));
 for(const o of orders){
  const variant=names.get(o.code)!;
  const line={...o,title:variant.name},range=printRange(line),product=printRange({...line,spec:''});
  if(!range||range.issue||!product||product.issue||range.size!==product.size||range.start!==product.start||range.end!==product.end)continue;
  if(range.pieces!==variant.pack_qty)continue;
  let reason='',color='';
  if(/^透明/.test(line.title)){
   // Transparent black boards can extend beyond legacy configuration.
   // Only an unambiguous non-black request proves printing here.
   const choice=transparentDigitColor(line,!!o.mixed);
   if(choice.status!=='print'||choice.color.includes('打印前核对颜色'))continue;
   color=choice.color;reason=choice.reason;
  }else{
   if(!/^红底白字/.test(line.title))continue;
   const same=boards.filter(b=>b.size===range.size);
   const decision=remarkColor(line,[...new Set(same.map(b=>b.color))],rules);
   if(decision.allocations.length!==1||decision.allocations[0].quantity!==o.quantity)continue;
   color=decision.allocations[0].color;
   const active=same.filter(b=>b.color===color);
   if(!active.length||conditions.some(c=>c.size===range.size&&c.color===color&&!c.enabled))continue;
   if(range.end<=Math.max(...active.map(b=>b.end)))continue;
   reason='数字贴自动转打印：'+color+'超出实际备货版面';
  }
  if(o.chosen&&o.chosen!==color)continue;
  ss.push(d.prepare(`UPDATE digit_fulfillments SET reason=?,color=?,updated_at=?
   WHERE scope=? AND order_key=? AND status='print' AND updated_at=?
   AND EXISTS(SELECT 1 FROM orders o JOIN print_jobs j USING(scope,shop,order_id)
     WHERE o.scope=? AND o.key=? AND o.updated_at=? AND j.updated_at=? AND j.needs_review=0)
   AND ${guard}`).bind(reason,color,now,scope,o.key,o.choice_at,scope,o.key,o.updated_at,o.job_at,scope,rid));
 }
}
