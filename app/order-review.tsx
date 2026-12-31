"use client";
import {sourceDetails,sourceReviewText} from '../lib/order-sources';
import {describeOrderConflict} from '../lib/order-conflict-review';
import OrderConflictNotice from './order-conflict-notice';
import OrderMatchSku from './order-match-sku';
import ReplacementShipment from './replacement-shipment';
import {needsReplacementReview} from '../lib/replacement-review';
import ManualStockCost from './manual-stock-cost';
import ProductImages from "./product-images";
import {PrintCostEntryForm,PrintTransferForm} from './printing';
import {printBasis,printJobLines,type PrintJob} from '../lib/printing';
import type {OrderStock} from '../lib/model';
import DigitFulfillmentPanel from './digit-fulfillment';
import './digit-fulfillment.css';
import {type DigitVariant,type DigitFulfillment} from '../lib/digit-colors';
import {useState} from 'react';
import {chinaTime,money,number,time,type OrderLine,type Product,type PhysicalStock,type StockRule} from '../lib/model';
import {cutoffTime,orderFingerprint,type OrderConflict,type OrderReturn} from '../lib/order-policy';
import {readSkuMismatchProposal} from '../lib/order-sku-mismatch';
export default function OrderReview({orderLines,printJob,focusPrintCost=false,focusStockCost=false,missingWaybill=false,focusMissingWaybill=false,onImportOrder,orderStocks=[],order,conflict,products,stocks,rules,returns,busy,onAction,ignoreCutoff=false,variants=[],choice}:{orderLines?:OrderLine[];printJob?:PrintJob;focusPrintCost?:boolean;focusStockCost?:boolean;missingWaybill?:boolean;focusMissingWaybill?:boolean;onImportOrder?:()=>void;orderStocks?:OrderStock[];variants?:DigitVariant[];choice?:DigitFulfillment;order:OrderLine;conflict?:OrderConflict;products:Product[];stocks:PhysicalStock[];rules:StockRule[];returns:OrderReturn[];busy:boolean;ignoreCutoff?:boolean;onAction:(body:Record<string,unknown>,message:string)=>Promise<boolean>}){
 const [showReplacement,setShowReplacement]=useState(()=>needsReplacementReview(order));
 const [returnSets,setReturnSets]=useState('');
 const [shipAt,setShipAt]=useState(''),[returnAt,setReturnAt]=useState(()=>new Date(Date.now()+8*3600000).toISOString().slice(0,19)),[note,setNote]=useState(''),[quantities,setQuantities]=useState<Record<string,string>>({});
 const base={action:'order_review',key:order.key,fingerprint:orderFingerprint(order)},cutoff=cutoffTime(order,products,stocks,rules,ignoreCutoff);
 const p=products.find(p=>p.code===order.code),shipped=order.shipped_qty??0;
 const selected=order.stock_items?.map(r=>({...r,sales_code:order.code}))??(choice&&choice.status!=='pending'?rules.filter(r=>r.sales_code===order.code).map(r=>({...r,stock_code:variants.find(v=>v.base_code===r.stock_code&&v.color===choice.color)?.stock_code||r.stock_code})):rules);
 const wholePrint=order.fulfillment_mode==='print'||!!printJob&&printJob.accounting_mode!=='sku',automatic=printJob?.accounting_mode==='sku',allLines=orderLines??[order],keys=new Set(allLines.map(o=>o.key)),deducted=allLines.some(o=>(o.deducted_qty??0)>0)||orderStocks.some(s=>keys.has(s.order_key)&&s.deducted_qty>0);
 const markWorkOrder=()=>void onAction({action:'work_order_exclude',shop:order.shop,order_id:order.order_id,basis:printBasis(allLines)},'整张订单已标记工单定制，后续导入自动忽略；已校正原库存扣减。');
 const items=(wholePrint||choice?.status==='print')?[]:order.outbound_items?order.outbound_items.map(i=>({...i,unit:i.unit??'份',max:shipped?i.quantity:0})):p?.stock_mode==='recipe'?selected.filter(r=>r.sales_code===order.code).map(r=>({code:r.stock_code,kind:'physical' as const,unit:stocks.find(s=>s.code===r.stock_code)?.unit??'张',max:('quantity' in r&&typeof r.quantity==='number'?r.quantity:shipped*r.per_unit)})):p?[{code:p.code,kind:'product' as const,unit:p.unit,max:shipped}]:[];
 const remaining=items.map(i=>({...i,max:Math.max(0,i.max-returns.filter(r=>r.order_key===order.key&&r.kind===i.kind&&r.code===i.code).reduce((n,r)=>n+r.quantity+(r.damaged??0),0))}));
 const conflictReview=conflict?describeOrderConflict(order,conflict):null;
 const summary=<div className="selected-sku"><ProductImages product={p||{name:order.title}}/><div><strong>{p?.name||order.title||order.code}</strong><code>{order.code||'未填编码'}</code><small>订单 {order.order_id} · {order.shop}</small></div></div>;
 const waybillNotice=missingWaybill&&<section className="note-box"><h3>缺运单号，打包费无法计算</h3><p>在 ERP 核对实际运单号，再导出并重新导入这笔订单。运单号补齐后，系统会按现有规则计算打包费。</p>{onImportOrder&&<button type="button" className="button secondary" disabled={busy} onClick={onImportOrder}>导入订单</button>}</section>;
 if(missingWaybill&&focusMissingWaybill)return <div className="modal-form">{summary}{waybillNotice}</div>;
 const proposal=conflict&&readSkuMismatchProposal(conflict);
 if(conflictReview?.category==='conflict_sku'){
  const alreadyShipped=shipped>0||(order.deducted_qty??0)>0||orderStocks.some(s=>s.order_key===order.key&&s.deducted_qty>0);
  return <div className="modal-form">{summary}{waybillNotice}<OrderConflictNotice review={conflictReview}/>{alreadyShipped
   ?<p className="note-box">这条订单已有发货记录，请先核对实际出库和库存流水，再纠正发货款式。</p>
   :proposal&&conflict?<OrderMatchSku key={order.key} order={order} products={products} rules={rules} stocks={stocks} variants={variants} busy={busy} onAction={onAction} mismatch={{...proposal,...conflict}}/>
   :<p className="note-box">本次导入资料不完整，请重新导入订单后核对。</p>}</div>;
 }
 if(!order.code.trim()&&!conflict){
  return <div className="modal-form">{summary}{waybillNotice}{wholePrint||choice?.status==='print'||order.outbound_items
   ?<p className="note-box">这条明细已有打印或手工出库记录，请先核对实际发货方式。</p>
   :<OrderMatchSku key={order.key} order={order} products={products} rules={rules} stocks={stocks} variants={variants} busy={busy} onAction={onAction}/>}</div>;
 }
 const closedReview=!!order.review&&!conflict&&['已关闭','已取消'].includes(order.status);
 const lineDeducted=(order.deducted_qty??0)>0||orderStocks.some(s=>s.order_key===order.key&&s.deducted_qty>0);
 if(closedReview){
  const blocked=lineDeducted||!!order.outbound_items||returns.some(r=>r.order_key===order.key)||sourceDetails(order)?.shipment_confirmed;
  const printed=wholePrint||choice?.status==='print';
  const canReceive=!printed&&remaining.some(i=>i.max>0);
  return <div className="modal-form">{summary}
   <section className="note-box"><h3>{order.status} · 请核对实际发货情况</h3>
    <p>仅处理这条明细。同单其他商品不变，已有打印成本保留。</p>
    {blocked?<p>已有扣库、出库确认或退货记录，请核对流水。未收到实物请勿登记入库。</p>:
     <button className="button primary" disabled={busy} onClick={()=>{
      if(window.confirm('确认 '+order.code+' 实际未发货？本明细实发数量将改为 0，不调整库存，保留已有成本。'))
       void onAction({...base,mode:'not_shipped'},'已确认本明细未发货，无需补填发货成本。');
     }}>未发货 / 发货失败</button>}
    {shipped>0&&<button className="button secondary" disabled={busy} onClick={()=>{
     if(window.confirm('确认本明细确实发出，保留原出库记录，本次不回补库存？'))
      void onAction({...base,mode:'return',items:[],note:'确实发货，本次无需回补库存'},'已记录发货核对结果，库存不变。');
    }}>已发货，无需回补库存</button>}
    {printed&&<p>打印商品不回补现货。实际已发货的商品可在核对后处理成本。</p>}
   </section>
   {canReceive&&<form onSubmit={e=>{
    e.preventDefault();
    const selected=remaining.filter(i=>Number(quantities[i.kind+i.code])>0).map(i=>({kind:i.kind,code:i.code,quantity:Number(quantities[i.kind+i.code])}));
    if(selected.length)void onAction({...base,mode:'return',items:selected,note:note.trim(),at:chinaTime(returnAt)},'已登记实际退回数量。');
   }}><h3>已收到退货，登记入库</h3>
   {remaining.filter(i=>i.max>0).map(i=><label key={i.kind+i.code}>{i.code} · 最多 {i.max} {i.unit}<input disabled={busy} type="number" min="0" max={i.max} step="1" value={quantities[i.kind+i.code]??''} onChange={e=>setQuantities({...quantities,[i.kind+i.code]:e.target.value})}/></label>)}
   <label>实际收货时间<input required type="datetime-local" step="1" value={returnAt} onChange={e=>setReturnAt(e.target.value)}/></label>
   <label>核对说明<textarea required maxLength={1000} value={note} onChange={e=>setNote(e.target.value)}/></label>
   <button className="button primary" disabled={busy||!note.trim()||!remaining.some(i=>Number(quantities[i.kind+i.code])>0)}>确认退货入库</button></form>}
   {sourceDetails(order)&&order.shipped_at&&!shipped&&!blocked&&<button className="button secondary" disabled={busy} onClick={()=>void onAction({...base,mode:'source_shipment'},'已按盘点时间处理出库。')}>确认实际发货，按盘点时间记录出库</button>}
  </div>;
 }
 if(focusPrintCost&&!conflict){
  const printLines=printJob?printJobLines(printJob,allLines):allLines.filter(line=>line.fulfillment_mode==='print');
  if(!printLines.length)return <p className="note-box">这笔订单没有可填写成本的打印商品，请刷新后再核对。</p>;
  return <PrintCostEntryForm key={`${order.key}:${printJob?.updated_at??0}`} job={printJob} lines={printLines} busy={busy} onAction={onAction}/>;
 }
 const canEnterStockCost=!wholePrint&&choice?.status!=='print';
 const stockCostForm=<ManualStockCost key={order.key+':'+(order.manual_stock_cost_at??0)} order={order} busy={busy} onAction={onAction} focused={focusStockCost}/>;
 if(focusStockCost&&!conflict&&canEnterStockCost)return <div className="modal-form">{summary}{stockCostForm}</div>;
 return <div className="modal-form">
  {summary}
  {!conflict&&!wholePrint&&choice?.status==='pending'&&choice.reason.startsWith('建议整单打印')&&<div className="print-notice">系统建议打印，尚未计入打印成本。<button type="button" className="button primary" disabled={busy} onClick={()=>{if(window.confirm('确认 '+order.code+' × '+order.quantity+' 采用数码打印？仅处理本商品。'))void onAction({action:'confirm_print_line',key:order.key,shop:order.shop,order_id:order.order_id,basis:printBasis([order]),choice_at:choice.updated_at},'已确认本商品打印。')}}>确认本商品打印</button></div>}
  {waybillNotice}
  {sourceDetails(order)&&<div className="note-box"><p>{sourceReviewText(order)}</p>{!conflict&&!['已发货','已完成'].includes(order.status)&&order.shipped_at&&!sourceDetails(order)?.shipment_confirmed&&<button className="button secondary" disabled={busy} onClick={()=>void onAction({...base,mode:'source_shipment'},'已确认实际出库，按盘点时间处理库存；收到退货再登记入库。')}>确认确实发货，按盘点时间记录出库</button>}</div>}
  {(wholePrint||automatic||!choice||!!conflict)&&<button className="button secondary" disabled={busy} onClick={markWorkOrder}>工单定制 · 整单忽略</button>}
  {!conflict&&!wholePrint&&!automatic&&!order.outbound_items&&<details className="print-transfer-section" open={showReplacement} onToggle={e=>setShowReplacement(e.currentTarget.open)}><summary>换款发货 / 确认实际发货款式</summary>{showReplacement&&<ReplacementShipment order={order} products={products} busy={busy} onAction={onAction}/>}</details>}
  {order.outbound_items&&<p className="note-box">已按实发登记 · {order.outbound_items.map(i=>(i.name||i.code)+' × '+i.quantity+' '+(i.unit??'')).join('、')}</p>}
  {conflict&&conflictReview?<><OrderConflictNotice review={conflictReview}/><p className="note-box">系统暂时保留原订单。请核对以下变化，再选择保留原数据或采用本次数据。</p><div className="table-scroll"><table><thead><tr><th>变化项目</th><th>已保存</th><th>本次导入</th><th>需要核对什么</th></tr></thead><tbody>{conflictReview.changes.map(c=><tr key={c.field}><td>{c.field}</td><td>{c.before}</td><td>{c.after}</td><td>{c.check}</td></tr>)}</tbody></table></div>{conflictReview.category==='conflict_after_sale'&&<p className="message">采用关闭或取消状态不会自动回补库存。实际收到退货后，再登记退货入库；未收到实物可在核对说明中记录。</p>}<div className="modal-actions"><button className="button secondary" disabled={busy} onClick={()=>void onAction({...base,mode:'keep',conflict_at:conflict.created_at,conflict_payload:conflict.payload},'已保留原订单。')}>保留原订单</button><button className="button primary" disabled={busy} onClick={()=>void onAction({...base,mode:'accept',conflict_at:conflict.created_at,conflict_payload:conflict.payload},'已采用核对后的订单数据。实际退货请继续单独登记。')}>采用本次数据</button></div></>:<>
   {wholePrint&&!automatic?<PrintTransferForm lines={allLines} job={printJob} hasDeductions={deducted} busy={busy} onAction={onAction}/>:wholePrint?<p className="print-notice">{automatic?"这条商品已有打印核算记录；同单现货照常管理库存。":"这张历史订单全部商品已转打印。"}请在左侧“数码打印”录入或编辑实际成本，打印商品不回补现货库存。</p>:automatic?<p className="print-notice">此订单包含单独核算的打印商品；当前现货商品继续正常扣库存与核对。</p>:<details className="print-transfer-section"><summary>整单转打印（包含这张订单的全部商品）</summary><PrintTransferForm lines={allLines} job={printJob} hasDeductions={deducted} busy={busy} onAction={onAction}/></details>}
   {canEnterStockCost&&stockCostForm}
   {!wholePrint&&!automatic&&<DigitFulfillmentPanel orderStocks={orderStocks} onWorkOrder={markWorkOrder} onArrangePrint={()=>void onAction({action:"print_transfer",shop:order.shop,order_id:order.order_id,basis:printBasis(allLines),updated_at:0,quick:true,note:allLines.map(o=>[o.title,o.spec,o.seller_remark,o.buyer_remark].filter(Boolean).join(" · ")).join("；").slice(0,1000)||"整单安排仓库打印"},"已整单安排打印，保留销量，不扣现货库存。")} order={order} choice={choice} variants={variants} stocks={stocks} rules={rules} products={products} busy={busy} onAction={onAction}/>} {!wholePrint&&cutoff!=null&&<section><h3>核对盘点前后的发货</h3><p>这条订单在盘点截止时刻或之前下单，但 ERP 未提供发货时间。请确认发货是否已包含在 {time(cutoff)} 的盘点结果中。</p><button className="button secondary" disabled={busy} onClick={()=>void onAction({...base,mode:'included'},'已确认发货包含在盘点结果中，不额外扣减。')}>发货已包含在盘点数量中</button><form onSubmit={e=>{e.preventDefault();void onAction({...base,mode:'shipment',shipped_at:chinaTime(shipAt)},'已按实际发货时间校正库存。');}}><label>实际发货时间<input required type="datetime-local" step="1" value={shipAt} onChange={e=>setShipAt(e.target.value)} disabled={busy}/></label><button className="button primary" disabled={busy||!shipAt}>保存发货时间并校正扣减</button></form></section>}
   {(wholePrint||choice?.status!=="pending")&&<form onSubmit={e=>{e.preventDefault();const selected=remaining.filter(i=>Number(quantities[i.kind+i.code]||0)>0).map(i=>({code:i.code,kind:i.kind,quantity:Number(quantities[i.kind+i.code])}));void onAction({...base,mode:'return',items:selected,note:note.trim(),at:chinaTime(returnAt)},selected.length?'退货已入库，订单已标记为核对完成。':'订单已核对，本次无需回补库存。');}}>
    <h3>{(wholePrint||choice?.status==='print')?"打印订单核对":"实际退货 / 核对结果"}</h3><p>{(wholePrint||choice?.status==='print')?"打印订单与现货库存无关，售后核对不会自动回补现货。请记录实际处理情况。":"收到实物后填写退回数量。未收到退货或无需回补，数量留空，填写核对说明即可。"}</p>
    {remaining.length>1&&items.every(i=>Number.isSafeInteger(i.max/shipped))&&<label>完整退回的完好套数<input type="number" min="0" max={shipped} step="1" value={returnSets} onChange={e=>{setReturnSets(e.target.value);setQuantities(Object.fromEntries(items.map(i=>[i.kind+i.code,e.target.value?String(Number(e.target.value)*i.max/shipped):''])));}}/><small>一次展开全部版面；不完整退货可在下方逐项调整。</small></label>}
    {remaining.map(i=><label key={i.kind+i.code}>{i.code} · 可登记退回 {number(i.max)} {i.unit}<input type="number" min="0" max={i.max} step="1" value={quantities[i.kind+i.code]??''} placeholder="本次实际收到的数量" disabled={busy||!i.max} onChange={e=>setQuantities({...quantities,[i.kind+i.code]:e.target.value})}/></label>)}
    <label>实际收货时间<input required type="datetime-local" step="1" value={returnAt} onChange={e=>setReturnAt(e.target.value)} disabled={busy}/></label><label>核对说明<textarea required maxLength={1000} value={note} onChange={e=>setNote(e.target.value)} placeholder="例如：实际收到退货 2 张；或仅退款，未收到实物，无需回补" disabled={busy}/></label>
    <div className="modal-actions"><button className="button primary" disabled={busy||!note.trim()}>保存核对结果</button></div>
   </form>}
  </>}
 </div>;
}
