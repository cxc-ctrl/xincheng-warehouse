const {assert,sql,send,load,root,product,line,imported,qty}=require('./isolated-harness.cjs');
const {orderFingerprint}=load(root+'/lib/order-policy.ts');
const {deductionBasis}=load(root+'/lib/closed-review.ts');
const read=id=>sql.prepare('select * from orders where order_id=?').get(id);
const pending=id=>sql.prepare('select * from order_conflicts where order_key=?').get(read(id).key);
function request(id,outcome){
 const o=read(id),c=pending(id),parts=sql.prepare('select * from order_stocks').all();
 return {action:'order_review',mode:'accept_closed',outcome,conflict_at:c.created_at,conflict_payload:c.payload,key:o.key,
 fingerprint:orderFingerprint(o),printed:false,deductions:deductionBasis(o,parts)};
}
(async()=>{
 const t=Date.now()-100000;
 await product('R','纸贴');
 await send({action:'physical_product',new_product:true,product:{code:'S',name:'实物',unit:'贴',cost:0.02}});
 sql.prepare("UPDATE physical_stocks SET quantity=1000,count_at=? WHERE code='S'").run(t);
 await send({action:'stock_rule',sales_codes:['R'],items:[{stock_code:'S',per_unit:10}],at:t});
 const rows=['sent','unmade','returned','changed','prior','printed','hold'].map(id=>({...line(id,'R',1,'已发货',t+1000),shipped_at:t+2000}));
 await imported(rows);
 const p=read('printed');
 await send({action:'print_transfer',shop:p.shop,order_id:p.order_id,basis:load(root+'/lib/printing.ts').printBasis([p]),updated_at:0,quick:true,note:'打印'});
 sql.exec("update print_jobs set cost_cents=205,status='done' where order_id='printed'");
 await send({action:'order_review',key:read('prior').key,fingerprint:orderFingerprint(read('prior')),mode:'return',items:[{kind:'physical',code:'S',quantity:5}],note:'部分退回',at:t+4000});
 const closed=rows.map(r=>({...r,status:r.order_id==='unmade'?'已取消':'已关闭',amount:0,quantity:r.order_id==='changed'?2:1}));
 await imported(closed);
 const before=qty('S'),req=request('sent','sent');
 await send({...req,conflict_at:1},400);
 await send({...req,deductions:'changed'},400);
 await send({...req,outcome:'invalid'},400);
 assert(pending('sent'));assert.equal(read('sent').status,'已发货');
 await send({...req,request_id:'once'});await send({...req,request_id:'once'});
 assert.equal(read('sent').closed_outcome,'sent');assert.equal(read('sent').review,0);assert.equal(read('sent').status,'已关闭');assert(!pending('sent'));assert.equal(qty('S'),before);
 await send(request('changed','sent'),400);assert(pending('changed'));
 await send(request('unmade','unmade'));assert.equal(qty('S'),before+10);
 await send({...request('printed','printed'),printed:true});
 assert.equal(read('printed').closed_outcome,'printed');assert.equal(sql.prepare('select cost_cents from print_jobs').get().cost_cents,205);
 await send({...request('returned','returned'),items:[{kind:'physical',code:'S',quantity:4}],at:t+5000});
 assert.equal(qty('S'),before+14);assert.equal(read('returned').closed_return_ratio,0.4);
 const prior=load(root+'/lib/closed-review.ts').returnBasis(sql.prepare('select * from order_returns where order_key=?').all(read('prior').key));
 await send({...request('prior','returned'),priorReturns:prior});
 assert.equal(qty('S'),before+14);assert.equal(read('prior').closed_return_ratio,0.5);
 await send({...request('hold','sent'),mode:'accept'});
 assert.equal(read('hold').review,1);assert(!read('hold').closed_outcome);
 await imported(closed.filter(r=>!['changed','hold'].includes(r.order_id)));
 for(const id of ['sent','printed','unmade','returned','prior']){assert(!pending(id),id);assert.equal(read(id).review,0,id)}
 assert.equal(qty('S'),before+14);
 console.log('PASS combined close, stale guards, stock, returns, printing, deferred review and replay');
})().catch(e=>{console.error(e);process.exitCode=1});
