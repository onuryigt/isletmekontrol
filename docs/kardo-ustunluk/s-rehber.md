# Son tur: rehber (s-rehber)

Dal: `kardo/s-rehber` (`origin/kardo/ustunluk` ucu `24ceb4bc` üstünde). Göç yok. Kardo'ya girilmedi.

## Özet

- Elle yazılmış tur sayısı 109'dan 152'ye çıktı (43 yeni tur). Yeni kayıtlar beş dosyada: `apps/web/src/lib/tours/partE.ts` … `partI.ts`.
- Benzersiz `data-tour` adı 224'ten 293'e çıktı. Sayım yöntemi: test dışı `.tsx` dosyalarındaki `data-tour="…"` ve `tour="…"` değerleri, `git grep | sort -u`. `t-rehber.md`'deki "241" sayısı benzersiz ad sayısı değil; aynı yöntemle `24ceb4bc` ucunda 224 çıkıyor.
- Sayfa dosyalarına yalnız `data-tour` niteliği eklendi. İstisna: `KitchenPanel.tsx` içindeki ortak `Section` bileşeninin var olan `tour` özelliği kullanıldı. Diff denetlendi: bu nitelikler çıkarılınca 59 eklenen satır 59 silinen satırla birebir aynı.

## Test neden yakalamıyordu

`rehber.test.tsx` "sahibin menüsündeki her sayfanın elle yazılmış turu var" testi `test/fakeApi.ts` içindeki `ownerAccess()` ile çalışıyordu. Oradaki izin listesi (`ALL_PERMISSIONS`) eski; POS, finans, stok, denetim ve destek izinleri yok. Bu yüzden test, gerçek hesap sahibinin menüsündeki 36 satırı hiç görmüyordu. Anlaşmalı şirketler, onay geçmişi ve muhasebe aktarımı da bu satırlar arasındaydı (ikinci denetimin bildirdiği açık).

Test artık bütün izinleri olan bir hesap sahibiyle koşuyor (`fullOwner`, izin anahtarı listesinden bağımsız). Hem şubeli (`FRANCHISE`) hem tek şubeli (`SINGLE`) işletmenin menüsü denetleniyor. Tur, kişinin görebildiği turlar arasında olmalı (`canSeeTour`).

`/satis` testin dışında: bu satır satış ekranını yeni sekmede açıyor, panelde bir sayfası yok. `/pos` ile başlayan satırlar da eskisi gibi dışarıda.

## Yazılan turlar (43)

| Grup | Sayfalar | Dosya |
|---|---|---|
| Testin ilk düşürdüğü 8 | Bildirimler; ödeme raporlarının 5 sekmesi (`?sekme=gunluk-hesap`, `satilan-urunler`, `odemeler`, `tutar-hatali`, `cari`); Ciro (`satis-raporlari/branches`); Rapor dosyaları ve abonelikler | `partE.ts` |
| Satış ekranı 1 (9) | Onay talepleri, Kasa ve gün sonu, İşlem günlüğü, **Onay geçmişi**, Sipariş karşılaştırma, Teslimat ayarları, Kanal fiyatları, Personel ürün puanları, Personel indirimleri | `partF.ts` |
| Satış ekranı 2 (8) | PIN'im, Yazdırma kuyruğu, Ürün etiketleri, Garson zilleri, Mutfak raporu, Çekmece kaydı, Geri bildirim formları, **Muhasebe aktarımı** | `partG.ts` |
| Muhasebe (10) | Satış faturaları (`?tur=satis`), Alış faturaları (`?tur=alis`), Cari mutabakat, Muhasebe kapanışı, Banka hesapları, Çek ve senet, Hazine ve nakit akışı, Vergi takvimi, **Anlaşmalı şirketler**, Belge onayları | `partH.ts` |
| Stok, denetim, destek (8) | Ürün talepleri, Satın alma, Üretim, Denetim planı, Denetim formları, Soru bankası, Denetim raporu, Destek talepleri | `partI.ts` |

Her turun yolu, izni, modülü ve işletme türü menü satırıyla aynı. Mümkün olan yerde aynı sabit kullanıldı (`POS_PATHS`, `TREASURY_PATHS`, `INSPECTION_PATHS` gibi). Metinler sayfa bileşenleri okunarak yazıldı.

### Sekmeli adres düzeltmesi

Menüde sorgulu satırlar var (ödeme raporu sekmeleri `?sekme=`, faturalar `?tur=`). Tur arama ise yalnız yolu (`pathname`) karşılaştırıyordu. Bu yüzden sorgulu turun çipi canlı ekranda çıkmazdı; tur başlatılınca TourHost "sayfa değişti" sanıp turu hemen kapatırdı.

Düzeltme:
- `lib/guides.ts`: `tourForPath` ve `introTourFor` adresi yol ve sorgu olarak ayırıyor. Sorgulu tur, menüdeki gibi (`navMenu.itemMatches`) yalnız sorgu değerleri adreste de varsa eşleşiyor ve sorgusuz turdan önce geliyor.
- Yeni `tourIsHere`. `suggestedTour` sekmeye özgü turu önce öneriyor.
- `components/shell/{PageGuideChip,TopBarTools,CommandPalette,HelpBubble,TourHost}.tsx`: tura `pathname + search` veriliyor.
- Sorgusuz adreste genel tur açılıyor; örneğin `?sekme=iadeler` adresinde `c-odeme-raporlari`.

### Diğer ekiplerin sayfaları için tanıtım turu

`rehber.test.tsx` içinde iki yeni bölüm var.

