import {namedPrintContext,contextData,guardNamedEstimate} from './named-print-actions';
import {createLinkedPrintEstimator} from './named-print-rules';
import {printRange} from './print-size-rules';
import {readDigitConditions} from './warehouse-digit-conditions';
import {transparentDigitColor} from './transparent-digit-color';
import type {OrderLine} from './model';

// Historical reconciliation is limited to unchanged, explicitly routed lines.
const recoverable=`AND o.quantity>0 AND o.shipped_qty<=o.quantity
 AND NOT EXISTS(SELECT 1 FROM print_jobs j WHERE j.scope=o.scope AND j.shop=o.shop AND j.order_id=o.order_id
   AND (j.status='cancelled' OR j.needs_review=1 OR (j.cost_cents IS NOT NULL AND j.cost_source IS NOT 'rule')))
 AND EXISTS(SELECT 1 FROM digit_fulfillments f
   WHERE f.scope=o.scope AND f.order_key=o.key AND f.status='pending' AND f.fixed_groups=''
   AND f.reason LIKE '建议整单打印：商品配置为数码打印%'
   AND f.signature=json_array(coalesce(o.buyer_remark,''),coalesce(o.seller_remark,''),o.spec,o.quantity,json(CASE WHEN o.remarks_available THEN 'true' ELSE 'false' END)))
 AND (EXISTS(SELECT 1 FROM print_rule_links l JOIN print_rules r ON r.scope=l.scope AND r.id=l.rule_id
    WHERE l.scope=o.scope AND l.code=o.code AND r.enabled=1 AND l.rule_id='pc:'||json_extract(p.config,'$.variant.print_rule_code'))
    OR (o.code LIKE '%-YNDLBXT-%' AND json_extract(p.config,'$.variant.cost')>0
    AND (json_extract(p.config,'$.variant.name') LIKE '%羊年对联冰箱贴%' OR json_extract(p.config,'$.variant.product_name') LIKE '%羊年对联冰箱贴%')))`;
type Group={shop:string;order_id:string};
export async function appendAutoPrintAccounting(d:D1Database,scope:string,groups:Group[],now:number,rid:string,ss:D1PreparedStatement[],guard:string,recover=false){
 for(const g of new Map(groups.map(g=>[JSON.stringify([g.shop,g.order_id]),g])).values()){
  ss.push(d.prepare(`INSERT INTO digit_fulfillments(scope,order_key,status,color,reason,signature,updated_at)
   SELECT o.scope,o.key,'print','','产品中心数码打印自动归入核算，无需仓库安排生产',json_array(coalesce(o.buyer_remark,''),coalesce(o.seller_remark,''),o.spec,o.quantity,json(CASE WHEN o.remarks_available THEN 'true' ELSE 'false' END)),?
   FROM orders o JOIN product_supply_profiles p ON p.scope=o.scope AND p.code=o.code
   WHERE o.scope=? AND o.shop=? AND o.order_id=? AND json_extract(p.config,'$.variant.supply_mode')='打印定制'
   AND o.status IN ('待发货','已付款','已发货','已完成') AND o.deducted_qty=0
   AND o.review=0 AND NOT EXISTS(SELECT 1 FROM order_conflicts c WHERE c.scope=o.scope AND c.order_key=o.key)
   AND NOT EXISTS(SELECT 1 FROM print_jobs j WHERE j.scope=o.scope AND j.shop=o.shop AND j.order_id=o.order_id AND j.accounting_mode='whole')
   AND NOT EXISTS(SELECT 1 FROM order_stocks t WHERE t.scope=o.scope AND t.order_key=o.key AND t.deducted_qty>0)
   AND NOT EXISTS(SELECT 1 FROM order_returns t WHERE t.scope=o.scope AND t.order_key=o.key)
   AND NOT EXISTS(SELECT 1 FROM manual_outbound_links t WHERE t.scope=o.scope AND t.order_key=o.key)
   AND NOT EXISTS(SELECT 1 FROM import_conflict_groups g WHERE g.scope=o.scope AND g.order_key=o.key AND g.status='pending')
   ${recover?recoverable:''}
   AND o.manual_stock_cost_cents IS NULL AND ${guard}
   ON CONFLICT(scope,order_key) DO UPDATE SET status='print',reason=excluded.reason,updated_at=excluded.updated_at
   WHERE digit_fulfillments.status='pending' AND digit_fulfillments.fixed_groups=''
   AND digit_fulfillments.reason LIKE '建议整单打印：商品配置为数码打印%'`).bind(now,scope,g.shop,g.order_id,scope,rid));

  mergeAutomatic(d,scope,g,now,rid,ss,guard);
 }
}

