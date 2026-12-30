-- Yenilik notuna kapak görseli. Görsel ayrı tabloda durur; notlar okunurken yüklenmez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE release_notes IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Yenilik tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE release_notes ADD COLUMN cover_id UUID;

CREATE TABLE release_note_covers (
  id UUID NOT NULL,
  note_id UUID NOT NULL,
  data BYTEA NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT release_note_covers_pkey PRIMARY KEY (id),
  CONSTRAINT release_note_covers_note_id_fkey FOREIGN KEY (note_id) REFERENCES release_notes(id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX release_note_covers_note_id_key ON release_note_covers(note_id);

-- Kapak, notu görebilene açıktır: alt sorgu notların kendi okuma kuralından geçer. Yazma yalnız yönetimindir.
ALTER TABLE release_note_covers ENABLE ROW LEVEL SECURITY;
ALTER TABLE release_note_covers FORCE ROW LEVEL SECURITY;
CREATE POLICY note_read ON release_note_covers FOR SELECT USING (EXISTS (SELECT 1 FROM release_notes n WHERE n.id = note_id));
CREATE POLICY admin_insert ON release_note_covers FOR INSERT WITH CHECK (platform_is_admin());
CREATE POLICY admin_update ON release_note_covers FOR UPDATE USING (platform_is_admin()) WITH CHECK (platform_is_admin());
CREATE POLICY admin_delete ON release_note_covers FOR DELETE USING (platform_is_admin());
