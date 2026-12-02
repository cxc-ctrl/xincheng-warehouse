'use client';
import {isXhsPlatform,filterSettlements,scopeProfit,settlementDate,type ReportScope,type ReportPeriod} from '../lib/shop-report-filters';
import {pendingPrintCostLines} from '../lib/order-review-filters';
import {shopSummaries} from '../lib/shop-summary';
import {Fragment,useMemo,useState} from 'react';
import {Download} from 'lucide-react';
import {money,localDateTime,type OrderLine} from '../lib/model';
import {shopSettlements,shopKey,type ShopData,type SettlementRow} from '../lib/shops';
import {type FreightData} from '../lib/freight-reconciliation';
import {downloadXlsx} from '../lib/export-xlsx';
import './shop-config.css';
const yuan=(n:number|null)=>money(n==null?null:n/100);
export default function ShopReport({orders,freightData,shopData,returnKeys=[],onReviewPrintCosts}:{orders:OrderLine[];freightData:FreightData;shopData:ShopData;returnKeys?:string[];onReviewPrintCosts:(keys:string[])=>void}){
 const [month,setMonth]=useState(localDateTime().slice(0,7)),[team,setTeam]=useState<ReportScope>('company'),[shop,setShop]=useState(''),[search,setSearch]=useState(''),[expanded,setExpanded]=useState<string|null>(null);
 const all=useMemo(()=>shopSettlements(orders,freightData,shopData,returnKeys),[orders,freightData,shopData,returnKeys]);
 const [period,setPeriod]=useState<ReportPeriod>('month'),[start,setStart]=useState(localDateTime().slice(0,7)+'-01'),[end,setEnd]=useState(localDateTime().slice(0,10));
 const invalidRange=period==='range'&&(!start||!end||start>end);
 const periodLabel=period==='month'?month:period==='range'?start+'至'+end:'全部时间';
 const rows=useMemo(()=>filterSettlements(all,{scope:team,period,month,start,end,shop,search}),[all,team,period,month,start,end,shop,search]);
 const groups=useMemo(()=>shopSummaries(rows,team),[rows,team]),pending=rows.filter(r=>scopeProfit(r,team)==null).length;
 const printCostKeys=useMemo(()=>[...pendingPrintCostLines(rows.flatMap(r=>r.base.lines)).keys()],[rows]);
 const shops=shopData.shopConfigs.filter(s=>team==='company'||(team==='xhs')===isXhsPlatform(s.platform));
 const total=(get:(r:SettlementRow)=>number|null)=>{const known=rows.map(get).filter((n):n is number=>n!=null);return known.length?known.reduce((n,x)=>n+x,0):null;};
 const stats:[string,number|null,string][]=[
  ['店铺净实收',total(r=>r.base.net),'已知订单净实收合计'],
  ['实际货品成本',total(r=>r.base.goods),'包含已确认的人工货品成本'],
  ['打包与快递成本',total(r=>r.base.packing==null||r.base.freight==null?null:r.base.packing+r.base.freight),'按实际账单核算'],
  [team==='company'?'已核算公司毛利':team==='supply'?'已核算供货毛利':team==='xhs'?'已核算小红书毛利':'已核算自营毛利',total(r=>scopeProfit(r,team)),pending+'单待补齐 / 核对，未计入此金额'],
 ];
 if(team==='supply'){
  const settlementMissing=rows.filter(r=>r.settlement==null).length;
  const freightMissing=rows.filter(r=>r.base.freight==null).length;
  const hint=settlementMissing===0?'按供货规则计算':freightMissing===settlementMissing
   ?freightMissing+'单快递账单待补齐'
   :settlementMissing+'单结算待补齐 / 核对';
  stats.splice(1,0,['已计算内部结算',total(r=>r.settlement),hint]);
 }
 const change=()=>setExpanded(null);
 function exportRows(){downloadXlsx('店铺与供货结算_'+periodLabel,[{name:'店铺汇总',rows:[['平台','店铺编码','店铺名称','订单数','净实收（已知）','货品成本（已知）','打包费（已知）','快递费（已知）','当前口径毛利（已核算）','毛利待核对订单数'],...groups.map(g=>[g.platform,g.code,g.name,g.rows.length,...[g.net,g.goods,g.packing,g.freight,g.profit].map(v=>v.amount==null?null:v.amount/100),g.profit.missing])]},{name:'结算明细',rows:[['月份','发货归属日期','平台','ERP店铺编码','店铺名称','销售团队','供货团队','订单号','运单号','净实收','实际货品成本','实际打包费','实际快递费','加价比例%','参与加价费用','加价金额','内部结算总额','店铺毛利','供货方毛利','公司毛利','当前口径毛利','状态及原因'],...rows.map(r=>[r.base.month,settlementDate(r),r.base.lines[0].platform,r.base.shop,r.policy?.name,r.policy?.team,r.policy?.supplier_team,r.base.order_id,r.base.tracking.join('；'),...[r.base.net,r.base.goods,r.base.packing,r.base.freight].map(n=>n==null?null:n/100),r.policy?r.policy.rate_bps/100:null,r.policy?[r.policy.goods?'货品':'',r.policy.packing?'打包':'',r.policy.freight?'快递':''].filter(Boolean).join('＋'):'待配置',...[r.markup,r.settlement,r.shopProfit,r.supplierProfit,r.base.profit,scopeProfit(r,team)].map(n=>n==null?null:n/100),r.reason.join('；')||'已核算'])]}]);}
 return <section className="ba-panel"><header><div><h3>团队与供货结算</h3><p>公司口径使用实际成本；内部加价只用于团队分配，不重复计入公司收入。</p></div><button className="button secondary small" disabled={invalidRange} onClick={exportRows}><Download size={15}/>导出结算明细</button></header><div className="ba-pad">
  <div className="shop-report-filters"><label>时间范围<select aria-label="结算时间范围" value={period} onChange={e=>{setPeriod(e.target.value as ReportPeriod);change();}}><option value="month">按月查看</option><option value="range">自定义日期</option><option value="all">全部时间</option></select></label>{period==='month'&&<label>归属月份<input aria-label="店铺结算月份" type="month" value={month} onChange={e=>{setMonth(e.target.value);change();}}/></label>}{period==='range'&&<><label>开始日期<input aria-label="结算开始日期" type="date" value={start} max={end||undefined} onChange={e=>{setStart(e.target.value);change();}}/></label><label>结束日期<input aria-label="结算结束日期" type="date" value={end} min={start||undefined} onChange={e=>{setEnd(e.target.value);change();}}/></label></>}<label>查看口径<select aria-label="结算团队筛选" value={team} onChange={e=>{
   const next=e.target.value as ReportScope;
   setTeam(next);
   const current=shopData.shopConfigs.find(s=>shopKey(s.platform,s.code)===shop);
   if(current&&next!=='company'&&(next==='xhs')!==isXhsPlatform(current.platform))setShop('');
   change();
  }}><option value="company">公司整体</option><option value="own">现货团队</option><option value="supply">供货团队</option><option value="xhs">小红书</option></select></label><label>店铺<select aria-label="结算店铺筛选" value={shop} onChange={e=>{setShop(e.target.value);change();}}><option value="">全部店铺</option>{shops.map(s=><option key={s.id} value={shopKey(s.platform,s.code)}>{s.name} · {s.code}</option>)}</select></label><label>搜索<input aria-label="搜索店铺结算" placeholder="订单、SKU或运单号" value={search} onChange={e=>{setSearch(e.target.value);change();}}/></label></div>
  {invalidRange&&<p className="message error">请选择完整的起止日期，结束日期不能早于开始日期。</p>}
  <div className="shop-report-note">{team==='company'?'公司整体：全部订单，净实收减实际货品、打包和快递成本。内部加价不增加公司毛利。':team==='own'?'现货团队：自营店铺订单，展示实际成本和自营毛利。':team==='xhs'?'小红书：小红书店铺订单，展示净实收、实际成本和毛利。':'供货团队：对内供货店铺订单，展示店铺净实收、实际成本、内部结算与供货毛利。'} 缺失费用保留待补齐，不按0计算。{period==='range'?'自定义日期按北京时间发货日期筛选（含起止日），无发货时间时使用下单日期；同单按最早日期归属。':'按月查看沿用原结算归属月份。'}</div>
  {(shopData.shopPending.length>0||shopData.shopHeldTotal>0)&&<p className="shop-alert-link">{shopData.shopPending.length}项店铺归属 / 规则待处理，{shopData.shopHeldTotal}条订单因店铺为空暂存。请到左侧“店铺配置”处理，未归属数据不混入任何团队。</p>}
  <div className={'shop-report-stats'+(team==='supply'?' shop-report-supply-stats':'')}>{stats.map(([label,value,hint])=><div key={label}><span>{label}</span><strong>{yuan(value)}</strong><small>{hint}</small></div>)}</div>
  <h4 className="shop-summary-heading">店铺汇总 · {groups.length}家店铺 · {rows.length}单</h4><p className="shop-summary-help">点击店铺展开订单明细。金额仅合计已知费用，未齐项单独标注。</p>
  {team==='supply'&&rows.length>0&&printCostKeys.length===0&&<p className="shop-summary-help">当前范围没有待核对的打印成本。待补快递费按运单在「快递费用」导入账单。</p>}
  {printCostKeys.length>0&&<button type="button" className="button secondary small" onClick={()=>onReviewPrintCosts(printCostKeys)}>核对打印成本（{printCostKeys.length}单）</button>}
  <div className="table-scroll shop-report-table"><table><thead><tr><th>店铺 / 编码</th><th>订单数</th><th>净实收</th><th>货品成本</th><th>打包费</th><th>快递费</th>{team==='supply'&&<th>内部结算</th>}<th>当前口径毛利</th><th>操作</th></tr></thead><tbody>{groups.map(g=><Fragment key={g.key}><tr data-shop-summary={g.code}><td><button className="text-btn shop-summary-toggle" aria-expanded={expanded===g.key} onClick={()=>setExpanded(expanded===g.key?null:g.key)}>{expanded===g.key?'▾':'▸'} {g.name}</button><small>{g.platform} · {g.code}</small></td><td>{g.rows.length}单</td>{[g.net,g.goods,g.packing,g.freight,...(team==='supply'?[g.settlement]:[]),g.profit].map((v,i)=><td key={i}>{yuan(v.amount)}{v.missing>0&&<small className="accent">{v.missing}单待补齐 / 核对</small>}</td>)}<td><button className="text-btn" aria-label={(expanded===g.key?'收起':'展开')+g.name+'订单明细'} onClick={()=>setExpanded(expanded===g.key?null:g.key)}>{expanded===g.key?'收起明细':'展开明细'}</button></td></tr>{expanded===g.key&&<tr className="shop-expanded-row"><td colSpan={team==='supply'?9:8}><ShopOrderDetails key={g.key} rows={g.rows} team={team}/></td></tr>}</Fragment>)}</tbody></table></div>
  {!groups.length&&<p className="shop-empty">当前筛选条件下没有订单。</p>}

 </div></section>;
}

