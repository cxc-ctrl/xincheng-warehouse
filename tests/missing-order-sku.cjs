const path=require('node:path');
const {assert,sql,load,send,product,imported,qty,root,line}=require('./isolated-harness.cjs');
const {orderFingerprint}=load(path.join(root,'lib/order-policy.ts'));
const {manualStockCost,stockCostBasis}=load(path.join(root,'lib/manual-stock-cost.ts'));

const countAt=Date.now()-60000;
const salesCode='AKLXH-GY-SDDRBT-SDZL-50';
const stockCode='CUP-STOCK';
const setup=async()=>{
 await product(salesCode,'圣诞冬日杯套-圣诞赠礼-50个');
 await send({action:'physical_product',new_product:true,product:{code:stockCode,name:'圣诞赠礼',unit:'个',quantity:9800,cost:.07,count_at:countAt}});
 await send({action:'stock_rule',sales_codes:[salesCode],items:[{stock_code:stockCode,per_unit:50}],at:countAt});
 sql.prepare('UPDATE products SET recipe_at=?,tracking_at=? WHERE code=?').run(countAt,countAt,salesCode);
};
function blankLine(id,shippedAt,status='已发货'){
 const row={...line(id,'',1,status,shippedAt-1000),title:'圣诞现货杯套',spec:'圣诞冬日杯套-圣诞赠礼-50个',shipped_at:shippedAt,tracking_numbers:['YT0123456789'],carrier:'圆通',refund_amount:2,net_amount:8,seller_remark:'拣货说明'};
 return {...row,key:JSON.stringify([row.shop,row.order_id,'未填编码:'+row.title+':'+row.spec])};
}
const byKey=key=>sql.prepare('SELECT * FROM orders WHERE scope=? AND key=?').get('isolated',key);
const withCode=(row,code)=>({...row,code,key:JSON.stringify([row.shop,row.order_id,code])});
const match=(row,code=salesCode,extra={})=>send({action:'order_match_sku',key:row.key,fingerprint:orderFingerprint(byKey(row.key)??row),sales_code:code,...extra});

(async()=>{
 await setup();
 const blank=blankLine('MISSING-SKU',countAt+2000),coded=withCode(blank,salesCode);
 await imported([blank]);
 assert.equal(qty(stockCode),9800,'a missing SKU never deducts before confirmation');
 await send({action:'manual_stock_cost',key:blank.key,cost:'3.50',basis:stockCostBasis(byKey(blank.key)),cost_at:0});
 const rejected=await send({action:'order_match_sku',key:blank.key,fingerprint:'stale',sales_code:salesCode},400);
 assert.match(rejected.error,/订单已变化/);
 assert.equal(qty(stockCode),9800);

 const requestId='confirm-missing-sku';
 await match(blank,salesCode,{request_id:requestId});
 assert.equal(byKey(blank.key),undefined);
 assert.equal(byKey(coded.key).seller_remark,'拣货说明');
 assert.equal(byKey(coded.key).shipped_at,blank.shipped_at);
 assert.equal(qty(stockCode),9750);
 assert.equal(manualStockCost(byKey(coded.key)),3.50);
 assert.equal(sql.prepare('SELECT order_key FROM stock_cost_events').get().order_key,coded.key);
 assert.equal(sql.prepare('SELECT tracking FROM order_waybills WHERE order_key=?').get(coded.key).tracking,'YT0123456789');
 assert.equal(sql.prepare('SELECT net_amount FROM order_finance WHERE order_key=?').get(coded.key).net_amount,8);
 assert.equal(sql.prepare('SELECT deducted_qty FROM order_stocks WHERE order_key=?').get(coded.key).deducted_qty,50);

 await match(blank,salesCode,{request_id:requestId});
 await match(blank);
 await imported([blank]);
 await imported([coded]);
 assert.equal(sql.prepare('SELECT count(*) n FROM orders WHERE order_id=?').get(blank.order_id).n,1);
 assert.equal(sql.prepare('SELECT count(*) n FROM order_sku_matches').get().n,1);
 assert.equal(sql.prepare('SELECT count(*) n FROM movements WHERE reference=? AND delta=-50').get(coded.key).n,1);
 assert.equal(qty(stockCode),9750);
 assert.equal(manualStockCost(byKey(coded.key)),3.50);

 const historical=blankLine('BEFORE-COUNT',countAt-1000);
 await imported([historical]);
 await match(historical);
 assert.equal(qty(stockCode),9750,'a confirmed count already covers prior shipments');

 const directCode='DIRECT-SKU';
 await product(directCode,'独立库存规格',{stock_mode:'direct',quantity:20,cost:.30,count_at:countAt});
 sql.prepare('UPDATE products SET tracking_at=? WHERE code=?').run(countAt,directCode);
 const direct=blankLine('DIRECT-ORDER',countAt+3000);
 await imported([direct]);
 await match(direct,directCode);
 assert.equal(byKey(withCode(direct,directCode).key).deducted_qty,1);
 assert.equal(sql.prepare('SELECT quantity FROM products WHERE code=?').get(directCode).quantity,19);

 const conflict=blankLine('DUPLICATE-CODE',countAt+4000);
 await imported([conflict,withCode(conflict,salesCode)]);
 const before=qty(stockCode);
 const duplicate=await send({action:'order_match_sku',key:conflict.key,fingerprint:orderFingerprint(byKey(conflict.key)),sales_code:salesCode},400);
 assert.match(duplicate.error,/已有对应商品/);
 assert.equal(qty(stockCode),before);
 assert.equal(byKey(conflict.key).code,'');
 assert.equal(sql.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
 console.log('PASS missing SKU confirmation, normal and historical stock, preserved cost and freight, ERP replay idempotency, duplicate guard');
})().catch(error=>{console.error(error);process.exitCode=1;});
