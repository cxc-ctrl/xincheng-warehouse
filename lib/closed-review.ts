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
export function notDispatched(o:OrderLine){
 return o.closed_outcome==='unmade'||o.closed_outcome==='printed';
}
export function deductionBasis(o:OrderLine,parts:ReadonlyArray<{order_key:string;stock_code:string;deducted_qty:number}>){
 return JSON.stringify([o.deducted_qty??0,parts.filter(s=>s.order_key===o.key&&s.deducted_qty>0).map(s=>[s.stock_code,s.deducted_qty]).sort()]);
}

export function returnBasis(rows:ReadonlyArray<import('./order-policy').OrderReturn>){
 return JSON.stringify(rows.map(r=>JSON.stringify([r.kind,r.code,r.quantity,r.damaged??0,r.at])).sort());
}
