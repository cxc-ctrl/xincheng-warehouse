import {readDigitConditions} from './warehouse-digit-conditions';
import {transparentDigitRange} from './transparent-digit-range';
import {transparentDigitColor} from './transparent-digit-color';
import {manualStockCost,stockCostBasis} from './manual-stock-cost';
import {isValid,recipeStock,stockReadiness,type OrderLine,type PhysicalStock,type Product,type StockRule} from './model';
import {orderFingerprint} from './order-policy';
import {ignoredOrderCode,readImportIgnoreRules} from './order-scope';
import {ORDER_SKU_MISMATCH_REASON,readSkuMismatchProposal} from './order-sku-mismatch';
import {withRecipeStockCountReuse} from './recipe-stock-count';
import {appendOrderFinance} from './freight-actions';

type SkuMatch={target_key:string;sales_code:string};
type StoredOrder=OrderLine&{updated_at:number;reset:number};
type Profile={supply_mode:string|null;updated_at:number};
export async function matchedOrderSkuKey(d:D1Database,scope:string,sourceKey:string):Promise<string|null>{
 const row=await d.prepare('SELECT target_key FROM order_sku_matches WHERE scope=? AND source_key=?').bind(scope,sourceKey).first<Pick<SkuMatch,'target_key'>>();
 return row?.target_key??null;
}

export async function resolveMissingImportSku<T extends OrderLine>(d:D1Database,scope:string,line:T):Promise<T>{
 const row=await d.prepare('SELECT target_key,sales_code FROM order_sku_matches WHERE scope=? AND source_key=?').bind(scope,line.key).first<SkuMatch>();
 return row?{...line,key:row.target_key,code:row.sales_code}:line;
}

