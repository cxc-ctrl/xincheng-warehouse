const {assert,sql,send,product,line,imported,qty,load,root}=require('./isolated-harness.cjs');
const {orderFingerprint}=load(root+'/lib/order-policy.ts');
const {ORDER_SKU_MISMATCH_REASON,readSkuMismatchProposal}=load(root+'/lib/order-sku-mismatch.ts');

const countAt=Date.now()-60_000;
const shippedAt=countAt+10_000;
const wrongCode='AFLXH-GY-XDLT-D-100';
const actualCode='AFLXH-GY-BTXLTZ-YE-100';
const actualName='冰糖雪梨贴纸-银耳-100贴';
const wrongStock='SMALL-PEAR-STOCK';
const actualStock='SILVER-EAR-STOCK';
const siblingCode='PAPER-BAG-50';
const siblingStock='PAPER-BAG-STOCK';
const getOrder=key=>sql.prepare('SELECT * FROM orders WHERE scope=? AND key=?').get('isolated',key);
const getConflict=key=>sql.prepare('SELECT * FROM order_conflicts WHERE scope=? AND order_key=?').get('isolated',key);
const lookupWaybill=key=>sql.prepare('SELECT tracking FROM order_waybills WHERE scope=? AND order_key=?').get('isolated',key)?.tracking;
const deductRows=key=>sql.prepare('SELECT stock_code,deducted_qty FROM order_stocks WHERE scope=? AND order_key=? AND deducted_qty>0 ORDER BY stock_code').all('isolated',key).map(row=>[row.stock_code,row.deducted_qty]);
const stockChanges=key=>sql.prepare('SELECT code,delta FROM movements WHERE scope=? AND reference=? AND delta<>0 ORDER BY code').all('isolated',key).map(row=>[row.code,row.delta]);
const orderRow=(id,code,spec,quantity=1)=>({
 ...line(id,code,quantity,'已发货',countAt+1000),title:'店铺现货商品通用标题',spec,shipped_at:shippedAt,
 amount:7.88,cost:1.9,tracking_numbers:['YT0123456789'],carrier:'圆通',refund_amount:1,net_amount:6.88,
});

async function addRecipe(code,name,stock,perUnit,quantity=500){
 await product(code,name);
 await send({action:'physical_product',new_product:true,product:{code:stock,name,unit:'贴',cost:0.0188,
  ...(quantity==null?{}:{quantity,count_at:countAt})}});
 await send({action:'stock_rule',sales_codes:[code],items:[{stock_code:stock,per_unit:perUnit}],at:countAt});
}

function confirm(row,target,overrides={},expected=200){
 const order=getOrder(row.key),conflict=getConflict(row.key);
 return send({action:'order_match_sku',key:row.key,fingerprint:orderFingerprint(order),sales_code:target,
  conflict_at:conflict.created_at,conflict_payload:conflict.payload,...overrides},expected);
}

