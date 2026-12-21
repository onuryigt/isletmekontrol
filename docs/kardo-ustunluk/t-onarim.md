# t-onarim: ortak dalda düşen veritabanı testleri

Başlangıç: `origin/kardo/ustunluk` ucu `f1d94dcb`. Beş dosyada düşen testlerin her biri için neden bulundu, karar verildi.

| Test | Neden (commit) | Karar | Yapılan |
|---|---|---|---|
| `treasury.e2e-spec.ts` › alınan çek… (onay 409) | `926dcbf8` u-muhasebe A8: alış faturası onayında son alıştan sapma `409 PRICE_DEVIATION`. Yardımcı, aynı cari ve "Mal" adıyla farklı tutarlarda alış onaylıyor. | Yeni davranış bilerek geldi. | Test yardımcısı onaya `acknowledgePriceDeviation: true` gönderiyor (tek satır). |
| `ledger.e2e-spec.ts` › kalem listesi fiyat değişimi | Aynı (A8). Test bilerek %20 ve üstü fiyat değişimi giriyor. | Bilerek geldi. | `approve` yardımcısı sapma onayı gönderiyor. |
| `ledger.e2e-spec.ts` › dışa aktarma (4 yerine 2 satır) | Önceki testteki onaylar 409'a düştüğü için domates faturaları onaysız kaldı; ayrı bir bozulma yok. | — | Yukarıdaki düzeltmeyle geçiyor. |
| `pos-e13.e2e-spec.ts` › X-L05–06 (1 yerine 0 kart) | `63d2825d` sadakat e-posta doğrulaması: doğrulama zorunluyken (test kurulumu `verifyEmail: true`) e-postayla arama yalnız doğrulanmış adreste bulur. Aynı kural `pos-loyalty-control.e2e-spec.ts`'te açıkça sınanıyor. | Bilerek geldi. | Test, kartı kaydettikten sonra adresi doğrulanmış işaretliyor ve `verified=yes` ile arıyor; "izin geri alınınca e-posta aramadan çıkar" sınaması aynen kaldı. |
| `pos-rollout.e2e-spec.ts` › %100'e geçiş 400 | Tek başına 3/3 geçti: kararsız. %10 aşamasından çıkarken hazırlık **platform genelinde** sayılır; önceki test dosyalarının (`platform-pos-health`, `pos-bridge`, `pos-print-queue`) `health:'error'` bildiren kasalarının rastgele hesap kimliği %10 dilimine düşerse son 15 dakikadaki hatası %100'e geçişi durdurur. Ürün kuralı doğru. | Test kimliğe bağlıydı. | %100 adımından önce testin kendi iki hesabı dışındaki kasa bildirimleri sahip bağlantısıyla 15 dakikalık pencerenin dışına itiliyor. |
| `edge-cases.e2e-spec.ts` › bütün uçlar (399 sn) | Ölçüldü: 1723 uç, 9526 istek, istek süresi toplamı 478 sn; bunun **300 sn'si tek istek**: `GET /overview/pano-stream` (`2d664200`, panonun SSE canlı akışı, 300 sn sonra kapanıyor). Kalan 9525 istek ~178 sn. Uç sayısı da arttı (`@Get/@Post…` sayısı sınır 360 sn yapıldığında 1245, şimdi 2061). | Kapsam daraltılmadı, süre sınırı büyütülmedi. | Akış yanıtlarında (`text/event-stream`) ilk parça okunup bağlantı kesiliyor, sızıntı denetimi o parçada yapılıyor; istekler 6'lı sınırlı eşzamanlılıkla gidiyor. Süre 58,7 sn. |

Olağandışı yavaş uç: `GET /overview/pano-stream`. Uç doğru davranıyor (akış uzun yaşar), ama hesaplar arası tarama gibi her ucu çağıran testlerde bağlantıyı kesmek gerekiyor.

## Ekranı olmayan çağıranlar (A8, C6, C7, D4)

