"use client";
import {useState} from 'react';
import {chinaTime,type OrderLine,type OrderStock} from '../lib/model';
import {orderFingerprint,type OrderReturn} from '../lib/order-policy';
import {deductionBasis,returnBasis,outcomes,type Outcome} from '../lib/closed-review';
import './closed-review.css';

type Item={kind:'physical'|'product';code:string;unit:string;max:number};
type Save=(body:Record<string,unknown>,message:string)=>Promise<boolean>;
const localTime=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,19);
const choices=Object.keys(outcomes) as Outcome[];
function payload(order:OrderLine,parts:OrderStock[]){
 return {key:order.key,fingerprint:orderFingerprint(order),printed:order.fulfillment_mode==='print',deductions:deductionBasis(order,parts)};
}
function deducted(o:OrderLine,parts:OrderStock[]){
 const items=parts.filter(p=>p.order_key===o.key&&p.deducted_qty>0).map(p=>({code:p.stock_code,quantity:p.deducted_qty,kind:'physical',unit:p.unit||''}));
 if(o.deducted_qty)items.push({code:o.code,quantity:o.deducted_qty,kind:'product',unit:'份'});
 return items;
}
function effect(outcome:Outcome,printed:boolean){
 if(outcome==='unmade')return '冲回本明细实际扣减，货品成本按 0 元计。';
 if(outcome==='printed')return '保留打印成本，不回补现货。';
 if(outcome==='sent')return '保留出库和实际成本，仅退款也选此项。';
 return printed?'记录已收退货，保留打印成本，不增加现货。':'只将实际收到的完好商品入库。';
}
export function ClosedReview({order,parts,printed,remaining,busy,onAction,blocked,priorReturns}:{order:OrderLine;parts:OrderStock[];printed:boolean;remaining:Item[];busy:boolean;onAction:Save;blocked:boolean;priorReturns:OrderReturn[]}){
 const [choice,choose]=useState<Outcome>(),[note,setNote]=useState(''),[at,setAt]=useState(localTime);
 const [values,set]=useState<Record<string,string>>({});
 const items=remaining.filter(i=>i.max>0);
 const incoming=items.map(i=>({code:i.code,kind:i.kind,quantity:Number(values[i.kind+i.code]||0)})).filter(i=>i.quantity>0);
 const receive=choice==='returned'&&!printed;
 const original=deducted(order,parts).map(p=>p.code+' × '+p.quantity+p.unit).join('、');
 return <form className="closed-review" onSubmit={e=>{
  e.preventDefault();
  if(!choice||busy||receive&&!incoming.length)return;
  const detail=receive?incoming.map(i=>i.code+' × '+i.quantity).join('、'):choice==='unmade'&&original?'冲回 '+original:effect(choice,printed);
  if(window.confirm([order.order_id,order.code,outcomes[choice],detail,'确认只处理这条明细？'].join('\n')))
   void onAction({action:'order_review',mode:'closed',...payload(order,parts),printed,outcome:choice,note:note.trim(),...(receive?{items:incoming,at:chinaTime(at)}:{})},'已保存发货结果。'+effect(choice,printed));
 }}>
  <h3>订单关闭待核实</h3>
  <p>{printed?'数码打印':'仓库现货'} · {original?'已扣 '+original:'未扣现货'}。请按实际发货情况选择，ERP 发货时间仅供参考。</p>
  {priorReturns.length?<section>
   <p>已登记退货，请核对以下记录。确认后沿用原入库数量，不会再次回补库存。</p>
   {priorReturns.map((r,i)=><p key={i}>{r.code} · 完好 {r.quantity} · 损坏 {r.damaged??0}</p>)}
   <button type="button" className="button primary" disabled={busy||printed||!order.shipped_qty} onClick={()=>{
    if(window.confirm(order.order_id+' · 按已有退货记录完成核实，不再入库？'))
     void onAction({action:'order_review',mode:'closed',...payload(order,parts),printed,outcome:'returned',priorReturns:returnBasis(priorReturns)},'已按原退货记录核实，库存未重复回补。');
   }}>按已有退货记录完成核实</button>
  </section>:<>
  {blocked&&<p>已有手动出库或人工确认的发货记录。如未发货，请先核对原出库。</p>}
  <div className="closed-choices">{choices.map(id=>{
   const disabled=id==='printed'&&!printed||(['printed','unmade'].includes(id)?blocked:!order.shipped_qty)||id==='returned'&&!printed&&!items.length;
   return <label key={id} className={choice===id?'chosen':''}>
    <input type="radio" name="closed-outcome" disabled={busy||disabled} checked={choice===id} onChange={()=>choose(id)}/>
    <span>{outcomes[id]}<small>{id==='printed'&&!printed?'仅适用于打印明细。':effect(id,printed)}</small></span>
   </label>;
  })}</div>
  {receive&&<>{items.map(i=><label key={i.kind+i.code}>{i.code} · 最多 {i.max} {i.unit}<input type="number" min="0" max={i.max} step="1" value={values[i.kind+i.code]??''} onChange={e=>set({...values,[i.kind+i.code]:e.target.value})}/></label>)}
   <label>实际收货时间<input required type="datetime-local" step="1" value={at} onChange={e=>setAt(e.target.value)}/></label></>}
  <label>说明（选填）<input maxLength={900} value={note} onChange={e=>setNote(e.target.value)}/></label>
  <div className="modal-actions"><button className="button primary" disabled={busy||!choice||receive&&!incoming.length}>确认核对结果</button></div>
  </>}
 </form>;
}

