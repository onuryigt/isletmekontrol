-- Anlaşmalı şirket / kurumsal yemek hesabı: satış ekranı cari hesabının
-- (ledger_parties + pos_account_entries) üstüne şirket kartı, çalışan kartı
-- ve çalışan bazında kullanım kaydı. Borç cari harekette tutulur; kullanım
-- tablosu yalnız "kim, hangi ay, ne kadar" sorusunun cevabıdır.

CREATE TABLE corporate_companies (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL,
  business_id UUID NOT NULL,
  party_id UUID NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
  tax_id TEXT CHECK (tax_id IS NULL OR tax_id ~ '^[0-9]{10,11}$'),
  tax_office TEXT CHECK (tax_office IS NULL OR length(tax_office) <= 80),
  contact_name TEXT CHECK (contact_name IS NULL OR length(contact_name) <= 120),
  contact_phone TEXT CHECK (contact_phone IS NULL OR length(contact_phone) <= 30),
  contact_email TEXT CHECK (contact_email IS NULL OR length(contact_email) <= 254),
  contract_start DATE,
  contract_end DATE,
  monthly_limit INTEGER CHECK (monthly_limit IS NULL OR monthly_limit > 0),
  employee_monthly_limit INTEGER CHECK (employee_monthly_limit IS NULL OR employee_monthly_limit > 0),
  daily_meal_limit INTEGER CHECK (daily_meal_limit IS NULL OR daily_meal_limit BETWEEN 1 AND 20),
  subsidy_type TEXT NOT NULL DEFAULT 'NONE' CHECK (subsidy_type IN ('NONE','PERCENT','FIXED')),
  subsidy_value INTEGER NOT NULL DEFAULT 0 CHECK (subsidy_value >= 0),
  over_limit TEXT NOT NULL DEFAULT 'APPROVAL' CHECK (over_limit IN ('REJECT','APPROVAL')),
  active BOOLEAN NOT NULL DEFAULT true,
  note TEXT CHECK (note IS NULL OR length(note) <= 500),
  created_by_name TEXT NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (contract_end IS NULL OR contract_start IS NULL OR contract_end >= contract_start),
  CHECK (subsidy_type <> 'PERCENT' OR subsidy_value BETWEEN 1 AND 10000),
  FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (account_id, party_id) REFERENCES ledger_parties(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  UNIQUE (account_id, id),
  UNIQUE (party_id)
);
CREATE INDEX corporate_companies_account_id_business_id_idx ON corporate_companies(account_id, business_id);
ALTER TABLE corporate_companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE corporate_companies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON corporate_companies
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE TABLE corporate_employees (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL,
  business_id UUID NOT NULL,
  company_id UUID NOT NULL,
  full_name TEXT NOT NULL CHECK (length(full_name) BETWEEN 1 AND 120),
  -- Kart ya da sicil kodu: büyük harfe çevrilmiş; işletmede benzersiz.
  code TEXT NOT NULL CHECK (code ~ '^[A-Z0-9._-]{2,40}$'),
  monthly_limit INTEGER CHECK (monthly_limit IS NULL OR monthly_limit > 0),
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (account_id, company_id) REFERENCES corporate_companies(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  UNIQUE (account_id, id),
  UNIQUE (business_id, code)
);
CREATE INDEX corporate_employees_account_id_company_id_idx ON corporate_employees(account_id, company_id);
ALTER TABLE corporate_employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE corporate_employees FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON corporate_employees
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Çalışanın cariye yazılan her harcaması (ödeme başına bir satır). Ödeme
-- silinir ya da iade edilirse cari hareket geri alınır; etkin tutar cari
-- hareketlerinden hesaplanır, bu satır silinmez.
CREATE TABLE corporate_meal_usages (
  id UUID PRIMARY KEY,
  account_id UUID NOT NULL,
  business_id UUID NOT NULL,
  company_id UUID NOT NULL,
  employee_id UUID NOT NULL,
  party_id UUID NOT NULL,
  branch_id UUID,
  ticket_id UUID,
  ticket_number INTEGER,
  payment_id UUID NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  business_date DATE NOT NULL,
  month TEXT NOT NULL CHECK (month ~ '^[0-9]{4}-[0-9]{2}$'),
  approval_id UUID,
  by_name TEXT,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (account_id, company_id) REFERENCES corporate_companies(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (account_id, employee_id) REFERENCES corporate_employees(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  UNIQUE (payment_id)
);
CREATE INDEX corporate_meal_usages_account_id_company_id_month_idx ON corporate_meal_usages(account_id, company_id, month);
CREATE INDEX corporate_meal_usages_account_id_employee_id_month_idx ON corporate_meal_usages(account_id, employee_id, month);
ALTER TABLE corporate_meal_usages ENABLE ROW LEVEL SECURITY;
ALTER TABLE corporate_meal_usages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON corporate_meal_usages
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
