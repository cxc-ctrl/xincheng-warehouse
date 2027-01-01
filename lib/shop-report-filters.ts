import {shopKey,type SettlementRow} from './shops';
export type ReportScope='company'|'own'|'supply'|'xhs';
export type ReportPeriod='month'|'range'|'all';
export function isXhsPlatform(platform:string){return /^(XHS|小红书|xiaohongshu|RED)$/i.test(platform.trim());}
export function matchesReportScope(scope:ReportScope,platform:string,kind:'own'|'supply'|undefined){
 if(scope==='company')return true;
 if(isXhsPlatform(platform))return scope==='xhs';
 return scope===kind;
}
export function settlementDate(row:SettlementRow){return new Date(Math.min(...row.base.lines.map(o=>o.shipped_at??o.order_time))+8*3600000).toISOString().slice(0,10);}
export function scopeProfit(row:SettlementRow,scope:ReportScope){
 if(scope==='own')return row.shopProfit;
 if(scope==='supply')return row.supplierProfit;
 return row.base.profit;
}
export function filterSettlements(rows:SettlementRow[],filter:{scope:ReportScope;period:ReportPeriod;month:string;start:string;end:string;shop:string;search:string}){
 const {scope,period,month,start,end,shop,search}=filter;
 if(period==='range'&&(!start||!end||start>end)||period==='month'&&!month)return [];
 return rows.filter(r=>{
  const platform=r.base.lines[0].platform;
  if(!matchesReportScope(scope,platform,r.policy?.kind))return false;
  if(period==='month'&&r.base.month!==month)return false;
  if(period==='range'){const day=settlementDate(r);if(day<start||day>end)return false;}
  return (!shop||shopKey(platform,r.base.shop)===shop)&&(!search||[r.base.order_id,r.base.shop,r.policy?.name,...r.base.tracking,...r.base.lines.flatMap(o=>[o.code,o.title,o.spec])].join(' ').toLowerCase().includes(search.toLowerCase()));
 });
}

export function settlementMonths(rows: SettlementRow[], current: string){
 const available=new Set(rows.map(r=>r.base.month).filter(m=>/^\d{4}-(0[1-9]|1[0-2])$/.test(m)&&m<=current));
 const latest=[...available].sort().pop()??current;
 const [year,month]=current.split('-').map(Number);
 // Keep every historical settlement plus the current and previous calendar year.
 for(let i=0;i<12+month;i++)available.add(new Date(Date.UTC(year,month-1-i,1)).toISOString().slice(0,7));
 return {latest,options:[...available].sort().reverse()};
}
