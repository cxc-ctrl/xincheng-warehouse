import {namedPrintContext,contextData,guardNamedEstimate} from './named-print-actions';
import {createLinkedPrintEstimator} from './named-print-rules';
import {printJobLines,printBasis,printGroup,type PrintJob} from './printing';
import type {OrderLine} from './model';

// Recoverable second phase: ERP receipts remain idempotent; a retry also retries
// this phase. Every cost snapshot has its own atomic guards and receipt.
export async function settleAutomaticPrintCosts(d:D1Database,scope:string,groups?:{shop:string;order_id:string}[]){
 const selected=groups?JSON.stringify(groups.map(g=>[g.shop,g.order_id])):null;
 const where=selected?' AND (j.shop,j.order_id) IN(SELECT json_extract(value,\'$[0]\'),json_extract(value,\'$[1]\') FROM json_each(?))':'';
 const args=selected?[scope,selected]:[scope];
 const jobs=(await d.prepare(`SELECT j.* FROM print_jobs j WHERE j.scope=? AND j.status<>'cancelled' AND (j.cost_cents IS NULL OR j.cost_source='rule')
 AND (j.accounting_mode<>'sku' OR NOT EXISTS(
  SELECT 1 FROM json_each(j.member_keys) m WHERE NOT EXISTS(
   SELECT 1 FROM digit_fulfillments f WHERE f.scope=j.scope AND f.order_key=m.value
   AND f.status='print' AND (f.reason LIKE '人工确认打印：%' OR f.reason='产品中心数码打印自动归入核算，无需仓库安排生产'))))${where}`).bind(...args).all<PrintJob>()).results;
 if(!jobs.length)return;
 const keys=JSON.stringify(jobs.map(j=>[j.shop,j.order_id]));
 const all=(await d.prepare("SELECT * FROM orders WHERE scope=? AND (shop,order_id) IN(SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?)) ORDER BY key").bind(scope,keys).all<OrderLine&{updated_at:number}>()).results;
 const byGroup=new Map<string,typeof all>();for(const o of all){const key=printGroup(o),items=byGroup.get(key)??[];items.push(o);byGroup.set(key,items);}
 const candidates=jobs.map(job=>({job,all:byGroup.get(printGroup(job))??[]})).map(x=>({...x,lines:printJobLines(x.job,x.all)})).filter(x=>x.lines.length&&!(x.job.cost_cents!=null&&x.job.basis===printBasis(x.lines)&&!x.job.needs_review&&x.job.completed_at===Math.max(...x.lines.map(o=>o.shipped_at??o.order_time))));
 if(!candidates.length)return;
 const context=await namedPrintContext(d,scope);
 // Synced digital products use the configured pack size, including numeric SKU titles.
 const profiles=(await d.prepare("SELECT code,source_product,updated_at AS profile_at,json_extract(config,'$.variant.cost') AS center_cost,json_extract(config,'$.variant.name') AS sku_name,json_extract(config,'$.variant.product_name') AS center_name,json_extract(config,'$.variant.supply_mode') supply_mode FROM product_supply_profiles WHERE scope=?").bind(scope).all<{code:string;source_product:string;supply_mode:string;profile_at:number;center_cost:number|null;sku_name:string;center_name:string}>()).results;
 const pm=new Map(profiles.map(p=>[p.code,p]));context.products=context.products.map(p=>({...p,...pm.get(p.code)}));
 // Price only explicitly routed transparent colour lines, using the stock layout as sheets per pack.
 const colorLines=(await d.prepare(`SELECT f.order_key,o.code,(SELECT SUM(r.per_unit) FROM stock_rules r WHERE r.scope=o.scope AND r.sales_code=o.code) sheets
 FROM digit_fulfillments f JOIN orders o ON o.scope=f.scope AND o.key=f.order_key
 WHERE f.scope=? AND f.status='print' AND f.reason LIKE '人工确认打印：透明数字贴备注要求%' AND f.reason NOT LIKE '%打印前核对%'
 AND (o.shop,o.order_id) IN (SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?))`).bind(scope,keys).all<{order_key:string;code:string;sheets:number}>()).results;
 const layouts=new Map(colorLines.map(r=>[r.order_key,r.sheets]));
 const calculate=createLinkedPrintEstimator(context.products,contextData(context));
 for(const {job,all:group,lines} of candidates){
  const frozen=job.cost_cents!=null&&job.basis===printBasis(lines)&&!job.needs_review&&job.estimate_snapshot?JSON.parse(job.estimate_snapshot):null;
  const estimate=frozen??calculate(lines);
  const centerRows=new Set<string>();
  let units=0;
  if(frozen)for(const row of estimate.rows)if(row.cost_basis==='product_center'){centerRows.add(row.code);units+=row.quantity;}
  if(!frozen&&job.accounting_mode==='sku'){
   const priced=new Set<string>();
   for(const row of estimate.rows){
    const profile=pm.get(row.code);
    if(profile?.supply_mode==='打印定制'&&/-YNDLBXT-/i.test(row.code)&&
       [profile.center_name,profile.sku_name].some(n=>n?.includes('羊年对联冰箱贴'))){
     const cost=profile.center_cost;
     if(typeof cost!=='number'||!Number.isFinite(cost)||cost>1e8||cost<=0||!Number.isSafeInteger(row.quantity)||row.quantity<=0){
      row.issues=['产品中心商品成本或数量无效'];estimate.issues.push(row.code+'：'+row.issues[0]);continue;
     }
     // The profile price is per sales unit. Round once after multiplying.
     const cents=Number((BigInt(cost.toFixed(8).replace('.',''))*BigInt(row.quantity)+BigInt(500000))/BigInt(1000000));
     if(!Number.isSafeInteger(cents)){estimate.issues.push(row.code+'：商品成本超出范围');continue;}
     Object.assign(row,{cost_basis:'product_center',unit_cost:cost,cost_cents:cents,sheets:0,issues:[],
      printing_cents:null,cutting_cents:null,lamination_cents:null,rule_id:undefined,rule_name:'产品中心商品成本',
      formula:row.quantity+'份 × '+cost+'元/份'});
     priced.add(row.code);centerRows.add(row.code);units+=row.quantity;continue;
    }
    const members=lines.filter(o=>o.code===row.code);
    if(!members.length||members.some(o=>!layouts.has(o.key)))continue;
    const sheets=row.sheets??members.reduce((sum,o)=>sum+o.quantity*layouts.get(o.key)!,0);
    if(!Number.isSafeInteger(sheets)||sheets<=0)continue;
    Object.assign(row,{sheets,cost_cents:200*sheets,printing_cents:200*sheets,cutting_cents:0,lamination_cents:0,issues:[],formula:sheets+'张 × 2元/张',rule_name:'透明数字贴彩色打印'});
    priced.add(row.code);
   }
   if(priced.size){
    estimate.issues=estimate.issues.filter((i:string)=>![...priced].some(c=>i.startsWith(c+'：')));
    for(const k of ['sheets','cost_cents'] as const)estimate[k]=estimate.rows.some((r:{[P in typeof k]:number|null})=>r[k]==null)?null:estimate.rows.reduce((n:number,r:{[P in typeof k]:number|null})=>n+r[k]!,0);
   }
  }
  const centerOnly=centerRows.size>0&&centerRows.size===estimate.rows.length;
  const complete=estimate.issues.length===0&&estimate.sheets!=null&&(estimate.sheets>0||centerOnly)&&estimate.cost_cents!=null&&Number.isSafeInteger(estimate.cost_cents);
  if(!complete&&job.cost_cents==null)continue;
  const now=Date.now(),rid='auto-print-cost:'+crypto.randomUUID(),guard='NOT EXISTS(SELECT 1 FROM receipts WHERE scope=? AND id=?)',ss:D1PreparedStatement[]=[];
  ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND NOT EXISTS(SELECT 1 FROM print_jobs WHERE scope=? AND shop=? AND order_id=? AND updated_at=? AND cost_cents IS ? AND cost_source=? AND member_keys=? AND basis=?) THEN json('打印成本已更新，请重试') ELSE 1 END`).bind(scope,rid,scope,job.shop,job.order_id,job.updated_at,job.cost_cents,job.cost_source,job.member_keys??'[]',job.basis));
  ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND (SELECT COUNT(*) FROM orders WHERE scope=? AND shop=? AND order_id=?)<>? THEN json('订单商品已变化，请重试') ELSE 1 END`).bind(scope,rid,scope,job.shop,job.order_id,group.length));
  for(const o of group)ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND NOT EXISTS(SELECT 1 FROM orders WHERE scope=? AND key=? AND updated_at=?) THEN json('订单已变化，请重试') ELSE 1 END`).bind(scope,rid,scope,o.key,o.updated_at));
  for(const code of centerRows)ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND NOT EXISTS(
   SELECT 1 FROM product_supply_profiles WHERE scope=? AND code=? AND updated_at=? AND json_extract(config,'$.variant.cost')=?)
   THEN json('产品中心成本已更新，请重试') ELSE 1 END`).bind(scope,rid,scope,code,pm.get(code)?.profile_at??null,pm.get(code)?.center_cost??null));
  guardNamedEstimate(d,scope,rid,guard,ss,lines,context);
  const at=Math.max(...lines.map(o=>o.shipped_at??o.order_time));
  const snapshot=JSON.stringify({source:'rule',at:now,paper:{length_cm:32,width_cm:46.4},...estimate});
  ss.push(d.prepare(`UPDATE print_jobs SET cost_cents=?,actual_quantity=?,unit=?,status=?,completed_at=?,basis=?,needs_review=0,cost_source='rule',estimate_snapshot=?,updated_at=? WHERE scope=? AND shop=? AND order_id=? AND ${guard}`).bind(complete?estimate.cost_cents:null,complete?(centerOnly?units:estimate.sheets):null,centerOnly?'份':'张',complete?'done':'queued',complete?at:null,printBasis(lines),snapshot,now,scope,job.shop,job.order_id,scope,rid));
  ss.push(d.prepare(`INSERT INTO print_events(scope,id,shop,order_id,action,note,at) SELECT ?,?,?,?,'规则自动计入成本',?,? WHERE ${guard}`).bind(scope,crypto.randomUUID(),job.shop,job.order_id,JSON.stringify({previous_cost_cents:job.cost_cents,cost_cents:complete?estimate.cost_cents:null,issues:estimate.issues}),now,scope,rid));
  ss.push(d.prepare('INSERT INTO receipts(scope,id,at) VALUES(?,?,?)').bind(scope,rid,now));
  await d.batch(ss);
 }
}
