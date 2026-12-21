-- Muhasebe programına aktarım (WEGS, Paraşüt, WeFact ve deneme sağlayıcısı):
-- şube ayarı (mühürlü anahtar), ödeme yöntemi eşlemesi, adisyon başına tekil
-- aktarım kaydı ve aktarım günlüğü. Gerçek sağlayıcıya gönderim yoktur.

CREATE TABLE pos_accounting_settings (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  business_id UUID NOT NULL,
  branch_id UUID NOT NULL,
  provider TEXT NOT NULL DEFAULT 'NONE' CHECK (provider IN ('NONE','FAKE','WEGS','PARASUT','WEFACT')),
  api_key_sealed TEXT,
  auto_hourly BOOLEAN NOT NULL DEFAULT false,
  transfer_from DATE NOT NULL DEFAULT CURRENT_DATE,
  last_test_at TIMESTAMP(3),
  last_test_ok BOOLEAN,
  last_test_message TEXT,
  last_run_at TIMESTAMP(3),
  updated_by UUID,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  UNIQUE (account_id, branch_id),
  CHECK (NOT auto_hourly OR provider <> 'NONE')
);
CREATE INDEX pos_accounting_settings_account_id_idx ON pos_accounting_settings(account_id);
ALTER TABLE pos_accounting_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_accounting_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_accounting_settings
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE TABLE pos_accounting_mappings (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL,
  method_key TEXT NOT NULL CHECK (length(method_key) BETWEEN 1 AND 60),
  transfer_type TEXT NOT NULL CHECK (transfer_type IN ('CASH','CARD','TRANSFER','ACCOUNT','MEAL_CARD','SKIP')),
  target_kind TEXT CHECK (target_kind IN ('KASA','BANKA')),
  target_code TEXT CHECK (target_code IS NULL OR length(target_code) BETWEEN 1 AND 40),
  target_name TEXT CHECK (target_name IS NULL OR length(target_name) <= 80),
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  UNIQUE (account_id, branch_id, method_key),
  CHECK (transfer_type IN ('ACCOUNT','SKIP') OR (target_kind IS NOT NULL AND target_code IS NOT NULL))
);
CREATE INDEX pos_accounting_mappings_account_id_idx ON pos_accounting_mappings(account_id);
ALTER TABLE pos_accounting_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_accounting_mappings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_accounting_mappings
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE TABLE pos_accounting_runs (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL,
  trigger TEXT NOT NULL CHECK (trigger IN ('AUTO','MANUAL')),
  provider TEXT NOT NULL,
  started_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TIMESTAMP(3),
  total INTEGER NOT NULL DEFAULT 0,
  sent INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  message TEXT,
  actor_id UUID,
  actor_name TEXT,
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX pos_accounting_runs_account_id_branch_id_started_at_idx ON pos_accounting_runs(account_id, branch_id, started_at);
ALTER TABLE pos_accounting_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_accounting_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_accounting_runs
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Adisyon başına tekil kayıt: seq 0 satış, seq n adisyonun n. iadesi.
CREATE TABLE pos_accounting_transfers (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL,
  ticket_id UUID NOT NULL,
  seq INTEGER NOT NULL DEFAULT 0 CHECK (seq >= 0),
  kind TEXT NOT NULL CHECK (kind IN ('SALE','REFUND')),
  status TEXT NOT NULL CHECK (status IN ('OK','FAILED')),
  provider TEXT NOT NULL,
  ticket_number INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  items JSONB NOT NULL DEFAULT '[]',
  external_ref TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 1,
  run_id UUID,
  sent_at TIMESTAMP(3),
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (account_id, ticket_id) REFERENCES pos_tickets(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  UNIQUE (account_id, ticket_id, seq)
);
CREATE INDEX pos_accounting_transfers_account_id_branch_id_status_idx ON pos_accounting_transfers(account_id, branch_id, status);
CREATE INDEX pos_accounting_transfers_account_id_branch_id_updated_at_idx ON pos_accounting_transfers(account_id, branch_id, updated_at);
ALTER TABLE pos_accounting_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_accounting_transfers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_accounting_transfers
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Zamanlayıcı hesap seçmeden yalnız otomatik aktarımı açık hesapları görür.
CREATE FUNCTION pos_accounting_due_accounts() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT account_id FROM pos_accounting_settings WHERE auto_hourly AND provider <> 'NONE'
$$;
REVOKE ALL ON FUNCTION pos_accounting_due_accounts() FROM PUBLIC;
