-- Dış programdan ürün, seçenek ve fiyat yazma (docs/sozlesme/dis-programdan-urun-yazma.md).
-- Yalnız yeni tablo ekler. Bağlanılan tabloların kilidi (yabancı anahtar için) kısa beklenir; okuma ve satış durmaz.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, api_keys, pos_menu_items, pos_option_groups, pos_options IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Katalog tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

-- Dış programın ürün, seçim grubu ve seçenek kodu. Ürün ve grup kodu işletmede (scope_id), seçenek kodu grubunda tekildir.
CREATE TABLE pos_external_codes (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  kind text NOT NULL,
  scope_id uuid NOT NULL,
  external_id text NOT NULL,
  item_id uuid,
  group_id uuid,
  option_id uuid,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pos_external_codes_target_check CHECK (
    num_nonnulls(item_id, group_id, option_id) = 1
    AND kind = CASE WHEN item_id IS NOT NULL THEN 'ITEM' WHEN group_id IS NOT NULL THEN 'GROUP' ELSE 'OPTION' END),
  CONSTRAINT pos_external_codes_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_external_codes_item_fkey FOREIGN KEY (account_id, item_id) REFERENCES pos_menu_items(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_external_codes_group_fkey FOREIGN KEY (account_id, group_id) REFERENCES pos_option_groups(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_external_codes_option_fkey FOREIGN KEY (account_id, option_id) REFERENCES pos_options(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX pos_external_codes_account_id_kind_scope_id_external_id_key ON pos_external_codes(account_id, kind, scope_id, external_id);
CREATE UNIQUE INDEX pos_external_codes_item_id_key ON pos_external_codes(item_id);
CREATE UNIQUE INDEX pos_external_codes_group_id_key ON pos_external_codes(group_id);
CREATE UNIQUE INDEX pos_external_codes_option_id_key ON pos_external_codes(option_id);
ALTER TABLE pos_external_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_external_codes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_external_codes
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Yanıtı ulaşmayan istek yeniden gönderilince ikinci kez uygulanmaz: ilk yanıt buradan döner.
CREATE TABLE api_write_requests (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  key_id uuid NOT NULL,
  request_id text NOT NULL,
  body_hash text NOT NULL,
  response jsonb NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT api_write_requests_key_fkey FOREIGN KEY (account_id, key_id) REFERENCES api_keys(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX api_write_requests_account_id_key_id_request_id_key ON api_write_requests(account_id, key_id, request_id);
CREATE INDEX api_write_requests_created_at_idx ON api_write_requests(created_at);
ALTER TABLE api_write_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_write_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON api_write_requests
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE FUNCTION api_write_requests_prune(before timestamp)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS
  $$
  DECLARE n integer;
  BEGIN
    DELETE FROM api_write_requests WHERE id IN (SELECT id FROM api_write_requests WHERE created_at < before ORDER BY created_at LIMIT 10000);
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
  END
  $$;
REVOKE ALL ON FUNCTION api_write_requests_prune(timestamp) FROM PUBLIC;
