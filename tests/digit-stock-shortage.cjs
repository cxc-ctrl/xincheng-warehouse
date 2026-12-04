const {assert,sql,send,product,line,imported,qty}=require('./isolated-harness.cjs');

(async()=>{
 const countedAt=Date.now()-60000;
 const order=(id,remark,status='已发货')=>({
  ...line(id,'SALE',3,status,countedAt+1000),
  spec:'直径3厘米1～10各1个',buyer_remark:remark,remarks_available:1,
  shipped_at:status==='未发货'?null:countedAt+2000,
 });
 const choice=o=>sql.prepare('SELECT * FROM digit_fulfillments WHERE order_key=?').get(o.key);
 const deductions=o=>sql.prepare('SELECT deducted_qty FROM order_stocks WHERE order_key=?').all(o.key).map(r=>r.deducted_qty);
 await product('SALE','3cm数字贴（1～10）');
 for(const code of ['RED','BLUE','GREEN']){
  await send({action:'physical_product',new_product:true,product:{code,name:code,unit:'张',cost:0.2}});
 }
 for(const [code,quantity] of [['RED',4],['BLUE',4]]){
  sql.prepare('UPDATE physical_stocks SET quantity=?,count_at=? WHERE code=?').run(quantity,countedAt,code);
 }
 await send({action:'stock_rule',sales_codes:['SALE'],items:[{stock_code:'RED',per_unit:1}],at:countedAt});
 for(const [stock,color] of [['RED','红底白字'],['BLUE','蓝底白字'],['GREEN','绿底白字']]){
  sql.prepare("INSERT INTO digit_stock_variants VALUES('isolated','RED',?,?,3,1,10,50)").run(color,stock);
 }
 sql.prepare("INSERT INTO warehouse_digit_conditions VALUES('isolated','蓝底白字',3,1,50,'人工核对','建议整单打印','',1,?)").run(countedAt);

 const redFirst=order('RED-FIRST','红底白字');
 const redSecond=order('RED-SECOND','红底白字','已完成');
 const blueFirst=order('BLUE-FIRST','蓝底白字');
 const blueSecond=order('BLUE-SECOND','蓝底白字');
 await imported([redFirst,redSecond,blueFirst,blueSecond]);
 assert.deepEqual([choice(redFirst).status,choice(redSecond).status],['auto','auto']);
 assert.deepEqual([deductions(redFirst),deductions(redSecond),qty('RED')],[[3],[3],-2]);
 assert.equal(choice(blueFirst).status,'auto');
 assert.match(choice(blueSecond).reason,/^建议整单打印：库存不足/);
 assert.deepEqual([deductions(blueSecond),qty('BLUE')],[[],1]);
 sql.prepare("UPDATE warehouse_digit_conditions SET shortage='人工核对' WHERE color='蓝底白字'").run();
 await imported([blueSecond]);
 assert.equal(choice(blueSecond).status,'auto');
 assert.deepEqual([deductions(blueSecond),qty('BLUE')],[[3],-2],'a previously withheld shipped line retries once under the new policy');

 const uncounted=order('UNCOUNTED','绿底白字');
 const unknown=order('UNKNOWN','颜色待确认');
 const unshipped=order('UNSHIPPED','红底白字','未发货');
 await imported([uncounted,unknown,unshipped]);
 assert.match(choice(uncounted).reason,/尚未盘点/);
 assert.match(choice(unknown).reason,/尚未确定/);
 assert.deepEqual([deductions(uncounted),deductions(unknown),deductions(unshipped),qty('RED')],[[],[],[],-2]);

 const historical=order('EXISTING-PENDING','红底白字');
 await imported([{...historical,status:'未发货',shipped_at:null}]);
 await imported([historical]);
 assert.equal(choice(historical).status,'auto');
 assert.deepEqual([deductions(historical),qty('RED')],[[3],-5]);
 await imported([redFirst,redSecond,historical]);
 assert.equal(qty('RED'),-5,'a later import of the same lines does not deduct again');

 await send({action:'inventory_entry',items:[{kind:'physical',code:'RED',quantity:8}],note:'补货',operator:'仓管',at:countedAt+5000});
 assert.equal(qty('RED'),3,'the actual arrival offsets the negative stock once');
 console.log('PASS fulfilled digit shortages, concurrent batch balance, print policy, uncounted stock, deduplication and replenishment');
})().catch(error=>{console.error(error);process.exitCode=1});
