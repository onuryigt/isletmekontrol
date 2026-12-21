# Beşinci denetim: kapatma (salt okunur)

- Bakılan dal `kardo/ustunluk`, çalışma kopyası `~/Projects/isletmekontrol-wt/ustun`, uç `aeaa4b11` (2026-12-21 11:46 +0300). Çalışma ağacı temiz; depoda hiçbir dosya değiştirilmedi.
- Kardo tarafı: yalnız `00-rea-harita.md` ve dördüncü denetim raporları. Tarayıcı, dış adres yok.
- Bizim taraf yalnız `grep`, `sed -n`, `git log` ile okundu. Derleme ve test koşulmadı; testlerin **var olduğu** doğrulandı, geçtikleri ekip beyanı.
- Göçler dalda: `20270301171000_k4_muhasebe`, `20270301172000_sadakat_dogum_gunu`, `20270301172100_mobil_kismi_iade`, `20270301172200_platform_ai_key`, `20270301173000_k4_personel`.
- Yollar `apps/` altına görelidir. Üçlü = sunucu kuralı / ekran / test.

## Satır satır hüküm

### b (muhasebe, stok)

| # | Üçlü kanıtı | Hüküm | Dördüncü denetim |
|---|---|---|---|
| A1 e-Adisyon | Sunucu: `api/src/sales/e-adisyon.ts:131-177` (seçili `ids`, en çok `E_ADISYON_MAX`, kapsam dışı 403, yalnız `COMPLETED` pakete girer, atlanan sayı `X-Skipped` başlığında `:202`). Ekran: `web/src/pages/panel/ReceiptsPage.tsx:357-379,472-504` (satır/başlık seçim kutusu, "Seçilenleri e-Adisyon XML olarak indir (n)", "sayfadaki hepsi" duruyor). Test: `web/src/pages/panel/receipts.test.tsx:341-357`, `api/test/u-muhasebe.e2e-spec.ts:224-238` | **Eşit** (seçim kapandı; `send_e_tab` iletimi, PDF ve SAP Excel yok, dördüncü denetim de böyle demişti) | Eşit |
| A13 Personel ödemeleri | Yapılmadı (ekip söylüyor). `api/src/staff-payments/staff-payments.ts:14` hâlâ 7 kalem; `f1d94dcb`'den beri bu dizine yalnız dil commit'leri. Harita `00-rea-harita.md:282` türlerin adını vermiyor | **Eşit** | Eşit |
| B13 Vade hatırlatması | Sunucu: `api/src/finance/controls/controls.service.ts:42-65` (kanal ayarı, varsayılan false), `:445-448` (kapalıysa false), `:494` (cari `noDueReminder`, kanal kapalı, alacak tarafı değilse gitmez), `:497-510` (e-posta/SMS hedefi, `ledgerDueReminderSend` `skipDuplicates`), `:389-409` (`deliver`, sonuç `SENT/FAILED` kayda), tekillik `schema.prisma` `@@unique([accountId, kind, refId, dueDate, channel])`; cari işareti `:429-437`. Ekran: `web/src/pages/panel/finance/VatLockTab.tsx:69-70,91` (anahtarlar, gönderim geçmişi), `PartyDetailPage.tsx:188-199` (cari kapatma + geçmiş). Test: `api/test/k4-muhasebe.e2e-spec.ts:69-94`, `web/.../ledger.test.tsx:779-799` | **Biz** | Biz |
| C6 Fiyat sapması (mal kabul) | Sunucu: `api/src/purchasing/purchasing.service.ts:842-851` (faturadan stoğa girmişse sormaz, yoksa `entries.checkPrices` 409 `PRICE_DEVIATION`), denetim kaydı `:889`; dto `purchasing.dto.ts:107`. Ekran: `web/src/pages/panel/purchasing/OrderDetail.tsx:477-513` (409'da sapan satırlar + onay kutusu). Test: `api/test/k4-muhasebe.e2e-spec.ts:122`, `web/.../purchasing/purchasing.test.tsx` | **Biz** | Biz |
| D4 Reçete sürümü notu | Sunucu: `api/src/production/production-setup.service.ts:585-586` (400 `COST_NOTE_REQUIRED`), `:623-655` (`pendingVersions` → `noteRequired`, `costPct`). Ekran: `web/src/pages/panel/production/Recipes.tsx:676-686,726-728,754` (kutu önceden söyler, notu kutudaki pencerede sorar; eski listede 400 gelirse aynı pencere). Test: `web/.../production/production.test.tsx:261-302`, `api/test/k4-muhasebe.e2e-spec.ts:165` | **Biz** | Biz |

### c (sadakat, raporlar, asistan)

| # | Üçlü kanıtı | Hüküm | Dördüncü denetim |
|---|---|---|---|
| 6 Doğum günü | Personel kutlaması duruyor. Üye: `api/src/loyalty/loyalty-birthday.service.ts:4-11,108` (anahtar varsayılan kapalı, iletişim izni `contactConsentAt` şart), `:280-295` (üye başına yılda bir `ON CONFLICT (member_id, year)`, uygulamanın doğum günü puanıyla çift puan kontrolü), zamanlayıcı `loyalty-birthday.scheduler.ts:21`. Ekran: `web/src/pages/panel/loyalty/LoyaltyBirthday.tsx:322-339` (panoda "Bugün doğum günü olan üyeler"), `PanoSection.tsx:33`, `LoyaltyProgramPage.tsx:17`, `LoyaltyMembersPage.tsx:46`. Test: `loyaltyBirthday.test.tsx`, `loyalty-birthday.spec.ts`, `api/test/k4-sadakat-dogum-gunu.e2e-spec.ts` | **Biz** | Biz |
| 15 Kartta konum | Sunucu: `api/src/mobile-app/mobile-extras.service.ts:142,160` (`card`, şube başına `mapUrl`). Ekran: `web/src/pages/pos/MemberAppLocation.tsx:24-29,70-72` (konum yalnız tarayıcıda, en yakın şube, izin yoksa kartın şubesi), `MemberAppPage.tsx:29`, hesap `memberLocation.ts`. Test: `MemberAppLocation.test.tsx`, `memberLocation.test.ts`, `api/test/k4-sadakat-konum.e2e-spec.ts` | **Biz** (dördüncü denetimin en küçük işi yapıldı; cüzdan kartı ve yaklaşınca bildirim 24. satırda Kardo olarak kalıyor) | Eşit |
| 41 Gelir ve gider | Sunucu: `api/src/finance/finance-reports.service.ts:462-484` (önceki eş uzunlukta dönem), `api/src/finance/finance.ts:613` (`revenueSourceChanges`: fark ve yüzde). Ekran: `web/src/pages/panel/finance/FinanceReportsPage.tsx:512,886-887`. Test: `finance.test.tsx`, `api/test/k4-muhasebe.e2e-spec.ts:179` | **Biz** | Eşit |
| 49 / 50 Stok tüketimi | Sunucu: `api/src/stock/stock-reports.service.ts:228-229` (eşik `usageDeviationAlert`, varsayılan 10), `stock-counts.service.ts:99-104` (`productIds` ile sayım, bugünkü kart varsa `skipped`), reçete `ingredientId` süzgeci. Ekran: `web/src/pages/panel/stock/ConsumptionPage.tsx:268-272,296-318,336-354`, `RecipesPage.tsx:392`. Test: `stock2.test.tsx`, `api/test/k4-muhasebe.e2e-spec.ts:193` | **Biz** / **Biz** | Eşit / Eşit |
| 51 Çalışma saatleri | Sunucu: `api/src/report-delivery/work-hours-alert.ts`, `report-subscriptions.service.ts:399-412`, eşik `api/src/sales/sales-report-settings.ts:41,221-225` (alan gelmezse eski değer korunur). Ekran: `SalesThresholdsDialog.tsx` "Çalışma saati farkı". Test: `work-hours-alert.spec.ts`, `web/src/pages/k4Personel.test.tsx`, `api/test/k4-personel.e2e-spec.ts` | **Biz** | Eşit |
| 78 Asistan kaynağı | Sunucu: `api/src/ai/record-links.ts:45-51` (kişi, stok ürünü, adisyon, fatura, cari; web rotası izinleriyle aynı), `:72-75` (`canOpenRecord`: izin + şube kapsamı), `:88-94`; `tools.ts:140-142,214,243`; `ai.service.ts:32`. Ekran: `web/src/components/assistant/AnswerSources.tsx:44-47`. Hedef rotalar var (`routes.tsx:553,625,642`; `lib/receipts.ts:160` `?fis=`, `InvoicesPage.tsx:59` `?belge=`) | **Biz** (yarım kısım aşağıda) | Biz |

### a (POS, asistan anahtarı, raporlar)

| # | Üçlü kanıtı | Hüküm | Dördüncü denetim |
|---|---|---|---|
| 9 Not kapsamı | Ekran: `web/src/pages/pos/delivery/OrderForm.tsx:5,78` ve `SaleScreen.tsx:165` (aynı `notesForMenuItem`). Sunucu: `api/src/pos/note-presets.ts:73` (`scopeLineNote`), `tickets.service.ts:1172-1176,1240,1452-1467` (personel yollarında ayıklama, `droppedNotes` olay kaydında), paket formu `delivery/orders.service.ts:181` (`scopeNotes: staffForm && !platform`), `delivery.controller.ts:180`. Test: `api/test/k4-sadakat-not-kapsam.e2e-spec.ts` | **Biz** | Biz |
| 30 / 31 / 32 / 46 Yapay zekâ anahtarı | Tek kural: `api/src/ai/platform-key.ts:1-45` (panel önce, sonra ortam; ortam yalnız burada okunur). Kullananlar: `provider.ts:235-253,303` (`driverPlatformKey`), `platform/ai-settings.controller.ts:15,177` (`onboardingPlatformKeys`). `process.env.AI_API_KEY` / `POS_ONBOARDING_OPENAI_KEY` başka yerde okunmuyor (grep boş). Test: `api/test/k4-ai-anahtar.e2e-spec.ts` | 30 **Biz**, 31 **Biz**, 32 **Eşit**, 46 **Biz** | Biz, Biz, Eşit, Biz |
| 37 Ortalamadan hariç | Sunucu: `api/src/sales/sales-depth.service.ts:85,962` (`averageExcluded`), dışa aktarım `:472`. Ekran: `web/.../sales-reports/SalesReportPage.tsx:583-590,689,755` (iki sayı, etiketler, baskı başlığı). Test: `web/src/pages/k4Personel.test.tsx`, `api/test/report-network.e2e-spec.ts` | **Biz** | Eşit |
| 54 Mobil kısmi iade | Sunucu: `api/src/mobile-app/mobile-pos.service.ts:357-368` (`refundInfo`), `:409-510` (tutar ya da kalem, neden zorunlu `:411`, adisyonda `REFUND`/`PAYMENT_VOID` komutu `:473-489`, yapan kişi `byName` `:510`); uçlar `mobile-app.controller.ts:179,185`. Ekran: `web/.../loyalty/MobilePaymentRefund.tsx`, `MobileAppPage.tsx`. Test: `MobilePaymentRefund.test.tsx`, `api/test/k4-sadakat-mobil-kismi-iade.e2e-spec.ts` | **Biz** (sağlayıcı sahte; Kardo'nun `/payments`, `/payment-return` içeriği haritada yok, dördüncü denetimin önerdiği iş yapıldı) | Eşit |

### d (personel, menü)

| # | Üçlü kanıtı | Hüküm | Dördüncü denetim |
|---|---|---|---|
| P14 Abonelik hedefi | Sunucu: `api/src/bonus/bonus.dto.ts:69` (`SUBSCRIPTIONS`), `bonus.ts:39-48,91-101,342`, `bonus.service.ts:517-527,856-868` (abonelik ürünleri adedi + yeni sadakat üyesi; daraltma 400), şema `schema.prisma:2941`. Ekran: `web/src/lib/bonus.ts:39-95,268`, `TargetKinds.tsx`, `BonusPage.tsx`; canlı kart `web/src/pages/staff/MyTargetCard.tsx:51-56` (`fmtMetric`). Test: `bonus.spec.ts`, `k4Personel.test.tsx`, `api/test/k4-personel.e2e-spec.ts` | **Biz** (Kardo'nun dört hedef türü artık var; ölçüt ikame, aşağıda) | Eşit |
| P19 Ağırlıklı anket | Sunucu: `api/src/inspections/daily-survey.ts:19-62,86-97` (`weightedYesPct` gün, kişi, toplam), `daily-survey.service.ts:24-36,134-136` (gönderimde ağırlık yanıta yazılır, eskilerde soru bankasından). Ekran: `web/.../inspections/SurveySummaryDialog.tsx:20-24,75-90` (ağırlıklı ve düz yan yana, açıklama, ağırlık sütunu). Test: `daily-survey.spec.ts`, `k4Personel.test.tsx`, `api/test/u-personel.e2e-spec.ts` (ekip beyanı) | **Biz** | Eşit |
| M20 Tükendi açılışı | Kod değişmedi (`api/src/pos/stock-out-reopen.scheduler.ts:20-24`, `POS_STOCK_OUT_REOPEN_INTERVAL_MINUTES` 0 ise kapalı). Kurulum: `deploy/docker-compose.yml:114` `:-1`, `deploy/.env.example:67` `=1`, `apps/api/.env.example:129` `=0` (yerel). Artık canlıda açık geliyor | **Biz** | Biz |

### t-onarim'ın iki davranış değişikliği

| Değişiklik | Kanıt | Durum |
|---|---|---|
| 1. Faturalı depo transferinde alış faturası onay penceresinden geçmez, sapma denetim kaydına düşer | `api/src/stock/stock-transfers.service.ts:23,576-579` (`priceDeviations` → `ledger.invoice_price_deviation_recorded`), etiket `api/src/audit/audit.ts:825`; test `api/test/u-muhasebe.e2e-spec.ts:344`. k4-muhasebe'nin birim çevirme düzeltmesi (`controls.ts comparablePrevious`) aynı `priceDeviations`'ı kullandığı için bu kayda da geçer | Duruyor, doğru |
| 2. Üretim "Onay bekleyenler" kutusunda `COST_NOTE_REQUIRED` gelince sürümler penceresi açılır | `Recipes.tsx`'te bu davranış artık yok; k4-muhasebe onu kutudaki not penceresiyle değiştirdi (`Recipes.tsx:676-686`). Sürümler penceresi yalnız reçete adından açılıyor (`:146,212`). Test de buna göre (`production.test.tsx:261-302`) | Bilerek yerine geçti (k4-muhasebe raporu "Onur'a söylenecek" D4'te yazıyor); tutarlı |

### Yeni "onaysız geçmez" kurallarının ekran dışı çağıranları

Kapatma turunda eklenen tek yeni ret kuralı C6 (mal kabulde 409 `PRICE_DEVIATION`). Ayrıca not kapsamı (ayıklama, ret değil) ve mobil kısmi iadenin gerekçeli 409'ları.

| Kural | Yol | Bulgu |
|---|---|---|
| C6 | Panel `OrderDetail` → `POST /purchasing/orders/:id/receipts` | Tek çağıran (`web/.../purchasing/OrderDetail.tsx:481`; `purchasing.receive` başka yerden çağrılmıyor, `purchasing.controller.ts:155-156`) |
| C6 | Toplu işlem | Toplu teslim alma ucu yok (`purchasing.controller.ts` yazma uçları: talep, sipariş, onay, gönder, kapat, teslim, teslim iptali, eşleştirme, öneri) |
| C6 | Dış API `/v1` | Yalnız okuma + `POST v1/sales` (`api/src/api-access/v1.controller.ts:22-64`); teslim/stok girişi yok |
| C6 | Mobil (Expo personel), Windows uygulamaları | `apps/mobile`, `windows-*` içinde `purchasing` çağrısı yok |
| C6 | e-Fatura gelen kutusu, belge okuma, yapay zekâ yazma eylemi | Yalnız taslak (`ai/write-tools.ts` türleri: `INVOICE_DRAFT`, `COLLECTION(_DRAFT)`, `PARTY_*`, `SHIFT_DRAFT`); stoğa giriş fatura onayında `stock-invoices.ts:86` `createIn` ile, orada A8 soruyor |
| C6 | Fatura önce stoğa işlediyse | `invoiceStocked` ile sorulmaz (`purchasing.service.ts:842-845`) — çift soru yok |
| C6 | Stok transferi, üretim emri, stok talebi | `createIn` (fiyat denetimi yok) — kapsam dışı, değişmedi |
| Not kapsamı | Kasa / paket formu (personel) | **Sessiz ayıklama**: düşen parça yalnız olay kaydına `droppedNotes` yazılıyor; web'de `droppedNotes` hiçbir yerde okunmuyor (grep boş). Ekran zaten kapsam dışı hazır notu sunmadığı için pratikte yalnız elle birebir aynı yazılan metni etkiler; ekip bunu "Onur'a söylenecek" 7'de yazdı |
| Not kapsamı | QR, kiosk, platform, mobil gel-al, `/v1/sales` | Uygulanmıyor (`orders.service.ts:181` `staffForm && !platform`) — atlanan kural, ama bilerek ve raporlu |
| Mobil kısmi iade | Adisyon komutu reddederse | Hata yukarı çıkıyor (`mobile-pos.service.ts:467-489`), sessiz değil; sağlayıcı iadesi düşerse 409 `REFUND_FAILED` (`:495-497`) |

## Yarım / tutarsız bulunanlar

1. **78 (yarım, ekip söylüyor):** adisyon, fatura ve cari bağlantı kuralı yazılı ama bu kayıtları döndüren asistan aracı yok; araçlardan yalnız kişi (`tools.ts:214,243` `personRecords`) ve stok ürünü kaydı geliyor. Görev, haftalık saat ve izin çıktıları bağlantısız.
2. **49–50 "Sayım iste":** depoda bugünün sayım kartı varsa sunucu yeni kart açmıyor, var olanı (`skipped`) döndürüyor (`stock-counts.service.ts:104`), ekran onu açıyor (`ConsumptionPage.tsx:344`). O kart başka ürün/kategori için açıldıysa istenen ürün içinde olmayabilir; ekran bunu "zaten varsa o açılır" diye söylüyor ama ürünün kartta olup olmadığını denetlemiyor.
3. **6 Doğum günü otomatik gönderimi canlıda kapalı:** `LOYALTY_BIRTHDAY_INTERVAL_MINUTES` iki kurulum dosyasında da 0 (`deploy/docker-compose.yml:93`, `deploy/.env.example:53`). Program anahtarı açılsa bile otomatik kutlama gitmez; yalnız panodan elle gönderim çalışır. Öbür zamanlayıcılar canlıda açık geldiği için tutarsız; bilerek mi (İYS/ticari SMS) belgelenmeli. Ayrıca üyenin kendisi izin veremiyor (katılma sayfasında ve `/uye`'de izin kutusu yok, yalnız panelden), e-posta kanalı yok.
4. **B13 kalıcı PENDING:** gönderim satırı işlem içinde `PENDING` yazılıyor, iletim işlemden sonra (`controls.service.ts:383-384`). Süreç bu arada düşerse satır `PENDING` kalır ve tekillik (`skipDuplicates`) yüzünden aynı vade için bir daha gönderilmez; `FAILED` satırlar için de yeniden deneme yok.
5. **P14 ölçüt ikame:** bizde müşteri aboneliği kaydı yok; ölçüt "planda seçilen abonelik ürünlerinin satış adedi + yeni sadakat üyesi" (`bonus.ts:39-48`). Ürün listesi boşsa yalnız üye sayar. Kardo'nun "Abonelik" türünün ne saydığı haritada yok.
6. **15 dil:** `/uye` metinleri sarılı ama `pages/pos/` için sözlük parçası yok; ekran Türkçe dışı dillerde Türkçe kalır (dil denetçisinin kapsamı, yalnız not).
7. **Kurulum dosyaları:** k4-personel taramasında `BILLING_JOBS_INTERVAL_MINUTES` `deploy/docker-compose.yml`'de ve `deploy/.env.example`'da yok (yalnız `deploy/api.env.example:50` ve `apps/api/.env.example`); `ACCOUNTING_TRANSFER_INTERVAL_MINUTES` ve `PRINT_QUEUE_TICK_MS` `apps/api/.env.example`'da yok. Görev "her biri iki kurulum dosyasında" diyordu; ekip raporu BILLING_JOBS'u "vardı (api.env)" diye geçiyor.
8. **A13:** yapılmadı; gerekçe (tür adları haritada yok, `ALTER TYPE` geri alınamaz) geçerli.
9. **D4 / t-onarim:** onarımın "sürümler penceresine git" davranışı kaldırıldı; tutarlı ama onarım raporu (`t-onarim.md:33`) artık güncel değil.

Ekibin "yapıldı" dediği ama kodda bulunamayan parça yok; yukarıdakiler kenar durumları ve ekiplerin kendi yazdığı eksikler.

## Sayım (dördüncü denetime göre)

İncelenen 22 satır (b 5, c 7, a 7, d 3; 49 ve 50 ayrı, 30/31/32/46 ayrı sayıldı).

- **Değişen 9 satır, hepsi Eşit → Biz:** c 15, 41, 49, 50, 51; a 37, 54; d P14, P19.
- **Değişmeyen 13:** A1 Eşit, A13 Eşit, B13 Biz, C6 Biz, D4 Biz, 6 Biz, 78 Biz, 9 Biz, 30 Biz, 31 Biz, 32 Eşit, 46 Biz, M20 Biz.
- Biz → Eşit ya da Kardo'ya düşen yok.
- Son durum bu 22 satırda: Biz 19, Eşit 3 (A1, A13, 32), Kardo 0.
