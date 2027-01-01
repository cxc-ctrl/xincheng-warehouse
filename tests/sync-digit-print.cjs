const {sql,assert,db,send,load,root,imported,line}=require('./isolated-harness.cjs');
const {previewProductSync}=load(root+'/lib/product-center-sync.ts');
const {printBasis}=load(root+'/lib/printing.ts');
const cases=[
 ['clear','透明3cm数字贴（1～300）','透明数字贴直径3厘米1-300各1个','','',false],
 ['yellow','红底白字10cm数字贴（1～200）','【直径10厘米1~200各1个】','黄底黑字','',true],
 ['blue','红底白字10cm数字贴（1～120）','【直径10厘米1-120各1个】','','蓝底白字',true],
 ['orange','红底白字5cm数字贴（1～300）','1-300（各1枚共300枚）,5cm','','橙底白字',true],
 ['transparent','透明15cm数字贴（1～10）','透明数字贴直径15厘米1-10各1个','深蓝色的圈和字','',true],
 ['black','透明15cm数字贴（1～10）','透明数字贴直径15厘米1-10各1个','黑圈黑字','',false],
 ['short','红底白字10cm数字贴（1～100）','直径10厘米1-100各1个','','蓝底白字',false],
 ['stale','红底白字10cm数字贴（1～200）','直径10厘米1-200各1个','','蓝底白字',false],
 ['changed','红底白字10cm数字贴（1～300）','直径10厘米1-200各1个','','蓝底白字',false],
];
async function sync(mode,revision){
 const bundle={version:3,digit_rules_owner:'warehouse',variants:cases.map(([sku,name])=>({sku,name,pack_qty:Number(name.match(/～(\d+)/)[1]),pack_unit:'个',inventory_mode:'待关联',supply_mode:mode,cost_mode:'按实物自动计算',product_id:sku,revision})),warehouse_config:{stocks:[],links:[],print_rules:[],digit_conditions:[]}};
 const {basis}=await previewProductSync(db,'isolated',{bundle});await send({action:'product_center_sync',bundle,expected_basis:basis});
}
(async()=>{
 await sync('打印定制',1);
 for(const [color,size,end] of [['蓝底白字',10,102],['红底白字',10,204],['黄底黑字',10,102],['橙色白字',5,200],['红底白字',5,300]]){
  sql.prepare("insert into physical_stocks(scope,code,name,quantity,updated_at) values('isolated',?,?,0,1)").run(color+size,color);
  sql.prepare("insert into digit_stock_variants values('isolated',?,?,?,?,?,?,?)").run('base'+size,color,color+size,size,1,end,end);
 }
 const at=Date.now()-30000;
 const orders=cases.map(([id,name,spec,buyer_remark,seller_remark])=>({...line(id,id,id==='blue'?2:1,'已发货',at),title:name,spec,buyer_remark,seller_remark,remarks_available:1,shipped_at:at+1000}));
 await imported(orders);
 for(const o of orders){
  const row=sql.prepare("select * from orders where key=?").get(o.key);
  const result=sql.prepare("update print_jobs set cost_cents=600,cost_source='rule',status='done',basis=?,completed_at=?,needs_review=0 where order_id=?").run(o.code==='stale'?'[]':printBasis([row]),row.shipped_at,o.order_id);
  assert.equal(result.changes,1,o.code);
 }
 for(const rev of [2,3]){
  await sync('现货',rev);
  for(const [id,,,,,keep] of cases){
   const job=sql.prepare("select * from print_jobs where order_id=?").get(id);
   const choice=sql.prepare("select * from digit_fulfillments where order_key=?").get(orders.find(o=>o.code===id).key);
   assert.equal(choice.status,keep?'print':'pending',id+' '+choice.reason);
   assert.equal(job.needs_review,keep?0:1,id);assert.equal(job.cost_cents,600);
   assert.equal(JSON.parse(job.member_keys).length,keep?1:0,id);
  }
  assert.equal(sql.prepare("select count(*) n from order_stocks").get().n,0);
 }
 console.log('PASS repeated product sync retains verified digit print routes only');
})().catch(e=>{console.error(e);process.exitCode=1});
