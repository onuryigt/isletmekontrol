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

| 12 | Hediye kataloğu (M26) | Panelde puanla alınan hediye ürünleri (ad, açıklama, görsel, bedel, stok, üye başına sınır, kod geçerliliği); üye uygulamada "Al" der, puan düşer, 6 haneli **teslim kodu** çıkar; kasada panelin "Teslim kodu" alanına yazılıp teslim edilir | **Ziyaret eşiği** (sadık üyeye özel hediye), stok ve kişi sınırı, **süresi dolan kodun puanı kendiliğinden iade**, üyenin kodu iptal edip puanını geri alması |
| 13 | Rozet, öneri, değerlendirme, şubeler | 8 rozet; "yine ister misin" ve "henüz denemediğin" önerisi; ziyaret ve uygulama siparişine 1-5 yıldız + yorum (14 gün içinde); şube listesi (adres, saatler, telefon, yol tarifi) | **Rozet ilerlemesi** (3/10), önerinin **gerekçesi**, şube **şu an açık mı / kaç dk sonra kapanıyor** (gece yarısını geçen saat dahil), konum izniyle en yakın şube üstte, değerlendirmeye panel yanıtı **üyeye bildirim** olarak gider |
| 14 | Uygulama içi sipariş | Üye masadaki QR'ı okutur ya da bağlantıyı yapıştırır; mevcut QR menüsü (`GuestMenu`, `/pos/qr/order`) açılır; yeni sipariş motoru yok. Sipariş gidince `POST /mobile-app/orders` QR oturum özetini doğrular, `mobile_orders` kaydı açar; ödeme "kasada" ya da "uygulamadan" (sahte sağlayıcı) | **Sipariş karta kendiliğinden bağlanır** (adisyonun müşteri alanı boşsa üye kartı yazılır; kasada kart okutmadan puan) |
| 15 | Otomatik bildirimler | Doğum günü, X gündür gelmeyen, puanı X gün içinde silinecek; mevcut saat deseni (`MobileClock`, dakikada bir, `mobile_due_accounts()`); işletmenin yerel saatinde seçilen saatte günde bir kez; dönem anahtarıyla tekrar yok | **Haftada en çok 2 otomatik bildirim** sınırı, `{ad}` kişiselleştirme, doğum gününe **hediye puan**, üyenin uygulamadan kapatabilmesi, 21:00 sonrası gönderilmez |
| 16 | Mobil raporlar | 7/30/90 gün: etkin üye, yeni kurulum, bildirim açılma oranı, hikâye görüntülenmesi, uygulama siparişi ve tutarı, teslim edilen hediye, ortalama puan, bildirimi açık cihaz | **Önceki dönemle karşılaştırma**, günlük seyir, en çok izlenen içerik |
| 17 | Kampanya kuyruğu | Gönder artık `QUEUED` yapar; saat 500'lük parçalarla üye kimliği imleciyle gönderir (`SENDING` → `SENT`); panelde durum 5 sn'de bir yenilenir | 20.000 üye sınırı kalktı; yarıda kalan gönderim kaldığı yerden sürer |
| 18 | İmza anahtarının şifrelenmesi | VAPID özel anahtarı mevcut `sealConnectionSecret` (AES-256-GCM, hesaba bağlı ek veri) ile şifreli saklanır; eski düz satır ilk kullanımda şifrelenir | — |
| 19 | Gel-al siparişi | Masa istemez: üye Sipariş sekmesinde şube seçer, aynı QR menü bileşeni (`GuestMenu`) açılır; sipariş var olan paket sipariş yolundan (`OrdersService.create`, `TAKEAWAY`, kurye `PICKUP`) açılır ve paket panosuna düşer; istek kimliği paket işlem kimliğidir (aynı istek ikinci sipariş açmaz). Uçlar `GET/POST /mobile-app/pickup/:branchId[/quote|/order]`, `POST /mobile-app/pickup/track`. Şubede telefon siparişi kapalı ya da QR menü yayında değilse 403 | Paket panosunda **"hazır" denince üyeye bir kez "Siparişin hazır" bildirimi** (saat, `ready_notified_at`; gönderim kaydında tür `ORDER`); uygulamadan ödenirse paket **"çevrimiçi ödendi"** açılır, teslimde adisyona mevcut akış yazar; sipariş açılamazsa alınan tutar iade edilir |
| 20 | Uygulama ödemesi adisyonda | Masa siparişinde "Uygulamadan öde" tutarı var olan adisyon ödeme komutuyla (`PAY`, `AMOUNT`) işletmenin **"Mobil ödeme"** yöntemiyle (tür `MOBILE`, sağlayıcı `UYGULAMA`; yoksa bir kez açılır) adisyona yazılır; yalnız ödeme alma izni olan dar bir aktörle | **Çift işleme yok:** belirlenimci işlem kimliği + `ticket_payment_id` tekil bağ; işlenemezse saat yeniden dener, adisyon kapanmışsa kalıcı not düşer. Panelde iade/iptal önce adisyondaki ödemeyi kullanıcının kendi yetkisiyle siler (`PAYMENT_VOID`), sonra sağlayıcıya iade; adisyon kapalıysa 409 "önce yeniden açın"; gel-alda paket açıkken iade yok |
| 21 | Satış ekranında teslim kodu | Adisyon işlemlerinde **"Uygulama hediyesi"**: kasiyer 6 haneli kodu yazar; kod doğrulanır, hediyeye bağlı ürün adisyona eklenir (`ADD_ITEM`) ve ikram edilir (`TREAT`, 0 TL), kod kullanıldı sayılır (`ticket_id`, `ticket_line_id`). Panelde hediye düzenlerken "Satış ekranı ürünü" seçilir | Kod önce ayrılır (aynı kod iki adisyona girmez); ekleme ya da ikram düşerse kalem kaldırılır, kod yeniden açılır; ürünsüz hediyede açık uyarı; kasiyerin kendi yetki ve onay kuralları geçerli |

