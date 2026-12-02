CREATE TABLE order_sku_matches (
 scope TEXT NOT NULL,
 source_key TEXT NOT NULL,
 target_key TEXT NOT NULL,
 sales_code TEXT NOT NULL,
 operator TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 PRIMARY KEY(scope,source_key),
 UNIQUE(scope,target_key)
);
