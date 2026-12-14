# E11 · Mobil yönetici ve el terminali

## Uygulama planı

Kıyas §2, §3 ve §7 paket 11 taramasında bu iş için P0 yok. Önce P1, sonra P2.

1. F·M-01/01–24,30,34–35,39–40, D·P1/53, Y-5 — bekleyenler ve geçmiş, şube, talep ayrıntısı, süre, uygulama kanalı, notlu karar, ret doğrulama, yenileme. /36–38,41 bildirim sınırını kontrol et.
2. F·M-02/10–29, Y-6, Y-14 — haftalık, aylık ve saatli özel dönem, açık adisyon, ödeme ve personel alımı, iptal, zayi, indirim, ikram ve paket ayrıntıları.
3. E·S-05/02–11, A·S-01/10,15, A·S-02/06,12 ve E·S-04/09–12 — mevcut terminal mesai ve görev akışını doğrula, yöneticide mesai çizelgesi sun.
4. B·S5/04–05, F·K-01/07–15,20,36, Y-17–19 — kamera izni, arka kamera, fener, hizalama, tekrar, tekilleştirme, satışa aktarım, market QR, ekranı açık tutma.
5. F·M-02/07–09,30–51 — bugün, dün, özel tarih, maliyet, sepet, ürün, kampanya, kayıp, ödeme ve kanal kırılımları. F·K-01/21–31,38–39 — biçimler ve yön.
6. Hesap ve şube yalıtımı, birim, bileşen ve e2e kanıtları. §2.13'teki diğer paketlerin ve dış bağımlılıkların dökümü.

## Tarama ve sonuç

Kıyas raporunun §2 tablolarındaki kimlikleri ve kamera, barkod, el terminali, mesai, mobil, uygulama, onay ve telefon sözcüklerini §3 ve §7 ile karşılaştırdım. E03, E07, E08, E09, E12, E13, E14 ve çevrimdışı satış değişikliklerini de dikkate aldım. Kapsamı §7 paket 11'in yönetici ve web satış koduyla sınırladım. §2.13 aynı yerde başka ürünlerin satırlarını da içeriyor. Bunların ayrımı aşağıda.

**Dosya anahtarı ve test karşılıkları**

- Mobil dosyalar `apps/mobile/src/screens/manager/pos/` altında. `Approvals.tsx`, `Notices.tsx`, `Report.tsx`, `Shortcuts.tsx`, `links.ts`. Girişler `apps/mobile/app/(personel)/satis-onay.tsx` ve `satis-raporu.tsx`. `apps/mobile/src/screens/NotificationsScreen.tsx`, `manager/SalesSummaryScreen.tsx` ve `manager/DrawerSummary.tsx` yönlendirir. Testler `apps/mobile/__tests__/pos-e11.test.tsx` ve mevcut `drawer.test.tsx`. Mobil bileşen testleri yazıldı, çalışmaları henüz doğrulanmadı.
- API dosyaları `apps/api/src/pos/` altında. `mobile.controller.ts`, `mobile-report.ts` ve yalnız kayıt eklenen `pos.parts.ts`. Dönemler, hesap ve şube, tutarlar, tercihler ve bütün kırılımlar `mobile-report.spec.ts` içinde. E2e dosyaları aşağıda.
- Web dosyaları `apps/web/src/pages/pos/` altında. `SaleCamera.tsx`, `Handheld.tsx`, `useBarcode.ts`, `terminalWords.ts`, `CatalogPane.tsx`, `SaleScreen.tsx`, `PosScreenPage.tsx`, `TerminalApp.tsx`, `PosShell.tsx` ve `apps/web/public/satis.webmanifest`. Satış ve tarama testleri `Handheld.test.tsx`, önceden bulunan terminal işlevleri `TerminalE08.test.tsx` içinde.
- Bant `2300` için `docs/pos-devir.md` güncellendi. Mevcut veriler yeterli olduğu için göç ve şema değişikliği yok.

### Satır dökümü

İlk durum kıyas tarihindeki durumdur. Her satırda son sütun yukarıdaki dosya ve testlere gider. Donanım ve dış bağımlılık satırları aşağıda ayrıca listelendi.

