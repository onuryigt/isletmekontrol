# İkinci tur: loyalty2 (sadakat)

Kaynak: `denetim-c.md` 1. bölüm satır 1, 20, 21, 22, 23; 4. bölümdeki sadakat hükümleri; ilk tur `loyalty.md` açıkları. Kardo'ya bu turda girilmedi.
Göç: `20270301133000_loyalty_kontrol`. Bizde ekranlar: `/panel/sadakat/kasa` (Genel bakış, adisyonlar, hareketler, kartlar, ürünler, **Denetim**), `/sadakat/katil`, yeni `/sadakat/eposta`.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| C-1 Loyalty › Cüzdan Ayarları | "E-posta doğrulaması zorunlu" gerçekten uygulanıyor | `verifyEmail` yalnız JSON'da; `verifiedAt` hiç dolmuyor; "doğrulanmış" süzgeci hep boş | Kapandı. İmzalı, 7 gün geçerli, adres özetine bağlı doğrulama bağlantısı (`apps/api/src/pos/loyalty-control.ts` `emailToken`/`readEmailToken`); cüzdan kaydında yeni adrese bağlantı kendiliğinden gider, elle yeniden gönderme 60 sn beklemeli (`pos-loyalty.controller.ts` `wallet`, `pos-loyalty-control.controller.ts` `verify-email`); herkese açık onay ucu `POST /pos/loyalty-email/verify` `verifiedAt`'i doldurur ve denetim kaydına yazar; sayfa `apps/web/src/pages/pos/LoyaltyEmailPage.tsx` (bağlantı tarayıcıları kendiliğinden doğrulamasın diye düğmeyle onay). `verifyEmail` açıkken doğrulanmamış adres e-posta aramasına, kampanya listesine ve dışa aktarmaya girmez (`campaignReady`, `loyalty-records.ts` `cardsFile`). Adres değişince doğrulama düşer, eski bağlantı geçersizleşir. | Biz (imzalı jeton, adres değişiminde geçersizleşme, denetim kaydı, KVKK kuralı sunucuda) |
| C-20 Loyalty › Ayarlar | 12 hazır tema; Code 128 açıkça | 7 tema; kod biçimi `BARCODE` diye seçiliyor ama barkod çizilmiyordu | Kapandı. 12 tema (sunucu `LOYALTY_THEMES`, web `POS_LOYALTY_COLORS`, hepsinde yazı karşıtlığı ≥ 4,5:1 sınanıyor). Kendi Code 128 kodlayıcımız (B ve C kümesi, sağlama) `apps/web/src/lib/code128.ts`, SVG çizici `apps/web/src/components/Barcode128.tsx`; kart önizlemesinde ve müşteri katılım sayfasında (`LoyaltyJoinPage.tsx`, katılım ucu artık `codeFormat` döndürüyor) çiziliyor; seçenek adı "Barkod (Code 128)". | Eşit (tema sayısı aynı; barkod web kartında da çiziliyor) |
| C-21 Loyalty uçları | Hesap dondurma | Yalnız arşivleme | Kapandı. `frozen_at/frozen_reason/frozen_by_name`; dondurulan üyede panelden puan/ödül (`loyalty.service.ts` `operateContext`), kasada sadakatle ödeme (`loyalty-pay.ts`, 409 `LOYALTY_MEMBER_FROZEN`) ve satıştan kazanım (`loyalty-sales.service.ts`) durur, bakiye korunur. Kart menüsünde ve uyarı incelemesinde dondur/çöz, nedenli, denetim kayıtlı. | Biz (neden ve kimin dondurduğu kayıtlı; kasada açık hata) |
| C-21 Loyalty uçları | Onaylı bakiye düzeltmesi (karar adımı) | Düzeltme anında işliyordu | Kapandı. Program başına eşik (`loyalty_programs.adjust_approval_limit`); eşiğe ulaşan düzeltme `loyalty_adjust_requests` tablosuna "Onay bekliyor" olarak düşer (`loyalty.service.ts` `adjust`), talep eden onaylayamaz (403), başka yönetici onaylar ya da reddeder, talep eden geri çeker; üye başına tek bekleyen talep; onayda satır kilidi ve eksi bakiye denetimi (`pos-loyalty-control.controller.ts`). Web: Denetim sekmesinde onay tablosu ve eşik ayarı (`PosLoyaltyControl.tsx`). | Biz (dört göz, geri çekme, gerekçe ve karar notu, denetim kaydı) |
| C-21 Loyalty uçları | Sahtecilik işaretleri ve incelemesi | Yoktu | Kapandı. Beş kural (bir saatte ≥3 harcama, aynı gün ≥4 kazanım, İstanbul saatiyle 01–05 arası işlem, eşik üstü düzeltme, aynı gün ≥3 reddedilen kullanım) `detectFlags`; üye × kural × dönem başına inceleme kararı (Sorun yok / Şüpheli, not) `loyalty_fraud_reviews`; incelemeden hesap dondurma. En çok 3 aylık tarama. | Biz (kurallar açıklanıyor, karar ve not kayıtlı) |
| C-21 Loyalty uçları | Seviye dağılımı; içgörüler | Kademe yalnız gösterimdi; dağılım ve içgörü yoktu | Kapandı. `GET /pos-admin/loyalty/control/insights`: beş kademede üye ve bekleyen bakiye, 60 gün gelmeyen bakiyeli üyeler, tek ziyarette kalan oran, e-posta doğrulama/kampanya hazırlığı, onay bekleyen düzeltme, açık uyarı sayısı ve bunlardan üretilen Türkçe öneri cümleleri (`insightsFor`). Web: kademe çubukları ve öneri kartları. | Biz (öneriler eyleme dönük) |
| C-22 Genel Bakış / Kurulum | Kurulum bitmeden yönlendiren boş durum | Yoktu | Kapandı. Kayıtlı kurulum yokken dört adımlı yapılacaklar kartı ve "Kuruluma başla" (`PosLoyaltyProgramPage.tsx` `SetupEmpty`). | Eşit |
| C-22 Genel Bakış | Program özeti panosu | Tek satır özet | Kapandı. Son 30 günün sekiz ölçüsü (etkin üye, yeni üye, ziyaret, geri gelme oranı, kazanılan, kullanılan, bekleyen bakiye, doğrulanmış e-posta), kademe dağılımı, iki öneri ve açık uyarı/onay düğmesi (`Summary`). | Biz (geri gelme oranı, denetim sayaçları) |
| C-22 Kurulum | "Kurulumu sıfırla" sunucuda | Yalnız istemci formunu boşaltıyordu | Kapandı. `POST /pos-admin/loyalty/control/reset` (satış ekranı yönetme yetkisi): program kapanır, kasa kuralları silinir, ödeme yöntemi kısıtları kalkar; üyeler ve bakiyeler korunur; onay penceresi ve denetim kaydı. | Biz (üye verisi kaybolmaz) |
| C-22 Kurulum | Şema değişikliği engeli önceden görünmeli | Kaydetmeden sonra 409 | Kapandı. Kurulum ucu `withBalance` döndürür; bakiyeli üye varken mod değişince uyarı çıkar ve Kaydet kapanır. | Biz (Kardo puanları sıfırlıyor, biz koruyoruz ve önceden uyarıyoruz) |
| C-23 Loyalty › Müşteriler | Gerçek Excel; adisyon ve hareketler de dışa aktarılır | Düğme "Excel" diyor ama CSV; yalnız kartlar | Kapandı. `GET /pos-admin/loyalty/records/export?view=cards|tickets|history&format=xlsx|csv`, ortak XLSX üreticisiyle (`timesheet/xlsx.ts`), aynı süzgeç ve sıralama, en çok 20.000 satır, her dışa aktarma denetim kaydında; web'de üç sekmede "Dışa aktar → Excel (.xlsx) / CSV". | Biz (izin ve doğrulama kuralı dosyada da geçerli) |
| 4. bölüm: Tarih aralığı "Biz (bir yıla kadar)" | Genel `/loyalty/report` ve `/transactions` sınırsızdı | Tutarsızlık, aşırı sorgu riski | Kapandı. Genel yığında da en çok bir yıl (`loyalty.service.ts` `rangeOf`). | Biz |
| 4. bölüm: Kurulum "Eşit" (Web/Apple/Samsung kanal seçimi) | Bizde yalnız önizleme sekmeleri | — | Açık, nedeni: Apple/Samsung cüzdan kartı üretimi dış hesap ister. Önizlemede bunu açıkça yazan not eklendi; sahte kart üretilmiyor. | Kardo (dış hesapla) |
| 4. bölüm: Rehber "tamamlanma izlenmiyor" | Sadakat turu ortak `TourHost`'a bağlı değil | — | Açık, nedeni: `apps/web/src/lib/guides.ts` ve rehber altyapısı bu dalgada "rehber" ekibinin alanı (C-25). | Kardo |

