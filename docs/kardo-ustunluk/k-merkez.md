# k-merkez: merkez ofis muhasebesi, şube ücret çizelgesi, franchise günlük raporu

Dal `kardo/k-merkez` (`origin/kardo/ustunluk` ucundan, `30392409` sonrası birleştirildi). Göç: `20270301150000_merkez_ofis_ucret`. PG kapısı 54460.

Kaynak satırlar: `denetim2-b.md` B3 (merkez ofis muhasebesi, `central_office_accountings`, `franchise_accounts`), `denetim2-d.md` F7 (`fee_schedules`, `fee_billing_*`), `denetim2-c.md` 60 (`/franchises/daily-report`). Kardo'ya girilmedi; Kardo tarafı yalnız uç adlarıyla biliniyor, karşılığı restoran zinciri için tasarlandı.

## Kapanan maddeler (3 / 3)

### 1. Merkez ofis muhasebesi (B3) — Biz

- Genel merkez ile her şube arasında cari hareket tablosu (`franchise_ledger_entries`). Artı tutar şubenin merkeze borcu, eksi alacağı. Elle borç, ödeme ve taraflı düzeltme.
- **Şubeler arası mahsup fişi**: veren şube alacaklanır, alan şube borçlanır; iki satır tek gruptur, ekstrede karşı şube adı görünür, iptal bütün fişi birlikte iptal eder.
- **Dönem ekstresi**: devir, hareketler, yürüyen bakiye, dönem borcu ve alacağı, kapanış; CSV (Excel'de açılır) ve yazdırma.
- Hareket silinmez, gerekçeyle iptal edilir; iptal edilen satır ekstrede üstü çizili kalır. Ücret faturası hareketi yalnız fatura iptaliyle kalkar.
- Bakiye ekranı: merkezin alacağı, borcu, net, itirazlı ekstre sayısı; şube başına son hareket, bekleyen taslak fatura, ekstre yanıtı.

**Kardo'da olmayan fazlalıklar**:
- **Ortak gider dağıtımı**: bir gideri seçilen şubelere eşit ya da seçilen aralıktaki **ciro payına göre** önizleyerek dağıtma (kuruş kalanı kaybolmaz).
- **Şube ekstre mutabakatı**: şube dönem ekstresini onaylar ya da gerekçeyle itiraz eder; yanıt anındaki bakiye saklanır, sonra hareket değişirse "bakiye değişti" uyarısı çıkar.
- **Yetki ayrımı**: yazma işi işletme düzeyinde finans yönetimi ister; şube müdürü (şube düzeyinde `FINANCE_MANAGE`) kendi ücretini ya da carisini değiştiremez, yalnız görür ve ekstreye yanıt verir (testte sınandı).

### 2. Şube ücret çizelgesi ve dönemsel faturalama (F7) — Biz

- Ücret kalemleri (`franchise_fee_items`): royalty, hizmet bedeli, pazarlama payı, diğer; net cironun yüzdesi ya da sabit aylık tutar; **tarihli** (geçerlilik başlangıcı ve bitişi).
- Royalty kaleminde oran boş bırakılırsa satış raporundaki şube royalty oranı (`branch_royalty_rates`, s-rapor'un tarihli hâli) kullanılır; oran dönem içinde değiştiyse her oran kendi günlerine uygulanır ve ayrı satır açılır. Böylece royalty raporuyla aynı oran tek yerden yönetilir.
- Dönem faturası (`franchise_fee_bills`): ay seçilip taslaklar hesaplanır; taslak yeniden hesaplanabilir, kesilmiş fatura değişmez. Kesince `MRK-YYYYAA-0001` numarası alır ve tutar şube carisine borç yazılır; iptal edince cari hareketi de iptal olur. Aynı şube ve dönem için iptal edilmemiş tek fatura (kısmi tekil dizin).
- Dönem sonu taslağı: zamanlayıcı (`SCHEDULED_NOTICES_INTERVAL_MINUTES` açıksa) ücret kalemi olan her hesapta bir önceki ayın hiç faturası yoksa hesap sahibinin yetkisiyle taslakları hazırlar ("otomatik" etiketi). Kesme her zaman elle.
- **Tarihli oranla uyum**: oran ay ortasında değişirse (eski kalem biter, yenisi başlar) her oran yalnız kendi günlerinin net cirosuna uygulanır; sabit tutar örtüşen gün oranında bölünür.

**Kardo'da olmayan fazlalıklar**: gün oranlı tarihli hesap (iki oranlı ay iki satır çıkar), yüzde kalemde **aylık asgari tutar** (hesaplanan pay altında kalırsa taban yazılır, satıra not düşülür), fatura satırında taban ciro, oran, gün sayısı ve açıklama notu.

### 3. Franchise günlük raporu (C 60) — Biz

- `/panel/raporlar/franchise-gunluk`: seçilen gün için bütün şubeler tek tabloda: sıra, net ciro, ağ payı, fiş, ortalama hesap, indirim, ikram, iptal (adet ve tutar), iade, geçen haftanın aynı günü ve değişim; toplam satırı; dar ekranda kart.
- Rapor aboneliği: e-posta özetine yeni bölüm `franchise` ("Franchise günlük raporu"). Dönemin son gününün tablosu e-postaya girer; abonelik kapsamı (işletme/şube) süzülür. Tek işletmeli hesapta bölüm "yalnız şubeli işletmede" notuyla boş çıkar.

**Kardo'da olmayan fazlalıklar**: **uyarılar** (satış yok, ciro geçen haftanın %30'undan fazla altında, iptal oranı %10 ve üstü en az 3 fiş), geçen haftanın aynı günüyle kıyas, ağ payı ve sıra; aynı özetin e-posta aboneliğinde bölüm olarak gelmesi.

## Açık kalan

Yok (0). Sınırlar "Yapılmayanlar"da.

## Testler

Son koşular `origin/kardo/ustunluk` birleştirildikten sonra (`b1d7090e`):

- Sunucu birim: `src/franchise-office/franchise-fees.spec.ts` + `src/report-delivery/digest.spec.ts`: **17/17 geçti** (tarihli royalty bölünmesi dahil).
- Veritabanı (PG 54460): `franchise-office`, `rls-coverage`, `report-delivery`, `report-network`: **4 dosya, 37/37 geçti**. `franchise-office.e2e-spec.ts` 8 test: tek işletmede kapalılık, cari/mahsup/ortak gider bakiyeleri, ekstre devri ve yürüyen bakiye, grup iptali, şube müdürü kapsamı ve yazma yasağı, ekstre itirazı, tarihli ücret faturası (ay ortası oran değişimi, tarihli şube royalty oranı, asgari tutar, sabit kalem), kesme → cari, iptal → cari geri, günlük rapor uyarıları, e-posta önizlemesinde bölüm, hesap yalıtımı.
- Web: `src/lib/rehber.test.tsx`, `src/design/design.test.tsx`, `src/pages/panel/kabuk2.test.tsx`, `src/pages/panel/navMenu.test.tsx`: **4 dosya, 59/59 geçti**. (Birleştirme öncesi `design.test.tsx` başka ekiplerin 5 dosyasındaki sabit renk yüzünden düşüyordu; ortak dalda düzelmiş.)
- Birleştirme öncesi web bütün takım: 340 dosya, 3392 test, 3389 geçti; düşen 3'ün biri bizim (menü açıklaması, `desc` eklenip düzeldi), biri sabit renk (bizim değil, sonra düzeldi), biri `PosScreenD1c` yük altında zaman aşımı (tek başına geçti). Birleştirmeden sonra bütün takım yeniden koşulmadı.
- Tip denetimi: sunucu (`prisma generate` sonrası) ve web, hata yok.

## Göç

`apps/api/prisma/migrations/20270301150000_merkez_ofis_ucret/migration.sql`: dört tablo (RLS + FORCE + `tenant_isolation`), denetim kısıtları, kısmi tekil dizinler, `franchise_fee_account_ids()` SECURITY DEFINER işlevi (yalnız hesap kimliği döndürür; `report_job_account_ids` ile aynı düzen). Yıkıcı değil. Modeller `tenant-filter.ts`'e eklendi; Prisma ilişkisi tanımlanmadı (yalnız veritabanı yabancı anahtarı), böylece `Account`/`Branch` modellerine satır eklenmedi.

## Çakışma beklenen dosyalar (yalnız ekleme yapıldı)

- `apps/api/prisma/schema.prisma` (sona dört model; k-mobil modelinin kapanış parantezi birleştirmede kaymıştı, düzeltildi — sonraki birleştirmelerde bu sınıra bakılmalı)
- `apps/api/src/db/tenant-filter.ts` (sona dört satır)
- `apps/api/src/audit/audit.ts` (eylem sözlüğünün sonuna on satır)
- `apps/api/src/app.module.ts` (içe aktarma, denetleyici ve sağlayıcı dizisine birer öğe)
- `apps/api/src/report-delivery/digest.ts` (`SECTION_KEYS` satırına `'franchise'` eklendi — var olan satır değişti; s-rapor da bu dosyada çalışıyorsa çakışır; katalog, tür ve blok için ekleme)
- `apps/api/src/report-delivery/report-subscriptions.service.ts` (içe aktarma, `digestData` dönüşüne bir alan, yeni özel yöntem; s-rapor'un dosya eki işiyle aynı dosya)
- `apps/web/src/pages/panel/PanelLayout.tsx` ("Cari ve fatura" grubunun sonuna "Merkez ofis muhasebesi", Raporlar grubuna "Franchise günlük raporu")
- `apps/web/src/routes.tsx` (iki lazy içe aktarma, iki rota)
- `apps/web/src/lib/guides.ts` (tur dosyası içe aktarma ve `TOURS` dizisine ekleme; diğer k-* ekipleri de aynı satıra ekleyecek)

## Yapılmayanlar

- **Muhasebe yevmiyesine (`accounting/journal`) şube kırılımlı fiş aktarımı** yapılmadı; merkez carisi ayrı defterdir. Denetimdeki "yevmiyede şube kırılımlı fiş" önerisi açık kalır.
- Ücret faturası **e-Fatura/e-Arşiv** olarak gönderilmez; iç belge numarası ve yazdırma var. Gerçek e-belge gönderimi dış hesap ister: kodla kapanmaz.
- Ücret faturası şubenin fatura defterine (`LedgerInvoice`) satış faturası olarak yazılmaz; yalnız merkez carisine borç yazılır.
- Ekstre onayı ayrı "şube tarafı" rolüne bağlanmadı: şubeyi finans görme izniyle kapsayan herkes (merkez dahil) yanıt verebilir; yanıtlayanın adı kaydedilir.
- Gider ve kasa modülü kapalı hesapta merkez ofis sayfası 403 verir (izin modüle bağlı); franchise günlük raporu satış izniyle çalışır.
- E-posta gönderimi gerçek posta sağlayıcısıyla denenmedi; önizleme (aynı metin üreticisi) testte sınandı.
- Tarayıcıda elle tıklayarak deneme yapılmadı; ekranlar tip denetimi ve rehber testiyle doğrulandı.
