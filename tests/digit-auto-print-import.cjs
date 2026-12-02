const {assert,sql,send,product,line,imported,qty,load,root}=require('./isolated-harness.cjs');
const {printRange}=load(root+'/lib/print-size-rules.ts');
(async()=>{
 const at=Date.now()-60000;await product('DIGIT','红底白字15cm数字贴（1～4）');await product('STOCK','普通现货');
 for(const code of ['R1','R2','B1','NORMAL']){await send({action:'physical_product',new_product:true,product:{code,name:code,unit:'张',cost:1}});sql.prepare('update physical_stocks set quantity=100,count_at=? where code=?').run(at,code);}
 await send({action:'stock_rule',sales_codes:['DIGIT'],items:[{stock_code:'R1',per_unit:1},{stock_code:'R2',per_unit:1}],at});
 await send({action:'stock_rule',sales_codes:['STOCK'],items:[{stock_code:'NORMAL',per_unit:1}],at});
 for(const [base,color,stock,start,end] of [['R1','红底白字','R1',1,2],['R2','红底白字','R2',3,4],['R1','蓝底白字','B1',1,2]])sql.prepare("insert into digit_stock_variants values('isolated',?,?,?,?,?,?,?)").run(base,color,stock,15,start,end,100);
 const a={...line('MIX','DIGIT',2,'已发货',at+2000),spec:'直径15厘米1～4各1个',buyer_remark:'蓝底白字1 - 4   2套',seller_remark:'蓝底白字【流星｜11-12 14:50:04】',remarks_available:1,shipped_at:at+3000},b={...line('MIX','STOCK',1,'已发货',at+2000),shipped_at:at+3000};
 assert.equal(printRange(a).pieces,4);
 assert.equal(printRange(a).issue,undefined);
 assert.match(printRange({...a,buyer_remark:'改成1 - 5   2套'}).issue,/更改了尺寸或数字范围/);
 assert.match(printRange({...a,buyer_remark:'1 - 4   3套'}).issue,/套数与订单数量不一致/);
 assert.match(printRange({...a,seller_remark:'改成5cm【流星｜11-12 14:50:04】'}).issue,/更改了尺寸或数字范围/);
 assert.match(printRange({...a,seller_remark:'【流星｜11-12 14:50:04 改为1-5】'}).issue,/更改了尺寸或数字范围/);
 await imported([a,b]);const f=sql.prepare('select * from digit_fulfillments where order_key=?').get(a.key);assert.equal(f.status,'print');assert.equal(qty('NORMAL'),99);assert.equal(qty('B1'),100);assert.equal(qty('R1'),100);
 const j=sql.prepare("select * from print_jobs where order_id='MIX'").get();assert.deepEqual(JSON.parse(j.member_keys),[a.key]);assert.equal(j.cost_cents,null,'unconfigured print cost remains missing, never zero');
 await send({action:'print_rule_save',rule:{id:'DIGIT-PRINT',name:'15cm数字贴',material:'PP合成纸',per_sheet:4,print_cost:.5,cutting:'die',die_cut_cost:.2,updated_at:0},assignments:[{code:'DIGIT',rule_id:'DIGIT-PRINT',updated_at:0,expected_rule_id:''}],previous_links:[]});
 const priced=sql.prepare("select cost_cents,actual_quantity,cost_source from print_jobs where order_id='MIX'").get();
 assert.deepEqual({...priced},{cost_cents:140,actual_quantity:2,cost_source:'rule'},'only the printed SKU is priced by the configured rule');
 await imported([a,b]);assert.equal(qty('NORMAL'),99);assert.equal(qty('B1'),100);
 console.log('PASS mixed order automatic print membership, normal stock deduction, missing-cost marker, reimport idempotency');
})().catch(e=>{console.error(e);process.exitCode=1});
