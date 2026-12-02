"use client";
import {useState} from 'react';
import {money,time,type OrderLine} from '../lib/model';
import {manualStockCost,stockCostBasis} from '../lib/manual-stock-cost';
export default function ManualStockCost({order,busy,onAction,focused=false}:{order:OrderLine;busy:boolean;onAction:(body:Record<string,unknown>,message:string)=>Promise<boolean>;focused?:boolean}){
 const [cost,setCost]=useState(order.manual_stock_cost_cents==null?'':String(order.manual_stock_cost_cents/100)),[zero,setZero]=useState(false);
 const saved=manualStockCost(order);
 const canSubmit=!busy&&cost!==''&&(Number(cost)!==0||zero);
 const form=<form onSubmit={e=>{e.preventDefault();if(!canSubmit)return;void onAction({action:'manual_stock_cost',key:order.key,basis:stockCostBasis(order),cost_at:order.manual_stock_cost_at??0,cost,note:order.manual_stock_cost_note??'',confirm_zero:zero},'本条商品成本已计入核算，可在“已人工核算”中查看。');}}>
 <p>请填写本条现货商品全部 {order.quantity} 份的货品总成本。快递费、打包人工费和同单其他商品分别核算。</p>
 {saved!==undefined&&<p className={saved===null?'message error':'note-box'}>{saved===null?'数量、规格或备注已变化，请重新确认成本。':`已确认 ${money(saved)}`} · {order.manual_stock_cost_operator} · {time(order.manual_stock_cost_at??0)}</p>}
 <label>本条商品总成本（元）<input required type="number" min="0" max="100000000" step="0.01" value={cost} disabled={busy} onChange={e=>{setCost(e.target.value);setZero(false);}} placeholder="例如：2份合计6元，填写6"/></label>
 {cost!==''&&Number(cost)===0&&<label><input type="checkbox" checked={zero} disabled={busy} onChange={e=>setZero(e.target.checked)}/>确认本条商品成本确实为0元</label>}
 <button className="button primary" disabled={!canSubmit}>提交成本并完成核算</button>
 </form>;
 return focused?<section><h3>填写现货成本</h3>{form}</section>
  :<details className="print-transfer-section"><summary>现货成本人工填写{saved===null?' · 成本待复核':saved!==undefined?' · 人工成本已确认':''}</summary>{form}</details>;
}
