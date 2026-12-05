import type {PhysicalStock,Product} from './model';

export type RecipeStockCountReuse={stock_code:string;tracking_at:number;count_at:number};

export function eligibleRecipeStockCount(stock:string,product:string){
 return `${stock}.count_at IS NOT NULL AND (${stock}.count_at>=COALESCE(${product}.tracking_at,0) OR EXISTS(
  SELECT 1 FROM recipe_stock_count_reuse reuse
  WHERE reuse.scope=${product}.scope AND reuse.sales_code=${product}.code AND reuse.stock_code=${stock}.code
   AND reuse.tracking_at=${product}.tracking_at AND reuse.count_at=${stock}.count_at))`;
}

export function isRecipeStockCountConfirmed(product:Product,stock:PhysicalStock|undefined,shippedAt?:number){
 if(stock==null||stock.archived||stock.quantity==null||stock.count_at==null)return false;
 const trackingAt=product.tracking_at??0;
 return stock.count_at>=trackingAt||((shippedAt==null||shippedAt>=trackingAt)&&!!product.recipe_stock_count_reuse?.some(reuse=>reuse.stock_code===stock.code&&reuse.tracking_at===trackingAt&&reuse.count_at===stock.count_at));
}

export async function withRecipeStockCountReuse(d:D1Database,scope:string,products:Product[]):Promise<Product[]>{
 const codes=products.filter(p=>p.stock_mode==='recipe'&&p.tracking_at!=null).map(p=>p.code);
 if(!codes.length)return products;
 const rows=(await d.prepare(`SELECT sales_code,stock_code,tracking_at,count_at FROM recipe_stock_count_reuse
  WHERE scope=? AND sales_code IN (SELECT value FROM json_each(?))`).bind(scope,JSON.stringify(codes)).all<RecipeStockCountReuse&{sales_code:string}>()).results;
 if(!rows.length)return products;
 const byProduct=new Map<string,RecipeStockCountReuse[]>();
 for(const {sales_code,...reuse} of rows){const matches=byProduct.get(sales_code)??[];matches.push(reuse);byProduct.set(sales_code,matches);}
 return products.map(p=>byProduct.has(p.code)?{...p,recipe_stock_count_reuse:byProduct.get(p.code)}:p);
}