| Öncelik | Kimlik | İş | İlk durum | Sonuç ve dosya |
|---|---|---|---|---|
| P1 | B·S5/04 | Satışta kamerayla ürün tara | YOK | Web · SaleCamera |
| P1 | B·S5/05 | Market kipinde çok satırlı QR birleştir | YOK | Web · SaleCamera ve useBarcode |
| P1 | E·S-05/02 | QR ile giriş | KISMEN | Zaten var · AttendancePanel |
| P1 | E·S-05/03 | Çıkış | KISMEN | Zaten var · AttendancePanel |
| P1 | E·S-05/04 | Mola | KISMEN | Zaten var · AttendancePanel |
| P1 | E·S-05/05 | Personel | KISMEN | Zaten var · AttendancePanel ve yeni mobil Report |
| P1 | E·S-05/06 | Mesai | KISMEN | Zaten var · AttendancePanel ve yeni mobil Report |
| P1 | E·S-05/07 | Giriş zamanı | KISMEN | Zaten var · AttendancePanel ve yeni mobil Report |
| P1 | E·S-05/08 | Çıkış zamanı | KISMEN | Zaten var · AttendancePanel ve yeni mobil Report |
| P1 | E·S-05/09 | Mola süresi | KISMEN | Zaten var · AttendancePanel ve yeni mobil Report |
| P1 | E·S-05/10 | Mola simgesi | YOK | Zaten var · AttendancePanel ve yeni mobil Report |
| P1 | E·S-05/11 | Eksik çıkış için çizgi | YOK | Zaten var · AttendancePanel ve yeni mobil Report |
| P1 | F·K-01/07 | Arka kamera | YOK | Web · SaleCamera |
| P1 | F·K-01/08 | Fener aç | YOK | Web · SaleCamera |
| P1 | F·K-01/09 | Fener kapat | YOK | Web · SaleCamera |
| P1 | F·K-01/10 | İzin isteme | YOK | Web · SaleCamera |
| P1 | F·K-01/11 | Ayarları Aç | YOK | Kısmen · SaleCamera, site izni yönergesi |
| P1 | F·K-01/12 | Çerçeveye hizala | YOK | Web · SaleCamera |
| P1 | F·K-01/13 | Tarama penceresini kapat | YOK | Web · SaleCamera |
| P1 | F·K-01/14 | Çift okuma koruması | YOK | Web · SaleCamera |
| P1 | F·K-01/15 | Tarama sonucunu POS’a aktar | YOK | Web · SaleCamera |
| P1 | F·K-01/20 | Kamera QR | YOK | Web · SaleCamera |
| P1 | F·K-01/36 | Uyanık tut | YOK | Web · Handheld, tarayıcı desteğiyle |
| P1 | F·M-01/01 | Liste | KISMEN | Mobil · Approvals |
| P1 | F·M-01/02 | Bekleyenler | KISMEN | Mobil · Approvals |
| P1 | F·M-01/03 | Geçmiş | KISMEN | Mobil · Approvals |
| P1 | F·M-01/04 | Tür | KISMEN | Mobil · Approvals |
| P1 | F·M-01/05 | Tutar | KISMEN | Mobil · Approvals |
| P1 | F·M-01/06 | Özet | KISMEN | Mobil · Approvals |
| P1 | F·M-01/07 | Şube | KISMEN | Mobil · Approvals |
| P1 | F·M-01/08 | Masa | KISMEN | Mobil · Approvals |
| P1 | F·M-01/09 | Talep eden | KISMEN | Mobil · Approvals |
| P1 | F·M-01/10 | Talep zamanı | KISMEN | Mobil · Approvals |
| P1 | F·M-01/11 | Durum rozeti | KISMEN | Mobil · Approvals |
| P1 | F·M-01/12 | İade izni | KISMEN | Mobil · Approvals |
| P1 | F·M-01/13 | Ayrıntı | KISMEN | Mobil · Approvals |
| P1 | F·M-01/14 | Kalemler | KISMEN | Mobil · Approvals |
| P1 | F·M-01/15 | Ödemeler | KISMEN | Mobil · Approvals |
| P1 | F·M-01/16 | İndirim | KISMEN | Mobil · Approvals |
| P1 | F·M-01/17 | Yeni fiyat | KISMEN | Mobil · Approvals |
| P1 | F·M-01/18 | Sebep | KISMEN | Mobil · Approvals |
| P1 | F·M-01/19 | Karar kanalı | KISMEN | Mobil · Approvals |
| P1 | F·M-01/20 | Karar notu | KISMEN | Mobil · Approvals |
| P1 | F·M-01/21 | 500 karakter | KISMEN | Mobil · Approvals |
| P1 | F·M-01/22 | Onayla | KISMEN | Mobil · Approvals |
| P1 | F·M-01/23 | Reddet | KISMEN | Mobil · Approvals |
| P1 | F·M-01/24 | Reddi doğrula | KISMEN | Mobil · Approvals |
| P1 | F·M-01/30 | Liste yenile | KISMEN | Mobil · Approvals |
| P1 | F·M-01/34 | Yerel POS onay ekranı | YOK | Mobil · Approvals |
| P1 | F·M-01/35 | Yerel talep detayı | YOK | Mobil · Approvals |
| P1 | F·M-01/36 | Kasa Açılış bildirim anahtarı | YOK | Yerel tercih · Notices |
| P1 | F·M-01/37 | Paket Servis bildirim anahtarı | YOK | Yerel tercih · Notices |
| P1 | F·M-01/38 | Şüpheli İşlem bildirim anahtarı | YOK | Yerel tercih · Notices |
| P1 | F·M-01/39 | Geçmişte son otuz gün boş metni | YOK | Mobil · Approvals |
| P1 | F·M-01/40 | Çekerek yenile | YOK | Mobil · Approvals |
| P1 | F·M-01/41 | Aynı bildirimi üç saniye içinde ikinci kez açma | YOK | Uygulama içi · links |
| P1 | F·M-02/10 | Hafta | YOK | Mobil · Report ve mobile-report |
| P1 | F·M-02/11 | Ay | YOK | Mobil · Report ve mobile-report |
| P1 | F·M-02/12 | Saatli 45 günlük aralık | YOK | Mobil · Report ve mobile-report |
| P1 | F·M-02/13 | Açık adisyon listesi | YOK | Zaten var, ayrıntı bağlantısı eklendi · DrawerSummary |
| P1 | F·M-02/14 | Adisyon ayrıntısı | YOK | Mobil · Report ve adisyon ucu |
| P1 | F·M-02/15 | Ödeme geçmişi | YOK | Mobil · Report ve adisyon ucu |
| P1 | F·M-02/16 | Maskeli kart no | YOK | Mobil · Report ve adisyon ucu |
| P1 | F·M-02/17 | Ödeme durumu | YOK | Mobil · Report ve adisyon ucu |
| P1 | F·M-02/18 | Kalan | YOK | Mobil · Report ve adisyon ucu |
| P1 | F·M-02/19 | Servis ücreti | YOK | Mobil · Report ve adisyon ucu |
| P1 | F·M-02/20 | Personel alımı | YOK | Mobil · Report ve mobile-report |
| P1 | F·M-02/21 | İptal listesi | YOK | Mobil · Report ve mobile-report |
| P1 | F·M-02/22 | İptal eden | YOK | Mobil · Report ve mobile-report |
| P1 | F·M-02/23 | Zayi listesi | YOK | Mobil · Report ve mobile-report |
| P1 | F·M-02/24 | Atık notu | YOK | Mobil · Report ve mobile-report |
| P1 | F·M-02/25 | İndirim listesi | YOK | Mobil · Report ve mobile-report |
| P1 | F·M-02/26 | İndirim sebebi | YOK | Mobil · Report ve mobile-report |
| P1 | F·M-02/27 | İkram listesi | YOK | Mobil · Report ve mobile-report |
| P1 | F·M-02/28 | Paket sipariş listesi | YOK | Mobil · Report ve mobile-report |
| P1 | F·M-02/29 | Paket ayrıntısı | YOK | Mobil · Report ve mobile-report |
| P2 | D·P1/53 | Boss kanalı | KISMEN | Uygulama kararı · Approvals |
| P2 | E·S-04/09 | Tamamlanan görevler | YOK | Zaten var · TerminalTools |
| P2 | E·S-04/10 | Yapan personel | YOK | Zaten var · TerminalTools |
| P2 | E·S-04/11 | Tamamlanma saati | YOK | Zaten var · TerminalTools |
| P2 | E·S-04/12 | Görev saati | YOK | Zaten var · TerminalTools |
| P2 | F·K-01/21 | EAN13 | YOK | Web · SaleCamera |
| P2 | F·K-01/22 | EAN8 | YOK | Web · SaleCamera |
| P2 | F·K-01/23 | UPC A | YOK | Web · SaleCamera |
| P2 | F·K-01/24 | UPC E | YOK | Web · SaleCamera |
| P2 | F·K-01/25 | Code128 | YOK | Web · SaleCamera |
| P2 | F·K-01/26 | Code39 | YOK | Web · SaleCamera |
| P2 | F·K-01/27 | Code93 | YOK | Web · SaleCamera |
| P2 | F·K-01/28 | ITF14 | YOK | Web · SaleCamera |
| P2 | F·K-01/29 | Codabar | YOK | Web · SaleCamera |
| P2 | F·K-01/30 | DataMatrix | YOK | Web · SaleCamera |
| P2 | F·K-01/31 | PDF417 | YOK | Web · SaleCamera |
| P2 | F·K-01/38 | Tablet yön serbestliği | YOK | Web · Handheld, tarayıcı desteğiyle |
| P2 | F·K-01/39 | Telefonda yön seçimi | YOK | Web · Handheld, tarayıcı desteğiyle |
| P2 | F·M-02/07 | Bugün | KISMEN | Mobil · Report ve mobile-report |
| P2 | F·M-02/08 | Dün | KISMEN | Mobil · Report ve mobile-report |
| P2 | F·M-02/09 | Özel tarih | KISMEN | Mobil · Report ve mobile-report |
| P2 | F·M-02/30 | Maliyet özeti | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/31 | Hesap başı ürün | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/32 | Özel özet | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/33 | Kart ayrıntısı | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/34 | Kampanya raporu | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/35 | İptal ürün raporu | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/36 | İptal istatistiği | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/37 | İndirimli ürün raporu | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/38 | İndirimli ürün istatistiği | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/39 | İndirim raporu | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/40 | İndirim istatistiği | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/41 | Ödeme tipi raporu | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/42 | Ödeme tipi istatistiği | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/43 | Ürün raporu | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/44 | Ürün istatistiği | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/45 | Kanal raporu | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/46 | Özel satış raporu | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/47 | POS kanalı | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/48 | Yemeksepeti kanalı | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/49 | Getir kanalı | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/50 | Trendyol kanalı | YOK | Mobil · Report ve mobile-report |
| P2 | F·M-02/51 | Migros kanalı | YOK | Mobil · Report ve mobile-report |
| P3 | F·K-01/16 | 80 ms titreşim | YOK | Web · SaleCamera |
| P3 | F·K-01/17 | Yatay tarayıcı | YOK | Web · SaleCamera |
| P3 | F·K-01/18 | Dikey tarayıcı | YOK | Web · SaleCamera |
| P3 | F·K-01/19 | Tarayıcı dil seçimi | YOK | Web · SaleCamera |

