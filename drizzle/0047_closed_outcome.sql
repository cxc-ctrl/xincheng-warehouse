-- Preserve the ERP shipment time, price and original print job for audit.
ALTER TABLE orders ADD COLUMN closed_outcome TEXT CHECK (closed_outcome IN ('unmade','printed','sent','returned'));
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN closed_return_ratio REAL CHECK (closed_return_ratio BETWEEN 0 AND 1);
