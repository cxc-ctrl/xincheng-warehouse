'use client';
import {useEffect,useMemo,useRef,useState} from 'react';
import {mixedInventoryProducts} from '../lib/mixed-inventory';
import {number,packQuantity,stockUnit,type Product,type PhysicalStock,type StockRule} from '../lib/model';
import {recipeSnapshot} from '../lib/inventory-association';

type Props={products:Product[];stocks:PhysicalStock[];rules:StockRule[];busy:boolean;onAction:(body:Record<string,unknown>,message:string)=>Promise<boolean>};
type Item={stock_code:string;quantity:string};
export default function MixedInventory({products,stocks,rules,busy,onAction}:Props){
 const [search,setSearch]=useState(''),[page,setPage]=useState(1),[open,setOpen]=useState('');
 const [draft,setDraft]=useState<Item[]>([]),[stockSearch,setStockSearch]=useState(''),[newStock,setNewStock]=useState(''),[basis,setBasis]=useState<ReturnType<typeof recipeSnapshot>>([]);
 const editor=useRef<HTMLFormElement>(null);
 useEffect(()=>{if(open)editor.current?.scrollIntoView({block:'nearest'});},[open]);
 const result=useMemo(()=>mixedInventoryProducts(products,rules),[products,rules]);
 const byCode=useMemo(()=>new Map(stocks.map(s=>[s.code,s])),[stocks]);
 const term=search.trim().toLowerCase();
 const visible=result.filter(({product,parts})=>[product.name,product.code,...parts.map(p=>byCode.get(p.stock_code)?.name??p.stock_code)].join(' ').toLowerCase().includes(term));
 const pages=Math.max(1,Math.ceil(visible.length/20)),current=Math.min(page,pages);
 const allowed=stocks.filter(s=>!s.archived&&!draft.some(i=>i.stock_code===s.code)&&[s.name,s.code,s.spec].join(' ').toLowerCase().includes(stockSearch.trim().toLowerCase()));
 const editing=result.find(r=>r.product.code===open),pack=editing?packQuantity(editing.product):null;
 const draftStocks=draft.map(i=>byCode.get(i.stock_code));
 const unit=editing?.product.name.match(/(?:共|合计)\s*\d+\s*([个贴张枚件])/u)?.[1];
 const comparable=!!unit&&draftStocks.every(s=>stockUnit(s)===unit);
 const total=draft.reduce((n,i)=>n+Number(i.quantity),0);
 const valid=draft.length>=2&&draft.every(i=>Number.isSafeInteger(Number(i.quantity))&&Number(i.quantity)>0)&&draftStocks.every(s=>s&&!s.archived)&&(!comparable||pack==null||total===pack);
 function edit(product:Product,parts:StockRule[]){
  setOpen(product.code);setStockSearch('');setNewStock('');
  setDraft(parts.map(r=>({stock_code:r.stock_code,quantity:String(r.per_unit)})));
  setBasis(recipeSnapshot([product.code],rules));
 }
 return <section className="panel">
  <div className="section-heading"><div><h2>混搭 SKU 库存关联</h2><p className="muted">每个混搭 SKU 在这里单独列出。展开后填写每卖一包，各款实物扣多少。</p></div></div>
  <div className="table-toolbar"><label className="search-field"><input aria-label="搜索混搭 SKU" placeholder="搜索混搭名称、SKU 或关联货品" value={search} onChange={e=>{setSearch(e.target.value);setPage(1)}}/></label></div>
  <div className="table-scroll"><table><thead><tr><th>混搭销售 SKU</th><th>关联实物 / 每包扣减</th><th>操作</th></tr></thead><tbody>
   {visible.slice((current-1)*20,current*20).map(({product,parts})=><tr key={product.code}>
    <td>{product.name}<small>{product.code}</small></td>
    <td>{parts.length?parts.map(r=>{const s=byCode.get(r.stock_code);return <small key={r.stock_code}>{s?.name??r.stock_code} × {number(r.per_unit)} {stockUnit(s)}{s?.archived?'（已移除）':''}</small>}):<small>待填写组成</small>}</td>
    <td><button type="button" className="text-btn" aria-expanded={open===product.code} disabled={busy} onClick={()=>open===product.code?setOpen(''):edit(product,parts)}>{open===product.code?'收起':'编辑关联'}</button></td>
   </tr>)}
  </tbody></table></div>
  {!visible.length&&<p className="note-box">没有找到符合条件的混搭 SKU。</p>}
  {pages>1&&<div className="table-footer"><button type="button" className="text-btn" disabled={current<=1} onClick={()=>setPage(current-1)}>上一页</button><span>{current} / {pages}</span><button type="button" className="text-btn" disabled={current>=pages} onClick={()=>setPage(current+1)}>下一页</button></div>}
  {editing&&<form ref={editor} className="modal-form" style={{padding:24}} onSubmit={async e=>{
   e.preventDefault();
   if(!valid||busy)return;
   const ok=await onAction({action:'mixed_stock_recipe',recipes:[{sales_code:open,items:draft.map(i=>({stock_code:i.stock_code,per_unit:Number(i.quantity)}))}],expected:basis},'混搭库存关联已保存。');
   if(ok)setOpen('');
  }}>
   <h3>{editing.product.name}</h3>
   <div className="table-scroll"><table><thead><tr><th>关联实物</th><th>当前库存</th><th>每包扣减</th><th>操作</th></tr></thead><tbody>{draft.map((i,n)=>{
    const s=byCode.get(i.stock_code);
    return <tr key={i.stock_code}><td>{s?.name??i.stock_code}<small>{i.stock_code}</small></td><td>{s?.archived?'已移除':s?.quantity==null?'待盘点':number(s.quantity)+' '+stockUnit(s)}</td><td><input aria-label={(s?.name??i.stock_code)+'每包扣减'} type="number" min="1" max="100000" step="1" required value={i.quantity} onChange={e=>setDraft(draft.map((x,j)=>j===n?{...x,quantity:e.target.value}:x))}/> {stockUnit(s)}</td><td><button type="button" className="text-btn" onClick={()=>setDraft(draft.filter((_,j)=>j!==n))}>移除关联</button></td></tr>;
   })}</tbody></table></div>
   <label>搜索实物<input value={stockSearch} onChange={e=>{setStockSearch(e.target.value);setNewStock('')}} placeholder="搜索实物名称或编码"/></label>
   <label>选择实物<select value={newStock} onChange={e=>setNewStock(e.target.value)}><option value="">请选择现有实物</option>{allowed.slice(0,80).map(s=><option key={s.code} value={s.code}>{s.name} · {s.code}</option>)}</select></label>
   <button type="button" className="button secondary" disabled={!newStock||busy} onClick={()=>{setDraft([...draft,{stock_code:newStock,quantity:''}]);setNewStock('');}}>添加实物</button>
   {comparable&&pack!=null&&<p>每包扣减合计 {number(total)} / {number(pack)} {unit}</p>}
   <button className="button primary" disabled={!valid||busy}>保存混搭关联</button>
  </form>}
 </section>;
}
