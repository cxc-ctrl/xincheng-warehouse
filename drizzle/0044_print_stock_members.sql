-- A print job excludes its recorded SKU members from inventory deductions.
-- Whole-order print jobs continue to exclude every line.

DROP TRIGGER orders_stock_insert;
CREATE TRIGGER orders_stock_insert AFTER INSERT ON orders
WHEN NOT EXISTS(SELECT 1 FROM manual_outbound_links m WHERE m.scope=NEW.scope AND m.order_key=NEW.key) AND NEW.reset=0 AND NEW.deducted_qty>0
 AND NOT EXISTS(SELECT 1 FROM print_jobs j WHERE j.scope=NEW.scope AND j.shop=NEW.shop AND j.order_id=NEW.order_id
  AND (j.accounting_mode<>'sku' OR NEW.key IN (SELECT value FROM json_each(j.member_keys))))
 AND EXISTS(SELECT 1 FROM products WHERE scope=NEW.scope AND code=NEW.code AND stock_mode='direct' AND tracking_enabled=1 AND count_at>=COALESCE(tracking_at,0))
BEGIN
 UPDATE products SET quantity=quantity-NEW.deducted_qty,updated_at=NEW.updated_at WHERE scope=NEW.scope AND code=NEW.code AND quantity IS NOT NULL;
 INSERT INTO movements(scope,id,code,type,delta,note,at,reference) VALUES(NEW.scope,lower(hex(randomblob(16))),NEW.code,'订单扣减',-NEW.deducted_qty,NEW.shop||' · 订单 '||NEW.order_id,NEW.updated_at,NEW.key);
END;

DROP TRIGGER orders_stock_update;
CREATE TRIGGER orders_stock_update AFTER UPDATE ON orders
WHEN NOT EXISTS(SELECT 1 FROM manual_outbound_links m WHERE m.scope=NEW.scope AND m.order_key=NEW.key) AND NEW.reset=0 AND NEW.deducted_qty!=OLD.deducted_qty
 AND NOT EXISTS(SELECT 1 FROM print_jobs j WHERE j.scope=NEW.scope AND j.shop=NEW.shop AND j.order_id=NEW.order_id
  AND (j.accounting_mode<>'sku' OR NEW.key IN (SELECT value FROM json_each(j.member_keys))))
 AND EXISTS(SELECT 1 FROM products WHERE scope=NEW.scope AND code=NEW.code AND stock_mode='direct' AND tracking_enabled=1 AND count_at>=COALESCE(tracking_at,0))
BEGIN
 UPDATE products SET quantity=quantity-(NEW.deducted_qty-OLD.deducted_qty),updated_at=NEW.updated_at WHERE scope=NEW.scope AND code=NEW.code AND quantity IS NOT NULL;
 INSERT INTO movements(scope,id,code,type,delta,note,at,reference) VALUES(NEW.scope,lower(hex(randomblob(16))),NEW.code,'订单扣减',-(NEW.deducted_qty-OLD.deducted_qty),NEW.shop||' · 订单 '||NEW.order_id,NEW.updated_at,NEW.key);
END;

DROP TRIGGER physical_order_insert;
CREATE TRIGGER physical_order_insert AFTER INSERT ON orders
WHEN NOT EXISTS(SELECT 1 FROM manual_outbound_links m WHERE m.scope=NEW.scope AND m.order_key=NEW.key) AND NEW.reset=0 AND NEW.shipped_qty>0 AND NOT EXISTS(SELECT 1 FROM print_jobs j WHERE j.scope=NEW.scope AND j.shop=NEW.shop AND j.order_id=NEW.order_id
  AND (j.accounting_mode<>'sku' OR NEW.key IN (SELECT value FROM json_each(j.member_keys))))
