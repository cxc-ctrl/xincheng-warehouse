-- A verified, continuously tracked shared stock can retain its physical count
-- when a sales SKU starts tracking later. Approval is for these exact dates.
CREATE TABLE recipe_stock_count_reuse (
 scope TEXT NOT NULL,
 sales_code TEXT NOT NULL,
 stock_code TEXT NOT NULL,
 tracking_at INTEGER NOT NULL,
 count_at INTEGER NOT NULL CHECK(count_at<tracking_at),
 confirmed_at INTEGER NOT NULL,
 PRIMARY KEY(scope,sales_code,stock_code),
 FOREIGN KEY(scope,sales_code) REFERENCES products(scope,code) ON DELETE CASCADE,
 FOREIGN KEY(scope,stock_code) REFERENCES physical_stocks(scope,code) ON DELETE CASCADE
);

DROP TRIGGER physical_order_insert;
CREATE TRIGGER physical_order_insert AFTER INSERT ON orders
WHEN NOT EXISTS(SELECT 1 FROM manual_outbound_links m WHERE m.scope=NEW.scope AND m.order_key=NEW.key) AND NEW.reset=0 AND NEW.shipped_qty>0 AND NOT EXISTS(SELECT 1 FROM print_jobs j WHERE j.scope=NEW.scope AND j.shop=NEW.shop AND j.order_id=NEW.order_id
  AND (j.accounting_mode<>'sku' OR NEW.key IN (SELECT value FROM json_each(j.member_keys))))
BEGIN
 INSERT INTO order_stocks(scope,order_key,sales_code,stock_code,deducted_qty,reset,updated_at)
 SELECT NEW.scope,NEW.key,NEW.code,r.stock_code,COALESCE(r.allocated_qty,NEW.shipped_qty)*r.per_unit,0,NEW.updated_at
 FROM order_effective_rules r JOIN physical_stocks s ON s.scope=r.scope AND s.code=r.stock_code JOIN products p ON p.scope=r.scope AND p.code=r.sales_code
 WHERE r.scope=NEW.scope AND r.sales_code=NEW.code AND r.order_key=NEW.key AND p.stock_mode='recipe' AND p.tracking_enabled=1 AND s.archived=0 AND s.quantity IS NOT NULL
 AND (s.count_at>=COALESCE(p.tracking_at,0) OR (NEW.status IN ('已发货','已完成') AND COALESCE(NEW.shipped_at,NEW.order_time)>=p.tracking_at
  AND EXISTS(SELECT 1 FROM recipe_stock_count_reuse a WHERE a.scope=p.scope AND a.sales_code=p.code AND a.stock_code=s.code AND a.tracking_at=p.tracking_at AND a.count_at=s.count_at)))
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
 WHERE r.scope=NEW.scope AND r.sales_code=NEW.code AND r.order_key=NEW.key AND p.stock_mode='recipe' AND p.tracking_enabled=1 AND s.archived=0 AND s.quantity IS NOT NULL
 AND (s.count_at>=COALESCE(p.tracking_at,0) OR (NEW.status IN ('已发货','已完成') AND COALESCE(NEW.shipped_at,NEW.order_time)>=p.tracking_at
  AND EXISTS(SELECT 1 FROM recipe_stock_count_reuse a WHERE a.scope=p.scope AND a.sales_code=p.code AND a.stock_code=s.code AND a.tracking_at=p.tracking_at AND a.count_at=s.count_at)))
 AND ((r.ignore_cutoff=1 AND COALESCE((SELECT import_test_mode FROM warehouse_settings WHERE scope=NEW.scope),0)=1) OR (NEW.status IN ('已发货','已完成') AND COALESCE((SELECT active_test_import FROM warehouse_settings WHERE scope=NEW.scope),0)=1) OR (p.recipe_at<=COALESCE(NEW.shipped_at,NEW.order_time) AND s.count_at<COALESCE(NEW.shipped_at,NEW.order_time)))
 ON CONFLICT(scope,order_key,stock_code) DO UPDATE SET deducted_qty=MAX(order_stocks.deducted_qty,excluded.deducted_qty),reset=0,updated_at=excluded.updated_at;
END;
