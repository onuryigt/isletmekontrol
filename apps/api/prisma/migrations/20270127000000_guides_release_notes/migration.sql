-- 51. aşama: rehber turu ilerlemesi, sürüm notları (yenilikler) ve okundu işareti.

CREATE TYPE "GuideStatus" AS ENUM ('STARTED', 'DONE', 'SKIPPED', 'SNOOZED', 'DISMISSED');
CREATE TYPE "ReleaseNoteKind" AS ENUM ('NEW', 'IMPROVEMENT', 'FIX');
CREATE TYPE "ReleaseNoteScope" AS ENUM ('PANEL', 'API');

CREATE TABLE "guide_progress" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "guide_key" TEXT NOT NULL,
    "status" "GuideStatus" NOT NULL,
    "step" INTEGER NOT NULL DEFAULT 0,
    "remind_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "guide_progress_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "guide_progress_step_check" CHECK ("step" BETWEEN 0 AND 50),
    CONSTRAINT "guide_progress_key_check" CHECK (char_length("guide_key") BETWEEN 1 AND 60)
);
CREATE UNIQUE INDEX "guide_progress_account_id_user_id_guide_key_key" ON "guide_progress"("account_id", "user_id", "guide_key");
CREATE INDEX "guide_progress_account_id_idx" ON "guide_progress"("account_id");
ALTER TABLE "guide_progress" ADD CONSTRAINT "guide_progress_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "guide_progress" ADD CONSTRAINT "guide_progress_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "release_notes" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "kind" "ReleaseNoteKind" NOT NULL,
    "scope" "ReleaseNoteScope" NOT NULL DEFAULT 'PANEL',
    "related_path" TEXT,
    "module_key" TEXT,
    "permission" TEXT,
    "breaking" BOOLEAN NOT NULL DEFAULT false,
    "effective_at" TIMESTAMP(3),
    "published_at" TIMESTAMP(3),
    "notified_at" TIMESTAMP(3),
    "notify" BOOLEAN NOT NULL DEFAULT false,
    "created_by_id" UUID,
    "created_by_name" TEXT,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "release_notes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "release_notes_slug_check" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    CONSTRAINT "release_notes_path_check" CHECK ("related_path" IS NULL OR "related_path" ~ '^/panel(/[A-Za-z0-9/_?=&-]*)?$')
);
CREATE UNIQUE INDEX "release_notes_slug_key" ON "release_notes"("slug");
CREATE INDEX "release_notes_published_at_idx" ON "release_notes"("published_at");

CREATE TABLE "release_note_reads" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "note_id" UUID NOT NULL,
    "read_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "release_note_reads_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "release_note_reads_account_id_user_id_note_id_key" ON "release_note_reads"("account_id", "user_id", "note_id");
