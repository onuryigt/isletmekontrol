# k-mobil: müşteri uygulaması (kapanış turu)

Kaynak: `05-kapanis-turu.md` k-mobil satırı; `denetim2-d.md` G1, G2, M26 ve sonuç maddesi 10; `00-rea-harita.md` "Mobil uygulama / müşteri" (`/mobile` stories, sliders, popup, announcements, notification-templates, points, users; uçlarda `mobile_stories[items]`, `mobile_sliders`, `notification_templates[send_notification]`, `payments[refund, cancel]`, `product_mobile_gifts`).

Karar: mağaza yayını dış hesap istediği için uygulama **telefona kurulabilen web uygulaması** olarak yapıldı (`/uye`, kendi bildirgesi `uye.webmanifest` ve hizmet çalışanı `uye-sw.js`, kapsam `/uye`). `apps/mobile` personel uygulamasıdır (Expo); oraya dokunulmadı. Mevcut sadakat altyapısı (üye, bakiye, `applyTx`, katılım belirteci `joinToken`, SMS sürücüsü) yeniden kullanıldı; yeni izin anahtarı eklenmedi (`LOYALTY_MANAGE`).

## Kapanan maddeler

| # | Madde | Bizde | Kardo'da olmayan fazlalık |
|---|---|---|---|
| 1 | Üye girişi | Uygulamadan üye olma (açık rızayla; oturum hemen açılır) ve kayıtlı telefona **SMS koduyla giriş** (`/mobile-app/login/code`, `/verify`). Kayıtsız numaraya aynı yanıt döner, SMS gitmez (numara yoklanamaz). Oturum belirteci cihazda; sunucuda yalnız özeti; 90 gün; çıkışta geçersiz. | Numara yoklamaya karşı aynı yanıt; deneme sayacı ve saatlik sınır |
| 2 | Puan ve kart | Kart kodu (QR programında yazı, barkod programında Code128), bakiye, damga ilerleme çubuğu ve ödüle kalan damga | — (Eşit) |
| 3 | Kampanyalar | İşletmenin yayındaki promosyonları (tarih süzgeçli); "üyelere özel" etiketi, kupon kampanyasında kupon kodu | Kupon kodunun üyeye uygulamada gösterilmesi |
| 4 | Hikâye ve slider | Panelden yönetim; hikâyede en çok 10 kare (görsel + yazı), slider; yayın başlangıç/bitiş tarihi, sıra, bağlantı; görsel https adresi ya da 400 KB altında dosya | **Hikâye ve duyuru görüntülenme sayısı**; tarihli yayın |
| 5 | Açılış duyurusu (popup) | Uygulama açılınca bir kez (içerik değişince yeniden) gösterilir; aynı anda tek duyuru yayında (yenisi eskisini kapatır) | Görüntülenme sayısı; tek yayın kuralı |
| 6 | Sipariş geçmişi | Sadakat hareketine bağlı satışlar (tarih, şube, ürün satırları, toplam) ve puan hareketleri | Ürün satırlarıyla sipariş ayrıntısı |
| 7 | Hediye (üyeden üyeye puan) | Kart koduyla puan ya da damga gönderme; iki `ADJUST` hareketi + `mobile_point_gifts` kaydı; eksiye düşerse işlem geri alınır; dondurulmuş kart gönderemez/alamaz; panelde hediye listesi | **Günde en çok 3 hediye sınırı** ve **alıcıya anında tarayıcı bildirimi** |
| 8 | Bildirim kampanyası yönetimi | Taslak → gönder; tek gönderim (ikinci kez 409) | **Hedef kitle süzgeci** (bütün üyeler / bakiyesi en az X / X gündür gelmeyen) ve gönderimden önce kitle sayısı (bildirimi açık üye sayısıyla) |
| 9 | Gönderim kaydı | Üye başına satır: durum (gönderildi / başarısız / cihaz yok), cihaz sayısı, hata, **açıldı zamanı**; kampanyada hedef/ulaştı/başarısız/açıldı sayıları | **Açılma takibi** (bildirime tıklanınca imzalı belirteçle sayılır); süresi biten abonelik kendiliğinden kapanır |
| 10 | Tarayıcı bildirimi (web push) | Anahtarlar (VAPID, P-256) hesap başına **sunucuda üretilir**; RFC 8291 şifreleme ve RFC 8292 imza dış paket olmadan `node:crypto` ile (`apps/api/src/mobile-app/web-push.ts`). Abonelik adresi yalnız bilinen bildirim servislerinde (Google, Mozilla, Apple, Microsoft) kabul edilir (sunucu keyfi adrese istek atmaz). | **Dış hesap ve dış paket yok**; hedef servis süzgeci |
| 11 | Mobil ödeme ve iade/iptal (G2) | Uygulamadan tutar + notla ödeme; panelde liste, iade ve iptal; reddedilen ödeme de kaydedilir | Reddedilen ödemenin kaydı; iade/iptalde kapatan kişi ve neden. **Kodla kapanmaz:** sağlayıcı sahte (`FakeMobilePayProvider`); gerçek tahsilat ödeme kuruluşu hesabı ister. |

