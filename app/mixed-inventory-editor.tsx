"use client";
import {useMemo,useState} from "react";
import {number,packQuantity,stockUnit,type Product,type PhysicalStock,type StockRule} from "../lib/model";
import {recipeSnapshot} from "../lib/inventory-association";

type Props={product:Product;stocks:PhysicalStock[];rules:StockRule[];busy:boolean;onAction:(body:Record<string,unknown>,message:string)=>Promise<boolean>;onSaved:()=>void};
type Item={stock_code:string;quantity:string};

export default function MixedInventoryEditor({product,stocks,rules,busy,onAction,onSaved}:Props){
 const [draft,setDraft]=useState<Item[]>(()=>rules.filter(rule=>rule.sales_code===product.code).map(rule=>({stock_code:rule.stock_code,quantity:String(rule.per_unit)})));
 const [basis]=useState(()=>recipeSnapshot([product.code],rules));
 const [stockSearch,setStockSearch]=useState(""),[newStock,setNewStock]=useState("");
 const byCode=useMemo(()=>new Map(stocks.map(stock=>[stock.code,stock])),[stocks]);
 const allowed=stocks.filter(s=>!s.archived&&!draft.some(i=>i.stock_code===s.code)&&[s.name,s.code,s.spec].join(' ').toLowerCase().includes(stockSearch.trim().toLowerCase()));
 const pack=packQuantity(product);
 const draftStocks=draft.map(i=>byCode.get(i.stock_code));
 const unit=product.name.match(/(?:共|合计)\s*\d+\s*([个贴张枚件])/u)?.[1];
 const comparable=!!unit&&draftStocks.every(s=>stockUnit(s)===unit);
 const total=draft.reduce((n,i)=>n+Number(i.quantity),0);
 const valid=draft.length>=2&&draft.every(i=>Number.isSafeInteger(Number(i.quantity))&&Number(i.quantity)>0)&&draftStocks.every(s=>s&&!s.archived)&&(!comparable||pack==null||total===pack);
 return <form className="modal-form" onSubmit={async e=>{
   e.preventDefault();
   if(!valid||busy)return;
   const ok=await onAction({action:'mixed_stock_recipe',recipes:[{sales_code:product.code,items:draft.map(i=>({stock_code:i.stock_code,per_unit:Number(i.quantity)}))}],expected:basis},'混搭库存关联已保存。');
   if(ok)onSaved();
  }}>
   <h3>{product.name}</h3>
   <div className="table-scroll"><table><thead><tr><th>关联实物</th><th>当前库存</th><th>每包扣减</th><th>操作</th></tr></thead><tbody>{draft.map((i,n)=>{
    const s=byCode.get(i.stock_code);
    return <tr key={i.stock_code}><td>{s?.name??i.stock_code}<small>{i.stock_code}</small></td><td>{s?.archived?'已移除':s?.quantity==null?'待盘点':number(s.quantity)+' '+stockUnit(s)}</td><td><input aria-label={(s?.name??i.stock_code)+'每包扣减'} type="number" min="1" max="100000" step="1" required value={i.quantity} onChange={e=>setDraft(draft.map((x,j)=>j===n?{...x,quantity:e.target.value}:x))}/> {stockUnit(s)}</td><td><button type="button" className="text-btn" onClick={()=>setDraft(draft.filter((_,j)=>j!==n))}>移除关联</button></td></tr>;
   })}</tbody></table></div>
   <label>搜索实物<input value={stockSearch} onChange={e=>{setStockSearch(e.target.value);setNewStock('')}} placeholder="搜索实物名称或编码"/></label>
   <label>选择实物<select value={newStock} onChange={e=>setNewStock(e.target.value)}><option value="">请选择现有实物</option>{allowed.slice(0,80).map(s=><option key={s.code} value={s.code}>{s.name} · {s.code}</option>)}</select></label>
   <button type="button" className="button secondary" disabled={!newStock||busy} onClick={()=>{setDraft([...draft,{stock_code:newStock,quantity:''}]);setNewStock('');}}>添加实物</button>
   {comparable&&pack!=null&&<p>每包扣减合计 {number(total)} / {number(pack)} {unit}</p>}
   <button className="button primary" disabled={!valid||busy}>保存混搭关联</button>
  </form>;
}