function mergeAutomatic(d:D1Database,scope:string,g:Group,now:number,rid:string,ss:D1PreparedStatement[],guard:string){
  // Merge with previously confirmed lines, including manually routed siblings.
  // Preserve the original snapshot and flag a changed total for re-evaluation.
  ss.push(d.prepare(`INSERT INTO print_jobs(scope,shop,order_id,note,basis,created_at,updated_at,accounting_mode,member_keys)
   WITH automatic AS (
    SELECT o.key,o.order_time FROM orders o
    JOIN digit_fulfillments f ON f.scope=o.scope AND f.order_key=o.key
    WHERE o.scope=? AND o.shop=? AND o.order_id=? AND f.status='print'
    AND f.reason='产品中心数码打印自动归入核算，无需仓库安排生产'
    AND f.updated_at=?
   ), members AS (
    SELECT key FROM automatic UNION
    SELECT m.value FROM print_jobs j,json_each(j.member_keys) m
    WHERE j.scope=? AND j.shop=? AND j.order_id=? AND j.accounting_mode='sku'
    ORDER BY 1
   )
   SELECT ?,?,?,'产品中心数码打印自动归集','',(SELECT MIN(order_time) FROM automatic),?,'sku',
    (SELECT json_group_array(key) FROM members)
   WHERE EXISTS(SELECT 1 FROM automatic) AND ${guard}
   ON CONFLICT(scope,shop,order_id) DO UPDATE SET member_keys=excluded.member_keys,
    needs_review=CASE WHEN print_jobs.cost_cents IS NOT NULL THEN 1 ELSE print_jobs.needs_review END,
    updated_at=MAX(print_jobs.updated_at+1,excluded.updated_at)
   WHERE print_jobs.accounting_mode='sku' AND print_jobs.member_keys<>excluded.member_keys`)
   .bind(scope,g.shop,g.order_id,now,scope,g.shop,g.order_id,scope,g.shop,g.order_id,now,scope,rid));
}

export async function recoverPendingPrint(d:D1Database,scope:string){
 const groups=(await d.prepare(`SELECT DISTINCT o.shop,o.order_id FROM digit_fulfillments f
 JOIN orders o ON o.scope=f.scope AND o.key=f.order_key
 JOIN product_supply_profiles p ON p.scope=o.scope AND p.code=o.code
 WHERE f.scope=? AND f.status='pending' AND f.reason LIKE '建议整单打印：商品配置为数码打印%'
 AND o.status IN ('已发货','已完成') AND o.review=0 AND o.deducted_qty=0
 AND json_extract(p.config,'$.variant.supply_mode')='打印定制' ${recoverable}`).bind(scope).all<Group>()).results;
 for(let i=0;i<groups.length;i+=40){
  const ss:D1PreparedStatement[]=[],rid=crypto.randomUUID(),now=Date.now();
  await appendAutoPrintAccounting(d,scope,groups.slice(i,i+40),now,rid,ss,'NOT EXISTS(SELECT 1 FROM receipts WHERE scope=? AND id=?)',true);
  ss.push(d.prepare('INSERT INTO receipts(scope,id,at) VALUES(?,?,?)').bind(scope,rid,now));
  await d.batch(ss);
 }
 // Retry an interrupted cost phase even when membership was already saved.
 const unpriced=(await d.prepare(`SELECT DISTINCT j.shop,j.order_id FROM print_jobs j
 JOIN orders o ON o.scope=j.scope AND o.shop=j.shop AND o.order_id=j.order_id
 JOIN digit_fulfillments f ON f.scope=o.scope AND f.order_key=o.key
 WHERE j.scope=? AND j.accounting_mode='sku' AND j.cost_cents IS NULL AND j.status<>'cancelled'
 AND o.status IN ('已发货','已完成') AND o.review=0 AND o.deducted_qty=0
 AND o.key IN (SELECT value FROM json_each(j.member_keys))
 AND f.status='print' AND f.reason='产品中心数码打印自动归入核算，无需仓库安排生产'`).bind(scope).all<Group>()).results;
 return [...groups,...unpriced,...await routeConditionalDigits(d,scope)];
}

