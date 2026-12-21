# Kardo üstünlük turu: kabuk (panel kabuğu, menü, ayarlar, yardım)

Dal: `kardo/u-kabuk`. Göç yok (bu turda sunucu değişikliği gerekmedi). İnceleme 2026-12-21'de Kardo yeni panelinde yalnız gezinip okuyarak yapıldı; hiçbir kayıt, ayar ya da mesaj değiştirilmedi, seçenek, anahtar ya da açılır liste seçeneğine dokunulmadı.

## Kardo'nun menü düzeni (yapı, veri değil)

Üstte tek öğeler (Anasayfa, Kampanya, Ciro, POS Onay Talepleri), sonra açılır gruplar: POS Ayarları (19 öğe), QR Menü (4), Entegrasyonlar (4), Personel Yönetimi (12), ardından tek öğeler (Mesai / Mola QR, Cari Hesap, Şikâyetler), Muhasebe Kayıtları (20), Stok (10), Kardo Loyalty (8), Kardo AI ("Yeni" etiketli, 2), Raporlar (26; içinde dört ayrı açılır alt grup: Satış, Ürün, Finans, Çalışan), en altta tek öğeler (Personel İndirimleri, Rehberler, Kardo Destek, Yenilikler, Satış Ekranına Git, Ayarlar). Ayarlar kendi içinde 10 alt sayfalı bir merkez (işletme bilgileri, işletme ayarları, POS onayları, roller, abonelik, ek abonelikler, kayıtlı kartlar, AI kredisi, AI-MCP, API). Bir grup açılınca açık olan diğer grup kapanır (tek açık grup). Daraltınca menü simge şeridine iner. Menünün altında e-posta doğrulama kartı ve kullanıcı kartı durur.