Panel sayfası: **Sadakat → Müşteri uygulaması** (`/panel/sadakat/mobil-uygulama`): sekmeler İçerik, Bildirimler, Otomatik, Hediye kataloğu (teslim kodu alanıyla), Değerlendirmeler, Şubeler, Siparişler, Raporlar, Hediyeler, Ödemeler. Üye uygulamasında alt sekmeler Kartım (kart, rozet, öneri, kampanya, doğum günü), Hediye, Sipariş, Geçmiş (ziyaret yıldızı), Şubeler. Bütün listeler `ResponsiveTable`; tur `k-mobil-uygulama` 5 adım eklendi (çapalar `k-mobil-otomatik`, `-teslim`, `-degerlendirme`, `-subeler`, `-rapor`).

## Açık kalanlar

- Kart koduyla giriş **bilerek yapılmadı** (8 haneli kod tahmin edilebilir).
- Gel-al siparişinde ileri saatli sipariş yok (paket ayarı açık olsa da uygulama hemen sipariş verir).

## Kodla kapanmayanlar

- Uygulama mağazası yayını (Apple/Google geliştirici hesabı).
- Gerçek mobil ödeme (ödeme kuruluşu hesabı); sağlayıcı sahte.
- SMS girişinin gerçek gönderimi mevcut `SMS_DRIVER` (Netgsm) hesabına bağlı; testte bellek sürücüsü.
- Gerçek bildirim servisine gönderim ağ ve gerçek tarayıcı aboneliği ister; testte bellek sürücüsü (şifreleme ve imza birim testte çözülerek doğrulandı, canlı servisle denenmedi).

## Göç