## Yapılmayanlar

- Apple Wallet / Samsung Wallet kartı (pass imzalama, konumla kilit ekranı bildirimi): dış hesap gerekir (Apple Developer pass sertifikası, Samsung Wallet ortaklığı). Kart görünümü, kod biçimi ve önizleme bizde var; önizlemede bu durum açıkça yazıyor.
- Sadakat turunun ortak rehber sistemine taşınması ve tamamlanma izleme: "rehber" ekibinin işi (C-25). Bu dalda `data-tour` çapası eklenmedi.
- Doğrulama iletisi gerçek posta sürücüsüyle gider; testlerde bellek sürücüsü (`MemoryMailSender`) kullanıldı. Canlı gönderim denenmedi.
- Kural tabanlı uyarılar işletme saat dilimi olarak İstanbul'u kullanır (genel sadakat raporuyla aynı); şube bazlı saat dilimi yok.

## Sınama

Hepsi `agir.sh` ile, tek tek dosya seçilerek koşuldu (tüm paket koşulmadı).

| Komut | Sonuç |
|---|---|
| API tip denetimi (`tsc --noEmit`, apps/api) | temiz |
| Web tip denetimi (`tsc --noEmit`, apps/web) | temiz |
| Web vitest: posLoyaltyControl, posLoyaltyRecords, posLoyalty, posG4 | 4 dosya, 32/32 geçti |
| API birim: `src/pos/loyalty-control.spec.ts` | 5/5 geçti |
| API veritabanı (PG_PORT=54434): pos-loyalty-control, pos-loyalty-records, pos-loyalty-pay, pos-g4, rls-coverage | 5 dosya, 24/24 geçti |

Denenmedi: gerçek e-posta sunucusuyla doğrulama postası (testte bellek içi posta kutusu), tarayıcıda gözle bakış (bu turda kural gereği yok).

## Bizde zaten daha iyi olanlar

- Ürün bazlı puan modu, bakiyeli üyede birim değişikliğinin engellenmesi (artık kaydetmeden önce uyarılıyor), kademe, süre dolumu, SMS ile ödül doğrulama, reddedilen kullanım kaydı, silinen üyenin anonimleşmesi, KVKK açık rıza zorunluluğu.
- Bu turla: dört göz onaylı düzeltme, nedenli dondurma, uyarı incelemesi, eyleme dönük içgörüler, imzalı e-posta doğrulaması; hepsi denetim kaydında ve satır güvenliği altında.