## Karşılaştırma

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Sol menü: gruplar | Gruplar açılır-kapanır; uzun menü kısa görünür | Başlıklı ama hep açık 10 grup, ~110 satırlık uzun liste | Açılır gruplar; birden çok grup açık kalabilir; açık gruplar hesap üyeliğine göre tarayıcıda hatırlanır; etkin sayfanın grubu (palet, bağlantı, geri tuşuyla gelinse de) kendiliğinden açılır; "Bütün grupları daralt" düğmesi; Genel grubu sabit (`components/shell/NavMenu.tsx`, `lib/navMenu.ts`, `pages/panel/PanelLayout.tsx`) | Biz: Kardo tek grup açık bırakıyor ve seçimi hatırlamıyor; bizde birden çok grup açık kalır ve hatırlanır |
| Sol menü: alt gruplar | Raporlar içinde alt gruplar | Alt grup yok | Gruplarda `section` alt başlıkları: Personel (Ekip, Planlama, Mesai, İzin ve görev, Ücret ve prim, İletişim), Stok (Günlük işler, Tanımlar, Hareket ve tüketim), Raporlar (Çalışan; diğer ekipler Satış, Ürün, Finans ekleyecek). Alt başlıklar ek tıklama istemez (`NavMenu.tsx` `sectionsOf`) | Biz: aynı ayrım, iç içe açılır katman olmadan |
| Sol menü: gruplama kapsamı | QR Menü, Entegrasyonlar, Loyalty, AI, Raporlar ayrı gruplar | QR, Raporlar, Yapay zekâ ayrı grup değildi (Raporlar "Genel"de, Yapay zekâ "Yönetim"de) | Yeni gruplar: QR menü (boş, QR ekibi dolduracak), Raporlar, Yapay zekâ ve entegrasyonlar (Yapay zekâ, API, Market, Modül talepleri), Yardım ve destek (Rehberler, Yenilikler, Yardım, Destek, İndirme). Onay kutusu "Genel"e alındı. Her gruba kalıcı `id` ve simge (`PanelLayout.tsx`) | Eşit (gruplar karşılandı) |
| "YENİ" etiketi | Yeni menü öğesinde etiket | Yok | `newUntil: 'YYYY-AA-GG'` alanı: etiket o güne kadar görünür, sonra kendiliğinden kalkar; kapalı grubun başlığında da görünür (`NavMenu.tsx`, `lib/navMenu.ts isNew`) | Biz: Kardo'da etiket elle kaldırılmayı bekler |
| Menü daraltma | Simge şeridine iner | Daraltınca menü tamamen kayboluyordu; seçim hatırlanmıyordu | Masaüstünde 64 px simge şeridi (erişilebilir adı "Daraltılmış ana menü"); grup simgesine basınca grubun sayfaları alt başlıklarıyla açılır pencerede; etkin grup vurgulu; daraltma seçimi hatırlanır (`NavRail`, `PanelLayout.tsx readCollapsed`) | Eşit+ (hatırlama bizde) |
| Menü içinde arama | Yok (yalnız ⌘K) | Yok | Menü başında "Menüde ara" süzgeci: Türkçe harfe duyarsız, eş anlamlı sözcüklerle, eşleşen grupları açarak; sonuç yoksa "Her yerde ara (⌘K)" (`NavMenu.tsx`, `lib/navMenu.ts filterMenu`) | Biz (dokunmatik ve dar ekranda klavye kısayolu yok) |
| ⌘K arama paleti | Her sayfanın yanında tek satırlık açıklama; menü gruplarına göre başlık | Palet vardı: sayfa, ayar, kayıt (kişi, fiş, fatura, ürün) araması, eylemler, klavye gezinmesi | "Son açılanlar": boş aramada kişinin son açtığı 6 sayfa (yetkisi kalmayan düşer), yoksa menünün başı (`CommandPalette.tsx`, `lib/navMenu.ts pushRecent`) | Biz (kayıt araması ve son açılanlar Kardo'da yok). Açıklama satırı yok; bkz. Yapılmayanlar |
| Sayfa başı "Rehber · 2 dk" | Her sayfada süreli rehber düğmesi, bitmemişse işaret; kartta Başlat / Atla | Sayfa turu vardı ama yalnız yardım menüsünün içinde | Üst çubukta "Rehber · ~N dk" çipi (süre adım sayısından), bitirilmemişse nokta; kartta özet, adım sayısı, durum, Başlat / Tekrar izle, Atla (ilerlemeye SKIPPED yazar), Tüm rehberler (`components/shell/PageGuideChip.tsx`) | Eşit. Dar ekranda (<420 px) çip yerine yardım menüsündeki "Bu sayfanın turu" kullanılır |
| Rehberler (`/guides`) | Kategoriler, süre, tamamlandı/atlandı durumu, Tekrar | Bölümlü rehberler, ilerleme durumu, sıfırlama | Değişiklik yok | Eşit |
| Yenilikler (`/yenilikler`) | Arama, tür ve modül süzgeci | Arama, modül ve kapsam süzgeci, ayrıntı sayfası, okunmamış rozeti | Değişiklik yok | Eşit (bizde menüde okunmamış rozeti ek) |
| Destek (`/support/tickets`) | Sayılı başlık, boş durumda "Yeni Talep" | Destek talepleri sayfası, kullanıcı menüsünde sayfaya göre destek bağlantısı | Değişiklik yok | Eşit |
| Ayarlar (`/settings` + 10 alt sayfa) | Tek merkezden alt sayfalar | Ayarlar merkezi (54. aşama) ve palette ayar araması | Ayarlar menüde Yönetim grubunun başına alındı | Eşit |
| Üst çubuk | Arama, destek, dil, bildirim | Konum satırı, arama, dil, yardım, renk modu, asistan, bildirim, kullanıcı menüsü | Rehber çipi eklendi | Biz (konum satırı, renk modu) |
| E-posta doğrulama | Menü altında kalıcı kart | Sayfa üstünde şerit (`EmailVerifyBanner`) | Değişiklik yok | Eşit |
| Hesap/şube değiştirici | Menü başında | Menü başında hesap değiştirici, ekranlar arası şube seçimi | Simge şeridinde hesap baş harfli düğme | Eşit |
| 360–390 px | Kardo'da denenmedi (bkz. Yapılmayanlar) | Çekmece menü, dar ekranda dil ve renk modu kullanıcı menüsünde | Süzgeç çekmecede yapışkan; dokunmatikte satırlar en az 44 px; rehber çipi dar ekranda üst çubuğu taşırmasın diye gizli | Biz için doğrulandı (kod düzeyinde) |

## Diğer ekipler için not (menüye ekleme)

- `NAV_GROUPS` içinde grubu `id` ile bulun ve **tek satır** ekleyin. Gruplar: `genel`, `satis`, `satis-ekrani` (satış ekranı sayfaları `pages/panel/pos/posNav.tsx` içinden gelir), `qr` (boş, QR ekibi için), `personel`, `gider`, `cari`, `stok`, `sadakat`, `operasyon`, `raporlar`, `entegrasyon`, `yonetim`, `yardim`.
- İsteğe bağlı alanlar: `section` (grup içi alt başlık; aynı adlılar bir arada çizilir), `newUntil` (ör. `'2027-03-31'`, "Yeni" etiketi o güne kadar).
- Grup üyeliği ve satır sırası mevcut testlerle uyumlu bırakıldı (`ledger`, `finance`, `ebelge`, `stock`, `loyalty`, `receipts`, `salesReports`, `posPanel` testleri değiştirilmedi).

## Yapılmayanlar

- Muhasebe tek grup olmadı: Kardo "Muhasebe Kayıtları" tek grup; bizde "Gider ve kasa" ve "Cari ve fatura" ayrı kaldı. Neden: fatura ve gider ekiplerinin testleri bu grup adlarını doğruluyor; birleştirmek o dallarla çakışma çıkarırdı. Birleştirme turdan sonra tek commit'le yapılabilir.
- Satış raporları, Gider ve kasa raporları, KDV raporları, Sadakat raporu, Denetim raporu "Raporlar" grubuna taşınmadı; aynı neden (o alanların menü testleri). "Raporlar" grubunda yalnız Rapor merkezi ve çalışan raporları var; rapor ekibi kendi sayfalarını buraya ekleyecek.
- Palette her sayfa için tek satırlık açıklama: yapılmadı. Neden: ~110 sayfa için metin yazmak bu turun dışında; palette grup adı alt satırda gösteriliyor ve kayıt araması Kardo'da hiç yok.
- Kardo'da 360–390 px görünümü denenmedi. Neden: pencere boyutu aynı penceredeki diğer ekiplerin sekmelerini de değiştirirdi.
- Kardo'nun sağ alttaki kişili yardım balonu (asistan + destek + WhatsApp): yapılmadı. Bizde asistan düğmesi, yardım menüsü ve destek bağlantısı üst çubukta; WhatsApp bağlantısı dış hesap ister.
- İnceleme alt ekibi kurulamadı (araç çağrısı otomatik onaydan geçmedi); inceleme ekip lideri tarafından yapıldı.

## Sınama

- `apps/web`: `npx tsc --noEmit -p tsconfig.json` → hatasız.
- `apps/web`: menüyü açan ya da `navFor` / `NAV_GROUPS` / konum satırı / palet / rehber çipi kullanan 33 test dosyası (`phase51` dahil) → 500 testten 497'si geçti; kalan 3 (ikisi `navMenu.test.tsx`'teki yanlış beklentiler, biri `pos/posG4.test.tsx`: daraltılan menünün "Ana menü" adıyla kalması) düzeltildi.
- Düzeltmeden sonra yeniden: `navMenu.test.tsx`, `pos/posG4.test.tsx` ve "Ana menü"yü arayan bütün test dosyaları (17 dosya) → 229/229 geçti.
- Yeni testler (`pages/panel/navMenu.test.tsx`, 16 test): etkin öğe ve grup, alt başlıklar, Türkçe harfe duyarsız süzgeç, "Yeni" etiketinin süresi, açık grupların saklanması, son açılanlar, rehber süresi, grup anahtarları, yetki ve işletme türü kapıları; çizimde etkin grubun açılması ve hatırlanması, "Bütün grupları daralt", süzgeç ve sonuçsuz süzgeçten palete geçiş, palette son açılanlar, rehber çipinden başlatma ve atlama.
- Değiştirilen eski testler: `shell.test.tsx` (yeni grup listesi), `phase51.test.tsx` (palet boşken "Son açılanlar").
- API: değişiklik yok; `apps/api` `npx tsc --noEmit -p tsconfig.json` → hatasız.
- Tarayıcıda elle sınama yapılmadı (yerel sunucu açılmadı); 360–390 px davranışı kod ve testle denetlendi.

## Bizde zaten daha iyi olanlar

- ⌘K paleti kayıt arar (kişi, fiş, fatura, ürün; sunucuda yetkiye göre süzülür), ayarları ve eylemleri (sayfa turu, rehberler) de getirir; Kardo yalnız sayfa arar.
- Üst çubukta konum satırı (Grup › Sayfa › Ayrıntı); Kardo'da yalnız iki halkalı kırıntı.
- Modülü kapalı sayfalar, modülü açabilen kişiye "Paketinizde yok · Ekle" olarak gösterilir.
- Menü ve grup adları için İngilizce menü dili; renk modu düğmesi.
- Yenilikler'de okunmamış rozeti, rehberlerde erteleme ve öneriyi kapatma.
