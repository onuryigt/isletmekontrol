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

## İkinci geçiş: kapatılan "yapılmayanlar" (koordinatör isteği)

Göç: `20270301150100_merkez_ofis_fatura_defteri` (yeni tablo `franchise_office_settings` RLS + FORCE + `tenant_isolation`; `franchise_fee_bills`'e KDV, genel toplam ve iki belge kimliği; `ledger_invoices.franchise_fee_bill_id`). Yıkıcı değil; eski faturalarda `grand_total = total`.

1. **Ücret faturası fatura defterinde.** Yeni ayar: *merkez şubesi* ve KDV oranı (Faturalar > Fatura ayarları; yalnız hesap düzeyinde finans yöneticisi). Fatura kesilince tek işlemde: merkez şubesinde **satış**, şubede **alış** faturası (onaylı, şubeler arası belge, `partyType = BRANCH`; cari bakiyesi oluşmaz, çift kayıt yok), KDV dahil genel toplam şubenin merkez carisine borç. Merkez şubesi seçilmeden fatura kesilmez; merkez şubesine ücret kalemi ve cari hareketi yazılmaz, cari listesinde görünmez. İki belge fatura ekranından iptal edilemez (`FEE_LOCKED`, onay kaldır/iptal düğmeleri gizli); ücret faturası iptal edilince cari hareketiyle birlikte ikisi de `CANCELLED` olur. Kesme ve iptalde iki işletmenin muhasebe dönemi kilidi denetlenir.
2. **Ekstre yanıtı şubenin.** Sunucuda zorlanır: yanıtı yalnız şubeyi finans görme izniyle kendi kapsamında gören kullanıcı verir — şube düzeyinde izin ya da merkez şubesinin işletmesi dışındaki (franchise alan) işletmede işletme düzeyinde izin. Hesap düzeyindeki merkez kullanıcısı 403 alır; ekranda yanıt düğmeleri yerine açıklama çıkar (`canAnswer`).
3. **Yevmiyede şube kırılımlı fiş.** Var olan yevmiye üreticisine (`accounting/journal.ts`) eklendi, aynı aktarım düzenleriyle (CSV/Excel/SAP) dosyaya girer. Yeni kaynak `FRANCHISE` ("Merkez–şube cari") ve iki sistem hesabı (eşlenebilir): **136 Şubelerden alacaklar** (merkez tarafı), **336 Merkeze borçlar** (şube tarafı). Her cari hareket şubenin işletmesinde şube adıyla; merkez şubesinin işletmesinde merkez adıyla ve karşı şube adı cari olarak, ayna kayıtla yazılır. Mahsup merkez tarafına yazılmaz (merkezin kasası ve geliri değişmez). Ücret faturası hareketi ayrıca yazılmaz: iki fatura belgesi zaten girer, cari hesapları 136/336 olur. İptal edilen hareket ve belge yevmiyeden düşer.
4. **Finans modülü kapalıyken** menü satırı gizlenir (`needsModule: 'FINANCE'`), bağlantıyla gelince sayfa 403 yerine "Gider ve kasa modülü bu hesapta kapalı" anlatır ve Modüller sayfasına yol gösterir; franchise günlük raporu (satış izni) açık kalır. Tur da aynı koşulla görünür.
**İkinci geçiş testleri (21 Ara):** sunucu ve web tip denetimi temiz; sunucu birim 31/31 (`franchise-fees`, yeni `franchise-journal`, `digest`, `accounting`); veritabanı 84/84 (`franchise-office` 10 test — merkez yanıtı 403, fatura defteri iki belge ve iptal, fatura ekranından iptal 409, yevmiye 136/336 ve şube kırılımı, modül kapalı —, `rls-coverage`, `report-delivery`, `report-network`, `ledger`, `ledger-cari2`, `ledger-tag-filter`, `accounting-close`); web `merkezOfis.test.tsx` 4/4, `rehber.test.tsx` + `design.test.tsx` geçti (üçü birlikte 36/36), `navMenu` ve `modules` geçti. `kabuk2.test.tsx`'teki "menü açıklaması" testi ortak dalın ucunda da düşüyor (açıklamasız 16 satır, hiçbiri bu dalın değil); dokunulmadı.

## Yapılmayanlar

- Ücret faturası **e-Fatura/e-Arşiv** olarak gönderilmez; iç belge numarası ve yazdırma var. Gerçek e-belge gönderimi dış hesap ister: kodla kapanmaz.
- Şubelerin ayrı bir "şube kodu" alanı yok; yevmiyede şube kırılımı şube adıyla (dosyadaki şube sütunu) yapılır, cari hesap kodu şube başına alt hesaba bölünmez (136/336 tek hesap, eşlemeyle değiştirilebilir).
- Mahsup ve merkez cari hareketlerinin karşı hesapları sabittir (borç/ortak gider/düzeltme → genel gider 770 ya da satış 600, ödeme → banka 102, mahsup → stok 153); hareket başına hesap seçimi yok.
- E-posta gönderimi gerçek posta sağlayıcısıyla denenmedi; önizleme (aynı metin üreticisi) testte sınandı.
- Tarayıcıda elle tıklayarak deneme yapılmadı; ekranlar tip denetimi ve rehber testiyle doğrulandı.
