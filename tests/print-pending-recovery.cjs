const {assert,sql,db,send,load,root,line,imported,data}=require('./isolated-harness.cjs');
const {previewProductSync}=load(root+'/lib/product-center-sync.ts');
const magnet='OLXH-GY-YNDLBXT-MSRY-1',rule='AUTO-MAT-935AC16BA83EE372612F';
const job=id=>sql.prepare("SELECT * FROM print_jobs WHERE order_id=?").get(id);
const status=id=>sql.prepare("SELECT status FROM digit_fulfillments WHERE order_key=?").get(line(id,'REG',1).key).status;
(async()=>{
 const bundle={version:3,variants:['REG',magnet,'OTHER'].map(sku=>({sku,name:sku===magnet?'羊年对联冰箱贴-咩事如意-1套':sku,pack_qty:1,pack_unit:'个',supply_mode:'打印定制',cost_mode:'固定整份成本',cost:1.235,print_rule_code:sku==='REG'?rule:'',product_id:sku,revision:1})),warehouse_config:{stocks:[],links:[],print_rules:[{code:rule,name:'纸贴',material:'PP',per_sheet:12,print_cost:1.5,lamination_cost:0,flat_cut_cost:0,die_cut_cost:0,enabled:'是'}],digit_conditions:[]}};
 const p=await previewProductSync(db,'isolated',{bundle});await send({action:'product_center_sync',bundle,expected_basis:p.basis});
 await imported([line('new',magnet,3),line('mixed',magnet,2),line('mixed','REG',1),line('other','OTHER',1)]);
 assert.equal(job('new').cost_cents,371);assert.equal(job('new').unit,'份');
 assert.equal(job('mixed').cost_cents,397);assert.equal(job('other').cost_cents,null);
 const rows=Array.from({length:141},(_,i)=>line('hist'+i,'REG',1));
 for(let i=0;i<rows.length;i+=20)await imported(rows.slice(i,i+20));
 sql.exec("DELETE FROM print_jobs WHERE order_id LIKE 'hist%'; UPDATE digit_fulfillments SET status='pending',reason='建议整单打印：商品配置为数码打印，须人工确认；打印规则 "+rule+"' WHERE order_key LIKE '%hist%'; UPDATE orders SET review=1 WHERE order_id='hist0'; UPDATE digit_fulfillments SET reason='建议整单打印：库存不足，须人工确认' WHERE order_key LIKE '%\"hist1\"%'; UPDATE orders SET manual_stock_cost_cents=123 WHERE order_id='hist2'; UPDATE print_jobs SET cost_cents=NULL WHERE order_id='new'");
 await imported([line('trigger','REG',1)]);
 for(let i=0;i<141;i++){assert.equal(status('hist'+i),i<3?'pending':'print');if(i>=3)assert.equal(job('hist'+i).cost_cents,150);}
 assert.equal(job('new').cost_cents,371);
 const view=await data();
 assert.equal(view.orders.find(o=>o.order_id==='new').printing_cost,3.71);
 sql.exec("UPDATE print_jobs SET cost_cents=555,cost_source='manual' WHERE order_id='new'");
 await send({action:'print_auto_cost_refresh'});
 assert.equal(job('new').cost_cents,555);
 const events=()=>sql.prepare('select count(*) n from print_events').get().n;
 const n=events();await send({action:'print_auto_cost_refresh'});assert.equal(events(),n);
 assert.equal(sql.prepare('SELECT sum(deducted_qty) n FROM orders').get().n,0);
 console.log('PASS 141 simulated rows / 138 eligible, 3 protected; magnet, mixed, repeat');
})().catch(e=>{console.error(e);process.exitCode=1});