Panel sayfası: **Sadakat → Müşteri uygulaması** (`/panel/sadakat/mobil-uygulama`): uygulama bağlantısı (kopyala/aç), üye / uygulamayı kullanan / bildirimi açık sayıları, sekmeler İçerik, Bildirimler, Hediyeler, Ödemeler. Bütün listeler `ResponsiveTable` ile dar ekranda karta döner. Turu: `lib/tours/partC.ts` `k-mobil-uygulama` (çapalar `data-tour="k-mobil-*"`).

## Açık kalanlar (öncelik sırasıyla)

1. **Mobil hediye ürünleri (M26)**: ürünü puanla "hediye" olarak tanımlama. Bizde puanla ödeme ve ürün puanı kasada var; uygulamada ürün kataloğu gösterilmedi.
2. Rozetler, öneriler (suggestions), puanlama (ratings), şube listesi ve çalışma saatleri (`mobile_badges`, `mobile_suggestions`, `ratings`, `mobile_branches`).
3. Uygulama içi sipariş verme (QR menü/paket akışına bağlanma); şu an "Uygulamadan öde" adisyona bağlı değil, not alanıyla eşleşiyor.
4. Zamanlanmış bildirim (ileri tarihli gönderim) ve otomatik tetikler (doğum günü, X gün gelmeyene kendiliğinden).
5. Mobil raporlar (`mobile-payment-statistics`, `mobile-users-count-graphics`, `mobile-ratings`).
6. Kart koduyla giriş yok (8 haneli kod tahmin edilebilir; bilerek yapılmadı). Telefonu kayıtsız, uygulamadan üye olan kişi cihazını değiştirirse karta erişimi için kasada telefon eklenmeli.

## Kodla kapanmayanlar

- Uygulama mağazası yayını (Apple/Google geliştirici hesabı).
- Gerçek mobil ödeme (ödeme kuruluşu hesabı); sağlayıcı sahte.
- SMS girişinin gerçek gönderimi mevcut `SMS_DRIVER` (Netgsm) hesabına bağlı; testte bellek sürücüsü.
- Gerçek bildirim servisine gönderim ağ ve gerçek tarayıcı aboneliği ister; testte bellek sürücüsü (şifreleme ve imza birim testte çözülerek doğrulandı, canlı servisle denenmedi).

## Göç

- `20270301157000_mobil_uygulama`: `mobile_contents`, `mobile_member_sessions`, `mobile_login_codes`, `mobile_push_keys`, `mobile_push_subscriptions`, `mobile_push_campaigns`, `mobile_push_deliveries`, `mobile_point_gifts`, `mobile_payments`. Hepsinde RLS + FORCE + `tenant_isolation`; `tenant-filter.ts` kaydı var; üyeye bağlı tablolarda `(account_id, member_id)` yabancı anahtarı. Prisma modellerinde ilişki alanı yok (mevcut modellere satır eklememek için); bağlar göçte.

## Testler

- API birim: `src/mobile-app/web-push.spec.ts` 3/3 (şifreli ileti tarayıcı gibi çözülür, VAPID imzası doğrulanır, servis süzgeci).
- API veritabanı (PG 54467): `test/mobile-app.e2e-spec.ts` 6/6; birlikte koşulan `rls-coverage`, `pos-loyalty-control`, `bonus-loyalty` ile 20/20.
- API tip denetimi: hatasız.
- Web tip denetimi: hatasız.
- Web (`MemberAppPage.test.tsx` 3, `pages/panel/loyalty` sadakat testleri, `rehber.test.tsx` 13, `pwa.test.ts` 7, `design.test.tsx` 19): 50 testten 49 geçti; düşen tek test aşağıdaki önceden var olan renk denetimi. Sadakat menü testi yeni satırı (Müşteri uygulaması) bekleyecek biçimde güncellendi.
- `src/design/design.test.tsx`: "kaynak dosyalarda #rrggbb renk yok" düşüyor; düşen 5 satır bu dalın dosyaları değil (`Barcode128.tsx:21`, `AssistantPanel.tsx:91`, `chartExport.tsx:39`, `ShiftCalendarViews.tsx:671`, `ReportDeliveryPage.tsx:584`), değişikliklerim kaldırılınca da aynı biçimde düşüyor. Diğer 18 test geçiyor.

## Çakışma beklenen dosyalar (yalnız ekleme yapıldı)

`apps/api/prisma/schema.prisma` (sona), `apps/api/src/db/tenant-filter.ts` (listenin sonu), `apps/api/src/audit/audit.ts` (eylem listesinin sonu), `apps/api/src/loyalty/loyalty.parts.ts` (sona `push`), `apps/web/src/routes.tsx` (bir lazy + bir Route), `apps/web/src/pages/pos/routes.tsx` (bir lazy + bir Route), `apps/web/src/pages/panel/PanelLayout.tsx` (Sadakat grubuna bir satır), `apps/web/src/lib/tours/partC.ts` (SADAKAT dizisinin başına bir tur).

## Riskler

- VAPID özel anahtarı veritabanında düz (RLS korumalı) saklanır; ayrı bir sır şifreleme yardımcısı yok.
- Kampanya gönderimi istek içinde eşzamanlı (en çok 20.000 üye); büyük kitlede kuyruk gerekir.
- `/uye` sayfası ana `sw.js` kapsamındadır; `uye-sw.js` yalnız bildirim izni verilince `/uye` kapsamıyla kaydolur.