function ShopOrderDetails({rows,team}:{rows:SettlementRow[];team:ReportScope}){
 const [page,setPage]=useState(1),pages=Math.max(1,Math.ceil(rows.length/20)),current=Math.min(page,pages);
 return <>  <div className="table-scroll shop-report-table shop-order-details"><table><thead><tr><th>订单 / 店铺</th><th>销售团队</th><th>实际货品成本</th><th>打包 / 快递</th><th>加价规则 / 金额</th><th>内部结算</th><th>店铺毛利</th><th>供货方毛利</th><th>公司毛利</th><th>当前口径毛利</th></tr></thead><tbody>{rows.slice((current-1)*20,current*20).map(r=><tr key={r.base.key}><td><strong>{r.base.order_id}</strong><small>{r.policy?.name||r.base.shop||'待归属'} · {r.base.lines[0].platform}</small><small>{r.base.month} · {r.base.tracking.join('、')||'缺运单号'}</small><details><summary>SKU明细</summary>{r.base.lines.map(o=><small key={o.key}>{o.code} · {o.spec||o.title} × {o.quantity}</small>)}</details>{r.reason.length>0&&<small className="accent">{r.reason.join('；')}</small>}</td><td>{r.policy?.team||'待归属'}<small>{r.policy?.kind==='supply'?'供货方：'+r.policy.supplier_team:'自营'}</small></td><td>{yuan(r.base.goods)}</td><td>{yuan(r.base.packing)}<small>快递 {yuan(r.base.freight)}</small></td><td>{r.policy?<>{r.policy.rate_bps/100}% · {yuan(r.markup)}<small>{[r.policy.goods?'货品':'',r.policy.packing?'打包':'',r.policy.freight?'快递':''].filter(Boolean).join('＋')||'无加价项'}</small></>:'待配置'}</td><td>{r.policy?.kind==='supply'?yuan(r.settlement):'自营'}</td><td>{yuan(r.shopProfit)}</td><td>{yuan(r.supplierProfit)}</td><td>{yuan(r.base.profit)}</td><td className={(scopeProfit(r,team)??0)<0?'negative':''}>{yuan(scopeProfit(r,team))}</td></tr>)}</tbody></table></div>{!rows.length&&<p className="shop-empty">当前没有匹配的订单。</p>}<div className="table-footer"><span>共{rows.length}单 · 每页20单 · {current}/{pages}</span><div><button className="button secondary small" disabled={current===1} onClick={()=>setPage(current-1)}>上一页</button><button className="button secondary small" disabled={current===pages} onClick={()=>setPage(current+1)}>下一页</button></div></div></>;
}