export async function appendMissingOrderSku(b:Record<string,unknown>,d:D1Database,scope:string,operator:string,now:number,rid:string,ss:D1PreparedStatement[],guard:string){
 const sourceKey=typeof b.key==='string'?b.key:'',code=typeof b.sales_code==='string'?b.sales_code.trim():'';
 if(!sourceKey||sourceKey.length>1000||!code||code.length>160||/[\r\n]/.test(code))throw Error('请选择有效的库存销售SKU');
 const order=await d.prepare('SELECT * FROM orders WHERE scope=? AND key=?').bind(scope,sourceKey).first<StoredOrder>();
 if(!order){
  const match=await d.prepare('SELECT m.target_key,m.sales_code,o.shop,o.order_id FROM order_sku_matches m JOIN orders o ON o.scope=m.scope AND o.key=m.target_key WHERE m.scope=? AND m.source_key=?').bind(scope,sourceKey).first<SkuMatch&Pick<OrderLine,'shop'|'order_id'>>();
  if(match?.sales_code===code)return {key:match.target_key,shop:match.shop,order_id:match.order_id};
  throw Error('订单已变化，请刷新后重新核对');
 }
 const conflict=order.code?await d.prepare('SELECT reason,payload,created_at FROM order_conflicts WHERE scope=? AND order_key=?').bind(scope,sourceKey).first<{reason:string;payload:string;created_at:number}>():null;
 const mismatch=!!conflict&&!!readSkuMismatchProposal(conflict);
 if(b.fingerprint!==orderFingerprint(order)||order.code&&(!mismatch||code===order.code||order.shipped_qty||b.conflict_at!==conflict!.created_at||b.conflict_payload!==conflict!.payload))throw Error('订单已变化或编码待核对记录已更新，请刷新后重新核对');
 const candidate=mismatch?JSON.parse(conflict!.payload) as OrderLine:order;
 if(candidate.key!==order.key||candidate.shop!==order.shop||candidate.order_id!==order.order_id||candidate.code!==order.code||candidate.platform!==order.platform)throw Error('本次导入的订单明细已变化，请重新核对');
 const shipmentAt=candidate.shipped_at??order.shipped_at??null;
 if(ignoredOrderCode(code,await readImportIgnoreRules(d,scope)))throw Error('该SKU已设置为忽略，无法关联仓库库存');
 const target=JSON.stringify([order.shop,order.order_id,code]);
 const blocked=qConflict(scope,order,target,mismatch);
 if(await d.prepare(`SELECT 1 WHERE ${blocked.sql}`).bind(...blocked.args).first())throw Error('该订单已有对应商品、出库或待核对记录，请先查看流水及订单明细');
 const loaded=await d.batch([
  d.prepare('SELECT * FROM products WHERE scope=? AND code=?').bind(scope,code),
  d.prepare("SELECT json_extract(config,'$.variant.supply_mode') AS supply_mode,updated_at FROM product_supply_profiles WHERE scope=? AND code=?").bind(scope,code),
  d.prepare('SELECT sales_code,stock_code,per_unit FROM stock_rules WHERE scope=? AND sales_code=? ORDER BY stock_code').bind(scope,code),
  d.prepare('SELECT s.* FROM physical_stocks s JOIN stock_rules r ON r.scope=s.scope AND r.stock_code=s.code WHERE r.scope=? AND r.sales_code=? ORDER BY s.code').bind(scope,code),
  d.prepare('SELECT 1 FROM stock_rules r JOIN digit_stock_variants v ON v.scope=r.scope AND v.base_code=r.stock_code WHERE r.scope=? AND r.sales_code=? LIMIT 1').bind(scope,code),
 ]);
 const raw=loaded[0].results[0] as Product|undefined,profile=loaded[1].results[0] as Profile|undefined;
 if(!raw||raw.tracking_enabled!==1||profile?.supply_mode&&profile.supply_mode!=='现货'||loaded[4].results.length)throw Error('请选择可按固定库存发货的销售SKU');
 const [product]=await withRecipeStockCountReuse(d,scope,[{...raw,supply_mode:profile?.supply_mode??undefined}]);
 if(/^透明\s*\d+(?:\.\d+)?\s*cm数字贴/i.test(product.name)){
  const hasSibling=!!await d.prepare('SELECT 1 FROM orders WHERE scope=? AND shop=? AND order_id=? AND key<>? LIMIT 1').bind(scope,order.shop,order.order_id,sourceKey).first();
  if(transparentDigitRange(product.name,await readDigitConditions(d,scope),candidate.spec)?.outside||transparentDigitColor({...candidate,title:product.name},hasSibling).status!=='stock')throw Error('这条透明数字贴需核对颜色或备货范围，不能直接登记为现货');
 }
 const rules=loaded[2].results as unknown as StockRule[],stocks=loaded[3].results as unknown as PhysicalStock[];
 const byCode=new Map(stocks.map(s=>[s.code,s])),readiness=stockReadiness(product,rules,byCode);
 if(!readiness.ready)throw Error('所选SKU当前无法扣库：'+readiness.detail);
 const shipped=mismatch?(isValid(candidate.status)?candidate.quantity:0):order.shipped_qty??(isValid(order.status)?order.quantity:0),shipAt=shipmentAt??candidate.order_time;
 const direct=product.stock_mode!=='recipe'&&shipped>0&&product.count_at!=null&&product.count_at<shipAt;
 const newCost=shipped>0?recipeStock(product,rules,byCode).cost:null;
 const newBasis=manualStockCost(order)!=null?stockCostBasis({...candidate,code,shipped_at:shipmentAt,shipped_qty:shipped}):order.manual_stock_cost_basis??'';
 const productGuard="NOT EXISTS(SELECT 1 FROM products p LEFT JOIN product_supply_profiles v ON v.scope=p.scope AND v.code=p.code WHERE p.scope=? AND p.code=? AND p.updated_at=? AND p.tracking_enabled=1 AND COALESCE(v.updated_at,0)=?)";
 ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND (NOT EXISTS(SELECT 1 FROM orders WHERE scope=? AND key=? AND code=? AND updated_at=? AND deducted_qty=0 AND reset=?) OR ${productGuard} OR ${blocked.sql}) THEN json('订单或库存已更新，请刷新后重试') ELSE 1 END`).bind(scope,rid,scope,sourceKey,order.code,order.updated_at,order.reset,scope,code,product.updated_at,profile?.updated_at??0,...blocked.args));
 if(mismatch){
  ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND NOT EXISTS(SELECT 1 FROM order_conflicts WHERE scope=? AND order_key=? AND reason=? AND created_at=? AND payload=?) THEN json('编码待核对记录已更新') ELSE 1 END`).bind(scope,rid,scope,sourceKey,ORDER_SKU_MISMATCH_REASON,conflict!.created_at,conflict!.payload));
  ss.push(d.prepare(`DELETE FROM order_conflicts WHERE scope=? AND order_key=? AND reason=? AND ${guard}`).bind(scope,sourceKey,ORDER_SKU_MISMATCH_REASON,scope,rid));
 }
 ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND (SELECT COUNT(*) FROM stock_rules WHERE scope=? AND sales_code=?)<>? THEN json('实物库存关联已变化，请重新核对') ELSE 1 END`).bind(scope,rid,scope,code,rules.length));
 for(const item of rules){
  const stock=byCode.get(item.stock_code);
  ss.push(d.prepare(`SELECT CASE WHEN ${guard} AND NOT EXISTS(SELECT 1 FROM stock_rules r LEFT JOIN physical_stocks s ON s.scope=r.scope AND s.code=r.stock_code WHERE r.scope=? AND r.sales_code=? AND r.stock_code=? AND r.per_unit=? AND s.updated_at IS ?) THEN json('实物库存关联已变化，请重新核对') ELSE 1 END`).bind(scope,rid,scope,code,item.stock_code,item.per_unit,stock?.updated_at??null));
 }
 ss.push(d.prepare(`INSERT INTO order_sku_matches(scope,source_key,target_key,sales_code,operator,created_at) SELECT ?,?,?,?,?,? WHERE ${guard}`).bind(scope,sourceKey,target,code,operator,now,scope,rid));
 ss.push(d.prepare(`UPDATE orders SET key=?,code=?,title=?,spec=?,status=?,quantity=?,order_time=?,shipped_at=?,
  source_updated_at=COALESCE(?,source_updated_at),amount=COALESCE(?,amount),cost=COALESCE(?,cost),
  buyer_remark=?,seller_remark=?,remarks_available=?,source_details=?,deducted_qty=?,shipped_qty=?,reset=0,
  unit_cost_snapshot=CASE WHEN ? THEN ? ELSE COALESCE(unit_cost_snapshot,?) END,review=CASE WHEN ? THEN 0 ELSE review END,
  manual_stock_cost_basis=?,updated_at=? WHERE scope=? AND key=? AND ${guard}`).bind(target,code,candidate.title,candidate.spec,candidate.status,candidate.quantity,candidate.order_time,shipmentAt,
  candidate.source_updated_at??null,candidate.amount??null,candidate.cost??null,candidate.buyer_remark??'',candidate.seller_remark??'',Number(candidate.remarks_available),candidate.source_details??'',
  direct?shipped:0,shipped,Number(mismatch),newCost,newCost,Number(mismatch),newBasis,now,scope,sourceKey,scope,rid));
 // Move financial and audit links; previous stock effects were ruled out above.
 for(const table of ['order_finance','order_waybills','stock_cost_events','inventory_entries'])ss.push(d.prepare(`UPDATE ${table} SET order_key=? WHERE scope=? AND order_key=? AND ${guard}`).bind(target,scope,sourceKey,scope,rid));
 if(mismatch)appendOrderFinance(d,scope,{...candidate,code,key:target},now,rid,ss,guard);
 ss.push(d.prepare(`UPDATE movements SET reference=? WHERE scope=? AND reference=? AND ${guard}`).bind(target,scope,sourceKey,scope,rid));
 const reason=mismatch?'人工纠正商品编码':'人工确认缺失编码';
 const original=mismatch?'ERP商家编码 '+order.code:'ERP未填商家编码的明细';
 ss.push(d.prepare(`INSERT INTO movements(scope,id,code,kind,type,delta,note,at,reference,unit) SELECT ?,?,?,'order',?,0,?,?,?,'份' WHERE ${guard}`).bind(scope,crypto.randomUUID(),code,reason,'订单 '+order.order_id+' · '+operator+' 将'+original+'关联至 '+code,now,target,scope,rid));
 return {key:target,shop:order.shop,order_id:order.order_id};
}

function qConflict(scope:string,order:OrderLine,target:string,mismatch:boolean){
 const pair=[scope,order.key,target];
 const associated=['order_stocks','order_returns','digit_fulfillments','digit_fulfillment_rules','manual_outbound_links'];
 const checks=associated.map(t=>`EXISTS(SELECT 1 FROM ${t} WHERE scope=? AND order_key IN(?,?))`);
 const args=associated.flatMap(()=>pair);
 checks.push(
  'EXISTS(SELECT 1 FROM order_conflicts WHERE scope=? AND order_key IN(?,?) AND (?=0 OR order_key<>? OR reason<>?))',
  'EXISTS(SELECT 1 FROM orders WHERE scope=? AND key=?)',
  "EXISTS(SELECT 1 FROM import_conflict_groups WHERE scope=? AND order_key IN(?,?) AND status='pending')",
  "EXISTS(SELECT 1 FROM print_jobs j WHERE j.scope=? AND j.shop=? AND j.order_id=? AND (COALESCE(j.accounting_mode,'whole')<>'sku' OR EXISTS(SELECT 1 FROM json_each(j.member_keys) WHERE value IN(?,?))))",
  'EXISTS(SELECT 1 FROM movements WHERE scope=? AND reference IN(?,?) AND delta<>0)'
 );
 return {sql:checks.join(' OR '),args:[...args,...pair,Number(mismatch),order.key,ORDER_SKU_MISMATCH_REASON,scope,target,...pair,scope,order.shop,order.order_id,order.key,target,...pair]};
}