BEGIN
 INSERT INTO order_stocks(scope,order_key,sales_code,stock_code,deducted_qty,reset,updated_at)
 SELECT NEW.scope,NEW.key,NEW.code,r.stock_code,COALESCE(r.allocated_qty,NEW.shipped_qty)*r.per_unit,0,NEW.updated_at
 FROM order_effective_rules r JOIN physical_stocks s ON s.scope=r.scope AND s.code=r.stock_code JOIN products p ON p.scope=r.scope AND p.code=r.sales_code
 WHERE r.scope=NEW.scope AND r.sales_code=NEW.code AND r.order_key=NEW.key AND p.stock_mode='recipe' AND p.tracking_enabled=1 AND s.archived=0 AND s.quantity IS NOT NULL AND s.count_at>=COALESCE(p.tracking_at,0)
 AND ((r.ignore_cutoff=1 AND COALESCE((SELECT import_test_mode FROM warehouse_settings WHERE scope=NEW.scope),0)=1) OR (NEW.status IN ('已发货','已完成') AND COALESCE((SELECT active_test_import FROM warehouse_settings WHERE scope=NEW.scope),0)=1) OR (p.recipe_at<=COALESCE(NEW.shipped_at,NEW.order_time) AND s.count_at<COALESCE(NEW.shipped_at,NEW.order_time)))
 ON CONFLICT(scope,order_key,stock_code) DO UPDATE SET deducted_qty=MAX(order_stocks.deducted_qty,excluded.deducted_qty),reset=0,updated_at=excluded.updated_at;
END;

DROP TRIGGER physical_order_update;
CREATE TRIGGER physical_order_update AFTER UPDATE ON orders
WHEN NOT EXISTS(SELECT 1 FROM manual_outbound_links m WHERE m.scope=NEW.scope AND m.order_key=NEW.key) AND NEW.reset=0 AND NEW.shipped_qty>0 AND NOT EXISTS(SELECT 1 FROM print_jobs j WHERE j.scope=NEW.scope AND j.shop=NEW.shop AND j.order_id=NEW.order_id
  AND (j.accounting_mode<>'sku' OR NEW.key IN (SELECT value FROM json_each(j.member_keys))))
BEGIN
 INSERT INTO order_stocks(scope,order_key,sales_code,stock_code,deducted_qty,reset,updated_at)
 SELECT NEW.scope,NEW.key,NEW.code,r.stock_code,COALESCE(r.allocated_qty,NEW.shipped_qty)*r.per_unit,0,NEW.updated_at
 FROM order_effective_rules r JOIN physical_stocks s ON s.scope=r.scope AND s.code=r.stock_code JOIN products p ON p.scope=r.scope AND p.code=r.sales_code
 WHERE r.scope=NEW.scope AND r.sales_code=NEW.code AND r.order_key=NEW.key AND p.stock_mode='recipe' AND p.tracking_enabled=1 AND s.archived=0 AND s.quantity IS NOT NULL AND s.count_at>=COALESCE(p.tracking_at,0)
 AND ((r.ignore_cutoff=1 AND COALESCE((SELECT import_test_mode FROM warehouse_settings WHERE scope=NEW.scope),0)=1) OR (NEW.status IN ('已发货','已完成') AND COALESCE((SELECT active_test_import FROM warehouse_settings WHERE scope=NEW.scope),0)=1) OR (p.recipe_at<=COALESCE(NEW.shipped_at,NEW.order_time) AND s.count_at<COALESCE(NEW.shipped_at,NEW.order_time)))
 ON CONFLICT(scope,order_key,stock_code) DO UPDATE SET deducted_qty=MAX(order_stocks.deducted_qty,excluded.deducted_qty),reset=0,updated_at=excluded.updated_at;
END;

DROP TRIGGER physical_stock_insert;
CREATE TRIGGER physical_stock_insert AFTER INSERT ON order_stocks
WHEN NEW.reset=0 AND NEW.deducted_qty>0 AND NOT EXISTS(SELECT 1 FROM orders o JOIN print_jobs j ON j.scope=o.scope AND j.shop=o.shop AND j.order_id=o.order_id WHERE o.scope=NEW.scope AND o.key=NEW.order_key
  AND (j.accounting_mode<>'sku' OR NEW.order_key IN (SELECT value FROM json_each(j.member_keys))))
BEGIN
 UPDATE physical_stocks SET quantity=quantity-NEW.deducted_qty,updated_at=NEW.updated_at WHERE scope=NEW.scope AND code=NEW.stock_code AND quantity IS NOT NULL;
 INSERT INTO movements(scope,id,code,kind,type,delta,note,at,reference,unit) VALUES(NEW.scope,lower(hex(randomblob(16))),NEW.stock_code,'physical',CASE WHEN COALESCE((SELECT unit FROM physical_stocks WHERE scope=NEW.scope AND code=NEW.stock_code),'张')='张' THEN '纸张订单扣减' ELSE '实物订单扣减' END,-NEW.deducted_qty,'销售编码 '||NEW.sales_code||' · 订单 '||COALESCE((SELECT order_id FROM orders WHERE scope=NEW.scope AND key=NEW.order_key),NEW.order_key),NEW.updated_at,NEW.order_key,COALESCE((SELECT unit FROM physical_stocks WHERE scope=NEW.scope AND code=NEW.stock_code),'张'));