| Kural | Çağıran yol | Durum | Karar |
|---|---|---|---|
| A8 `PRICE_DEVIATION` (alış faturası onayı) | Panel fatura ayrıntısı (`InvoiceDetailDialog` → `ApproveInvoiceDialog`) | Sapma listesi gösteriliyor, onay iletiliyor. | Değişmedi. |
| A8 | Toplu onay | Fatura için toplu onay yok (`approve` yalnız `POST /finance/invoices/:id/approve`'dan çağrılıyor). | — |
| A8 | e-Fatura gelen kutusu, toplu belge okutma (`einvoice.service`, `invoice-batch.service`) | Yalnız **taslak** yaratıyor; onay panelde yapılıyor. | Kural onay anında, ekranlı yolda çalışır. |
| A8 | Yapay zekâ yazma eylemi (`INVOICE_DRAFT`) | Yalnız taslak. | Aynı. |
| A8 | Stok farkı faturası (`stock-difference-invoice.service`) | Taslak. | Aynı. |
| A8 | Mal kabul / satın alma | Fatura onaylamıyor. | — |
| A8 | Dış API (`/v1`), mobil uygulama, Windows uygulamaları | Fatura onay ucu yok. | — |
| A8 | Faturalı depo transferi (hedefte onaylı alış faturası, `stock-transfers.service`) | Onay penceresinden geçmeden doğrudan onaylı yazılıyor; kural uygulanmıyordu ve iz de kalmıyordu. | Kural bu yolda uygulanmıyor (fiyat iç transfer fiyatı); eşiği aşan sapma artık `ledger.invoice_price_deviation_recorded` denetim kaydına düşüyor. Test: `u-muhasebe.e2e-spec.ts` "A8 (t-onarim)…". |
| A8 | Merkez ofis ücret faturası (`franchise-office.service`) | Doğrudan onaylı; kalemler stok kartına ve cariye bağlı değil, sapma hesaplanamaz (her zaman boş). | Değişmedi. |
| A8 | Ödeme/tahsilat belgeleri (`money-docs.ts`) | Alış faturası değil. | — |
| C6 `PRICE_DEVIATION` (elle stok girişi) | Panel `EntriesPage` | Sapma gösterilip onayla yineleniyor. Başka çağıran yok (onaylı alış faturasından giriş `createIn` ile yazılır, C6'ya girmez). | Değişmedi. |
| C7 `RECOUNT_REQUIRED` (sayım onayı) | Panel `CountsPage` | Eşitlemeden önce ikinci sayım gereken satırlar ve uyarı gösteriliyor. Mobil yalnız sayım giriyor, onaylamıyor. | Değişmedi. |
| D4 `COST_NOTE_REQUIRED` (reçete sürümü onayı) | Reçete sürümleri penceresi | Not alanı var. | Değişmedi. |
| D4 | Üretim › "Onay bekleyenler" listesindeki "Onayla" | Notsuz gönderiyordu; 400 yalnız hata metni olarak görünüyordu, not yazacak yer yoktu. | Bu hata gelince not alanının olduğu sürümler penceresi açılıyor (`Recipes.tsx`). Test: `production.test.tsx` "karar notu isteyen sürüm…". **Sonraki not (k5-kapanis):** bu davranış artık yok; k4-muhasebe onu "Onay bekleyenler" kutusunda notu doğrudan soran pencereyle değiştirdi (`Recipes.tsx`, bkz. `k4-muhasebe.md` D4). |

## Değişen dosyalar

- `apps/api/test/treasury.e2e-spec.ts`, `ledger.e2e-spec.ts`, `pos-e13.e2e-spec.ts`, `pos-rollout.e2e-spec.ts`, `edge-cases.e2e-spec.ts`: yukarıdaki en küçük uyarlamalar.
- `apps/api/src/stock/stock-transfers.service.ts`, `apps/api/src/audit/audit.ts`: transfer alış faturasında sapma kaydı ve etiketi.
- `apps/api/test/u-muhasebe.e2e-spec.ts`: yeni test.
- `apps/web/src/pages/panel/production/Recipes.tsx`, `production.test.tsx`.

## Sınama

- API tip denetimi: temiz. Web tip denetimi: temiz.
- API birim testleri: 268 dosya, 2445 geçti.
- Veritabanı testleri (tek koşu, 15 dosya: `edge-cases`, `treasury`, `ledger`, `pos-e13`, `pos-rollout`, `u-muhasebe`, `u-stok`, `stock-recipes`, `u-sadakat-qr-loyalty`, `pos-loyalty-control`, `pos-loyalty-records`, `u-merkez-2fa`, `u-merkez-ariza`, `u-merkez-tatil`, `rls-coverage`): 144/144 geçti; `edge-cases` 58,7 sn.
- `pos-rollout` değişiklik öncesi tek başına 3 kez: 3/3 geçti (kararsızlık tam koşuya özgü).
- Web: `production.test.tsx` 15/15 geçti.

## Yapılmayanlar

- Tam paket (280 dosya) koşulmadı; kurala göre yalnız dokunulan ve etkilenen dosyalar koşuldu.
- `pos-rollout` kararsızlığı yabancı hatalı hesabın %10 dilimine düşmesine bağlı olduğu için yeniden üretilemedi; neden kod ve ölçümle gösterildi, düzeltme dilimden bağımsız.
- `priceDeviations` stok kartı tabanında farklı birimlerdeki (g/kg) kalemleri birim çevirmeden karşılaştırıyor; önceden var olan bir eksik, bu iş kapsamında değiştirilmedi.
