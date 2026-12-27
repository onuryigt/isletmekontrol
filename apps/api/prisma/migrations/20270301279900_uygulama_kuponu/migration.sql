-- Üye tek kullanımlık kodu uygulamadan kendi adına ekler (docs/sozlesme/uygulama-kuponlari.md). Eklenmemiş kod boş kalır.
-- Kilitler kısa beklenir; alınamazsa eldekiler bırakılıp yeniden denenir, satış uzun süre beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_coupon_codes IN ACCESS EXCLUSIVE MODE;
      LOCK TABLE loyalty_members IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Kupon tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_coupon_codes
  ADD COLUMN member_id uuid,
  ADD COLUMN claimed_at timestamp(3),
  ADD CONSTRAINT pos_coupon_codes_member_id_fkey FOREIGN KEY (member_id) REFERENCES loyalty_members(id) ON DELETE SET NULL;
CREATE INDEX pos_coupon_codes_member_id_idx ON pos_coupon_codes(member_id) WHERE member_id IS NOT NULL;
