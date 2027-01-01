import type {OrderLine} from './model';

export const outcomes = {
 unmade:'未发货、未制作',
 printed:'已打印、未发货',
 sent:'已发货、未收到退货',
 returned:'已发货、收到退货',
} as const;
export type Outcome=keyof typeof outcomes;
export function isClosedReview(o:OrderLine){
 return o.review===1&&['已关闭','已取消'].includes(o.status);
}
// Apply a status change and a shipment decision together only when the
// original shipment still describes the incoming line.
export function canCombineClose(o:OrderLine,payload:string){
 let n:OrderLine;
 try{n=JSON.parse(payload);}catch{return false;}
 return !!n&&['已发货','已完成'].includes(o.status)&&['已关闭','已取消'].includes(n.status)
  &&!o.closed_outcome&&o.review!==1&&o.quantity>0&&o.shipped_qty===o.quantity
  &&n.key===o.key&&n.order_id===o.order_id&&n.shop===o.shop&&n.code===o.code
  &&n.quantity===o.quantity&&n.order_time===o.order_time&&n.spec===o.spec
  &&(n.shipped_at==null||n.shipped_at===o.shipped_at)
  &&(n.buyer_remark==null||n.buyer_remark===(o.buyer_remark??''))
  &&(n.seller_remark==null||n.seller_remark===(o.seller_remark??''));
}
export function notDispatched(o:OrderLine){
 return o.closed_outcome==='unmade'||o.closed_outcome==='printed';
}
export function deductionBasis(o:OrderLine,parts:ReadonlyArray<{order_key:string;stock_code:string;deducted_qty:number}>){
 return JSON.stringify([o.deducted_qty??0,parts.filter(s=>s.order_key===o.key&&s.deducted_qty>0).map(s=>[s.stock_code,s.deducted_qty]).sort()]);
}

export function returnBasis(rows:ReadonlyArray<import('./order-policy').OrderReturn>){
 return JSON.stringify(rows.map(r=>JSON.stringify([r.kind,r.code,r.quantity,r.damaged??0,r.at])).sort());
}
