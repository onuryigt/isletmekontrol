-- Merkez ofis muhasebesi ve şube ücret çizelgesi (Kardo üstünlük kapanış turu, k-merkez).
--
-- franchise_ledger_entries: genel merkez ile şube arasındaki cari hareket.
--   Artı tutar şubenin merkeze borcu, eksi alacağıdır. Mahsup ve ortak gider
--   dağıtımı aynı group_id ile birden çok satır açar.
-- franchise_statement_acks: şubenin dönem ekstresine onayı ya da itirazı.
-- franchise_fee_items: şubeye uygulanan tarihli ücret kalemleri.
-- franchise_fee_bills: dönem ücret faturası (taslak, kesildi, iptal).
-- franchise_fee_account_ids(): zamanlayıcının dönem sonu taslağı üreteceği
--   hesaplar (RLS'yi aşmadan yalnız kimlik döndürür).
--
-- Yıkıcı değildir. Geri almak için:
--   DROP FUNCTION franchise_fee_account_ids();
--   DROP TABLE "franchise_fee_bills", "franchise_fee_items", "franchise_statement_acks", "franchise_ledger_entries";

CREATE TABLE "franchise_ledger_entries" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "entry_date" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "group_id" UUID,
    "bill_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_by_name" TEXT NOT NULL,
    "voided_at" TIMESTAMP(3),
    "voided_by_name" TEXT,
    "void_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "franchise_ledger_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "franchise_ledger_entries_kind_check" CHECK ("kind" IN ('CHARGE', 'PAYMENT', 'TRANSFER', 'SHARED_COST', 'ADJUSTMENT', 'FEE_BILL')),
    CONSTRAINT "franchise_ledger_entries_amount_check" CHECK ("amount" <> 0),
    CONSTRAINT "franchise_ledger_entries_description_check" CHECK (length(btrim("description")) > 0)
);
CREATE INDEX "franchise_ledger_entries_account_id_branch_id_entry_date_idx" ON "franchise_ledger_entries"("account_id", "branch_id", "entry_date");
CREATE INDEX "franchise_ledger_entries_account_id_group_id_idx" ON "franchise_ledger_entries"("account_id", "group_id");
ALTER TABLE "franchise_ledger_entries" ADD CONSTRAINT "franchise_ledger_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "franchise_ledger_entries" ADD CONSTRAINT "franchise_ledger_entries_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "franchise_ledger_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "franchise_ledger_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "franchise_ledger_entries" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE TABLE "franchise_statement_acks" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "from_day" DATE NOT NULL,
    "to_day" DATE NOT NULL,
    "closing_balance" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "note" TEXT,
    "user_id" UUID NOT NULL,
    "user_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "franchise_statement_acks_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "franchise_statement_acks_status_check" CHECK ("status" IN ('CONFIRMED', 'DISPUTED')),
    CONSTRAINT "franchise_statement_acks_range_check" CHECK ("from_day" <= "to_day")
);
CREATE UNIQUE INDEX "franchise_statement_acks_branch_id_from_day_to_day_key" ON "franchise_statement_acks"("branch_id", "from_day", "to_day");
CREATE INDEX "franchise_statement_acks_account_id_branch_id_idx" ON "franchise_statement_acks"("account_id", "branch_id");
ALTER TABLE "franchise_statement_acks" ADD CONSTRAINT "franchise_statement_acks_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "franchise_statement_acks" ADD CONSTRAINT "franchise_statement_acks_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "franchise_statement_acks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "franchise_statement_acks" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "franchise_statement_acks" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE TABLE "franchise_fee_items" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "basis" TEXT NOT NULL,
    "rate_bp" INTEGER,
    "amount" INTEGER,
    "min_amount" INTEGER,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "created_by_id" UUID NOT NULL,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "franchise_fee_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "franchise_fee_items_kind_check" CHECK ("kind" IN ('ROYALTY', 'SERVICE', 'MARKETING', 'OTHER')),
    CONSTRAINT "franchise_fee_items_basis_check" CHECK (("basis" = 'PERCENT_NET' AND "amount" IS NULL AND ("rate_bp" IS NULL OR "rate_bp" BETWEEN 0 AND 5000))
        OR ("basis" = 'FIXED' AND "amount" IS NOT NULL AND "amount" >= 0 AND "rate_bp" IS NULL AND "min_amount" IS NULL)),
    CONSTRAINT "franchise_fee_items_rate_required_check" CHECK ("basis" <> 'PERCENT_NET' OR "rate_bp" IS NOT NULL OR "kind" = 'ROYALTY'),
    CONSTRAINT "franchise_fee_items_min_check" CHECK ("min_amount" IS NULL OR "min_amount" >= 0),
    CONSTRAINT "franchise_fee_items_range_check" CHECK ("valid_to" IS NULL OR "valid_from" <= "valid_to"),
    CONSTRAINT "franchise_fee_items_name_check" CHECK (length(btrim("name")) > 0)
);
CREATE INDEX "franchise_fee_items_account_id_branch_id_idx" ON "franchise_fee_items"("account_id", "branch_id");
ALTER TABLE "franchise_fee_items" ADD CONSTRAINT "franchise_fee_items_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "franchise_fee_items" ADD CONSTRAINT "franchise_fee_items_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "franchise_fee_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "franchise_fee_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "franchise_fee_items" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE TABLE "franchise_fee_bills" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "number" TEXT,
    "net_revenue" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,
    "lines" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "issued_at" TIMESTAMP(3),
    "issued_by_name" TEXT,
    "voided_at" TIMESTAMP(3),
    "void_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "franchise_fee_bills_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "franchise_fee_bills_status_check" CHECK ("status" IN ('DRAFT', 'ISSUED', 'VOID')),
    CONSTRAINT "franchise_fee_bills_range_check" CHECK ("period_start" <= "period_end"),
    CONSTRAINT "franchise_fee_bills_total_check" CHECK ("total" >= 0)
);
CREATE INDEX "franchise_fee_bills_account_id_period_start_idx" ON "franchise_fee_bills"("account_id", "period_start");
CREATE INDEX "franchise_fee_bills_account_id_branch_id_idx" ON "franchise_fee_bills"("account_id", "branch_id");
-- Aynı şube ve dönem için iptal edilmemiş tek fatura.
CREATE UNIQUE INDEX "franchise_fee_bills_live_key" ON "franchise_fee_bills"("branch_id", "period_start", "period_end") WHERE "status" <> 'VOID';
-- Kesilen faturanın numarası hesapta tekildir.
CREATE UNIQUE INDEX "franchise_fee_bills_number_key" ON "franchise_fee_bills"("account_id", "number") WHERE "number" IS NOT NULL;
ALTER TABLE "franchise_fee_bills" ADD CONSTRAINT "franchise_fee_bills_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "franchise_fee_bills" ADD CONSTRAINT "franchise_fee_bills_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "franchise_fee_bills" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "franchise_fee_bills" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "franchise_fee_bills" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Dönem sonu taslağı üretilecek hesaplar: arşivlenmemiş ücret kalemi olanlar.
CREATE FUNCTION franchise_fee_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT DISTINCT i."account_id" FROM "franchise_fee_items" i WHERE i."archived_at" IS NULL
  $$;
REVOKE ALL ON FUNCTION franchise_fee_account_ids() FROM PUBLIC;
