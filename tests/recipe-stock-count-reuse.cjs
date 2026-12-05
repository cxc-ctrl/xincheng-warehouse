const {assert,sql,send,product,line,imported,qty}=require('./isolated-harness.cjs');

(async()=>{
 const countAt=Date.now()-60000;
 const trackingAt=countAt+5000;
 const newerCountAt=countAt+6000;
 for(const code of ['SALE','OTHER'])await product(code,'10cm数字贴（1～12）');
 for(const code of ['RED-1','RED-2','BLUE-1','BLUE-2']){
  await send({action:'physical_product',new_product:true,product:{code,name:code,unit:'张',cost:0.2}});
  sql.prepare('UPDATE physical_stocks SET quantity=4,count_at=? WHERE code=?').run(code==='RED-2'?newerCountAt:countAt,code);
 }
 await send({action:'stock_rule',sales_codes:['SALE','OTHER'],items:[{stock_code:'RED-1',per_unit:1},{stock_code:'RED-2',per_unit:1}],at:countAt});
 sql.prepare('UPDATE products SET tracking_at=? WHERE code IN (?,?)').run(trackingAt,'SALE','OTHER');
 const variant=sql.prepare('INSERT INTO digit_stock_variants VALUES(?,?,?,?,?,?,?,?)');
 for(const [base,color,stock,start,end] of [
  ['RED-1','红底白字','RED-1',1,6],['RED-2','红底白字','RED-2',7,12],
  ['RED-1','蓝底白字','BLUE-1',1,6],['RED-2','蓝底白字','BLUE-2',7,12],
 ])variant.run('isolated',base,color,stock,10,start,end,12);
 const order=(id,code='SALE',remark='红底白字',at=newerCountAt+1000)=>({
  ...line(id,code,1,'已发货',at),spec:'直径10厘米1～12各1个',buyer_remark:remark,remarks_available:1,shipped_at:at,
 });
 const stockRows=o=>sql.prepare('SELECT stock_code FROM order_stocks WHERE order_key=? AND deducted_qty>0 ORDER BY stock_code').all(o.key).map(r=>r.stock_code);
 const choice=o=>sql.prepare('SELECT status,reason FROM digit_fulfillments WHERE order_key=?').get(o.key);

 const blocked=order('BEFORE-APPROVAL');
 await imported([blocked]);
 assert.match(choice(blocked).reason,/尚未盘点/);
 assert.deepEqual(stockRows(blocked),[]);

 sql.prepare('INSERT INTO recipe_stock_count_reuse VALUES(?,?,?,?,?,?)').run('isolated','SALE','RED-1',trackingAt,countAt,Date.now());
 const older=order('BEFORE-TRACKING','SALE','红底白字',trackingAt-500);
 const otherSku=order('OTHER-SKU','OTHER');
 const anotherColor=order('OTHER-COLOR','SALE','蓝底白字');
 const fresh=order('AFTER-TRACKING');
 await imported([blocked,older,otherSku,anotherColor,fresh]);
 assert.deepEqual(stockRows(blocked),['RED-1','RED-2']);
 assert.deepEqual(stockRows(fresh),['RED-1','RED-2']);
 assert.deepEqual(stockRows(older),[],'old count reuse may not deduct orders before tracking started');
 for(const o of [otherSku,anotherColor]){
  assert.match(choice(o).reason,/尚未盘点/);
  assert.deepEqual(stockRows(o),[]);
 }
 await imported([blocked,fresh]);
 assert.deepEqual([qty('RED-1'),qty('RED-2')],[2,2],'existing deductions are idempotent');

 sql.prepare('UPDATE products SET tracking_at=? WHERE code=?').run(trackingAt+1,'SALE');
 const reenabled=order('NEW-TRACKING');
 await imported([reenabled]);
 assert.match(choice(reenabled).reason,/尚未盘点/);
 assert.deepEqual(stockRows(reenabled),[],'an approval expires when tracking restarts');
 console.log('PASS shared stock count approval is limited to the exact SKU, board, dates, and original shipment cutoff');
})().catch(error=>{console.error(error);process.exitCode=1});
