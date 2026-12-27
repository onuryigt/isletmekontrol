-- Yeniden açılan günün ikinci gün sonu ayrı bir Z kaydıdır. Yazar kasası olmayan şubede iki kaydın da
-- Z numarası boştur; bölüm numarası onları ayırır. Dışarıdan gelen raporlar hep 1. bölümdür, kuralları değişmez.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir. Satış bu sırada durmaz.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_day_closes IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Gereken tablolar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE "pos_day_closes" ADD COLUMN "part" INTEGER NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX "pos_day_closes_part_key" ON "pos_day_closes"
  ("branch_id", "business_date", COALESCE("source_id", '00000000-0000-0000-0000-000000000000'::uuid), COALESCE("z_no", ''), "part");
DROP INDEX "pos_day_closes_identity_key";
