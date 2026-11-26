const {assert,sql,send,product,imported,line,qty,load,root}=require('./isolated-harness.cjs');
const {mixedInventoryProducts}=load(root+'/lib/mixed-inventory.ts');
const {recipeSnapshot}=load(root+'/lib/inventory-association.ts');
(async()=>{
 const at=Date.now()-60000,code='HDK-200',stocks=['ONE','TWO','THREE','FOUR'];
 await product(code,'圣诞冬日杯套-4款混搭-共200个');
 await product('SINGLE','冬屿雪人-50个');
 await product('DIGIT','15cm数字贴');
 for(const stock of stocks){
  await send({action:'physical_product',new_product:true,product:{code:stock,name:stock,unit:'个',cost:.07}});
  sql.prepare('UPDATE physical_stocks SET quantity=300,count_at=? WHERE code=?').run(at,stock);
 }
 const rules=()=>sql.prepare('SELECT sales_code,stock_code,per_unit FROM stock_rules').all();
 const items=stocks.map(stock_code=>({stock_code,per_unit:50}));
 await send({action:'stock_rule',sales_codes:['SINGLE'],items:[items[0]],at});
 await send({action:'stock_rule',sales_codes:['DIGIT'],items:items.slice(0,2),at});
 assert.deepEqual(mixedInventoryProducts(sql.prepare('SELECT * FROM products').all(),rules()).map(r=>r.product.code),[code]);
 const payload={action:'mixed_stock_recipe',recipes:[{sales_code:code,items}],expected:recipeSnapshot([code],rules())};
 const saved=await send(payload);assert.equal(saved.associationRefresh.rules.length,4);
 assert(stocks.every(s=>qty(s)===300));
 await send(payload,400);
 const start=sql.prepare('SELECT recipe_at FROM products WHERE code=?').get(code).recipe_at;
 sql.prepare('UPDATE products SET recipe_at=? WHERE code=?').run(start-2000,code);
 await imported([{...line('BUNDLE',code,1,'已发货',start-1000),shipped_at:start}]);
 assert(stocks.every(s=>qty(s)===250),'each actual component is deducted once');
 const changed=items.map(i=>({...i}));changed[0].per_unit=40;changed[1].per_unit=60;
 await send({...payload,recipes:[{sales_code:code,items:changed}],expected:recipeSnapshot([code],rules())},400);
 assert(stocks.every(s=>qty(s)===250));
 console.log('PASS separate mix listing, one-save associations, stale and historical guards, per-component deduction and unchanged balances on save');
})().catch(e=>{console.error(e);process.exitCode=1});