"Diğer ekiplerin ekleyeceği sayfalar" bölümünde sahibin menüsüne üç örnek satır ekleniyor: düz, sekmeli ve Türkçe harfli. Sınananlar:
- menü kaydından tanıtım turunun türemesi,
- alt sayfada ve kendi sekmesinde çıkması,
- olayla gelen anahtarın aynı tanıtımı bulması,
- sekmesiz adreste çıkmaması,
- menüdeki her satırın tanıtım anahtarının geçerli (ASCII, en çok 60 karakter) ve benzersiz olması, elle yazılmış bir turun anahtarıyla çakışmaması.

"Sekmesi menüde ayrı satır olan sayfa" bölümünde sekme eşleşmesi, öneri ve çip (ekran testiyle) sınanıyor.

Kapanış turundaki `k-*` ekiplerinin sayfalarına dokunulmadı. Onlar sahibin menüsüne satır eklerse bu test, `lib/tours/` altına tur yazılana kadar düşer; kuralın istediği de bu.

## Sınama

- `src/lib/rehber.test.tsx` → 13 test geçti. Önce 8 testten 1'i düşüyordu; 5 test eklendi, biri genişletildi.
- İlgili dosyalar (`components/shell` tamamı, `navMenu`, `phase51`, `posPayments`, `adisyonReports`, `sales-reports`, `report-delivery`, `notifications`) → 14 dosya, 165 test geçti. Bu koşu ikinci partiden önce yapıldı.
- Çapa eklenen sayfaların testlerinden 4 dosya, 137 test geçti (Reconcile, Delivery, posOps, Drawer).
- `apps/web`: `npx tsc --noEmit -p tsconfig.json` → temiz.
- Bütün web paketi, 8 turluk ilk partiden sonra: 339 dosya, 3377 test; 4 test düştü (3 dosya), hiçbiri rehberle ilgili değil:
  - `design/design.test.tsx` (sabit renk): s-rapor'un işi.
  - `posCatalogExtras.test.tsx` ve `PosScreenD1c.test.tsx` (iki test): 6–15 saniyelik zaman aşımları. Yük altında düşen barkod ve ürün kartı testleri; bu dosyalara dokunulmadı.
- Bütün web paketi, 43 turluk son durumda: 339 dosya, 3377 test; 5 test düştü (4 dosya). `design.test.tsx` yine s-rapor'un sabit renk işi. Kalan 4 test (`posCatalogExtras`, `PosScreenD1c` ×2, `PosTicketOps`) yük altında zaman aşımı: üç dosya tek başına koşunca 70/70 geçti.

## Yapılmayanlar

- **Turlar tarayıcıda açılıp denenmedi.** Hedefler bileşen okunarak yazıldı. Hedefi bulunmayan zorunlu adımın balonu ortada çıkar, isteğe bağlı adım atlanır. Seçiciler birleştirmeden sonra test sitesinde doğrulanmalı. Özellikle:
  - paket sayfaları kendi `<main>` öğesini çiziyor, bu yüzden başlık yerine sayfa çapası kullanıldı;
  - `PRIMARY` seçicisi boş listede sayfadaki başka bir dolu düğmeyi gösterebilir.
- **Ödemeler sekmesinde süzgeç değişince tur kapanır.** Sayfa, "Ödemeler" seçiliyken `?sekme=odemeler` değerini adresten siliyor; o anda açık olan `e-odeme-odemeler` turu "sayfa değişti" diye kapanıyor. Adımlar süzgeç değiştirmeyi gerektirmediği için sayfa mantığına dokunulmadı.
- **`test/fakeApi.ts` içindeki eski `ALL_PERMISSIONS` güncellenmedi.** Diğer testleri etkiler; yalnız rehber testi kendi tam yetkili sahibini kullanıyor.
- **Bölüm seçimi ekibin kararı.** Örneğin Onay talepleri "Salon", Belge onayları "Personel" bölümünde. Menüdeki alt başlıkla birebir değil.

## Çakışma beklenen dosyalar

- **Sayfalar (yalnız satır içi `data-tour`, çözümü kolay):**
  - Bildirimler, Rapor dosyaları (s-rapor e-posta eki), `SalesReportPage.tsx`.
  - Finans sayfaları: `InvoicesPage`, `MutabakatPage`, `BankAccountsPage`, `ChequesPage`, `TreasuryPage`, `TaxCalendarPage`, `CorporatePage` (s-finans).
  - `AckDocumentsPage`; denetim sayfaları `PlanPage`, `FormsPage`, `QuestionBankPage`, `ReportPage`.
  - POS sayfaları: `PosApprovalsPage`, `PosMyPinPage`, `PosOpsLogPage`, `PosStaffPointsPage`, `PosStaffWalletsPage`, `accounting/AccountingTransferPage`, `printers/*` (4 dosya), `receipts/PosLabelsPage`, `pages/pos/ApprovalPage`, `pages/pos/delivery/{DeliveryPanel,FeedbackForms,Reconcile,Settings}`, `pages/pos/drawer/Panel` (s-satis, s-stok).
- **`lib/guides.ts`:** `TOURS` satırı ve importlar; yeni `PART_*` ekleyen ekiple tek satırlık çakışma. Ayrıca `tourForPath`, `introTourFor` ve `suggestedTour` değişti.
- **`lib/rehber.test.tsx`.**
- **`components/shell/{PageGuideChip,TopBarTools,CommandPalette,HelpBubble,TourHost}.tsx`:** `useLocation()` satırı. s-dil kabuk metinlerini sararken aynı dosyalara dokunacak; çakışma satır düzeyinde, anlamca bağımsız.