type Candidate=OrderLine & {reason:string;chosen:string;variant_name:string;config:string|null;choice_at:number;mixed:number};
const eligible=`AND o.quantity>0 AND o.shipped_qty<=o.quantity
 AND NOT EXISTS(SELECT 1 FROM print_jobs j WHERE j.scope=o.scope AND j.shop=o.shop AND j.order_id=o.order_id
   AND (j.status='cancelled' OR j.needs_review=1 OR (j.cost_cents IS NOT NULL AND j.cost_source IS NOT 'rule')))
 AND o.status IN ('待发货','已付款','已发货','已完成') AND o.deducted_qty=0
   AND o.review=0 AND NOT EXISTS(SELECT 1 FROM order_conflicts c WHERE c.scope=o.scope AND c.order_key=o.key)
   AND NOT EXISTS(SELECT 1 FROM print_jobs j WHERE j.scope=o.scope AND j.shop=o.shop AND j.order_id=o.order_id AND j.accounting_mode='whole')
   AND NOT EXISTS(SELECT 1 FROM order_stocks t WHERE t.scope=o.scope AND t.order_key=o.key AND t.deducted_qty>0)
   AND NOT EXISTS(SELECT 1 FROM order_returns t WHERE t.scope=o.scope AND t.order_key=o.key)
   AND NOT EXISTS(SELECT 1 FROM manual_outbound_links t WHERE t.scope=o.scope AND t.order_key=o.key)
   AND NOT EXISTS(SELECT 1 FROM import_conflict_groups g WHERE g.scope=o.scope AND g.order_key=o.key AND g.status='pending')

 AND o.manual_stock_cost_cents IS NULL AND f.status='pending' AND f.fixed_groups=''
 AND f.signature=json_array(coalesce(o.buyer_remark,''),coalesce(o.seller_remark,''),o.spec,o.quantity,json(CASE WHEN o.remarks_available THEN 'true' ELSE 'false' END))`;

