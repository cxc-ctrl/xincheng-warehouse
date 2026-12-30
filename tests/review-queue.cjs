const {assert,sql,load,route,product,line,imported,root}=require('./isolated-harness.cjs');
const {unpackWarehouse}=load(root+'/lib/warehouse-transport.ts');
async function read(query){
 const start=performance.now();
 const r=await route.GET(new Request('http://isolated.test/api/warehouse?transport=compact&view='+query));
 const body=await r.text();
 assert.equal(r.status,200,body.slice(0,180));
 const x=unpackWarehouse(JSON.parse(body));
 console.log(query,Math.round(performance.now()-start)+'ms',Buffer.byteLength(body)+' bytes');return x;
}
(async()=>{
 await product('NORMAL','普通商品');
 const first=line('a','NORMAL',1);await imported([first]);
 const count=Number(process.env.BENCH_ROWS||500);
 const columns=sql.prepare('PRAGMA table_info(orders)').all().map(c=>c.name);
 const values=columns.map(k=>({key:"'test-'||i",order_id:"'id-'||i",review:"i<=197",unit_cost_snapshot:"1",shipped_at:"order_time",title:"'测试商品'||(i%100)"})[k]||'o.'+k);
 sql.exec("WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i<"+count+") INSERT INTO orders("+columns.join(',')+") SELECT "+values.join(',')+" FROM orders o CROSS JOIN seq WHERE o.order_id='a'");
 const full=await read('import'),queue=await read('import&queue=1');
 assert.equal(queue.orders.length+queue.omitted.all,full.orders.length);
 assert.equal(queue.orders.filter(o=>o.review).length,197);
 assert.equal(queue.orders.filter(o=>o.status==='已发货').length+queue.omitted.valid,full.orders.length);
 const repeat=await read('import&queue=1');
 assert.deepEqual(repeat,queue);
 sql.exec("UPDATE orders SET review=0 WHERE order_id='id-1'");
 const next=await read('import&queue=1');
 assert.equal(next.orders.filter(o=>o.review).length,196);
 const detail=await read('reviewDetail&key=test-1');
 assert.equal(detail.orderRefresh.orders[0].key,'test-1');
 assert.equal(detail.orderRefresh.orders.length,1);
 console.log('PASS queue and detail');
})().catch(e=>{console.error(e);process.exitCode=1});
