const {assert,sql,db,load,route,model,send,data,product,imported,line,root}=require('./isolated-harness.cjs');
const {dashboardSummary}=load(root+'/lib/warehouse-views.ts');
const {forecastStock}=load(root+'/lib/product-report.ts');
const {cutoffTime}=load(root+'/lib/order-policy.ts');
const {printBasis}=load(root+'/lib/printing.ts');
async function get(view,key){const r=await route.GET(new Request('http://isolated.test/api/warehouse?view='+view+(key?'&key='+encodeURIComponent(key):'')));assert.equal(r.status,200);return r.json();}
function baseline(d,now){const smap=new Map(d.physical.map(s=>[s.code,s])),ps=d.products.map(p=>model.recipeStock(p,d.rules,smap)),w=model.warehouseCatalog(d.products,d.physical,d.rules),states=w.products.map(p=>model.stockReadiness(p,d.rules,smap)),stats=model.summarize(ps,d.orders,30,now),pending=new Set(d.digitFulfillments.filter(f=>f.status==='pending').map(f=>f.order_key)),conflicts=new Set(d.conflicts.map(c=>c.order_key));return {skuCount:w.products.length,categories:new Set(w.products.map(p=>p.category)).size,counted:stats.counted,link:states.filter(s=>s.label==='待关联'||s.label==='关联需修复').length,count:states.filter(s=>s.label.includes('盘点')).length,uncounted:model.inventoryLedger(d.products,d.physical,d.rules).filter(r=>r.quantity==null).length,qty:stats.qty,orderCount:d.orders.length,reviews:d.orders.filter(o=>o.review===1||o.fulfillment_mode!=='print'&&pending.has(o.key)&&(o.shipped_qty??0)>0||conflicts.has(o.key)||cutoffTime(o,d.products,d.physical,d.rules,d.importTestMode)!=null).length,alerts:forecastStock(d.products,d.physical,d.rules,d.orders,{now}).filter(r=>r.warning&&!r.ignore_warning).length,top:[...stats.sales].filter(([,s])=>s.qty>0).sort((a,b)=>b[1].qty-a[1].qty).slice(0,5).map(([code,s])=>({code,name:ps.find(p=>p.code===code)?.name||code||'未填编码',qty:s.qty}))};}
(async()=>{
 const at=Date.now()-60000;
 await send({action:'physical_product',new_product:true,product:{code:'BOARD',name:'红底白字5cm数字贴（1～20）',quantity:100,count_at:at,cost:.3}});
 await product('SALE','红底白字5cm数字贴（1～10）');await send({action:'stock_rule',sales_codes:['SALE'],items:[{stock_code:'BOARD',per_unit:1}],effective_at:at});await send({action:'digit_color_setup'});
 await product('UNLINKED','未关联');await send({action:'product',new_product:true,product:{code:'DIRECT',name:'独立库存',stock_mode:'direct',quantity:20,count_at:at,cost:2}});
 await imported([{...line('stock','SALE',2,'已发货',at+1000),remarks_available:true,tracking_numbers:['SF10000000001']},{...line('review','SALE',1,'已发货',at+1000),buyer_remark:'看图',remarks_available:true,tracking_numbers:['SF10000000002']},{...line('print','DIRECT',4,'已发货',at+1000),remarks_available:true,tracking_numbers:['SF10000000003']}]);
 sql.prepare("UPDATE digit_fulfillment_rules SET allocated_qty=1 WHERE scope='isolated' AND order_key IN(SELECT key FROM orders WHERE order_id='stock')").run();
 let full=await data();const lines=full.orders.filter(o=>o.order_id==='print');await send({action:'print_transfer',shop:'isolated',order_id:'print',basis:printBasis(lines),updated_at:0,note:'打印',quick:true});
 full=await data();const snapshot=JSON.stringify(full),dashboard=await get('dashboard'),lean=await get('products'),now=dashboard.dashboard.asOf;
 const expected=baseline(full,now);delete expected.alerts;expected.top=expected.top.filter(r=>r.code!=='SALE');expected.reviews++;
 const actual=Object.fromEntries(Object.keys(expected).map(k=>[k,dashboard.dashboard[k]]));assert.deepEqual(actual,expected);
 assert.equal(dashboard.dashboard.costReviews,1,'missing print cost appears in dashboard review');
 assert(dashboard.dashboard.stockAlerts.rows.some(r=>r.code==='BOARD'&&r.quantity===98&&r.fixedMinimum===200),'Dashboard uses the configured sheet minimum, not the obsolete sales forecast');assert(!dashboard.dashboard.top.some(r=>r.code==='SALE'),'Digit stickers remain outside hot SKU ranking');
 assert(!dashboard.products&&!dashboard.orders&&!dashboard.printJobs);assert(Buffer.byteLength(JSON.stringify(dashboard))<15000);
 for(const o of lean.orders){const old=full.orders.find(x=>x.key===o.key);assert.equal(o.fulfillment_mode,old.fulfillment_mode||'stock');assert.deepEqual(o.stock_items,old.stock_items);}
 assert(!lean.printJobs&&!lean.freightBills&&!lean.shopAssignments);assert.equal(lean.products.length,full.products.length);
 const one=await get('order',full.orders.find(o=>o.order_id==='review').key);assert(one.orderRefresh.orders.every(o=>o.order_id==='review'));assert(one.digitVariants.length>0);
 for(const view of ['paper','purchasing','digitRules','history','shops','import','printing','analysis','freightCheck','inventoryExport'])await get(view);
 assert.equal(JSON.stringify(await data()),snapshot,'read-only page loading cannot change cost snapshots, stock, orders or events');
 const printJob=full.printJobs.find(j=>j.order_id==='print');
 await send({action:'print_cost',only_total:true,shop:'isolated',order_id:'print',basis:printBasis(lines),updated_at:printJob.updated_at,total_cost:0,confirm_zero_cost:true});
 const resolved=(await get('dashboard')).dashboard;
 assert.equal(resolved.costReviews,0,'confirmed zero is a valid cost');
 assert.equal(resolved.reviews,dashboard.dashboard.reviews-1);
 sql.prepare("UPDATE print_jobs SET basis='outdated' WHERE order_id='print'").run();
 sql.prepare("UPDATE orders SET review=1 WHERE order_id='print'").run();
 const stale=(await get('dashboard')).dashboard;
 assert.equal(stale.costReviews,1,'obsolete basis requires cost review');
 assert.equal(stale.reviews,dashboard.dashboard.reviews,'cost and existing review on the same line are counted once');
 assert.equal(stale.orderAttention,dashboard.dashboard.orderAttention);
 const missingWaybill={...line('no-waybill','DIRECT',1,'已发货',at+2000),cost:2};
 await imported([missingWaybill]);
 const pendingWaybill=(await get('dashboard')).dashboard;
 assert.equal(pendingWaybill.reviews,stale.reviews+1);
 assert.equal(pendingWaybill.costReviews,stale.costReviews);
 await imported([{...missingWaybill,tracking_numbers:['SF10000000004']}]);
 assert.equal((await get('dashboard')).dashboard.reviews,stale.reviews,'a reimport with the actual waybill clears the review');
 assert.equal(sql.prepare("SELECT count(*) n FROM movements WHERE reference=? AND delta<0").get(missingWaybill.key).n,1,'adding a waybill does not repeat stock deduction');
 const bad=await route.GET(new Request('http://isolated.test/api/warehouse?view=wrong'));assert.equal(bad.status,400);
 console.log('PASS: dashboard parity, shared/digit/direct/print routes, scoped order review, all module views, small summary and read-only data invariance');
})();
module.exports={baseline};
