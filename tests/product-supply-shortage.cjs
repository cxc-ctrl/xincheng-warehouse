const {assert,sql,send,data,product,imported,line,qty,model}=require('./isolated-harness.cjs');

(async()=>{
 const countAt=Date.now()-60_000,shipmentAt=Date.now()-10_000;
 const choice=o=>sql.prepare('SELECT status,reason FROM digit_fulfillments WHERE order_key=?').get(o.key);
 const debit=o=>sql.prepare('SELECT stock_code,deducted_qty FROM order_stocks WHERE order_key=? ORDER BY stock_code').all(o.key).map(r=>[r.stock_code,r.deducted_qty]);
 async function supply(code,parts,config={}){
  await product(code,config.variant?.name??code);
  for(const [stock,quantity] of parts){
   await send({action:'physical_product',new_product:true,product:{code:stock,name:stock,unit:'张',cost:1}});
   if(quantity!==null)sql.prepare('UPDATE physical_stocks SET quantity=?,count_at=? WHERE code=?').run(quantity,countAt,stock);
  }
  await send({action:'stock_rule',sales_codes:[code],items:parts.map(([stock_code])=>({stock_code,per_unit:1})),at:countAt});
  const payload={stocks:[],links:[],digit_conditions:[],...config,variant:{name:code,supply_mode:'现货',inventory_mode:'共用库存',...config.variant}};
  sql.prepare('INSERT INTO product_supply_profiles VALUES(?,?,?,?,?,?)').run('isolated',code,'synthetic',1,JSON.stringify(payload),countAt);
 }
 const shipped=(id,code,quantity=2,status='已发货')=>({...line(id,code,quantity,status,shipmentAt-1000),shipped_at:shipmentAt});

 await supply('GIFT', [['BOX',1],['CARD',3]]);
 const first=shipped('first','GIFT'),second=shipped('second','GIFT',2,'已完成');
 await imported([first,second]);
 assert.equal(qty('BOX'),-3);
 assert.equal(qty('CARD'),-1);
 for(const o of [first,second]){
  assert.equal(choice(o).status,'auto');
  assert.deepEqual(debit(o),[['BOX',2],['CARD',2]]);
 }
 await imported([first,second]);
 assert.equal(qty('BOX'),-3,'re-import applies each physical shipment once');
 await send({action:'inventory_entry',items:[{kind:'physical',code:'BOX',quantity:5}],note:'补货',operator:'测试仓管',at:Date.now()-1000});
 assert.equal(qty('BOX'),2,'receipt adds the full arrival to the negative balance');

 await supply('UNCOUNTED', [['KNOWN-ZERO',0],['UNCOUNTED-PART',null]]);
 const unknown=shipped('unknown','UNCOUNTED');
 await imported([unknown]);
 assert.match(choice(unknown).reason,/待盘点/);
 assert.deepEqual(debit(unknown),[],'unconfirmed component keeps the whole shipment pending');
 assert.equal(qty('KNOWN-ZERO'),0);

 await supply('SUGGEST', [['PRINT-BOARD',0]],{
  variant:{name:'红底白字3cm数字贴1-10',supply_mode:'现货优先（按条件）',size:'3cm',digit_condition_code:'CONDITION'},
  stocks:[{code:'PRINT-BOARD',kind:'数字贴版面',color:'红底白字',digit_size:3,start:1,end:10,each:1}],
  links:[{sku:'SUGGEST',stock_code:'PRINT-BOARD',mode:'按版面'}],
  digit_conditions:[{code:'CONDITION',color:'红底白字',size:3,start:1,end:10,shortage:'建议整单打印'}]
 });
 const suggested={...shipped('suggested','SUGGEST'),spec:'直径3厘米1-10各1个',remarks_available:true};
 await imported([suggested]);
 assert.match(choice(suggested).reason,/^建议整单打印：已盘点库存不足/);
 assert.deepEqual(debit(suggested),[]);
 assert.equal(qty('PRINT-BOARD'),0);

 const waiting={...line('waiting','GIFT',10,'待发货',shipmentAt-1000),shipped_at:null};
 await imported([waiting]);
 assert.deepEqual(debit(waiting),[]);
 assert.equal(qty('BOX'),2,'orders awaiting shipment do not post negative stock');

 await supply('REUSE', [['SHARED-ONE',5],['SHARED-TWO',5]]);
 const trackingAt=shipmentAt-2000;
 sql.prepare('UPDATE products SET tracking_at=? WHERE code=?').run(trackingAt,'REUSE');
 const approve=sql.prepare("INSERT INTO recipe_stock_count_reuse VALUES('isolated','REUSE',?,?,?,?)");
 approve.run('SHARED-ONE',trackingAt,countAt,Date.now());
 const reusable=shipped('reusable','REUSE');
 await imported([reusable]);
 assert.equal(choice(reusable).status,'pending','an approved older count does not authorize another component');
 assert.deepEqual(debit(reusable),[]);
 approve.run('SHARED-TWO',trackingAt,countAt,Date.now());
 const warehouse=await data(),sku=warehouse.products.find(p=>p.code==='REUSE');
 const stocks=new Map(warehouse.physical.map(p=>[p.code,p]));
 assert.equal(model.stockReadiness(sku,warehouse.rules,stocks).ready,true);
 assert.equal(model.stockReadiness({...sku,tracking_at:trackingAt+1},warehouse.rules,stocks).ready,false);
 await imported([reusable]);
 assert.deepEqual(debit(reusable),[['SHARED-ONE',2],['SHARED-TWO',2]]);
 console.log('PASS product supply negative shipment, repeat import, receipt offset, incomplete stock and explicit print suggestion');
})().catch(e=>{console.error(e);process.exitCode=1});
