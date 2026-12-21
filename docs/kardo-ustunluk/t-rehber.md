# Kardo üstünlük turu, ikinci dalga: rehber

Dal: `kardo/t-rehber`. Göç yok: rehber ilerlemesi tablosu (`guide_progress`) zaten vardı ve her anahtarı kabul ediyor. Bu turda Kardo'ya girilmedi. Kaynaklar: `denetim-c.md` satır 25 ve 4. bölüm, `denetim-a.md` "Her sayfa (Rehber)" satırı ve 4. bölüm, ilk tur `kabuk.md`.

Özet: tur sayısı 19'dan 109'a, `data-tour` çapası 39'dan 241'e çıktı. Elle yazılmış turu olmayan her menü sayfasında da çip çıkıyor; çip bu sayfalarda menüden türeyen kısa tanıtımı açıyor. Yarıda kalan tur kaldığı adımdan sürüyor. Hesap sahibi ekibin rehber durumunu görüyor.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Rehberler, bölümler (C-25) | Başlangıç, Anasayfa, Menü, Stok, Salon, POS ayarları, Sadakat, Abonelik ve paketler | 5 bölüm (Başlarken, Personel, Satış ve kasa, Cari ve stok, Yönetim). Anasayfa, Menü, Salon, POS ayarları, Sadakat ve Abonelik bölümleri yoktu | 14 bölüm (`lib/tours/types.ts` `TOUR_SECTIONS`): Başlangıç, Anasayfa, Menü, Stok, Salon, POS ayarları, Sadakat, Abonelik, Muhasebe, Personel, Raporlar, QR ve müşteri, Entegrasyonlar, Yönetim. Eski turlar yeni bölümlere taşındı (`lib/guides.ts`) | Biz. Kardo'nun 8 bölümünün hepsi var, Muhasebe, Personel, Raporlar, QR, Entegrasyon ve Yönetim fazladan |
| Her sayfa, "Rehber · N dk" (A, C-25) | Kapsamdaki her sayfada etkileşimli tur | 19 tur, yaklaşık 17 rota, 16 çapa | 90 yeni tur: Menü ve POS ayarları 17 (`lib/tours/partA.ts`), Stok ve Muhasebe 26 (`partB.ts`), Sadakat, Abonelik, Raporlar, QR, Entegrasyon, Personel ve Yönetim 30 (`partC.ts`), kalan menü sayfaları 17 (`partD.ts`). 79 sayfa dosyasına çapa eklendi; sayfa davranışı değişmedi | Biz. A'nın istediği "en az 15 sayfa" aşıldı. Sahibin menüsündeki sayfaların tamamının elle yazılmış turu var (test bunu denetliyor) |
| Turu olmayan sayfada çip (A, 4. bölüm kabuk hükmü) | Her sayfada çip | Turu olmayan sayfada çip hiç çıkmıyordu (`PageGuideChip.tsx:27`) | Turu olmayan menü sayfasında menü kaydından kısa tanıtım türetiliyor: başlık, ana işlem, sekmeler, liste, yardım (`guides.ts` `introTourFor`, `pageTourFor`). Çip, yardım menüsündeki "Bu sayfanın turu" ve ⌘K eylemi bunu kullanıyor. Diğer ekiplerin sonradan ekleyeceği menü satırları da kendiliğinden kapsanır | Biz. Kardo'da yalnız elle yazılmış rehber var; bizde menüye eklenen yeni sayfa ilk günden tanıtım alır |
| Turda sayfada olmayan öğe | (Kardo'da gözlenmedi) | Öğe yoksa balon ortada çıkıyordu; boş listede "Liste" adımı boşluğu gösteriyordu | Adıma `optional` eklendi: öğe bulunamazsa adım sessizce atlanır, geri giderken de atlanır (`components/shell/TourHost.tsx`) | Biz |
| Bitmemiş rehber uyarısı (A, C-25) | Bitmemiş rehber işareti | Çipte nokta ve yardım düğmesinde yarım kalan sayısı vardı; tur her seferinde baştan başlıyordu | Çip kartı "N. adımda kaldı" diyor, düğme "Devam et" oluyor ve tur kaldığı adımdan sürüyor (`PageGuideChip.tsx`). Rehberler sayfasının başında "Yarıda kalan rehberler" listesi var, her satırda Devam et (`help/GuidesPage.tsx`) | Biz |
| Tamamlanma izleme (A, C 4. bölüm sadakat hükmü) | Tamamlandı ve atlandı durumu | Kişiye özel durum ve toplam sayaç vardı | Bölüm bölüm "x / y tamamlandı" (`guides.ts` `sectionProgress`). Hesap sahibine "Ekibin rehber durumu" tablosu: kişi, rol, tamamlanan, yarıda, atlanan, son etkinlik. Sunucuda yalnız sahibin okuyabildiği uç: `GET /guides/team` (`api/src/guides/guides.service.ts`, `guides.controller.ts`) | Biz. Kardo'da ekibin rehber durumu yok |
| Sadakat turu (C 4. bölüm) | Ortak tur sistemi | Kasada sadakat sayfasında 8 maddelik düz metin; öğe vurgulamıyor, ilerleme kaydedilmiyordu (`PosLoyaltyProgramPage.tsx`) | Düz metin kaldırıldı. "Nasıl kullanılır?" düğmesi ortak `c-sadakat-program` turunu açıyor; tur 5 adım, öğeleri vurgular, ilerlemesi sunucuda (`partC.ts`, `PosLoyaltyProgramPage.tsx`) | Biz |
| Turun görünürlüğü | (Kardo'da gözlenmedi) | Tur yalnız izinle süzülüyordu | `TourDef`'e menüdeki gibi `models` ve `needsModule` eklendi. Franchise dışı işletmeye "Modül talepleri", tek şubeliye "Şubeler", modülü kapalı hesaba stok ve POS turları önerilmez (`guides.ts` `canSeeTour`) | Biz |

## Yapılmayanlar

- **Video rehberler:** içerik işi, kodla kapanmaz (denetim A da böyle sınıflıyor). Turlar metin ve öğe vurgulamasıyla.
- **POS altında beş küçük sayfa** (yazdırma kuyruğu, ürün etiketleri, garson zilleri, mutfak raporu, çekmece kaydı): elle yazılmış tur yok. Menüde oldukları için çipte kısa sayfa tanıtımı çıkıyor.
- **Turlar tarayıcıda tek tek açılıp denenmedi.** 109 turun hedefleri kodla, sayfanın bileşeni okunarak yazıldı. Hedefi bulunamayan zorunlu adımın balonu ortada çıkar, isteğe bağlı adım atlanır; tur hiçbir durumda bozulmaz. Seçicilerin canlı ekranda doğrulanması birleştirmeden sonra test sitesinde yapılmalı.
- **Ekip tablosunda yüzde yok:** her kişi yalnız yetkisinin yettiği turları görür. Sunucu kişinin hangi turları görebileceğini bilmediği için "tamamlanan / bütün turlar" sayısı gösteriliyor, yüzde gösterilmiyor.
- **Sayfa tanıtımı kendiliğinden önerilmez:** yalnız elle yazılmış turlar ilk girişte öneri kutusu açar. Yaklaşık 110 sayfanın hepsinde öneri kutusu çıkması rahatsız edici olurdu.

## Sınama

- `apps/api`: `npx tsc --noEmit -p tsconfig.json` → temiz.
- `apps/web`: `npx tsc --noEmit -p tsconfig.json` → temiz.
- Veritabanlı (PG_PORT 54436): `test/guides-team.e2e-spec.ts` (yeni, 3 test: sahip ekibi görür, personel ve şube müdürü 403, ikinci hesabın üyesi ve ilerlemesi karışmaz) ve `test/phase51.e2e-spec.ts` (rehber ilerlemesi dahil) → 2 dosya, 21 test geçti.
- Web, yeni testler: `src/lib/rehber.test.tsx` (anahtar biçimi ve tekilliği, en az iki adım, istenen 11 bölüm, her tur yolunun menüde olması, sahibin menüsündeki her sayfanın elle yazılmış turu olması, tanıtım türetme, olaydan tur bulma, bölüm sayaçları, Rehberler sayfasında yarıda kalanlar, bölüm sayaçları ve ekip tablosu), `src/components/shell/tourOptional.test.tsx` (isteğe bağlı adımın ileri ve geri atlanması).
- Web, güncellenen testler: `pages/panel/navMenu.test.tsx` ("turu olmayan sayfada çip görünmez" yerine "turu olmayan menü sayfasında kısa sayfa tanıtımı çıkar"), `pages/panel/pos/posLoyalty.test.tsx` (düz metin tur yerine ortak tur olayı).
- Web, bütün paket bir kez koştu (295 dosya, 3055 test): 10 test düştü. Ayrımları:
  - Bizden 3 test: `phase51` (tur adı yarıda kalanlar listesinde de geçiyor), `navMenu` (`/panel/akis` artık elle yazılmış tura sahip) ve yeni `rehber.test.tsx` (yanlış oturum nesnesi). Üçü de düzeltildi.
  - Temelde de düşen 6 test: değişiklikler kenara alınıp `kardo/ustunluk` tabanında aynı dosyalar koşturuldu, aynı 6 test orada da düştü. Bizim değişikliğimizden değiller: `design.test.tsx` (`lib/boardLook.ts` içinde sabit renk), `PosPanelMenu.test.tsx`, `posPanel.test.tsx` (POS menü sayısı 36/37), `pos6.test.tsx` ("Zemin" iki kez), `posSalonExtras.test.tsx` (iki test, tükenenler tablosu).
  - `PosScreen.test.tsx` barkod testi: tam pakette yük altında düştü, tek başına geçiyor. Satış ekranına dokunulmadı.
- Düzeltmeden sonra: `rehber.test.tsx`, `tourOptional.test.tsx`, `navMenu.test.tsx`, `phase51.test.tsx`, `PosScreen.test.tsx` → 5 dosya, 73 test geçti. Web tip denetimi yeniden temiz.

## Bizde zaten daha iyi olanlar

- Rehber ilerlemesi kişiye özel ve sunucuda; Sonra hatırlat (erteleme), Bir daha gösterme ve bütün önerileri kapatma anahtarı.
- Turda klavye (← → Esc), ilerleme çubuğu ve dar ekranda tam genişlikte balon.
- Kurulum sihirbazı Rehberler sayfasının ilk bölümü.

## Yöneticinin bilmesi gerekenler

- **Çakışma beklenen dosyalar:** 79 sayfa dosyasına yalnız `data-tour` niteliği eklendi. Satır içi tek nitelik olduğu için çözümü kolay. En olası çakışmalar: `pos/PosLoyaltyProgramPage.tsx` (loyalty2), `pages/pos/delivery/*` ve `pos/complaints/*` (qr2, paket), `ai/AiPage.tsx` ve `ApiAccessPage.tsx` (ai2), `market/MarketPage.tsx` ve `BillingPage.tsx` (kabuk2, paket), `stock/*` (stok2), `finance/*` (banka, kapanis, cari2).
- **Ortak dosyalar:** `PanelLayout.tsx`'te üç satırda yalnız `groups={nav.groups}` özelliği eklendi; menüye dokunulmadı. `pos/KitchenPanel.tsx` içindeki ortak `Section` bileşenine isteğe bağlı `tour` özelliği eklendi; mevcut kullanımlar değişmedi.
- **Diğer ekiplerin yeni sayfaları** menüye eklendiği anda tanıtım çipi alır. Elle yazılmış tur için `lib/tours/` altındaki bölüm dosyasına bir kayıt ve sayfaya `data-tour` çapası yeter.
- Göç yok. Yeni sunucu ucu: `GET /guides/team` (yalnız sahip, salt okunur).