export function ClosedBatch({rows,parts,busy,onAction}:{rows:OrderLine[];parts:OrderStock[];busy:boolean;onAction:Save}){
 const [selected,set]=useState<string[]>([]),[mode,choose]=useState<Outcome|''>(''),[at,setAt]=useState(localTime);
 const picked=rows.filter(o=>selected.includes(o.key));
 const invalid=picked.some(o=>mode==='printed'&&o.fulfillment_mode!=='print'||(mode==='sent'||mode==='returned')&&!o.shipped_qty||mode==='returned'&&o.fulfillment_mode!=='print'&&!deducted(o,parts).length);
 const receive=mode==='returned'&&picked.some(o=>o.fulfillment_mode!=='print');
 return <details className="closed-batch">
 <summary>批量核实本页关闭订单</summary>
 <p>只勾选实际情况相同的明细。部分退货请在单条核对中填写。</p>
 {rows.map(o=><label key={o.key}><input type="checkbox" disabled={busy} checked={selected.includes(o.key)} onChange={e=>set(e.target.checked?[...selected,o.key]:selected.filter(k=>k!==o.key))}/>
 <span>{o.shop} · {o.order_id} · {o.spec||o.title} · {o.code} × {o.quantity} · {o.fulfillment_mode==='print'?'打印':'现货'}<small>{deducted(o,parts).map(i=>i.code+' 已扣 '+i.quantity+i.unit).join('、')||'未扣现货'}</small></span></label>)}
 <select aria-label="批量核对结果" value={mode} disabled={busy} onChange={e=>choose(e.target.value as Outcome)}><option value="">请选择实际情况</option>{choices.map(id=><option key={id} value={id}>{id==='returned'?'已发货、全部完好退回':outcomes[id]}</option>)}</select>
 {receive&&<label>实际收货时间<input type="datetime-local" step="1" value={at} onChange={e=>setAt(e.target.value)}/></label>}
 {invalid&&<p role="alert">所选明细的发货记录或制作方式不适用，请取消勾选后单独核对。</p>}
 <button type="button" className="button primary" disabled={!mode||busy||invalid||!picked.length||receive&&!at} onClick={async()=>{
  if(!mode||!window.confirm([outcomes[mode]+' · '+picked.length+' 条明细',mode==='returned'?'现货按列出的已扣数量全部入库，打印商品只记录退回。':effect(mode,mode==='printed'),'确认处理所有勾选明细？'].join('\n')))return;
  if(await onAction({action:'closed_batch',outcome:mode,at:receive?chinaTime(at):undefined,lines:picked.map(o=>({...payload(o,parts),items:mode==='returned'&&o.fulfillment_mode!=='print'?deducted(o,parts):[]}))},'已核实 '+picked.length+' 条明细')){set([]);choose('');}
 }}>确认处理 {picked.length} 条</button>
 </details>;
}