// Revalidate a saved warehouse proposal before changing membership. A print
// suggestion by itself never authorizes a charge.
export async function routeConditionalDigits(d:D1Database,scope:string,groups?:Group[]){
 const selected=groups?JSON.stringify(groups.map(g=>[g.shop,g.order_id])):null;
 const rows=(await d.prepare(`SELECT o.*,f.reason,f.color chosen,f.updated_at choice_at,p.config,
 json_extract(p.config,'$.variant.name') variant_name,
 EXISTS(SELECT 1 FROM orders x WHERE x.scope=o.scope AND x.shop=o.shop AND x.order_id=o.order_id AND x.key<>o.key) mixed
 FROM digit_fulfillments f JOIN orders o ON o.scope=f.scope AND o.key=f.order_key
 LEFT JOIN product_supply_profiles p ON p.scope=o.scope AND p.code=o.code
 WHERE f.scope=? AND f.reason LIKE '建议整单打印：%' AND ${eligible.slice(4)}
 AND ${selected?"(o.shop,o.order_id) IN (SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?))":"o.status IN ('已发货','已完成')"}`).bind(...(selected?[scope,selected]:[scope])).all<Candidate>()).results;
 if(!rows.length)return [];
 const conditions=await readDigitConditions(d,scope),ctx=await namedPrintContext(d,scope);
 const result:Group[]=[];
 for(const o of rows){
  const info={...o,title:o.variant_name||o.title},r=printRange(info);
  if(!r||r.issue||!o.chosen||o.chosen.includes('打印前核对')||o.chosen.includes('×'))continue;
  const color=o.reason.startsWith('建议整单打印：透明数字贴备注要求');
  const transparent=color||o.reason==='建议整单打印：透明数字贴超出仓库备货范围，须人工确认';
  const condition=conditions.find(c=>c.color===(transparent?'透明':o.chosen)&&c.size===r.size);
  if(condition&&!condition.enabled)continue;
  const cfg=o.config?JSON.parse(o.config):null;
  if(cfg?.variant?.supply_mode==='定制订单')continue;
  let rule=condition?.print_rule_id;
  if(transparent){
   if(!o.variant_name?.startsWith('透明'))continue;
   const decision=transparentDigitColor(info,!!o.mixed);
   if(color?(decision.status!=='print'||decision.reason.replace('数字贴自动转打印：','建议整单打印：')!==o.reason):decision.status!=='stock')continue;
  }
  if(o.reason.startsWith('建议整单打印：超出现货备货数字范围，须人工确认')){
   const c=cfg?.digit_conditions?.find((x:{code:string;color:string;size:number})=>x.code===cfg.variant.digit_condition_code&&x.color===o.chosen&&x.size===r.size);
   if(!c||c.out_of_range!=='建议整单打印'||(r.start>=c.start&&r.end<=c.end))continue;
   rule=c.print_rule_code?'pc:'+c.print_rule_code:'';
  }else if(!color&&(transparent||o.reason==='建议整单打印：超出仓库配置的备货范围，须人工确认')){
   if(!condition||condition.out_of_range!=='建议整单打印'||(r.start>=condition.start&&r.end<=condition.end))continue;
  }else if(!color){
   if(o.reason!=='建议整单打印：该颜色缺少对应数字版面，请选择实际可发的颜色')continue;
   const missing=await d.prepare(`SELECT 1 FROM stock_rules s WHERE s.scope=? AND s.sales_code=? AND NOT EXISTS(
    SELECT 1 FROM digit_stock_variants v WHERE v.scope=s.scope AND v.base_code=s.stock_code AND v.color=?) LIMIT 1`).bind(scope,o.code,o.chosen).first();
   if(!missing)continue;
  }
  const match=ctx.printRuleMatches.find(m=>m.shop===o.shop&&m.order_id===o.order_id&&m.code===o.code);
  if(rule&&match&&match.rule_id!==rule)continue;
  const now=Date.now(),rid=crypto.randomUUID(),ss:D1PreparedStatement[]=[],guard='NOT EXISTS(SELECT 1 FROM receipts WHERE scope=? AND id=?)';
  const data=contextData(ctx);
  if(rule&&!match)data.printRuleMatches=[...ctx.printRuleMatches,{shop:o.shop,order_id:o.order_id,code:o.code,rule_id:rule,per_pack_override:null,updated_at:now}];
  const estimate=createLinkedPrintEstimator(ctx.products,data)([o]);
  if(estimate.issues.length||!estimate.cost_cents||estimate.cost_cents<0||!estimate.sheets||estimate.rows[0]?.per_pack!==r.pieces)continue;
  guardNamedEstimate(d,scope,rid,guard,ss,[o],ctx);
  if(condition)ss.push(d.prepare(`SELECT CASE WHEN COALESCE((SELECT updated_at FROM warehouse_digit_conditions WHERE scope=? AND color=? AND size=?),0)<>? THEN json('备货条件已变化') ELSE 1 END`).bind(scope,condition.color,r.size,condition.updated_at));
  ss.push(d.prepare(`UPDATE digit_fulfillments AS f SET status='print',reason='产品中心数码打印自动归入核算，无需仓库安排生产',updated_at=?
   WHERE f.scope=? AND f.order_key=? AND f.updated_at=? AND f.reason=? AND EXISTS(
   SELECT 1 FROM orders o LEFT JOIN product_supply_profiles p ON p.scope=o.scope AND p.code=o.code
   WHERE o.scope=f.scope AND o.key=f.order_key AND o.code=? AND p.config IS ? ${eligible}) AND ${guard}`).bind(now,scope,o.key,o.choice_at,o.reason,o.code,o.config,scope,rid));
  if(rule&&!match){
   ss.push(d.prepare(`INSERT INTO print_rule_matches(scope,shop,order_id,code,rule_id,updated_at)
    SELECT ?,?,?,?,?,? WHERE changes()=1 AND EXISTS(SELECT 1 FROM print_rules WHERE scope=? AND id=? AND updated_at=? AND enabled=1)`).bind(scope,o.shop,o.order_id,o.code,rule,now,scope,rule,ctx.printRules.find(x=>x.id===rule)!.updated_at));
   ss.push(d.prepare("SELECT CASE WHEN changes()<>1 THEN json('打印条件已变化') ELSE 1 END"));
  }
  mergeAutomatic(d,scope,o,now,rid,ss,guard);
  ss.push(d.prepare('INSERT INTO receipts(scope,id,at) VALUES(?,?,?)').bind(scope,rid,now));
  await d.batch(ss);
  result.push({shop:o.shop,order_id:o.order_id});
 }
 return result;
}
