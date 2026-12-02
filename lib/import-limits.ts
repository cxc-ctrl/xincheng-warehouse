// Sequential chunks preserve shared-stock and whole-order processing order.
export const IMPORT_CHUNK_SIZE=200;
export const IMPORT_TRANSACTION_SIZE=40;
type RemarkRow={shop:string;order_id:string;key:string;shared_order_remarks?:boolean};
export function markSharedOrderRemarks<T extends RemarkRow>(rows:T[],otherRows:readonly RemarkRow[]=[]):T[]{
 const first=new Map<string,string>(),mixed=new Set<string>();
 const group=(o:RemarkRow)=>JSON.stringify([o.shop,o.order_id]);
 for(const o of [...rows,...otherRows]){
  if(!o||typeof o.key!=='string')continue;
  const key=group(o),previous=first.get(key);
  if(o.shared_order_remarks===true||previous!=null&&previous!==o.key)mixed.add(key);
  else first.set(key,o.key);
 }
 return rows.map(o=>o&&mixed.has(group(o))?{...o,shared_order_remarks:true}:o);
}
export function nextImportChunk<T>(rows:T[],start:number){
 let bytes=0,end=start;
 while(end<rows.length&&end-start<IMPORT_CHUNK_SIZE){
  const next=Math.min(rows.length,end+IMPORT_TRANSACTION_SIZE);
  const size=JSON.stringify(rows.slice(end,next)).length;
  if(end>start&&bytes+size>750000)break;
  bytes+=size;end=next;
 }
 return rows.slice(start,end);
}
