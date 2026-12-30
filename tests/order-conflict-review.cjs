const {assert,load,root,line}=require('./isolated-harness.cjs');
const {describeOrderConflict}=load(root+'/lib/order-conflict-review.ts');
const {indexOrderFilters,filterReviewOrders}=load(root+'/lib/order-review-filters.ts');
const at=Date.now()-60000,base={...line('A','SKU',1,'已发货',at),shipped_qty:1,shipped_at:at+1000,cost:.65,tracking_numbers:['SF10000000001']};
function review(old,next){return describeOrderConflict(old,{order_key:old.key,payload:JSON.stringify(next),reason:'legacy generic message',fingerprint:'',created_at:at});}
const a=review(base,{...base,status:'已关闭'});assert.equal(a.category,'conflict_after_sale');assert.match(a.instruction,/实际收到退货/);assert.equal(a.changes[0].before,'已发货');assert.equal(a.changes[0].after,'已关闭');
const cost=review(base,{...base,cost:1});assert.equal(cost.category,'conflict_cost');assert.equal(cost.changes[0].before,'¥0.65');assert.equal(cost.changes[0].after,'¥1.00');
const pending={...base,status:'未发货',shipped_at:null,shipped_qty:0,cost:8},shipped=review(pending,{...base,cost:11});assert.equal(shipped.category,'conflict_shipment');assert.equal(shipped.changes.length,3);assert.match(shipped.label,/成本/);assert(shipped.changes.some(c=>c.field==='发货时间'&&c.before==='未提供'));
const clock=review(base,{...base,shipped_at:at+2000});assert.equal(clock.category,'conflict_time');assert.match(clock.instruction,/盘点/);
const multiple=review(base,{...base,quantity:2,cost:2});assert.equal(multiple.category,'conflict_other');assert.equal(multiple.changes.length,2);assert.match(multiple.instruction,/数量/);
assert.equal(describeOrderConflict(base,{payload:'broken'}).category,'conflict_other');assert.equal(describeOrderConflict(base,{payload:'null'}).category,'conflict_other');
const orders=[base,{...base,key:'B'},{...base,key:'C'},{...base,key:'D'}],conflicts=new Map(orders.map((o,i)=>[o.key,[a,shipped,cost,clock][i]]));
const idx=indexOrderFilters(orders,new Map(),new Map(),new Map([['SKU',{}]]),new Set(orders.map(o=>o.key)),conflicts);assert.equal(idx.counts.pending,4);assert.equal(idx.counts.other,0);for(const id of ['conflict_after_sale','conflict_shipment','conflict_cost','conflict_time']){assert.equal(idx.counts[id],1);assert.equal(filterReviewOrders(idx.rows,[id],'').length,1);}
assert.equal(idx.counts.all,4);assert.equal(idx.counts.valid,4);
const printed={...base,fulfillment_mode:'print',printing_cost:null};
const printQueue=[
 printed,{...printed,key:'another-print-sku'},
 {...printed,order_id:'B',key:'free-print',printing_cost:0},
 {...printed,order_id:'C',key:'recorded-cost-review',printing_cost:1,printing_needs_review:true},
 {...printed,order_id:'D',key:'unshipped-print',status:'未发货'},
 {...printed,order_id:'E',key:'xhs-print',shop:'xhs'},
 {...base,order_id:'F',key:'stock-missing-cost',cost:null},
 {...printed,order_id:'G',key:'closed-after-shipment',status:'已关闭'},
 {...printed,order_id:'H',key:'closed-before-shipment',status:'已关闭',shipped_at:null,shipped_qty:0},
];
const costs=rows=>indexOrderFilters(rows,new Map(),new Map(),new Map(),new Set());
assert.equal(costs(printQueue).counts.costReview,4);
assert.equal(costs(printQueue).counts.pending,4);
assert.deepEqual(filterReviewOrders(costs(printQueue).rows,['costReview'],'').map(o=>o.key),[printed.key,'recorded-cost-review','xhs-print','closed-after-shipment']);
assert.deepEqual(filterReviewOrders(costs(printQueue).rows,['pending'],'').map(o=>o.key),filterReviewOrders(costs(printQueue).rows,['costReview'],'').map(o=>o.key));
const saved=printQueue.map(o=>o.order_id==='A'&&o.key===printed.key||o.key==='recorded-cost-review'?{...o,printing_cost:2.5,printing_needs_review:false}:o);
assert.deepEqual(filterReviewOrders(costs(saved).rows,['costReview'],'').map(o=>o.key),['xhs-print','closed-after-shipment']);
const stock={...base,order_id:'STOCK',key:'missing-warehouse-cost',cost:null};
const stockCases=[printed,stock,
 {...stock,key:'zero-erp',cost:0},
 {...stock,key:'zero-snapshot',unit_cost_snapshot:0},
 {...stock,key:'stock-pending-route'},
 {...stock,key:'unmatched',code:'UNKNOWN'},
 {...stock,key:'not-shipped',status:'待发货'},
];
const combined=indexOrderFilters(stockCases,new Map([['stock-pending-route',{status:'pending'}]]),new Map(),
 new Map([['SKU',{tracking_enabled:1}]]),new Set());
assert.equal(combined.counts.costReview,2);
assert.equal(combined.counts.pending,2);
assert.deepEqual(filterReviewOrders(combined.rows,['costReview'],'').map(o=>o.key),[printed.key,stock.key]);
assert.deepEqual([...combined.stockCosts],[stock.key]);
const missing={...base,order_id:'NO-WAYBILL',key:'first',tracking_numbers:[]};
const knownWaybill={...base,order_id:'WAYBILL',key:'third',tracking_numbers:[]};
const waybills=costs([
 missing,{...missing,key:'second'},
 {...missing,shop:'another-shop',key:'another-shop'},
 knownWaybill,{...knownWaybill,key:'fourth',tracking_numbers:base.tracking_numbers},
 {...missing,order_id:'PRE-SHIPMENT',key:'not-shipped',status:'未发货',shipped_at:null,shipped_qty:0},
]);
assert.equal(waybills.counts.missingWaybill,undefined);
assert.equal(waybills.counts.pending,0);
assert.equal(waybills.counts.costReview,0);
assert.deepEqual(filterReviewOrders(waybills.rows,['pending'],'').map(o=>o.key),[]);
console.log('PASS per-field before/after, actionable checks, combined shipment/cost, refund-safe wording, malformed payloads, exclusive classification and filter counts');

const {isConfirmedPrint}=load(root+'/lib/order-review-filters.ts');
assert.equal(isConfirmedPrint({status:'print',reason:'产品中心数码打印自动归入核算，无需仓库安排生产'}),true);
for(const reason of ['数字贴自动转打印：蓝色',''])assert.equal(isConfirmedPrint({status:'print',reason}),false);
assert.equal(isConfirmedPrint({status:'pending',reason:'建议整单打印：库存不足'}),false);
assert.equal(isConfirmedPrint({status:'print',reason:'人工确认打印：蓝色'}),true);
assert.equal(isConfirmedPrint({status:'print',reason:'整张订单所有商品统一打印；实际成本在数码打印录入'}),true);
