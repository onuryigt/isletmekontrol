-- Veri API'si anahtarı: veri grubu (satış, personel, stok) izni ve geçiş süreli yenileme. Yalnız ekler.
-- Var olan anahtarların grubu boş kalır; bugünkü kapsamlarıyla çalışmaya devam ederler.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE api_keys IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'API anahtarları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE api_keys
  ADD COLUMN data_groups text[] NOT NULL DEFAULT '{}'
    CONSTRAINT api_keys_data_groups_check CHECK (data_groups <@ ARRAY['SALES','STAFF','STOCK']),
  ADD COLUMN rotated_from_id uuid;

-- Bir anahtar bir kez yenilenir: aynı anda gelen iki istek iki yeni anahtar açamaz.
CREATE UNIQUE INDEX api_keys_account_id_rotated_from_id_key ON api_keys(account_id, rotated_from_id);
