const {assert,sql,send,product,imported,data,line,qty}=require('./isolated-harness.cjs');
(async()=>{
 await send({action:'warehouse_digit_condition',condition:{color:'透明',size:10,start:1,end:100,out_of_range:'建议整单打印',shortage:'人工核对',print_rule_id:'',enabled:1,updated_at:0}});
 for(const [code,end] of [['IN',100],['OUT',150]]){
 const name='透明10cm数字贴（1～'+end+'）';await product(code,name);
 sql.prepare('insert into product_supply_profiles values(?,?,?,?,?,?)').run('isolated',code,'source',1,JSON.stringify({variant:{name,supply_mode:'现货',inventory_mode:'共用库存'},digit_rules_owner:'warehouse',stocks:[],links:[],print_rules:[],digit_conditions:[]}),Date.now());
 await send({action:'physical_product',new_product:true,product:{code:code+'-BOARD',name:'透明10cm数字贴（1～6）',unit:'张',cost:.5}});
 await send({action:'stock_rule',sales_codes:[code],items:[{stock_code:code+'-BOARD',per_unit:1}],at:Date.now()-5000});
 sql.prepare('update physical_stocks set quantity=2000,count_at=? where code=?').run(Date.now()-4000,code+'-BOARD');
 await imported([{...line(code,code,1),spec:'透明数字贴直径10厘米1～'+end+'各1个',shipped_at:Date.now()+1000}]);
 }
 assert.equal(qty('IN-BOARD'),1999);
 assert.equal(qty('OUT-BOARD'),2000);
 let d=await data(),f=d.digitFulfillments.find(f=>f.order_key.includes('OUT'));
 assert.equal(f.status,'pending');assert(!d.printJobs.some(j=>JSON.parse(j.member_keys||'[]').includes(f.order_key)));
 assert.equal(d.products.find(p=>p.code==='OUT').supply_mode,'打印定制');
 assert.equal(d.products.find(p=>p.code==='IN').supply_mode,'现货');
 await send({action:'print_rule_save',rule:{id:'transparent-test',name:'透明10cm打印',material:'测试纸',per_sheet:12,print_cost:1.5,updated_at:0},assignments:[{code:'IN',rule_id:'transparent-test',updated_at:0,expected_rule_id:''}],previous_links:[]});
 const condition=sql.prepare("SELECT * FROM warehouse_digit_conditions WHERE color='透明'").get();
 await send({action:'warehouse_digit_condition',condition:{...condition,print_rule_id:'transparent-test'}});
 await send({action:'review_print_recover'});
 await send({action:'review_print_recover'});
 assert.equal(sql.prepare("SELECT cost_cents FROM print_jobs WHERE order_id='OUT'").get().cost_cents,1950);
 assert.equal(qty('OUT-BOARD'),2000);
 const at=Date.now()+1000;
 const order=(id,remarks={})=>({...line(id,'IN',1,'已发货',at),spec:'透明数字贴直径10厘米1～100各1个',shipped_at:at+200,source_updated_at:at,...remarks});
 const black=order('BLACK',{seller_remark:'黑圈黑字'});
 const buyer=order('BUYER',{buyer_remark:'请用红色数字'});
 const seller=order('SELLER',{seller_remark:'透明底蓝字'});
 await imported([black,buyer,seller]);
 d=await data();
 assert.equal(qty('IN-BOARD'),1998,'only the black order deducts stock');
 for(const o of [buyer,seller]){
  const choice=d.digitFulfillments.find(x=>x.order_key===o.key),job=d.printJobs.find(x=>x.order_id===o.order_id);
  assert.equal(choice.status,'print');
  assert.equal(job.cost_cents,1350,'9 sheets at the linked rate');
  assert.equal(job.cost_source,'rule');
 }
 await imported([{...black,buyer_remark:'改成红字',source_updated_at:at+500}]);
 d=await data();
 assert.equal(d.digitFulfillments.find(x=>x.order_key===black.key).status,'pending');
 assert.equal(qty('IN-BOARD'),1998,'an already shipped black order retains the stock debit');
 const mixed=order('MIXED',{buyer_remark:'请用红色数字'});
 const sibling=line('MIXED','OTHER',1,'已发货',at);
 const fillers=Array.from({length:39},(_,i)=>line('FILL-'+i,'OTHER',1,'待发货',at));
 await imported([mixed,...fillers,sibling]);
 d=await data();
 assert.equal(d.digitFulfillments.find(x=>x.order_key===mixed.key).status,'pending','shared unscoped remark remains pending across import chunks');
 assert(!d.printJobs.some(x=>x.order_id==='MIXED'));
 assert.equal(qty('IN-BOARD'),1998);
 const mixedExplicit=order('MIX-EXPLICIT',{seller_remark:'透明款绿字'});
 const other=line('MIX-EXPLICIT','OTHER',1,'已发货',at);
 await imported([mixedExplicit,other]);
 d=await data();
 assert.deepEqual(JSON.parse(d.printJobs.find(x=>x.order_id==='MIX-EXPLICIT').member_keys),[mixedExplicit.key]);
 assert.equal(qty('IN-BOARD'),1998);
 console.log('PASS transparent limits: inside deducts, outside held for printing, quantity untouched outside');
})().catch(e=>{console.error(e);process.exitCode=1});