## Zaten var

- F·M-01/01–24,30,36–41 ve D·P1/53 için onay kuralları ve web karşılığı zaten var (`remote-approval.controller.ts:17,30`, `remote-approval.service.ts:109,224`, `remote-policy.ts:26`, `ApprovalPage.tsx:36,41,173`, `ApprovalCard.tsx:37`, `ApprovalNotices.tsx:11`). E03'teki değişmiş hedef, ödemenin durumu, fiyat, mali kilit ve onay kapsamı kontrolleri sunucuda kaldı. D·P1/28,30–41 panel arama ve sıralama, hazır tarihler ve çift takvim de E03'te var. Yeni iş ayrı telefon ekranı ve uygulama kanalı.
- F·M-02/01–09,13, Y-6, Y-14 için günlük özet, gün değiştirme, açık hesap sayısı, tutarı, en uzun açık masa, liste, Z ve kapanış zaten var (`SalesSummaryScreen.tsx:62,171`, `DrawerSummary.tsx:24–34`, `ManagerHomeScreen.tsx:69,82`, `drawer/report.ts:249`). Açık hesaba basınca ayrıntıya geçiş eklendi. F·M-02/14–20 için veri zaten var (`panel-tickets.controller.ts:83`, `tickets.service.ts:191,205,252,278`). Mevcut salt okuma ucu kullanılıyor.
- E08'de A·S-01/06,10,13–16, A·S-02/06,10–13, E·S-05/02–11 zaten var (`PinScreen.tsx:100`, `TerminalTools.tsx:88–96,120–125`, `AttendancePanel.tsx:9,49`, `terminal-access.controller.ts:102,131–149`, `TerminalE08.test.tsx:85–90,107–112`). Kilitteki giriş, çıkış ve mola kodları satış oturumu açmıyor. E·S-04/09–12 tamamlanan görev, yapan, planlanan ve gerçek saat zaten var (`TerminalTools.tsx:116–117`). Yönetici çizelgesi `apps/api/src/workforce/attendance.service.ts:578` içindeki görünürlük ve vardiya eşlemesini kullanıyor.
- B·S5/01–03 için klavye okuyucusu ve çoklu eşleşme zaten var (`useBarcode.ts:23`, `SaleScreen.tsx:595–628`). Kamera bu yola giriyor. Stok ekranında da kamera desteği var (`apps/web/src/lib/qr.ts:43`).
- E13'te X-M02/01–09 personel webinde var (`apps/web/src/pages/staff/MyStaffPurchasePage.tsx:76,84,120`, `staff-points.service.ts:138,216`). Yönetici raporunda personel puanıyla ödemeler ayrı gösteriliyor.

