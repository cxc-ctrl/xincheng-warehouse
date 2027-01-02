'use client';
import {useState} from 'react';
import {chinaTime,type OrderLine} from '../lib/model';
import {orderFingerprint} from '../lib/order-policy';

const choices={
 wait:'售后处理中 / 等待退货',
 sent:'正常发货，售后已撤销或结束',
 refund:'已发货，仅退款，未收回实物',
 received:'已收到退货',
 mismatch:'实际未发货，平台仍显示已发货',
};
type Choice=keyof typeof choices;
type Part={code:string;kind:string;unit:string;max:number};

export default function XhsReview({order,remaining,printed,busy,onDefer,onAction}:{
 order:OrderLine;remaining:Part[];printed:boolean;busy:boolean;onDefer:()=>void;
 onAction:(body:Record<string,unknown>,message:string)=>Promise<boolean>;
}){
 const [choice,pick]=useState<Choice|null>(null);
 const [qty,setQty]=useState<Record<string,string>>({});
 const [when,setWhen]=useState('');
 const [note,setNote]=useState('');
 const defer=choice==='wait'||choice==='mismatch';
 const receive=choice==='received'&&!printed;
 const parts=remaining.filter(i=>i.max>0);
 const items=receive?parts.map(({kind,code})=>({kind,code,quantity:Number(qty[kind+code]||0)})).filter(i=>i.quantity>0):[];
 const valid=choice&&!defer&&(!receive||(when&&items.length>0&&items.every(i=>Number.isSafeInteger(i.quantity)&&parts.some(p=>p.kind===i.kind&&p.code===i.code&&i.quantity<=p.max))));
 return <section className="note-box">
  <h3>小红书售后 · 选择实际结果</h3>
  <div role="group" aria-label="售后处理方式" style={{display:'grid',gap:6}}>
   {(Object.keys(choices) as Choice[]).map(k=><button type="button" key={k}
    aria-pressed={choice===k} disabled={busy} className={'button '+(choice===k?'primary':'secondary')}
    onClick={()=>{if(k!==choice){pick(k);setQty({});setWhen('');setNote('');}}}>{choices[k]}</button>)}
  </div>
  {defer?<><p>{choice==='mismatch'?'请先核实出库并导入平台更新后的关闭或取消状态，再处理未发货冲回。请勿登记为退货。':'待售后有结果或收到实物后再处理。'}保留待核对，库存和成本不变。</p>
   <button type="button" className="button secondary" disabled={busy} onClick={onDefer}>保留待核对并关闭</button></>:choice&&
   <form onSubmit={e=>{
    e.preventDefault();
    if(!valid||busy)return;
    const result=choices[choice]+(note.trim()?' · '+note.trim():'');
    void onAction({action:'order_review',key:order.key,fingerprint:orderFingerprint(order),mode:'return',items,
     note:result,...(receive?{at:chinaTime(when)}:{})},receive?'已登记实际退货，核对完成。':'已记录售后结果，库存不变。');
   }}>
    {receive?<>{parts.length?<><p>只填写本次收到的完好实物数量。系统按盘点时间判断是否回补库存。</p>
     {parts.map(i=><label key={i.kind+i.code}>{i.code} · 最多 {i.max} {i.unit}
      <input type="number" min="0" max={i.max} step="1" disabled={busy} value={qty[i.kind+i.code]??''}
       onChange={e=>setQty({...qty,[i.kind+i.code]:e.target.value})}/></label>)}
     <label>实际收货时间<input type="datetime-local" required step="1" value={when} disabled={busy} onChange={e=>setWhen(e.target.value)}/></label>
    </>:<p>没有可退数量，请先核实出库和历史退货记录。</p>}</>:<p>保存后结束本次核对，保留原成本，不调整库存。退款金额仍以平台对账为准。</p>}
    <label>补充说明（选填）<textarea maxLength={900} value={note} disabled={busy} onChange={e=>setNote(e.target.value)}/></label>
    <button className="button primary" disabled={busy||!valid}>{receive?'登记退货并完成核对':'确认结果并完成核对'}</button>
   </form>}
 </section>;
}
