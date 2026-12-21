-- u-ai: platform sağlayıcısı çağrıları için kredi ayırma (hata ve zaman aşımında
-- geri bırakılır) ve kendi anahtarda aylık harcama tavanı.
-- Ayırma satırı yalnız tutar ve kimlik taşır; istem, yanıt ve anahtar yazılmaz.
CREATE TABLE ai_call_holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL,
  feature text NOT NULL CHECK (feature IN ('ASSISTANT','DOCUMENT','SHIFT_EXPLAIN','INVOICE_READ')),
  model varchar(128) NOT NULL,
  credits integer NOT NULL CHECK (credits > 0),
  period text NOT NULL,
  state text NOT NULL DEFAULT 'reserved' CHECK (state IN ('reserved','charged','released')),
  charged integer CHECK (charged IS NULL OR charged >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '10 minutes',
  finished_at timestamptz,
  CHECK ((state = 'reserved') = (finished_at IS NULL))
);
CREATE INDEX ai_call_holds_active ON ai_call_holds(account_id, expires_at, period, membership_id) WHERE state = 'reserved';
ALTER TABLE ai_call_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_call_holds FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ai_call_holds
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Kendi anahtar: aylık tavan (ABD doları, kuruş/sent) ve milyon birim fiyatı (sent).
ALTER TABLE ai_own_keys
  ADD COLUMN monthly_cap_cents integer CHECK (monthly_cap_cents IS NULL OR monthly_cap_cents > 0),
  ADD COLUMN input_price_cents integer CHECK (input_price_cents IS NULL OR input_price_cents >= 0),
  ADD COLUMN output_price_cents integer CHECK (output_price_cents IS NULL OR output_price_cents >= 0),
  ADD COLUMN cap_warn_percent integer NOT NULL DEFAULT 80 CHECK (cap_warn_percent BETWEEN 1 AND 99),
  ADD COLUMN spend_period text,
  ADD COLUMN spend_micros bigint NOT NULL DEFAULT 0 CHECK (spend_micros >= 0),
  ADD COLUMN cap_warned text,
  ADD CONSTRAINT ai_own_keys_cap_prices CHECK (monthly_cap_cents IS NULL OR (input_price_cents IS NOT NULL AND output_price_cents IS NOT NULL));