- `20270301157002_mobil_kasa`: `mobile_orders` + `kind` (TABLE/PICKUP), `delivery_id`, `client_op_id` (hesapta tekil), `ready_notified_at`, `qr_request_id` boş olabilir (türe göre CHECK); `mobile_payments` + `ticket_id`, `ticket_payment_id` (tekil), `posted_at`, `post_error`; `mobile_gift_products.menu_item_id`; `mobile_gift_redemptions` + `ticket_id`, `ticket_line_id`; gönderim türüne `ORDER`; `mobile_due_accounts()` hazır bildirimi bekleyen gel-al ve işlenmemiş ödemeyi de sayar. Yeni tablo yok.
- `20270301157001_mobil_genisleme`: `mobile_gift_products`, `mobile_gift_redemptions`, `mobile_ratings`, `mobile_member_profiles`, `mobile_auto_rules`, `mobile_auto_sends`, `mobile_orders`, `mobile_branch_infos`, `mobile_activity_days`, `mobile_content_view_days` (hepsi RLS + FORCE + `tenant_isolation`, `tenant-filter.ts` kaydı); kampanyaya kuyruk alanları; `mobile_due_accounts()` (SECURITY DEFINER, uygulama rolüne `apply-app-role.js` ile yetki).
- `20270301157000_mobil_uygulama`: `mobile_contents`, `mobile_member_sessions`, `mobile_login_codes`, `mobile_push_keys`, `mobile_push_subscriptions`, `mobile_push_campaigns`, `mobile_push_deliveries`, `mobile_point_gifts`, `mobile_payments`. Hepsinde RLS + FORCE + `tenant_isolation`; `tenant-filter.ts` kaydı var; üyeye bağlı tablolarda `(account_id, member_id)` yabancı anahtarı. Prisma modellerinde ilişki alanı yok (mevcut modellere satır eklememek için); bağlar göçte.

## Testler

- API birim: 2316/2316 (245 dosya).
- API veritabanı (PG 54467): `mobile-pos` (4, yeni: gel-al + hazır bildirimi, gel-al uygulamadan ödeme + iade kuralı, masa ödemesinin adisyona işlenmesi + tekrar yok + iadede silme, satış ekranında hediye kodu), `mobile-extras`, `mobile-app`, `rls-coverage`, `pos-loyalty-control`, `bonus-loyalty`, `pos-delivery`, `pos-misafir` birlikte 52/52.
- API tip denetimi: hatasız.
- Web: `MobileGift.test.tsx` (3, yeni: adisyon menüsü, kod penceresi, gel-al istemcisi), `MemberAppPage.test.tsx`, `sSatis.test.tsx`, `PosTicketOps.test.tsx`, `pages/panel/loyalty`, `rehber.test.tsx`, `design.test.tsx`, `pwa`: 110/110; web tip denetimi hatasız.

## Çakışma beklenen dosyalar (yalnız ekleme yapıldı)

`apps/api/prisma/schema.prisma` (sona), `apps/api/src/db/tenant-filter.ts` (listenin sonu), `apps/api/src/audit/audit.ts` (eylem listesinin sonu), `apps/api/src/loyalty/loyalty.parts.ts` (sona `push`), `apps/web/src/routes.tsx` (bir lazy + bir Route), `apps/web/src/pages/pos/routes.tsx` (bir lazy + bir Route), `apps/web/src/pages/panel/PanelLayout.tsx` (Sadakat grubuna bir satır), `apps/web/src/lib/tours/partC.ts` (SADAKAT dizisinin başına bir tur, ikinci turda o tura 5 adım), `apps/api/scripts/apply-app-role.js` (bir GRANT satırı). Üçüncü geçişte: `apps/web/src/pages/pos/OpsMenus.tsx` (eylem türüne `MOBILE_GIFT`, menüye bir satır), `useTicketOps.tsx` (bir akış türü, bir `case`, bir pencere), `posApi.ts` (bir uç).

## Riskler

- Otomatik bildirim ve kampanya kuyruğu aynı süreçte saatle çalışır; birden çok sunucu kopyasında aynı kampanya iki kopya tarafından işlenebilir (koşullu durum geçişi ve dönem anahtarı tekrarı önler, ama aynı parça iki kez gidebilir).
- `/uye` sayfası ana `sw.js` kapsamındadır; `uye-sw.js` yalnız bildirim izni verilince `/uye` kapsamıyla kaydolur.
- Ajan çağrıları (paralel alt ekip) bu turda araç katmanında reddedildi; arayüz tek elden yazıldı.