## İşleyiş, varsayımlar ve sonraki aşama

- **Onay** için uygulamada Bildirimler veya Günlük satış üzerinden Satış onayları açılır. Bekleyenler, şube seçimi, son 30 gün, çekerek ve düğmeyle yenileme var. Liste 15 saniyede bir güncellenir. İstek ve kararın saatleri panelle aynı İstanbul saatindedir. İstek anındaki kalemler, hedef, seçilen ödeme, indirim, iade, yeni fiyat ve gerekçe gösterilir. Yalnız sunucunun izin verdiği bekleyen talepte karar verilir. Zayi onayına not zorunlu. Karar ve uygulama sonucu ayrı gösterilir. Uygulama kanalı `APP`. Talep bildirimi mevcut seçili hesapla açılır. Aynı hesap ve talep 3 saniye içinde ikinci kez açılmaz.
- **Yerel uyarılar** için `GET /pos-admin/mobile/notices` onay yetkisi içindeki şubelerden yalnız kasa raporu görülebilen açık kasaları ve satış görülebilen bekleyen paket sayılarını döndürür. Uyarılar 30 saniyede bir güncellenir. Şüpheli işlem kutusu hesaptaki okunmamış bildirimlerden gelir. Bildirimde şube bilgisi yoksa yalnız tüm şubelerde gösterilir. Üç tercih cihaz, kullanıcı ve hesaba özgü. Onay taleplerini susturmaz.
- **Dönem** için `GET /pos-admin/mobile/:id/sales` POS modülü ve şubede `SALES_VIEW`, `GET /pos-admin/mobile/:id/attendance` şubede `ATTENDANCE_VIEW` ister. Hesap oturumdan alınır. Şube seçilmediyse ilk yetkili şube açılır. Bugün, dün, pazartesiden bugüne ve ay başından bugüne dönemleri iş günü kesimini izler. Özel tarih şubenin yerel saatinde başlangıç dahil, bitiş hariç ve en çok 45 takvim günüdür. Yaz saati geçişinde var olmayan saat reddedilir. Özel özet ve özel satış raporu aynı saatli aralığa uygulanır.
- **Rapor** POS kaynaklı tamamlanan satışları ve iadeleri satış zamanında sayar. Ciro dışı kalemler net ciroya girmez. Fiş ve ürün sayıları satışlara aittir. Ödeme türü toplamı başarılı tahsilatlardır. Ödeme geçmişi başarısızları da içerir. Kart için yalnız geçerli son dört hane gösterilir. Açık adisyonlar dönemden bağımsız anlık durumdur. Paketler sipariş saatiyle, kayıplar işlem saatiyle listelenir. Kayıp tutarı işlem geçmişidir, sonradan geri alınan işlemin ilk izi de görünür. Taslak silmeler dışarıda kalır. Tam iptalin tutarı üst ürünlerin tutarları oranında, kuruş kaybetmeden dağıtılır. Ürün indiriminde satışa yazılmış indirim kullanılır. Stok hareketi maliyeti yalnız `STOCK_VIEW` ile sunulur. Eksik fiyat ve hareketi bulunmayan fiş sayısı görünür. Mesai giriş zamanına göre gelir. Mevcut servisin 2.000 satır sınırında uyarı çıkar.
- **Y-17–19** için web satışının mevcut tarayıcı ve kasa ajanı yapısını korudum. `/satis` açıkken başlangıç adresi satış olan ayrı manifest kullanılır. Diğer işlemler › El terminali ekranında tarayıcı ve terminale özel ekranı açık tutma ve market tercihleri vardır. Yön kilidi yalnız desteklenirse gösterilir. Kamera için güvenli bağlam, görüntü izni ve `BarcodeDetector` gerekir. 12 biçimin tarayıcıyla kesişimi kullanılır. ITF-14 için ITF okunur. Kamera verisi dışarı gönderilmez. Ürün kodu mevcut katalog kuralına uyar. Market kipinde QR satır sonları kaldırılır, klavye okuyucusunda 150 ms içinde sonlanan parçalar birleştirilir. Bu kipte ardışık iki bağımsız kodu bu süreden hızlı okutmayın.
- **Büyüme sınırı** satış sonuçları 30'ar satır gösterilir, sunucu seçili dönem için ayrıntıları tek yanıtta döndürür. Büyük şubelerde yanıt boyutu ve süre ölçülüp gerekirse sunucuda sayfalama eklenmeli.

