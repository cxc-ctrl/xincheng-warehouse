import {isPrintOnly,isValid,type OrderLine,type Product} from './model';
import type {DigitIssue} from './order-issues';
import {manualStockCost} from './manual-stock-cost';
import {CONFLICT_FILTERS,type ConflictReview} from './order-conflict-review';
import {orderGroup} from './freight-reconciliation';
export const MAIN_ORDER_FILTERS=[['all','全部订单'],['print','已确认打印'],['missing','未建立对应库存'],['unknown','备注无法识别'],['spec','规格 / 数量需核对']] as const;
export const EXTRA_ORDER_FILTERS=[...CONFLICT_FILTERS,['unmatched','未匹配商品'],['missingSku','缺商家编码'],['cost','已人工核算'],['costReview','成本待核对'],['count','待盘点'],['audit','已扣记录待复核'],['suggest','建议整单打印'],['closed','订单关闭待核实'],['other','其他待核对'],['pending','全部待核对'],['valid','有效订单']] as const;
export type OrderFilter=typeof MAIN_ORDER_FILTERS[number][0]|typeof EXTRA_ORDER_FILTERS[number][0];
export const DEFAULT_ORDER_FILTERS:OrderFilter[]=['pending'];
const issueFilter:Record<DigitIssue['label'],OrderFilter>={'缺货':'other','未建对应库存':'missing','备注无法识别':'unknown','规格 / 数量需核对':'spec','待盘点':'count','已扣记录待复核':'audit','建议整单打印':'suggest','发货方式需核对':'other'};
export function toggleOrderFilter(selected:OrderFilter[],key:OrderFilter):OrderFilter[]{
 if(key==='all')return selected.includes('all')?[]:['all'];
 const next=selected.filter(x=>x!=='all');return next.includes(key)?next.filter(x=>x!==key):[...next,key];
}
export function isUnmatchedOrder(order:OrderLine,known:ReadonlyMap<string,unknown>){return isValid(order.status)&&order.fulfillment_mode!=='print'&&!known.has(order.code)&&manualStockCost(order)==null;}
function shippedForCost(o:OrderLine){
 if(o.closed_outcome==='unmade'||o.closed_return_ratio===1)return false;
 return isValid(o.status)||!o.review&&(o.closed_outcome==='printed'||['已关闭','已取消'].includes(o.status)&&(o.shipped_at!=null||!!o.closed_outcome)&&(o.shipped_qty??0)>0);
}
export function missingOrderSku(o:OrderLine){
 return !o.code.trim()&&o.fulfillment_mode!=='print'&&(shippedForCost(o)||['待发货','已付款','未发货'].includes(o.status));
}
export function pendingPrintCostLines(orders:OrderLine[]){
 const candidates=new Map<string,string>(),recorded=new Set<string>(),needsReview=new Set<string>();
 for(const o of orders){
  if(o.fulfillment_mode!=='print'||o.closed_outcome==='unmade')continue;
  const group=orderGroup(o);
  if(o.printing_cost!=null)recorded.add(group);
  if(o.printing_needs_review)needsReview.add(group);
  const current=candidates.get(group);
  if(shippedForCost(o)&&(current===undefined||o.key<current))candidates.set(group,o.key);
 }
 for(const group of recorded)if(!needsReview.has(group))candidates.delete(group);
 return candidates;
}
type CostProduct=Pick<Product,'supply_mode'|'tracking_enabled'>;
export function pendingStockCostLines(orders:OrderLine[],known:ReadonlyMap<string,CostProduct>,pendingChoices:ReadonlySet<string>){
 const keys=new Set<string>();
 for(const o of orders){
  if(o.fulfillment_mode==='print'||!shippedForCost(o)||pendingChoices.has(o.key))continue;
  const manual=manualStockCost(o);
  if(manual===null){keys.add(o.key);continue;}
  const product=known.get(o.code);
  if(manual===undefined&&o.unit_cost_snapshot==null&&o.cost==null&&
    ((o.deducted_qty??0)>0||product&&product.tracking_enabled!==0&&!isPrintOnly(product)))keys.add(o.key);
 }
 return keys;
}
export function indexOrderFilters(orders:OrderLine[],choices:Map<string,{status:string}>,issues:Map<string,DigitIssue>,known:ReadonlyMap<string,CostProduct>,reviews:Set<string>,conflicts:ReadonlyMap<string,ConflictReview>=new Map()){
 const seen=new Set<string>(),rows:{order:OrderLine;filters:Set<OrderFilter>}[]=[];
 const printCosts=new Set(pendingPrintCostLines(orders).values());
 const stockCosts=pendingStockCostLines(orders,known,new Set([...choices].filter(([,choice])=>choice.status==='pending').map(([key])=>key)));
 const counts=Object.fromEntries([...MAIN_ORDER_FILTERS,...EXTRA_ORDER_FILTERS].map(([id])=>[id,0])) as Record<OrderFilter,number>;
 for(const order of orders){if(seen.has(order.key))continue;seen.add(order.key);const filters=new Set<OrderFilter>(['all']);
  if(isValid(order.status))filters.add('valid');
  if(isConfirmedPrint(choices.get(order.key)))filters.add('print');
  if(missingOrderSku(order)){filters.add('missingSku');filters.add('pending');}
  if(printCosts.has(order.key)||stockCosts.has(order.key)){filters.add('costReview');filters.add('pending');}
  if(order.fulfillment_mode!=='print'&&manualStockCost(order)!=null)filters.add('cost');
  const issue=issues.get(order.key);if(issue&&(issue.label!=='缺货'||reviews.has(order.key)))filters.add(issueFilter[issue.label]);
  if(isUnmatchedOrder(order,known))filters.add('unmatched');
  const conflict=conflicts.get(order.key);if(conflict){filters.add(conflict.category);filters.add('pending');}
  if(reviews.has(order.key)){filters.add('pending');if(order.review&&!conflict&&['已关闭','已取消'].includes(order.status)){filters.delete('other');filters.add('closed');}else if(!issue&&!filters.has('unmatched')&&!filters.has('missingSku')&&!conflict)filters.add('other');}
  for(const id of filters)counts[id]++;rows.push({order,filters});
 }
 return {rows,counts,printCosts,stockCosts};
}
export function filterReviewOrders(rows:ReturnType<typeof indexOrderFilters>['rows'],selected:OrderFilter[],search:string){
 const q=search.trim().toLowerCase();return rows.filter(r=>selected.some(id=>r.filters.has(id))&&(!q||[r.order.code,r.order.title,r.order.spec,r.order.order_id,r.order.shop,r.order.buyer_remark,r.order.seller_remark].join(' ').toLowerCase().includes(q))).map(r=>r.order);
}


export function isConfirmedPrint(f?:{status:string;reason?:string}){
 return f?.status==='print'&&/^(产品中心数码打印自动归入核算，无需仓库安排生产$|人工确认打印：|整张订单所有商品统一打印；|仓库已安排全部打印；)/.test(f.reason??'');
}
