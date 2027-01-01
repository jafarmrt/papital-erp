-- v12: customer groups (docs/rules/crm.md «Customer Groups»):
-- customer_groups: the groups the reports tell apart (shops, end customers, companies, buyers of the site); is_site_default
-- marks the one group a party made by a site order gets, and at most one live group has it.
-- customers.group_id: the one group of a customer; NULL for none, and a supplier has none.
-- The four groups the owner named are made once. A customer whose every sales document came from an online order starts in the
-- site's group, unless a site account with group prices is linked to it; every other customer starts without a group, for the
-- owner to choose. Runs inside the Drizzle migrator transaction.
CREATE TABLE IF NOT EXISTS customer_groups (
  id serial PRIMARY KEY,
  name text NOT NULL,
  is_site_default integer NOT NULL DEFAULT 0,
  created_by_id integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  is_deleted integer NOT NULL DEFAULT 0,
  CONSTRAINT chk_customer_groups_name CHECK (btrim(name) <> ''),
  CONSTRAINT chk_customer_groups_is_site_default_flag CHECK (is_site_default = ANY (ARRAY[0, 1])),
  CONSTRAINT chk_customer_groups_is_deleted_flag CHECK (is_deleted = ANY (ARRAY[0, 1]))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_groups_name_active ON customer_groups (lower(btrim(name))) WHERE is_deleted = 0;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_groups_site_default ON customer_groups (is_site_default) WHERE is_site_default = 1 AND is_deleted = 0;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_customer_groups_created_by_id ON customer_groups (created_by_id) WHERE created_by_id IS NOT NULL;
--> statement-breakpoint
ALTER TABLE customers ADD COLUMN IF NOT EXISTS group_id integer REFERENCES customer_groups(id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_customers_group_id ON customers (group_id) WHERE group_id IS NOT NULL;
--> statement-breakpoint
INSERT INTO customer_groups (name, is_site_default)
SELECT seed.name, seed.is_site_default
FROM (VALUES ('فروشگاه‌ها', 0), ('مشتری‌های نهایی', 0), ('شرکت‌ها', 0), ('خریداران سایت', 1)) AS seed (name, is_site_default)
WHERE NOT EXISTS (SELECT 1 FROM customer_groups);
--> statement-breakpoint
UPDATE customers c SET group_id = g.id
FROM customer_groups g
WHERE g.is_site_default = 1 AND g.is_deleted = 0 AND c.group_id IS NULL AND c.is_deleted = 0
  AND COALESCE(NULLIF(c.party_type, ''), 'customer') = 'customer'
  AND EXISTS (
    SELECT 1 FROM documents d WHERE d.party_id = c.id AND d.type IN ('invoice', 'proforma')
      AND (EXISTS (SELECT 1 FROM woocommerce_order_logs w WHERE w.erp_document_id = d.id)
        OR EXISTS (SELECT 1 FROM storefront_orders so WHERE so.document_id = d.id)))
  AND NOT EXISTS (
    SELECT 1 FROM documents d WHERE d.party_id = c.id AND d.type IN ('invoice', 'proforma') AND d.is_deleted = 0
      AND NOT EXISTS (SELECT 1 FROM woocommerce_order_logs w WHERE w.erp_document_id = d.id)
      AND NOT EXISTS (SELECT 1 FROM storefront_orders so WHERE so.document_id = d.id))
  AND NOT EXISTS (SELECT 1 FROM storefront_buyer_accounts a WHERE a.customer_id = c.id AND a.group_id IS NOT NULL);