## Kardo'ya göre görünür fazlalar

- Karar için saniyeli sayaç, talep anındaki sürüm, aynı günün ikram ve iptal sayıları, şüpheli işlem uyarısı ve kararın uygulanma sonucu bir arada.
- Kayıptan tek dokunuşla adisyona geçiş, geri dönünce seçimin korunması, takipsiz fiş ve eksik maliyet göstergesi. Çizelgede geç giriş, erken çıkış ve eksik çıkış ayrı görünür.
- Birden fazla kod görünürse kullanıcı uyarılır. Pencere kapanınca geç gelen izinle satış yapılamaz. Sekme gizlenince kamera ve ekran kilidi bırakılır. Desteklenmeyen tarayıcıda elle giriş ve klavye okuyucusu kullanılabilir.

## Test kapısı

Node 22 üzerinde ilk kurulumda kök bağımlılıkları bulunmadığı için yalnız yerel önbellekten `npm ci --offline --ignore-scripts --no-audit --no-fund` ve mevcut motorla `npm run prisma:generate -w apps/api` çalıştırıldı. Yeni bağımlılık, paket kilidi değişikliği ve dış bağlantı yok.

```sh
npm run typecheck
(cd apps/api && TZ=America/New_York npm_config_offline=true npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/pos/mobile-report.spec.ts src/pos/remote-policy.spec.ts src/pos/remote-targets.spec.ts)
(cd apps/web && npm_config_offline=true npx vitest run src/pages/pos/Handheld.test.tsx src/pages/pos/TerminalE08.test.tsx src/pages/pos/PosScreenD1c.test.tsx src/pages/pos/RemoteApproval.test.tsx src/pages/pos/ApprovalExtra.test.tsx src/pages/pos/PosScreen.test.tsx)
git diff --check
```