(async()=>{
 await addRecipe(wrongCode,'小吊梨汤-D款-100贴',wrongStock,100);
 await addRecipe(actualCode,actualName,actualStock,100);
 await addRecipe(siblingCode,'牛皮纸袋-中号-50个',siblingStock,50);

 const wrong=orderRow('MISMATCH',wrongCode,'规格型号：冰糖雪梨贴纸 — 银耳 — 100贴');
 const sibling=orderRow('MISMATCH',siblingCode,'牛皮纸袋-中号-50个');
 const fixed={...wrong,code:actualCode,key:JSON.stringify([wrong.shop,wrong.order_id,actualCode])};
 await imported([wrong,sibling]);
 const held=getOrder(wrong.key),conflict=getConflict(wrong.key);
 assert.equal(held.status,'已发货');
 assert.equal(held.shipped_at,shippedAt);
 assert.equal(held.shipped_qty,0);
 assert.equal(held.cost,1.9);
 assert.equal(conflict.reason,ORDER_SKU_MISMATCH_REASON);
 assert.deepEqual(readSkuMismatchProposal(conflict),{suggested_code:actualCode,suggested_name:actualName});
 assert.deepEqual(deductRows(wrong.key),[]);
 assert.deepEqual(stockChanges(wrong.key),[]);
 assert.deepEqual(deductRows(sibling.key),[[siblingStock,50]]);
 assert.deepEqual([qty(wrongStock),qty(actualStock),qty(siblingStock)],[500,500,450]);
 assert.equal(lookupWaybill(wrong.key),'YT0123456789');

 await imported([fixed]);
 assert.equal(getOrder(fixed.key),undefined,'a corrected ERP line is not posted separately before the held row is confirmed');
 assert.equal(qty(actualStock),500);
 await send({action:'order_review',mode:'accept',key:wrong.key,fingerprint:orderFingerprint(held),
  conflict_at:conflict.created_at,conflict_payload:conflict.payload},400);
 await send({action:'order_review',mode:'keep',key:wrong.key,fingerprint:orderFingerprint(held),
  conflict_at:conflict.created_at,conflict_payload:conflict.payload},400);
 assert.deepEqual(stockChanges(wrong.key),[],'the generic accept action cannot post the wrong SKU');

 await confirm(wrong,actualCode,{conflict_at:conflict.created_at-1},400);
 assert.deepEqual(stockChanges(wrong.key),[]);
 assert.equal(getConflict(wrong.key).payload,conflict.payload);
 await confirm(wrong,actualCode);
 assert.equal(getOrder(wrong.key),undefined);
 assert.equal(getConflict(wrong.key),undefined);
 assert.equal(getOrder(fixed.key).shipped_qty,1);
 assert.equal(getOrder(fixed.key).shipped_at,shippedAt);
 assert.equal(Math.round(getOrder(fixed.key).unit_cost_snapshot*100),188);
 assert.equal(getOrder(fixed.key).cost,1.9);
 assert.equal(lookupWaybill(fixed.key),'YT0123456789');
 assert.equal(sql.prepare('SELECT net_amount FROM order_finance WHERE scope=? AND order_key=?').get('isolated',fixed.key).net_amount,6.88);
 assert.deepEqual(deductRows(fixed.key),[[actualStock,100]]);
 assert.deepEqual(stockChanges(fixed.key),[[actualStock,-100]]);

 await imported([wrong]);
 await imported([fixed]);
 await imported([wrong,fixed]);
 assert.equal(sql.prepare('SELECT count(*) AS n FROM orders WHERE scope=? AND order_id=?').get('isolated',wrong.order_id).n,2);
 assert.equal(getConflict(fixed.key),undefined);
 assert.equal(getOrder(wrong.key),undefined);
 assert.deepEqual(stockChanges(fixed.key),[[actualStock,-100]]);
 assert.deepEqual([qty(wrongStock),qty(actualStock),qty(siblingStock)],[500,400,450]);

 const laterShipment=orderRow('LATER-SHIPMENT',wrongCode,actualName);
 const beforeShipment={...laterShipment,status:'未发货',shipped_at:null,tracking_numbers:[],net_amount:7.88,refund_amount:0};
 await imported([beforeShipment]);
 const changedShipment={...laterShipment,cost:1.84,tracking_numbers:['YT9876543210'],net_amount:7.38,refund_amount:0.50};
 await imported([changedShipment]);
 assert.equal(getConflict(laterShipment.key).reason,ORDER_SKU_MISMATCH_REASON);
 assert.equal(qty(actualStock),400);
 await confirm(laterShipment,actualCode);
 const laterTarget=JSON.stringify([laterShipment.shop,laterShipment.order_id,actualCode]);
 const confirmedShipment=getOrder(laterTarget);
 assert.equal(confirmedShipment.status,'已发货','confirmation adopts the held newer shipping facts');
 assert.equal(confirmedShipment.shipped_at,shippedAt);
 assert.equal(confirmedShipment.shipped_qty,1);
 assert.equal(confirmedShipment.cost,1.84,'the newer ERP cost is separate from the stock cost');
 assert.equal(Math.round(confirmedShipment.unit_cost_snapshot*100),188);
 assert.equal(lookupWaybill(laterTarget),'YT9876543210');
 assert.equal(sql.prepare('SELECT net_amount FROM order_finance WHERE scope=? AND order_key=?').get('isolated',laterTarget).net_amount,7.38);
 assert.deepEqual(stockChanges(laterTarget),[[actualStock,-100]]);

 for(const reverse of [false,true]){
  const batchWrong=orderRow(reverse?'SAME-BATCH-CORRECT-FIRST':'SAME-BATCH-WRONG-FIRST',wrongCode,actualName);
  const batchFixed={...batchWrong,code:actualCode,key:JSON.stringify([batchWrong.shop,batchWrong.order_id,actualCode])};
  const batchLines=[batchWrong,batchFixed];
  await imported(reverse?batchLines.reverse():batchLines);
  assert.equal(getConflict(batchWrong.key).reason,ORDER_SKU_MISMATCH_REASON);
  assert.equal(getOrder(batchFixed.key),undefined,'a corrected code in the same batch does not bypass the outstanding hold');
  await confirm(batchWrong,actualCode);
  assert.deepEqual(stockChanges(batchFixed.key),[[actualStock,-100]]);
  assert.deepEqual(stockChanges(batchWrong.key),[]);
 }

 const legitimate=orderRow('VENDOR-NEW',wrongCode,'小吊梨汤-D款-100贴');
 await imported([legitimate]);
 assert.deepEqual(deductRows(legitimate.key),[[wrongStock,100]],'the correction only aliases the original order line');

 await addRecipe('UNC-REAL','红枣杯贴-横款-20贴','UNC-STOCK',20,null);
 const uncounted=orderRow('UNC-REVIEW',wrongCode,'红枣杯贴-横款-20贴');
 await imported([uncounted]);
 assert.equal(getConflict(uncounted.key).reason,ORDER_SKU_MISMATCH_REASON);
 const failure=await confirm(uncounted,'UNC-REAL',{},400);
 assert.match(failure.error,/无法扣库|盘点/);
 assert.equal(getConflict(uncounted.key).reason,ORDER_SKU_MISMATCH_REASON);
 assert.deepEqual(stockChanges(uncounted.key),[]);
 assert.equal(qty(wrongStock),400);

 await addRecipe('AMB-A','雪梨甜汤贴纸-10贴','AMB-A-STOCK',10);
 await addRecipe('AMB-B','雪梨甜汤贴纸-10贴','AMB-B-STOCK',10);
 const ambiguous=orderRow('AMBIGUOUS',wrongCode,'雪梨甜汤贴纸-10贴');
 await imported([ambiguous]);
 assert.equal(getConflict(ambiguous.key),undefined,'duplicate exact names do not yield a unique alternate');
 assert.deepEqual(deductRows(ambiguous.key),[[wrongStock,100]]);
 assert.deepEqual([qty('AMB-A-STOCK'),qty('AMB-B-STOCK')],[500,500]);
 console.log('PASS SKU mismatch hold, sibling posting, guarded correction, cost and waybill retention, replay, and scoped uncertainty safeguards');
})().catch(error=>{console.error(error);process.exitCode=1});
