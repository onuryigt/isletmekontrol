# u-kabuk: üstünlük turu raporu

Dal `kardo/u-kabuk`, göç `20270301164000_u_kabuk` (yeni tablo yok; iki sütun ve bir CHECK).
Kardo'ya girilmedi; karşılaştırma `denetim3-a.md` / `denetim3-c.md` satırlarına dayanır.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| (c) 68 Bildirimler | Toplu okundu ve silme (eşit) | Kategori düzeyinde kanal tercihi vardı; tek bir türü (ör. "Görev atandı") susturmak yoktu | Tür bazında 1/7/30 gün ya da süresiz sessize alma; hesap bildirimleri susturulamaz (sunucu 400). Sunucu `notify` sırasında süzer (uygulama içi, telefon, e-posta). Satırda "Bu türü sessize al" menüsü + geri al; ayarlarda sessizdekiler listesi ve "Sessizi kaldır" (`api/src/notifications/preferences.ts`, `notifications.service.ts`, `notifications.controller.ts` `mute-kind`/`unmute-kind`; `web/.../notifications/NotificationsPage.tsx`, `components/NotificationSettings.tsx`) | Biz |
| (c) 70 Ek paket mağazası | Kategori çipleri (eşit) | Öneri yoktu | Son 30 günün kullanımına göre önerilen paket, gerekçe sayıyla ("Hesapta 6 kişi çalışıyor…"): satış dosyası aktarımı → POS_HUB, gelen e-fatura → STOCK, çalışan sayısı → BONUS, adisyon → LOYALTY; satışa kapalı ya da zaten açık paket önerilmez (`api/src/modules/market-recommend.ts`, `GET /modules/market/recommendations`, ACCOUNT_MANAGE; `web/.../market/MarketPage.tsx`) | Biz |
| (c) 80 Yetkiye göre menü ve rota gizleme | Var (eşit) | Yetkisiz bağlantı sessizce panele dönüyordu | Panele dönüşte "Bu sayfayı neden göremiyorum?" kutusu: rolün adı, eksik izin, kapalı modül, yalnız sahibe açık sayfa (sunucu anlatır, `POST /notifications/access-explain`); "Hesap sahibinden erişim iste" + not; sahiplere `ACCESS_REQUEST` bildirimi, kişi kartına bağlantı, denetim kaydı `access.requested`; 24 saatte bir istek, yetkisi olan/sahip/yalnız sahip sayfası reddedilir. Modül kapalı uyarısına da istek düğmesi (`api/src/notifications/access-request.ts`; `web/src/routes.tsx` `Denied`, `pages/panel/access/NoAccess.tsx`, `PanelLayout.tsx` tek satır) | Biz |
| (a) 43 Abonelik | Faturalar, ödeme geçmişi (eşit) | Yalnız yenileme toplamı tek satır | "Sonraki fatura" dökümü: temel ücret (şube), her ek paket, KDV, toplam; yenilemeyle değişenler (şube, dönem, eklenecek/çıkacak paket); son abonelik ödemesine göre fark; bu dönem alınan yapay zekâ kredisi ve yükseltme farkının tek seferlik olduğu (`api/src/billing/next-invoice.ts`, `billing.service.ts` `nextInvoice`; `web/.../NextInvoiceCard.tsx`) | Biz |
| (a) 44 Ek Abonelikler | Kategori çipli paketler (eşit) | Kartta açtığı sayfalar yoktu | Modül kartında "Açtığı sayfalar: …", ayrıntıda tam liste; menünün kendisinden türer, işletme türüne uymayan sayfa çıkmaz (`web/.../market/modulePages.ts`, `MarketPage.tsx`, `MarketDetails.tsx`) | Biz |
| (a) 45 Kayıtlı Kartlar | Portal, eşitleme (eşit) | **Zaten vardı:** 30 gün kala e-posta + uygulama içi bildirim, abonelik sayfasında uyarı | Eksik parça: son 7 günde ayrı "son hatırlatma" (ayrı tekilleştirme anahtarı, ayrı başlık/konu) (`api/src/billing/notices.ts`, `mail/billing-templates.ts`) | Biz |
| (a) 48 API | Anahtar, kullanım, kredi (eşit) | Dakika sınırı vardı, günlük tavan yoktu | Anahtar başına günlük istek tavanı (1–10.000.000, boş = yok); İstanbul gününe göre sunucuda 429 `DAILY_LIMIT` + `Retry-After` gece yarısına; değişiklik denetimde (`from/to`); listede "12 / 11" ve "Günlük tavan doldu" (`api/src/api-access/api-key.guard.ts`, `api-access.dto.ts`, `api-access.service.ts`; `web/.../ApiAccessPage.tsx`) | Biz |

## Yapılmayanlar

- Önerilen paketi tek dokunuşla satın alma yok; öneri yalnız ayrıntıyı açar, satın alma abonelik sayfasında sahibin onayıyla kalır (bilinçli).
- Sessize alma uygulama içi listedeki eski bildirimleri gizlemez; yalnız yenilerini durdurur.
- Erişim isteğini bildirimden tek dokunuşla onaylama yok; sahip kişinin kartında rolünü değiştirir.
- "Sonraki fatura" taksit planı ve indirim kuponu satırı göstermez (sunucu teklifinde yoklar).

## Sınama

- Sunucu: yeni birim testleri `preferences.spec.ts` (3), `notices.spec.ts` (+1), `next-invoice.spec.ts` (3), `market-recommend.spec.ts` (3); db: `notifications.e2e-spec.ts` (+2), `api-access.e2e-spec.ts` (+1), `modules.e2e-spec.ts` (+1).
- Web: `notifications.test.tsx` (+2), `NotificationsPage.test.tsx` (+1), `access/noAccess.test.tsx` (6), `MarketPage.test.tsx` (+2), `modulePages.test.ts` (2), `billing.test.tsx` (+2), `apiAccess.test.tsx` (+2); `src/i18n` (yeni dört ortak metin altı dilde).
- Sayılar teslim mesajında.

## Bizde zaten daha iyi olanlar

- Kart süresi uyarısı (45) bizde e-posta + uygulama içi + sayfa uyarısı olarak zaten vardı; bu turda son hafta hatırlatması eklendi.
- Yetkisiz sayfa artık sessiz yönlendirme değil; açıklama sunucudan gelir, istemci tahmin etmez.
