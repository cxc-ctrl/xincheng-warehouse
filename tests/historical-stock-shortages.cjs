const {assert,db,sql,load,root,send,product,imported,line,qty}=require('./isolated-harness.cjs');
const path=require('node:path');
const {readHistoricalShortages,reconcileHistoricalShortage}=load(path.join(root,'lib/historical-stock-shortages.ts'));
const scope='isolated';

(async()=>{
 const at=Date.now()-20000;
 await product('DIGIT-SKU','红底白字1cm数字贴（1～10）');
 await send({action:'physical_product',new_product:true,product:{code:'BOARD',name:'红底白字1cm数字贴（1～150）',unit:'张',cost:.5}});
 await send({action:'stock_rule',sales_codes:['DIGIT-SKU'],items:[{stock_code:'BOARD',per_unit:1}],effective_at:at});
 await send({action:'digit_color_setup'});
 const fixture=(id,shipment=6000)=>({...line(id,'DIGIT-SKU',2,'已发货',at),spec:'1～10',remarks_available:1,shipped_at:at+shipment});
 const safe=fixture('safe'),countedLater=fixture('counted-later',1000),previousMovement=fixture('had-movement'),
  conflict=fixture('conflict'),printAdvice=fixture('print-advice'),changed=fixture('changed');
 const orders=[safe,countedLater,previousMovement,conflict,printAdvice,changed];
 await imported(orders);
 sql.prepare("update physical_stocks set quantity=0,count_at=? where code='BOARD'").run(at+4000);
 sql.prepare("update digit_fulfillments set reason='对应颜色库存不足：红底白字1cm数字贴需2张，现存0张'").run();
 sql.prepare("update digit_fulfillments set reason='建议整单打印：库存不足，须人工确认' where order_key=?").run(printAdvice.key);
 sql.prepare("insert into order_conflicts(scope,order_key,payload,reason,fingerprint,created_at) values(?,?,?,?,?,?)").run(scope,conflict.key,'{}','冲突','',at+7000);
 sql.prepare("insert into movements(scope,id,code,kind,type,delta,note,at,reference,unit) values(?,?,?,'physical','纸张订单扣减',-2,'旧扣减',?,?,'张')").run(scope,'old-movement','BOARD',at+7000,previousMovement.key);

 const candidates=await readHistoricalShortages(db,scope);
 assert.deepEqual(candidates.map(o=>o.order_id).sort(),['changed','counted-later','safe']);
 const pick=order=>candidates.find(o=>o.key===order.key);
 sql.prepare("update digit_fulfillments set reason='规格 / 数量需核对' where order_key=?").run(changed.key);
 assert.equal(await reconcileHistoricalShortage(db,scope,pick(changed)),'skipped','a stale choice must not be overwritten');
 const beforeCountedOrder=sql.prepare('select * from orders where key=?').get(countedLater.key);
 assert.equal(await reconcileHistoricalShortage(db,scope,pick(countedLater)),'counted','a later count must not be deducted again');
 assert.deepEqual(sql.prepare('select * from orders where key=?').get(countedLater.key),beforeCountedOrder);
 assert.match(sql.prepare('select reason from digit_fulfillments where order_key=?').get(countedLater.key).reason,/发货已计入后续盘点/);
 assert.equal(qty('BOARD'),0);
 assert.equal(sql.prepare('select count(*) n from order_stocks').get().n,0);

 assert.equal(await reconcileHistoricalShortage(db,scope,pick(safe)),'deducted');
 assert.equal(qty('BOARD'),-2);
 assert.equal(sql.prepare('select deducted_qty from order_stocks where order_key=?').get(safe.key).deducted_qty,2);
 assert.equal(sql.prepare('select unit_cost_snapshot from orders where key=?').get(safe.key).unit_cost_snapshot,.5);
 assert.equal(sql.prepare('select count(*) n from movements where reference=? and delta<0').get(safe.key).n,1);
 assert.equal(await reconcileHistoricalShortage(db,scope,pick(safe)),'skipped');
 await imported([safe,countedLater]);
 assert.equal(qty('BOARD'),-2,'ERP re-import must not double backfilled stock deductions');
 assert.deepEqual((await readHistoricalShortages(db,scope)).map(o=>o.order_id),[]);
 console.log('PASS historical pure shortages: cutoff, conflicts, stock movement, print advice, stale choices, and idempotence');
})().catch(error=>{console.error(error);process.exitCode=1});
