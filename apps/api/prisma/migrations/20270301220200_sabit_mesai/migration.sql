-- Kişinin sabit haftalık mesaisi ve her satırın haftalık sonucu. Yalnız yeni tablo ekler.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE memberships, branches, accounts IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Personel tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE fixed_shifts (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  weekday integer NOT NULL,
  start_minute integer NOT NULL,
  end_minute integer NOT NULL,
  creates_shift boolean NOT NULL DEFAULT true,
  note text,
  station_id uuid,
  task_title text,
  task_description text,
  starts_on date NOT NULL,
  ends_on date,
  paused_at timestamp(3),
  created_by_id uuid NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  CONSTRAINT fixed_shifts_values_check CHECK (
    weekday BETWEEN 1 AND 7
    AND start_minute BETWEEN 0 AND 1439
    AND end_minute BETWEEN 0 AND 1440
    AND start_minute <> end_minute
    AND (creates_shift OR task_title IS NOT NULL)
    AND (ends_on IS NULL OR ends_on >= starts_on)),
  CONSTRAINT fixed_shifts_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fixed_shifts_account_id_branch_id_fkey FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fixed_shifts_account_id_membership_id_fkey FOREIGN KEY (account_id, membership_id) REFERENCES memberships(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX fixed_shifts_account_id_id_key ON fixed_shifts(account_id, id);
CREATE INDEX fixed_shifts_account_id_idx ON fixed_shifts(account_id);
CREATE INDEX fixed_shifts_branch_id_idx ON fixed_shifts(branch_id);
CREATE INDEX fixed_shifts_membership_id_idx ON fixed_shifts(membership_id);
ALTER TABLE fixed_shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE fixed_shifts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON fixed_shifts
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE TABLE fixed_shift_weeks (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  fixed_shift_id uuid NOT NULL,
  week_start date NOT NULL,
  outcome text NOT NULL,
  reasons text[] NOT NULL DEFAULT ARRAY[]::text[],
  starts_at timestamp(3) NOT NULL,
  ends_at timestamp(3) NOT NULL,
  shift_id uuid,
  note text,
  station_id uuid,
  task_id uuid,
  task_title text,
  task_description text,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fixed_shift_weeks_values_check CHECK (outcome IN ('CREATED', 'SKIPPED') AND extract(isodow FROM week_start) = 1),
  CONSTRAINT fixed_shift_weeks_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fixed_shift_weeks_account_id_fixed_shift_id_fkey FOREIGN KEY (account_id, fixed_shift_id) REFERENCES fixed_shifts(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
-- Bir satır bir hafta için tek sonuç üretir.
CREATE UNIQUE INDEX fixed_shift_weeks_fixed_shift_id_week_start_key ON fixed_shift_weeks(fixed_shift_id, week_start);
CREATE INDEX fixed_shift_weeks_account_id_idx ON fixed_shift_weeks(account_id);
ALTER TABLE fixed_shift_weeks ENABLE ROW LEVEL SECURITY;
ALTER TABLE fixed_shift_weeks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON fixed_shift_weeks
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Zamanlayıcı: çalışan sabit mesaisi olan, kullanılabilir hesaplar.
CREATE FUNCTION fixed_shift_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT DISTINCT f.account_id FROM fixed_shifts f
    JOIN accounts a ON a.id = f.account_id
    WHERE f.paused_at IS NULL AND (f.ends_on IS NULL OR f.ends_on >= CURRENT_DATE - 1) AND a.status IN ('TRIAL', 'ACTIVE')
  $$;
REVOKE ALL ON FUNCTION fixed_shift_account_ids() FROM PUBLIC;