CREATE INDEX "release_note_reads_account_id_idx" ON "release_note_reads"("account_id");
CREATE INDEX "release_note_reads_note_id_idx" ON "release_note_reads"("note_id");
ALTER TABLE "release_note_reads" ADD CONSTRAINT "release_note_reads_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "release_note_reads" ADD CONSTRAINT "release_note_reads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "release_note_reads" ADD CONSTRAINT "release_note_reads_note_id_fkey" FOREIGN KEY ("note_id") REFERENCES "release_notes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- İlk içerik: yayında olan özelliklerin sürüm notları (satır düzeyi güvenlik açılmadan önce yazılır).
INSERT INTO "release_notes" ("id", "slug", "title", "summary", "body", "kind", "scope", "related_path", "module_key", "permission", "published_at", "created_by_name", "updated_at") VALUES
(gen_random_uuid(), 'pano-donem-gorunumu', 'Genel bakışta dönem seçimi ve yeni kartlar',
 'Genel bakış artık bugün, dün, bu hafta, geçen hafta, bu ay ya da seçtiğiniz aralık için tek seçimle açılıyor.',
 'Seçtiğiniz dönem adreste kalır; sayfayı yenilediğinizde ya da bağlantıyı paylaştığınızda aynı görünüm açılır.

- Ciro, fiş sayısı, ortalama hesap ve personel maliyeti önceki dönemle farkıyla görünür.
- Son 8 haftanın satış eğilimi kısa bir özet cümlesiyle gelir.
- Şube şube personel maliyeti ve ciroya oranı tek tabloda.
- Stok nabzı ve son faturalar kartları ilgili modül açıksa görünür.
- Kasa verisinin ne zaman geldiği her şube için yazılır.', 'NEW', 'PANEL', '/panel', NULL, NULL, '2026-12-13 08:00:00', 'Ürün ekibi', CURRENT_TIMESTAMP),
(gen_random_uuid(), 'komut-paleti-ve-kayit-aramasi', 'Ara veya git: komut paleti',
 'Ctrl+K (Mac''te Cmd+K) ile her yerden sayfa, kişi, şube, görev ve fiş numarası arayabilirsiniz.',
 'Üst çubuktaki arama kutusu ya da Ctrl+K kısayolu komut paletini açar.

- Sayfalar yetkinize göre listelenir; görmediğiniz sayfa çıkmaz.
- Kişi, şube, işletme, görev ve fiş numarası aranır; modül açıksa cari, fatura ve stok kartı da.
- Her sonuç yalnızca yetkili olduğunuz şubelerden gelir.
- Ok tuşlarıyla gezip Enter ile açabilirsiniz.', 'NEW', 'PANEL', NULL, NULL, NULL, '2026-12-13 08:05:00', 'Ürün ekibi', CURRENT_TIMESTAMP),
(gen_random_uuid(), 'rehber-turlari', 'Sayfa rehberleri ve Rehberler sayfası',
 'Sayfaları adım adım tanıtan rehber turları geldi; geri dönebilir, sonra hatırlatabilir ya da kapatabilirsiniz.',
 'Rehberi olan sayfalarda üst çubukta Rehber düğmesi görünür.

- Tur yalnızca yetkili olduğunuz sayfaları gösterir.
- Her adımda Geri ve İleri vardır; "Sonra hatırlat" ertesi gün yeniden önerir.
- "Bir daha gösterme" öneriyi kapatır; düğmeyle yine başlatabilirsiniz.
- Rehberler sayfası hangi turu bitirdiğinizi gösterir; kurulum adımları da ilk bölümdedir.', 'NEW', 'PANEL', '/panel/rehberler', NULL, NULL, '2026-12-13 08:10:00', 'Ürün ekibi', CURRENT_TIMESTAMP),
(gen_random_uuid(), 'durum-akisi', 'Durum akışı: hesapta son olanlar',
 'Kim neyi ne zaman yaptı: işlem kaydından gelen akış türe, şubeye ve tarihe göre süzülebiliyor.',
 'Durum akışı, işlem kaydındaki satırları anlaşılır cümlelerle sıralar.

- Yalnızca görme yetkiniz olan türler ve şubeler listelenir.
- Tür, şube, kişi ve tarih aralığıyla süzebilir, sonucu Excel ya da CSV olarak indirebilirsiniz.
- Genel bakıştaki kart son olayları özetler.', 'NEW', 'PANEL', '/panel/akis', NULL, NULL, '2026-12-13 08:15:00', 'Ürün ekibi', CURRENT_TIMESTAMP),
(gen_random_uuid(), 'stok-recete-ve-sayim', 'Stok: reçete, satıştan düşüm, sayım ve transfer',
 'Ürün reçeteleri, satıştan stok düşümü, envanter sayımı ve depolar arası transfer stok modülüne eklendi.',
 'Satılan ürünler reçeteye göre stoktan düşer; maliyet reçete ve zorunlu seçeneklerden hesaplanır.

- Envanter sayımı onaylanana kadar stoğa dokunmaz; onay düzeltme hareketi yazar.
- Depolar arası transfer iki depoya da hareket olarak işlenir.
- Birim maliyetler ve tüketim raporu ayrı sayfalarda.', 'NEW', 'PANEL', '/panel/stok/receteler', 'STOCK', 'STOCK_VIEW', '2026-12-12 09:00:00', 'Ürün ekibi', CURRENT_TIMESTAMP),
(gen_random_uuid(), 'cari-ve-fatura', 'Cari hesaplar ve faturalar',
 'Tedarikçi ve müşteri işletme carileri, alış ve satış faturaları, ödeme eşleştirme ve KDV raporları geldi.',
 'Taslak fatura hiçbir bakiyeye ve stoğa dokunmaz; etkisi onayda oluşur.

- Vadesi geçen ve yaklaşan faturalar listede ayrı süzülür.
- Cari ekstresi yazdırılabilir.
- Etiketlerle fatura ve giderleri gruplayabilirsiniz.', 'NEW', 'PANEL', '/panel/finans/faturalar', 'FINANCE', 'FINANCE_VIEW', '2026-12-11 09:00:00', 'Ürün ekibi', CURRENT_TIMESTAMP),
(gen_random_uuid(), 'operasyon-denetimi', 'Operasyon denetimi',
 'Denetim formları, soru bankası, zamanlanmış denetimler ve şube karşılaştırmalı denetim raporu.',
 'Şube müdürü ya da bölge sorumlusu denetimi telefonundan yapar; kritik maddeler fotoğrafla kaydedilir.

- Başarısız maddeden tek dokunuşla düzeltici görev açılır.
- Denetim raporu şubeleri puanla karşılaştırır.', 'NEW', 'PANEL', '/panel/denetimler', NULL, 'INSPECTION_VIEW', '2026-12-10 09:00:00', 'Ürün ekibi', CURRENT_TIMESTAMP),
(gen_random_uuid(), 'satis-gonderme-api', 'Satış gönderme API''si: kuru deneme önerisi',
 'Kasa yazılımınızın satış gönderdiği API değişmedi; anahtarlar şube ve kaynak başına çalışmaya devam ediyor.',
 'Satış gönderme uçları geriye uyumludur. Anahtarınızı yenilemeniz gerekmez.

- Her anahtar yalnızca kendi kaynağına ve şubesine yazar.
- İptal edilen anahtar bir daha çalışmaz.', 'IMPROVEMENT', 'API', '/panel/satis-kaynaklari', 'SALES', 'SALES_MANAGE', '2026-12-09 09:00:00', 'Ürün ekibi', CURRENT_TIMESTAMP);

-- Hesap ayrımı.
ALTER TABLE "guide_progress" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "guide_progress" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "guide_progress"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "release_note_reads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "release_note_reads" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "release_note_reads"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Sürüm notu platformundur: yayımlanmış ve arşivlenmemiş not herkese açık,
-- taslak ve arşiv yalnızca platform yöneticisine; yazma yalnızca yöneticiye.
ALTER TABLE "release_notes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "release_notes" FORCE ROW LEVEL SECURITY;
CREATE POLICY published_read ON "release_notes" FOR SELECT
  USING (("published_at" IS NOT NULL AND "published_at" <= now() AND "archived_at" IS NULL) OR platform_is_admin());
CREATE POLICY admin_insert ON "release_notes" FOR INSERT WITH CHECK (platform_is_admin());
CREATE POLICY admin_update ON "release_notes" FOR UPDATE USING (platform_is_admin()) WITH CHECK (platform_is_admin());
CREATE POLICY admin_delete ON "release_notes" FOR DELETE USING (platform_is_admin());

-- Kırıcı değişiklik ve isteğe bağlı yayın bildirimi: bildirimin gideceği
-- hesaplar (silinmeyi beklemeyen, askıda olmayan). Hesaplar arası okuma
-- yalnızca platform yöneticisine.
CREATE FUNCTION release_note_account_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.id FROM accounts a
  WHERE platform_is_admin() AND a.deletion_scheduled_for IS NULL AND a.status <> 'SUSPENDED'
  ORDER BY a.created_at
$$;
REVOKE ALL ON FUNCTION release_note_account_ids() FROM PUBLIC;
