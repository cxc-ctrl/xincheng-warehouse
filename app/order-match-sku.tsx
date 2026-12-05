'use client';

import {useMemo,useState} from 'react';
import type {DigitVariant} from '../lib/digit-colors';
import {isPrintOnly,number,stockReadiness,time,type OrderLine,type PhysicalStock,type Product,type StockRule} from '../lib/model';
import {orderFingerprint} from '../lib/order-policy';

export default function OrderMatchSku({order,products,rules,stocks,variants,busy,onAction,mismatch}:{
 order:OrderLine;
 products:Product[];
 rules:StockRule[];
 stocks:PhysicalStock[];
 variants:DigitVariant[];
 busy:boolean;
 onAction:(body:Record<string,unknown>,message:string)=>Promise<boolean>;
 mismatch?:{suggested_code:string;suggested_name:string;created_at:number;payload:string};
}){
 const [query,setQuery]=useState(mismatch?.suggested_code??''),[salesCode,setSalesCode]=useState(mismatch?.suggested_code??'');
 const candidates=useMemo(()=>{
  const stocksByCode=new Map(stocks.map(stock=>[stock.code,stock]));
  const digitBases=new Set(variants.map(variant=>variant.base_code));
  const rulesByCode=new Map<string,StockRule[]>();
  for(const rule of rules){
   const existing=rulesByCode.get(rule.sales_code);
   if(existing)existing.push(rule);
   else rulesByCode.set(rule.sales_code,[rule]);
  }
  return products.filter(product=>{
   const skuRules=rulesByCode.get(product.code)??[];
   return !!product.code.trim()&&product.code!==order.code&&!isPrintOnly(product)&&product.supply_mode!=='现货优先（按条件）'&&
    !skuRules.some(rule=>digitBases.has(rule.stock_code))&&stockReadiness(product,skuRules,stocksByCode).ready;
  });
 },[products,rules,stocks,variants,order.code]);
 const normalize=(value:string)=>value.normalize('NFKC').toLowerCase();
 const keywords=normalize(query).trim().split(/\s+/).filter(Boolean);
 const matches=candidates.filter(product=>{
  const searchText=normalize([product.code,product.name,product.product_name,product.spec].filter(Boolean).join(' '));
  return keywords.every(keyword=>searchText.includes(keyword));
 });
 const options=matches.slice(0,80);
 const selected=options.find(product=>product.code===salesCode);

 return <form className="print-form" onSubmit={e=>{
  e.preventDefault();
  if(busy||!selected)return;
  void onAction({action:'order_match_sku',key:order.key,fingerprint:orderFingerprint(order),sales_code:selected.code,...(mismatch?{conflict_at:mismatch.created_at,conflict_payload:mismatch.payload}:{})},'已关联销售 SKU，系统已按库存规则处理这条订单。');
 }}>
  <h3>{mismatch?'确认销售 SKU':'补填销售 SKU'}</h3>
  <p className="note-box">{mismatch?`ERP 规格：${order.spec}。产品中心匹配 ${mismatch.suggested_name}（${mismatch.suggested_code}）。请核对款式与每份数量。`:'这条 ERP 明细的商家编码为空。请选择实际发货的销售 SKU，系统会按订单状态、发货时间和库存起算规则处理库存。'}</p>
  <p>购买 {number(order.quantity)} 份 · {order.status} · {order.shipped_at!=null?'发货 '+time(order.shipped_at):'ERP 未提供发货时间'}</p>
  <label>搜索现货商品<input type="search" value={query} onChange={e=>{setQuery(e.target.value);setSalesCode('');}} placeholder="输入商品名称、SKU 或规格" disabled={busy}/></label>
  <label>实际发货的销售 SKU<select value={salesCode} onChange={e=>setSalesCode(e.target.value)} required disabled={busy||options.length===0}>
   <option value="">请选择实际发出的规格</option>
   {options.map(product=><option key={product.code} value={product.code}>{[product.name,product.code,product.spec,product.pack].filter(Boolean).join(' · ')}</option>)}
  </select></label>
  {options.length===0&&<p className="muted">没有匹配的已启用库存 SKU。可换个关键词，或先核对该商品的库存关联和盘点状态。</p>}
  {matches.length>options.length&&<p className="muted">找到 {number(matches.length)} 项，当前显示前 {options.length} 项。请用名称、编码或规格缩小范围。</p>}
  <button type="submit" className="button primary" disabled={busy||!selected}>确认关联销售 SKU</button>
 </form>;
}
