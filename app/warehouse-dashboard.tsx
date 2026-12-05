'use client';
import {Boxes,ClipboardCheck,PackageCheck,AlertCircle,ArrowRight,ChevronRight,PackagePlus,Check} from 'lucide-react';
import {number,time} from '../lib/model';
import type {DashboardSummary} from '../lib/warehouse-views';
export default function WarehouseDashboard({data:d,navigate,onStagedConflicts}:{data:DashboardSummary;navigate:(view:'products'|'import'|'analysis'|'history'|'stockAlerts',filter?:string)=>void;onStagedConflicts:()=>void}){
 const attention=d.orderAttention??d.reviews;
 const todos=[
  {label:'未匹配商品',n:d.unmatched??0,detail:'ERP商品编码未找到对应商品 · 按订单明细计数',tone:0,open:()=>navigate('import','未匹配商品')},
  {label:'销售SKU待关联',n:d.link,detail:'设置每份包装实际消耗多少实物',tone:1,open:()=>navigate('products','待关联')},
  {label:'待盘点实物',n:d.uncounted,detail:'按款式与实物单位确认真实数量',tone:2,open:()=>navigate('products','未确认库存')},
  {label:'订单需人工核对',n:d.reviews,detail:d.costReviews>0?'含 '+number(d.costReviews)+' 条成本待核对':'确认订单信息、发货、退货及成本',tone:3,open:()=>navigate('import','需人工核对')},
  ...(d.stagedConflicts>0?[{label:'导入冲突暂存',n:d.stagedConflicts,detail:'核对同一订单、同一编码的冲突明细 · 按组计数',tone:3,open:onStagedConflicts}]:[]),
  {label:'库存预警',n:d.alerts,detail:`优先补货 ${d.stockAlerts.urgent} 项 · 低库存关注 ${d.stockAlerts.attention} 项 · 查看已盘点货品与预警线`,tone:4,open:()=>navigate('stockAlerts','')},
 ];
 return <>
  <div className="stats-grid"><div className="stat-card"><span>库存销售 SKU <Boxes size={18}/></span><strong>{number(d.skuCount)}</strong><small>{d.categories} 个商品系列 · 规格分开管理</small></div><div className="stat-card"><span>已启用库存扣减 <ClipboardCheck size={18}/></span><strong>{number(d.counted)}<em>/ {number(d.skuCount)}</em></strong><small>待关联 {number(d.link)} 个 · 待盘点 {number(d.count)} 个</small></div><div className="stat-card"><span>近 30 天有效销量 <PackageCheck size={18}/></span><strong>{d.orderCount?number(d.qty):'—'}<em>{d.orderCount?'份':''}</em></strong><small>仅统计已发货、已完成订单</small></div><div className="stat-card"><span>需要关注 <AlertCircle size={18}/></span><strong className="accent">{number(d.alerts+attention)}</strong><small>{d.alerts} 项库存提醒 · {attention} 项订单待处理（去重）</small></div></div>
  {d.uncounted>0&&<section className="start-card"><div className="start-illustration"><ClipboardCheck size={45}/><span><Check size={14}/></span></div><div><h2>先确认仓库实物，销售规格由关联换算。</h2><p>独立成品单独盘点；共用实物只盘点一次。各销售 SKU 保留原 ERP 编码，销量分别统计。</p></div><button className="button primary" onClick={()=>navigate('products','未确认库存')}>查看待盘点实物<ArrowRight size={17}/></button></section>}
  <div className="two-column"><section className="panel"><div className="section-heading"><h2>仓库待办<span className="muted">优先处理这些事项</span></h2></div>{todos.map(x=><button key={x.label} className="todo-row" onClick={x.open}><div className={'todo-icon tone'+x.tone}>{x.tone<2?<ClipboardCheck size={20}/>:<PackagePlus size={20}/>}</div><div><strong>{x.label}</strong><small>{x.detail}</small></div><b>{number(x.n)}</b><ChevronRight size={18}/></button>)}</section>
  <section className="panel"><div className="section-heading"><h2>近期热销 SKU<span className="muted">近 30 天 · 不含数字贴</span></h2><button className="text-btn" onClick={()=>navigate('analysis')}>查看分析<ArrowRight size={14}/></button></div>{d.top.length?<div className="rank-list">{d.top.map((s,i)=><div className="rank" key={s.code}><span>{String(i+1).padStart(2,'0')}</span><div><strong>{s.name}</strong><div className="rank-track"><i style={{width:Math.max(4,s.qty/d.top[0].qty*100)+'%'}}/></div></div><b>{number(s.qty)}<small>份</small></b></div>)}</div>:<div className="empty"><h3>暂无其他商品的热销记录</h3><p>展示近30天已发货、已完成的其他商品，数字贴不参与此榜单。</p></div>}</section></div>
  <section className="panel"><div className="section-heading"><h2>最近的库存变化</h2><button className="text-btn" onClick={()=>navigate('history')}>全部流水<ArrowRight size={14}/></button></div>{d.movements.length?<div className="table-scroll"><table><thead><tr><th>商品 / 编码</th><th>动作</th><th className="numeric">库存变化</th><th>说明</th><th>记录时间</th></tr></thead><tbody>{d.movements.map(m=><tr key={m.id}><td><strong>{m.name}</strong><code>{m.code}</code></td><td><span className="badge neutral">{m.type}</span></td><td className={'numeric '+(m.delta<0?'negative':'positive')}>{m.type==='撤销盘点'?'恢复待盘点':`${m.delta>0?'+':''}${number(m.delta)} ${m.unit}`}</td><td className="note-cell">{m.note}</td><td>{time(m.at)}</td></tr>)}</tbody></table></div>:<div className="empty"><h3>还没有库存流水</h3><p>完成首次盘点或入库后，这里会记录每一次变化。</p></div>}</section>
 </>;
}