API ve web tür denetimi geçti. API'de üç dosyada 41, web'de altı dosyada 125 test geçti. 11 mobil dosya sözdizimi denetiminden geçti. Bildirim bağlantısında hesap ayrımı ve 2.999 / 3.000 ms sınırı ayrıca yerel olarak doğrulandı.

### Yöneticinin koşacağı testler

İlk komut için `TEST_ADMIN_URL` test PostgreSQL bağlantısını göstermeli. Yeni dosya `test/pos-mobile-e11.e2e-spec.ts`. Hesap, rol, mesai aralığı, açık adisyon, karar kanalı, not sınırı ve ikinci karar denetimini içerir. Sonraki dört dosya mevcut akışları doğrular. Mobil komutları uygulamanın kendi bağımlılıkları hazırken çalıştırın.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/pos-mobile-e11.e2e-spec.ts test/pos-approval-remote.e2e-spec.ts test/pos-approval-targets.e2e-spec.ts test/pos-terminal-e08.e2e-spec.ts test/pos-drawer-session.e2e-spec.ts)
(cd apps/mobile && npm run typecheck && npx jest --watchman=false --runInBand __tests__/pos-e11.test.tsx __tests__/drawer.test.tsx)
```

## Test sitesinde deneme

1. Test hesabında POS ve satışları açın. Bir satıcı ile eşik üstü işlemde yetkili ayrı bir yönetici seçin. İkinci hesap ve yetkisiz şubede aynı adreslerin veri döndürmediğini denetleyin.
2. Eşlenmiş terminalde bir ürünü ekleyip ikram veya zayi talebi açın. Yönetici uygulamasında Bildirimler › Satış onayları üzerinden talebi açın. Miktarı, ödeme bilgisini ve süreyi karşılaştırın. Notsuz zayi onayını, 500 karakter sınırını, ret doğrulamasını ve ikinci kararı deneyin. Yeni bir talebi onaylayıp geçmişte kanal ve sonucu kontrol edin.
3. Uygulama içi aynı bildirime peş peşe dokunun. Tek ayrıntı açılmalı. Açık kasa ve bekleyen paket varken tercihleri ayrı ayrı kapatıp hesap değiştirin. Diğer hesabın tercihleri değişmemeli.
4. Günlük satış › Satış ve kayıplar ekranında dün, hafta, ay ve şube kesimini aşan özel saatleri deneyin. 45 gün geçmeli, bir dakika fazlası reddedilmeli. Açık adisyon, personel alımı, kartın son dört hanesi, kalan ve servis toplamını test kaydıyla karşılaştırın.
5. Önceden hazırlanmış test kayıtlarında iptal, zayi, indirim ve ikramı kişiyle süzün. Adisyona girip geri dönün. Paketin durumuna, notuna, kanal, kampanya, ürün ve ödeme yüzdelerine bakın. Stok iznini kaldırınca maliyet dönmemeli.
6. Mesai çizelgesinde mola, net süre, açık çıkış çizgisi ve gecikmeyi karşılaştırın. Kilitli web terminalinde giriş ve mola kodları farklı olmalı.
7. Güvenli test sitesinde destekli tarayıcıda satış aramasındaki kamera düğmesine basın. İzni reddedin, yönergeyi izleyip tekrar deneyin. Bir kodla tek ekleme, Tekrar okut, farklı ürün, iki kod uyarısı ve market satırlarını deneyin. İzin beklerken pencereyi kapatın. Arka planda kamera ve ekran kilidi kalmamalı.

## Yapılmayanlar

- **Dış bağımlılık** F·M-01/31–33, /36–38 ve /41'in gerçek push bölümü, Y-5'in cihaz kaydı, SMS, uygulama kapalıyken teslimi ve push ile yenilemesi paket 10 ve sağlayıcı erişimi gerektiriyor. Mevcut push ve sahte sağlayıcılar değişmedi. Y-5 için yerel SSE eklenmedi. Uygulamanın mevcut istemcisinde akış desteği bulunmuyor. Liste zamanlı ve elle yenileniyor. 53. paketin `ApprovalsScreen.tsx` ve gezinme dosyaları korunduğu için ayrı POS ekranı kullanıldı.
- **Kısmi** F·K-01/11 doğrudan sistem ayarlarına geçiş tarayıcıdan güvenilir biçimde yapılamıyor. Site ayarı yönergesi ve yeniden deneme var. Kamera, fener, titreşim, yön ve ekran kilidinin gerçek cihaz doğrulaması yapılmadı. F·M-02/48–51 yalnız yerel kayıtları okuyor. Gerçek platform, kurye, banka ve cihaz işlemleri dış bağımlılık.
- **Kapsam dışı** E·S-13/05 ve F·K-01/01–06,37,40 yerel Android kabuğu, cihaz başlangıcı, yerel zil ve geri tuşu. F·K-01/32–35 harici ekran. X-22/01–03 Windows kabuğu ve köprüsü. Bu paket web el terminali ve yönetici uygulamasıyla sınırlı.
- **Diğer paketler** X-17/03,06–07 ve X-18/01–08 yerel oturum ve çevrimdışı satış paket 05. E·S-14/02–05, X-M01/01–21 ve X-08/12 kiosk ve müşteri uygulaması paket 12. X-M02/01–09 personelin kendi alım uygulaması paket 13. F·H-01/03,13–14,16–19,25–26,28–29,48,50–69 ayrı İK ürünü (çizelge §7.3). Stok QR'ı da bu grupta. Bu satırlarda E11 değişikliği yok.
- **Doğrulama** Veritabanı ve port isteyen e2e ile çalışan site ve cihaz denemeleri yapılmadı. Mobil Jest denemesi `jest-expo` bulunamadığı için başlamadı. Ayrı mobil bağımlılıklar ve yerel önbellek eksik olduğundan tam mobil tür denetimi ve bileşen sonuçları bekliyor.
