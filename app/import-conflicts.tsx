'use client';
import {useEffect,useRef,useState} from 'react';
import {clientId} from '../lib/client-id';
import {time,chinaTime,localDateTime,type OrderLine} from '../lib/model';
import type {ImportConflictGroup,StagedImportConflict} from '../lib/import-conflict-types';
import './import-conflicts.css';
type Entry=StagedImportConflict&{current_fingerprint:string;current_order:OrderLine|null};
type Action=(b:Record<string,unknown>,message:string)=>Promise<boolean>;
export default function ImportConflicts({busy,onAction,refreshKey,focusPendingRequest=0}:{busy:boolean;onAction:Action;refreshKey:number;focusPendingRequest?:number}){
 const [result,setResult]=useState<{rows:Entry[];total:number}>({rows:[],total:0}),[page,setPage]=useState(1),[status,setStatus]=useState('pending'),[error,setError]=useState(''),[loading,setLoading]=useState(false),[open,setOpen]=useState('');
 const panel=useRef<HTMLElement>(null),handledFocus=useRef(0),latestLoad=useRef(0);
 async function load(){
  const request=++latestLoad.current;
  setLoading(true);
  try{
   const r=await fetch('/xcWarehouse/api/warehouse',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'import_conflict_list',request_id:clientId(),page,status})});
   const d=await r.json() as {error?:string;staged:{rows:Entry[];total:number}};
   if(!r.ok)throw Error(d.error||'暂存记录读取失败');
   if(request===latestLoad.current){setResult(d.staged);setError('');}
  }catch(e){if(request===latestLoad.current)setError(e instanceof Error?e.message:'读取失败');}
  finally{if(request===latestLoad.current)setLoading(false);}
 }
 useEffect(()=>{
  if(focusPendingRequest>handledFocus.current){
   handledFocus.current=focusPendingRequest;
   panel.current?.focus({preventScroll:true});
   panel.current?.scrollIntoView({block:'start'});
   setOpen('');
   if(page!==1||status!=='pending'){
    latestLoad.current++;
    setStatus('pending');setPage(1);
    return;
   }
  }
  void load();
 },[page,status,refreshKey,focusPendingRequest]);
 const pages=Math.max(1,Math.ceil(result.total/20));
 return <section ref={panel} tabIndex={-1} aria-labelledby="staged-import-heading" className="panel staged-imports"><div className="staged-heading"><div><h2 id="staged-import-heading">导入冲突暂存 <small>{result.total} 组</small></h2><p>正常商品已继续导入。以下同一订单、同一编码的全部冲突行等待核对；暂存不新增出库，原有出库保留。</p></div><select aria-label="导入冲突状态" value={status} disabled={busy||loading} onChange={e=>{setStatus(e.target.value);setPage(1);setOpen('');}}><option value="pending">待核对</option><option value="resolved">已处理记录</option></select><button className="button secondary small" disabled={busy||loading} onClick={()=>void load()}>刷新</button></div>{error&&<p role="alert" className="message error">{error}</p>}{loading&&<p>正在读取…</p>}{!result.rows.length&&!loading&&<p className="muted">暂无{status==='pending'?'待核对的导入冲突':'已处理记录'}。</p>}
 {result.rows.map(g=><div className="staged-group" key={g.id}><div className="staged-heading"><div><code>{g.order_id}</code> · {g.shop||'店铺待补'}<small>{g.code} · {g.filename} · {time(g.created_at)}</small><small>{g.current_order?'原订单已保存，暂存期间保留原出库记录。':'尚未导入该商品，等待核对后处理。'}</small></div><button className="button secondary small" disabled={busy} onClick={()=>setOpen(open===g.id?'':g.id)}>{open===g.id?'收起':'核对明细'}</button></div>{open===g.id&&<ConflictDetail key={g.id} entry={g} busy={busy} onAction={async(b,m)=>{const ok=await onAction(b,m);if(ok){setOpen('');await load();}return ok;}}/>}</div>)}
 {pages>1&&<div className="table-footer"><button className="text-btn" disabled={busy||loading||page<=1} onClick={()=>setPage(page-1)}>上一页</button><span>{page} / {pages}</span><button className="text-btn" disabled={busy||loading||page>=pages} onClick={()=>setPage(page+1)}>下一页</button></div>}</section>;
}
function ConflictDetail({entry:g,busy,onAction}:{entry:Entry;busy:boolean;onAction:Action}){
 const group=JSON.parse(g.payload) as ImportConflictGroup,[selected,setSelected]=useState(g.resolution?JSON.parse(g.resolution).selected:0),[actualShipped,setActualShipped]=useState(false),[line,setLine]=useState<OrderLine>(group.rows[0].line),[note,setNote]=useState(''),[confirmed,setConfirmed]=useState(false);
 const moneyFields=[['amount','订单实付金额'],['cost','本商品ERP成本'],['refund_amount','订单退款金额'],['net_amount','订单净实收']] as const;
 function choose(i:number){setSelected(i);setLine(group.rows[i].line);setConfirmed(false);setActualShipped(false);}
 return <><p className="message error">{group.reason}。请核对这些行是否重复记录、状态更新或实际不同批次；不能确定时保留待核对。</p><div className="table-scroll"><table><thead><tr><th>采用依据</th><th>原始行／状态</th><th>商品／规格／数量</th><th>实付／成本／退款／净实收</th><th>发货时间／备注</th></tr></thead><tbody>{group.rows.map((r,i)=><tr key={i}><td><input aria-label={'采用第'+r.row+'行'} type="radio" name={'staged-'+g.id} checked={selected===i} disabled={busy||g.status!=='pending'} onChange={()=>choose(i)}/></td><td>{r.sheet} 第{r.row}行<small>{r.line.status}</small></td><td>{r.line.title}<small>{r.line.spec} × {r.line.quantity}</small></td><td>{moneyFields.map(([k,label])=><small key={k}>{label}：{r.line[k]??'未提供'}</small>)}</td><td>{r.line.shipped_at?time(r.line.shipped_at):'未提供发货时间'}<small>{[r.line.seller_remark,r.line.buyer_remark].filter(Boolean).join('；')}</small><details><summary>原始字段</summary>{Object.entries(r.values).filter(([,v])=>v).map(([k,v])=><small key={k}>{k}：{v}</small>)}</details></td></tr>)}</tbody></table></div>
 {g.status==='pending'?<form onSubmit={e=>{e.preventDefault();void onAction({action:'import_conflict_resolve',id:g.id,payload:g.payload,current_fingerprint:g.current_fingerprint,selected,actual_shipped:actualShipped,quantity:line.quantity,status:line.status,shipped_at:line.shipped_at??null,amount:line.amount,cost:line.cost,refund_amount:line.refund_amount??null,net_amount:line.net_amount??null,note,confirmed},'冲突明细已核对，原始行保留；已按盘点时间处理库存，退款不自动回补。');}}><p className="note-box">选择原始行作为依据，填写此商品核对后的合计数量、状态及金额。订单金额沿用ERP口径，不能把不同商品重复相加。首次导入且确已发货的，请采用实际发货记录；收到退货后另行登记入库。</p><div className="staged-fields"><label>本商品合计数量<input required aria-label="核对后数量" type="number" min="1" step="1" disabled={busy} value={line.quantity} onChange={e=>{setLine({...line,quantity:Number(e.target.value)});setConfirmed(false);}}/></label><label>核对后状态<select aria-label="核对后状态" disabled={busy} value={line.status} onChange={e=>{setLine({...line,status:e.target.value});setConfirmed(false);}}>{[...new Set([line.status,'待发货','已发货','已完成','已关闭','已取消','退款中','退款成功'])].map(s=><option key={s}>{s}</option>)}</select></label><label>实际发货时间（可留空）<input type="datetime-local" step="1" disabled={busy} value={line.shipped_at?localDateTime(line.shipped_at):''} onChange={e=>{setLine({...line,shipped_at:e.target.value?chinaTime(e.target.value):null});setConfirmed(false);}}/></label>{moneyFields.map(([k,label])=><label key={k}>{label}（元，未知留空）<input aria-label={label} type="number" min="0" step="0.0001" disabled={busy} value={line[k]??''} onChange={e=>{setLine({...line,[k]:e.target.value===''?null:Number(e.target.value)});setConfirmed(false);}}/></label>)}</div>{!['已发货','已完成'].includes(line.status)&&<label className="staged-confirm"><input type="checkbox" checked={actualShipped} disabled={busy} onChange={e=>{setActualShipped(e.target.checked);setConfirmed(false);}}/>虽然已退款／关闭，但本商品实际已发出：按上方数量和发货时间记录出库，收到退货后再登记入库。原来已扣的库存始终保留。</label>}<label>核对说明<textarea required maxLength={1000} disabled={busy} value={note} onChange={e=>setNote(e.target.value)} placeholder="例如：第349行是退款状态更新；已确认实际发货1份，货尚未退回。"/></label><label className="staged-confirm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>我已核对此商品的合计数量、状态及金额，确认采用以上数据；原始冲突行仍保留供查询。</label><button className="button primary" disabled={busy||!confirmed||!note.trim()}>确认核对并处理</button></form>:<p className="note-box">处理时间：{g.resolved_at?time(g.resolved_at):'—'}；核对说明：{g.resolution?JSON.parse(g.resolution).note:'—'}</p>}</>;
}