END;

DROP TRIGGER physical_stock_update;
CREATE TRIGGER physical_stock_update AFTER UPDATE ON order_stocks
WHEN NEW.reset=0 AND NEW.deducted_qty!=OLD.deducted_qty AND NOT EXISTS(SELECT 1 FROM orders o JOIN print_jobs j ON j.scope=o.scope AND j.shop=o.shop AND j.order_id=o.order_id WHERE o.scope=NEW.scope AND o.key=NEW.order_key
  AND (j.accounting_mode<>'sku' OR NEW.order_key IN (SELECT value FROM json_each(j.member_keys))))
BEGIN
 UPDATE physical_stocks SET quantity=quantity-(NEW.deducted_qty-OLD.deducted_qty),updated_at=NEW.updated_at WHERE scope=NEW.scope AND code=NEW.stock_code AND quantity IS NOT NULL;
 INSERT INTO movements(scope,id,code,kind,type,delta,note,at,reference,unit) VALUES(NEW.scope,lower(hex(randomblob(16))),NEW.stock_code,'physical',CASE WHEN COALESCE((SELECT unit FROM physical_stocks WHERE scope=NEW.scope AND code=NEW.stock_code),'张')='张' THEN '纸张订单扣减' ELSE '实物订单扣减' END,-(NEW.deducted_qty-OLD.deducted_qty),'销售编码 '||NEW.sales_code||' · 订单 '||COALESCE((SELECT order_id FROM orders WHERE scope=NEW.scope AND key=NEW.order_key),NEW.order_key),NEW.updated_at,NEW.order_key,COALESCE((SELECT unit FROM physical_stocks WHERE scope=NEW.scope AND code=NEW.stock_code),'张'));
END;

DROP TRIGGER print_direct_insert;
CREATE TRIGGER print_direct_insert AFTER INSERT ON orders
WHEN NEW.deducted_qty>0 AND EXISTS(SELECT 1 FROM print_jobs j WHERE j.scope=NEW.scope AND j.shop=NEW.shop AND j.order_id=NEW.order_id
  AND (j.accounting_mode<>'sku' OR NEW.key IN (SELECT value FROM json_each(j.member_keys))))
BEGIN UPDATE orders SET deducted_qty=0,reset=1 WHERE scope=NEW.scope AND key=NEW.key; END;

DROP TRIGGER print_direct_update;
CREATE TRIGGER print_direct_update AFTER UPDATE OF deducted_qty ON orders
WHEN NEW.deducted_qty>0 AND EXISTS(SELECT 1 FROM print_jobs j WHERE j.scope=NEW.scope AND j.shop=NEW.shop AND j.order_id=NEW.order_id
  AND (j.accounting_mode<>'sku' OR NEW.key IN (SELECT value FROM json_each(j.member_keys))))
BEGIN UPDATE orders SET deducted_qty=0,reset=1 WHERE scope=NEW.scope AND key=NEW.key; END;

DROP TRIGGER print_physical_insert;
CREATE TRIGGER print_physical_insert AFTER INSERT ON order_stocks
WHEN NEW.deducted_qty>0 AND EXISTS(SELECT 1 FROM orders o JOIN print_jobs j ON j.scope=o.scope AND j.shop=o.shop AND j.order_id=o.order_id WHERE o.scope=NEW.scope AND o.key=NEW.order_key
  AND (j.accounting_mode<>'sku' OR NEW.order_key IN (SELECT value FROM json_each(j.member_keys))))
BEGIN UPDATE order_stocks SET deducted_qty=0,reset=1 WHERE scope=NEW.scope AND order_key=NEW.order_key AND stock_code=NEW.stock_code; END;

DROP TRIGGER print_physical_update;
CREATE TRIGGER print_physical_update AFTER UPDATE OF deducted_qty ON order_stocks
WHEN NEW.deducted_qty>0 AND EXISTS(SELECT 1 FROM orders o JOIN print_jobs j ON j.scope=o.scope AND j.shop=o.shop AND j.order_id=o.order_id WHERE o.scope=NEW.scope AND o.key=NEW.order_key
  AND (j.accounting_mode<>'sku' OR NEW.order_key IN (SELECT value FROM json_each(j.member_keys))))
BEGIN UPDATE order_stocks SET deducted_qty=0,reset=1 WHERE scope=NEW.scope AND order_key=NEW.order_key AND stock_code=NEW.stock_code; END;
