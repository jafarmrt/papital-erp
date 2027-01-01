-- v12 evaluation: the register of fixed assets and their monthly depreciation.
--
-- fixed_asset_groups: the ledger account of a kind of asset and of its accumulated depreciation, its usual useful life and the
-- cost from which something is kept as an asset.
-- fixed_assets: one row per asset. Its cost is money already in the books (fixed_asset_vouchers names the vouchers), or, for
-- an asset older than the books, its own opening voucher. first_month is the first month depreciated here.
-- fixed_asset_depreciation_runs / fixed_asset_depreciations: one voucher, and the amount of each asset and month in it. A month
-- of an asset is depreciated once.
-- New tables and four accounts only; no existing row is read or changed.
-- Runs inside the Drizzle migrator transaction.

CREATE TABLE IF NOT EXISTS fixed_asset_groups (
  id serial PRIMARY KEY,
  name text NOT NULL,
  asset_account_id integer NOT NULL REFERENCES accounts(id),
  accumulated_account_id integer NOT NULL REFERENCES accounts(id),
  useful_life_months integer NOT NULL,
  min_cost numeric(18, 4) NOT NULL DEFAULT 0,
  is_active integer NOT NULL DEFAULT 1,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_fixed_asset_groups_name CHECK (btrim(name) <> ''),
  CONSTRAINT chk_fixed_asset_groups_accounts CHECK (asset_account_id <> accumulated_account_id),
  CONSTRAINT chk_fixed_asset_groups_useful_life CHECK (useful_life_months BETWEEN 1 AND 600),
  CONSTRAINT chk_fixed_asset_groups_min_cost CHECK (min_cost >= 0),
  CONSTRAINT chk_fixed_asset_groups_is_active_flag CHECK (is_active = ANY (ARRAY[0, 1]))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_fixed_asset_groups_name ON fixed_asset_groups (name);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_fixed_asset_groups_asset_account_id ON fixed_asset_groups (asset_account_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_fixed_asset_groups_accumulated_account_id ON fixed_asset_groups (accumulated_account_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS fixed_assets (
  id serial PRIMARY KEY,
  name text NOT NULL,
  note text NOT NULL DEFAULT '',
  group_id integer NOT NULL REFERENCES fixed_asset_groups(id),
  purchase_date text NOT NULL,
  cost numeric(18, 4) NOT NULL,
  opening_accumulated numeric(18, 4) NOT NULL DEFAULT 0,
  useful_life_months integer NOT NULL,
  first_month text NOT NULL,
  opening_voucher_id integer REFERENCES journal_vouchers(id),
  status text NOT NULL DEFAULT 'active',
  disposal_date text,
  disposal_kind text,
  disposal_proceeds numeric(18, 4),
  disposal_accumulated numeric(18, 4),
  disposal_reason text NOT NULL DEFAULT '',
  disposal_voucher_id integer REFERENCES journal_vouchers(id),
  created_by_id integer REFERENCES users(id),
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  registered_on text NOT NULL,
  is_deleted integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT chk_fixed_assets_name CHECK (btrim(name) <> ''),
  CONSTRAINT chk_fixed_assets_purchase_date_datefmt CHECK (erp_date_text_ok(purchase_date, 'iso'::text)),
  CONSTRAINT chk_fixed_assets_registered_on_datefmt CHECK (erp_date_text_ok(registered_on, 'iso'::text)),
  CONSTRAINT chk_fixed_assets_disposal_date_datefmt CHECK (erp_date_text_ok(disposal_date, 'iso'::text)),
  CONSTRAINT chk_fixed_assets_cost CHECK (cost > 0),
  CONSTRAINT chk_fixed_assets_opening_accumulated CHECK (opening_accumulated >= 0 AND opening_accumulated <= cost),
  CONSTRAINT chk_fixed_assets_useful_life CHECK (useful_life_months BETWEEN 1 AND 600),
  CONSTRAINT chk_fixed_assets_first_month CHECK (first_month ~ '^[0-9]{4}/(0[1-9]|1[0-2])$'),
  CONSTRAINT chk_fixed_assets_status CHECK (status IN ('active', 'disposed')),
  CONSTRAINT chk_fixed_assets_disposal CHECK (
    (status = 'active' AND num_nonnulls(disposal_date, disposal_kind, disposal_proceeds, disposal_accumulated, disposal_voucher_id) = 0)
    OR (status = 'disposed' AND num_nonnulls(disposal_date, disposal_kind, disposal_proceeds, disposal_accumulated) = 4
        AND disposal_kind IN ('sale', 'retired') AND disposal_proceeds >= 0)
  ),
  CONSTRAINT chk_fixed_assets_is_deleted_flag CHECK (is_deleted = ANY (ARRAY[0, 1]))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_fixed_assets_group_id ON fixed_assets (group_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_fixed_assets_purchase_date ON fixed_assets (purchase_date, id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_fixed_assets_opening_voucher ON fixed_assets (opening_voucher_id) WHERE opening_voucher_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_fixed_assets_disposal_voucher ON fixed_assets (disposal_voucher_id) WHERE disposal_voucher_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_fixed_assets_created_by_id ON fixed_assets (created_by_id) WHERE created_by_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS fixed_asset_vouchers (
  id serial PRIMARY KEY,
  asset_id integer NOT NULL REFERENCES fixed_assets(id),
  kind text NOT NULL,
  voucher_id integer NOT NULL REFERENCES journal_vouchers(id),
  account_id integer NOT NULL REFERENCES accounts(id),
  amount numeric(18, 4) NOT NULL,
  is_deleted integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_fixed_asset_vouchers_kind CHECK (kind IN ('purchase', 'sale')),
  CONSTRAINT chk_fixed_asset_vouchers_amount CHECK (amount > 0),
  CONSTRAINT chk_fixed_asset_vouchers_is_deleted_flag CHECK (is_deleted = ANY (ARRAY[0, 1]))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_fixed_asset_vouchers_voucher ON fixed_asset_vouchers (voucher_id, account_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_fixed_asset_vouchers_asset_id ON fixed_asset_vouchers (asset_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_fixed_asset_vouchers_account_id ON fixed_asset_vouchers (account_id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_fixed_asset_vouchers_asset_voucher ON fixed_asset_vouchers (asset_id, kind, voucher_id) WHERE is_deleted = 0;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS fixed_asset_depreciation_runs (
  id serial PRIMARY KEY,
  month text NOT NULL,
  amount numeric(18, 4) NOT NULL,
  is_automatic integer NOT NULL DEFAULT 0,
  voucher_id integer REFERENCES journal_vouchers(id),
  status text NOT NULL DEFAULT 'active',
  void_reason text NOT NULL DEFAULT '',
  voided_at timestamptz,
  voided_by_id integer REFERENCES users(id),
  created_by_id integer REFERENCES users(id),
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_fixed_asset_depreciation_runs_month CHECK (month ~ '^[0-9]{4}/(0[1-9]|1[0-2])$'),
  CONSTRAINT chk_fixed_asset_depreciation_runs_amount CHECK (amount > 0),
  CONSTRAINT chk_fixed_asset_depreciation_runs_status CHECK (status IN ('active', 'voided')),
  CONSTRAINT chk_fixed_asset_depreciation_runs_is_automatic_flag CHECK (is_automatic = ANY (ARRAY[0, 1]))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_fixed_asset_depreciation_runs_month ON fixed_asset_depreciation_runs (month, id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_fixed_asset_depreciation_runs_voucher ON fixed_asset_depreciation_runs (voucher_id) WHERE voucher_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_fixed_asset_depreciation_runs_voided_by_id ON fixed_asset_depreciation_runs (voided_by_id) WHERE voided_by_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_fixed_asset_depreciation_runs_created_by_id ON fixed_asset_depreciation_runs (created_by_id) WHERE created_by_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS fixed_asset_depreciations (
  id serial PRIMARY KEY,
  run_id integer NOT NULL REFERENCES fixed_asset_depreciation_runs(id),
  asset_id integer NOT NULL REFERENCES fixed_assets(id),
  month text NOT NULL,
  amount numeric(18, 4) NOT NULL,
  is_deleted integer NOT NULL DEFAULT 0,
  CONSTRAINT chk_fixed_asset_depreciations_month CHECK (month ~ '^[0-9]{4}/(0[1-9]|1[0-2])$'),
  CONSTRAINT chk_fixed_asset_depreciations_amount CHECK (amount > 0),
  CONSTRAINT chk_fixed_asset_depreciations_is_deleted_flag CHECK (is_deleted = ANY (ARRAY[0, 1]))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS uq_fixed_asset_depreciations_asset_month ON fixed_asset_depreciations (asset_id, month) WHERE is_deleted = 0;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_fixed_asset_depreciations_asset_id ON fixed_asset_depreciations (asset_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_fixed_asset_depreciations_run_id ON fixed_asset_depreciations (run_id);
--> statement-breakpoint
-- The accounts depreciation needs and the chart had not, for an install whose chart already has their general accounts; a new
-- install gets them from the standard chart. An install that already uses one of these codes keeps its account (the mapping
-- page can point the concept elsewhere), as migration 0009 does for 3208.
INSERT INTO accounts (code, name, level, parent_id, account_type, nature, is_system, is_active, is_deleted)
SELECT wanted.code, wanted.name, 'subsidiary', parent.id, wanted.account_type, wanted.nature, 1, 1, 0
FROM (VALUES
  ('2103', '21', 'استهلاک انباشته ابزارآلات و قالب‌ها', 'asset', 'credit'),
  ('5205', '52', 'سود فروش دارایی ثابت', 'revenue', 'credit'),
  ('7015', '70', 'هزینه استهلاک دارایی‌های ثابت', 'expense', 'debit'),
  ('7016', '70', 'زیان فروش و کنار گذاشتن دارایی ثابت', 'expense', 'debit')
) AS wanted(code, parent_code, name, account_type, nature)
JOIN LATERAL (
  SELECT id FROM accounts WHERE code = wanted.parent_code AND is_deleted = 0 ORDER BY id LIMIT 1
) parent ON true
WHERE NOT EXISTS (SELECT 1 FROM accounts existing WHERE existing.code = wanted.code AND existing.is_deleted = 0)
ORDER BY wanted.code;
--> statement-breakpoint
-- The usual groups, for an install whose chart is already there; `seedFixedAssetGroups` gives a new install the same ones with
-- its chart. The useful lives and the least cost (40 million toman, in rials) are proposals the accountant changes on the page.
INSERT INTO fixed_asset_groups (name, asset_account_id, accumulated_account_id, useful_life_months, min_cost)
SELECT wanted.name, asset.id, accumulated.id, wanted.useful_life_months, 400000000
FROM (VALUES
  (1, 'ماشین‌آلات و تجهیزات', '2001', '2101', 120),
  (2, 'ابزار و قالب', '2002', '2103', 60),
  (3, 'اثاثیه اداری', '2003', '2102', 60),
  (4, 'رایانه و تجهیزات دیجیتال', '2003', '2102', 36)
) AS wanted(position, name, asset_code, accumulated_code, useful_life_months)
JOIN accounts asset ON asset.code = wanted.asset_code AND asset.is_deleted = 0 AND asset.account_type = 'asset' AND asset.nature IS DISTINCT FROM 'credit'
JOIN accounts accumulated ON accumulated.code = wanted.accumulated_code AND accumulated.is_deleted = 0 AND accumulated.account_type = 'asset' AND accumulated.nature = 'credit'
WHERE NOT EXISTS (SELECT 1 FROM fixed_asset_groups)
ORDER BY wanted.position
ON CONFLICT (name) DO NOTHING;
