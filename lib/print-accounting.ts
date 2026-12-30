// Only a persisted digital-print profile authorizes automatic membership.
// Conditional stock routes still require a warehouse decision.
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

  // Merge with previously confirmed lines, including manually routed siblings.
  // Preserve the original snapshot and flag a changed total for re-evaluation.
  ss.push(d.prepare(`INSERT INTO print_jobs(scope,shop,order_id,note,basis,created_at,updated_at,accounting_mode,member_keys)
   WITH automatic AS (
    SELECT o.key,o.order_time FROM orders o
    JOIN digit_fulfillments f ON f.scope=o.scope AND f.order_key=o.key
    JOIN product_supply_profiles p ON p.scope=o.scope AND p.code=o.code
    WHERE o.scope=? AND o.shop=? AND o.order_id=? AND f.status='print'
    AND f.reason='产品中心数码打印自动归入核算，无需仓库安排生产'
    AND json_extract(p.config,'$.variant.supply_mode')='打印定制' AND f.updated_at=?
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
 // Already classified magnets may still have an empty printing cost.
 const unpriced=(await d.prepare(`SELECT DISTINCT j.shop,j.order_id FROM print_jobs j
 JOIN orders o ON o.scope=j.scope AND o.shop=j.shop AND o.order_id=j.order_id
 JOIN product_supply_profiles p ON p.scope=o.scope AND p.code=o.code
 WHERE j.scope=? AND j.accounting_mode='sku' AND j.cost_cents IS NULL AND j.status<>'cancelled'
 AND o.code LIKE '%-YNDLBXT-%' AND o.status IN ('已发货','已完成')
 AND o.key IN (SELECT value FROM json_each(j.member_keys))
 AND json_extract(p.config,'$.variant.cost')>0`).bind(scope).all<Group>()).results;
 return [...groups,...unpriced];
}
