import type {Product,StockRule} from './model';
import {isPrintOnly} from './model';

export const mixedInventoryName=(name:string)=>/任选|自选|混选|随机|混合|混装|混搭|组合|套装/.test(name);

export function mixedInventoryProducts(products:Product[],rules:StockRule[]){
 const components=new Map<string,StockRule[]>();
 for(const rule of rules){
  const same=components.get(rule.sales_code)??[];
  same.push(rule);
  components.set(rule.sales_code,same);
 }
 return products.filter(p=>{
  if(isPrintOnly(p)||p.stock_mode==='direct'||/数字贴|数码贴|号贴/.test(p.name)||/SZT-/i.test(p.code)||p.supply_mode==='现货优先（按条件）')return false;
  const parts=components.get(p.code)??[];
  return mixedInventoryName(p.name)||parts.length>1&&!parts.some(r=>r.stock_code.startsWith('DIGIT-'));
 }).map(product=>({product,parts:components.get(product.code)??[]}));
}
