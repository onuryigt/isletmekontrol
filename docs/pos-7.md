# POS-7 · Paket, gel-al, kurye ve platform siparişleri

## Uygulama planı

1. E·P-09, D·P8 — Şubeye ait müşteri kartı, telefon karması, adresler, XLSX, gelen çağrı ve tekrar.
2. A·P-58F, E·P-13, E·A-02 — Ürün, seçenek ve menü bileşeni için kalıtımlı kanal fiyatları, platform ve kurye ayarları, ürün eşleme ve bağlantı sınaması.
3. A·S-02, E·S-03, D·E9, E·A-01 — Paket ve gel-al adisyonları, sunucuda geçişler, tekil dış sipariş, onay, süre, not, ileri tarih, gecikme ve sayaçlar. Ödeme, mutfak, yazıcı ve mali cihaz için sahte bağlantılar.
4. E·P-14, D·E13, F·M-02 — Kurye telefonu, vardiya, nakit devri ve kanal, ödeme, iptal, süre ve kazanç raporları.
5. E·P-10, E·P-11, E·P-19 — Katalogdan mobil ve QR menü, görünüm, saat ve konum denetimi, masa kodları, toplu PDF ve onay bekleyen kalemler.
6. E·S-10, C·P3-18, F·K-01, Y-15 — Garson, hesap ve su çağrısı, Wi-Fi zili, terminal tercihleri, kapalı uygulama için bellek sürücüsü.
7. E·P-12 — Açılış, tıklama, sipariş ve yanıt süreleri. Birim, hesap yalıtımı, uçtan uca ve web testleri.

Dayanaklar `pos-plan.md` KP-32–34, 46, 54, 81, 88–89, 91, 113–114 ile
`pos-kardo-cizelge.md` §3.4, §6.4.3 ve §7.4–5. Yerel inceleme kayıtları
`K pos/01,05,06,08,10` ve aşama özeti. Durum kuralları için çizelgedeki
`K kod/D:13–78` bulguları kullanıldı.

## Kullanım ve Kardo karşılaştırması

Panelde **Satış ekranı → Paket siparişler** veya **QR ve mobil menü** bölümünden şube seçilir. Sayfaların
ortak yolu `/panel/satis-ekrani/paket/`. Yönetim için ilgili şubede
`POS_MANAGE`, terminal için eşlenmiş cihaz, PIN ve `POS_SELL` gerekir.
Gerçek anahtar veya müşteri verisi girmeyin. Deneme adisyonları satış
kayıtlarına yansır. Deneme için ayrı bir hesap kullanın.

| Blok | Sayfa ve kullanım | Görünür ek |
| --- | --- | --- |
| E·P-09, D·P8 | `adresler` ve telefon siparişi. Ad, tip, cep telefonu, birden çok adres, ekleme, değiştirme, silme, Excel aktarımı | Gelen numarayla arama, konum, teslim notu, son sepeti tek tuşla doldurma ve aynı numarayı tek kartta toplama |
| E·P-13, E·A-02 | `ayarlar`. Telefon, kurye, çıktı, en az sepet, saklama süresi, şube kodu, anahtar, otomatik kabul ve hazırlık | Bağlantı sınaması, hata kılavuzu, son sipariş, eşleme, eşlenmemiş ürün sayısı, komisyon ve kanala özgü uyarı eşiği |
| A·P-58F | `fiyatlar`. Salon, paket, gel-al, QR ve her sipariş platformu | Seçenek ve set bileşenine kadar ayrı fiyat farkı. Boş değer şubeye, oradan kataloğa döner. Sıfır geçerlidir |
| E·S-03, A·S-02, E·A-01, D·E9 | `/satis/paket`. Kendi ve dış siparişler, durum sayaçları, liste ve detay, elle yenileme, kurye ve bağlantılar | Sayfadan bağımsız sayaçlar, üç renkli bağlantı durumu, gecikme süzgeci, sesli acil uyarı ve işlem geçmişi |
| E·P-14, D·E13, F·M-02 | `siparisler` ve `/m/kurye`. Vardiya, atama, aktif ve günlük paketler, kuryedeki nakit, kapanış ve ödeme kırılımı | Kurye teslim süresi, kanal payı, kabul süresi, ret, iptal oranı ve nedenler, komisyon sonrası ciro ve kâr |
| E·P-10, E·P-19 | `menu` ve `/menu#…`. Şube veya masa bağlantısı. Katalog çevirileri, tema, logo, kapak, görsel, açıklama, sıralama, gizleme ve tükenme | Kopyasız katalog, arama, alerjen, kalori ve tek ürün için geçerli promosyon |
| E·P-11 | `menu`. Sipariş, çağrı, konum, görünür fiyat, misafir teyidi, mutfak saati, Wi-Fi, sosyal ve yorum bağlantıları | Basılı kod değişmeden kısa süreli adisyon izni ve altılı A4 PDF |
| E·S-10, C·P3-18, F·K-01, Y-15 | Terminal tercihleri, garson, hesap, su ve Wi-Fi zili | Masa kartı rozeti, bildirimde yanıt, ortalama yanıt süresi, yinelenen çağrının tek kayıt olması |
| E·P-12 | `rapor`. Saatlik açılış ve ürün tıklaması | Açılış anında dolu masa oranı, oturum başına bakılan ve satın alınan ürünler, bakıp almayanların yüzdesi |

### Deneme akışları

- `ayarlar` sayfasında bir çalışanı kurye seçin. Vardiyayı açın.
  **Çağrı dene** ile numarayı gönderin. Bildirimden kartı açın. Altı
  karakterden itibaren arama kendiliğinden çalışır. Adresi ve ürünü seçip
  sipariş oluşturun. Kapı no, zili çalma, çatal-kaşık istemiyor ve kapıya as
  notları hazırdır. Gel-al için kurye gerekmez.
- Bağlantı için örnek şube kodu ve deneme anahtarı yeterlidir. Kapalı
  bağlantıda `hata` anahtarı sınamayı başarısız kılar. Getir, Yemeksepeti
  eski API, Delivery Hero, Trendyol Yemek, Migros Yemek, Fuudy ve kendi
  mobil uygulamamız ayrı kanallardır. Hesap Kurye ve MaxiJett dış kurye
  seçenekleridir. **Platform siparişi dene** aynı dış numarayı bir kez
  işler. İsteğe bağlı dış ürün kodu ilk kalemin eşlemesini sınar.
- Menü yayınını ve masa siparişini açın. Şube kodu yalnız menü gösterir.
  Masa koduyla açık adisyona istek gönderin. Garson onayına kadar istek
  ayrı bekler, adisyon tutarına ve mutfağa girmez. Çağrı için terminal
  tercihinde garson bildirimlerini açın. Ses tarayıcı iznine bağlıdır.
- XLSX şablonunu `adresler` sayfasından indirin. Ad, Tip, Telefon, Adres,
  Not, Konum sırasını koruyun. Tarayıcı dosyayı okur ve en çok 500 satırı
  tek işlemde gönderir. Açık siparişte kullanılan adres değiştirilemez.

## Veri, kararlar ve varsayımlar

- Tek göç `20270301001200_pos_7_paket`. On yeni tabloda zorunlu RLS ve
  hesap filtresi bulunur. Şube kapsamı terminalden, panel yetkisinden veya
  imzalı menü bağlantısından gelir. Anahtarlar ve aranacak telefonlar
  hesap, şube ve kayıt kimliğine bağlı şifrelenir. Satışa telefon özeti
  geçer. Aynı şubede aynı Türkiye cep telefonu aynı karttır. Adres saklama
  süresi kayıt veya düzenlemeden itibaren varsayılan 365 gün, gelen arama
  kaydı bir gündür. Aktif teslimatın adresi kapanana kadar korunur.
- Sipariş komutunda `clientOpId`, dış siparişte ayrıca şube, sağlayıcı ve
  dış kimlik tekrarı önler. Geçişler `nextActions` ile sunucudan gelir.
  Geçersiz adım 409 verir. Onay öncesi ret, sonrasında iptal ve teslim
  başarısızlığı ayrı izlenir. İptal ve başarısız teslim POS-4 onay ve
  limitlerinden geçer. Mobil uygulama siparişinde iptal yoktur.
- Saatler şube saatidir. Hazırlık 10, 15, 20 veya 30 dakika, MaxiJett
  için 5–60 dakikadır. Otomatik kabul yapılandırılmış süreyi kullanır.
  İleri tarihli sipariş teslim saati eksi hazırlık süresinde gönderime
  açılır. Zamanlayıcı 10 saniyede bir çalışır. Gönderim kaydını yalnız
  koşullu güncellemeyi kazanan işlem koyar. Anlık onay aynı işlemde gönderir.
- Pano şubede bugün tamamlanan ve hâlâ açık siparişleri gösterir.
  Kurye telefonu açık vardiyaya atanmış siparişlerle sınırlıdır.
  Elinde nakit ya da teslim edilmemiş paket olan kurye çıkarılamaz, pasife
  alınamaz, ayrılışı kaydedilemez (`docs/asama-39.md`, "Açık kurye vardiyası").
  Kapanışta kurye devri nakit toplamına ikinci kez eklenmez. Komisyon
  ve reçete maliyeti sipariş açılışında alınır. Eksik maliyetle kâr
  gösterilmez. En az sepet paket, gel-al ve dış siparişlerde uygulanır.
- QR kodu `APP_URL` ve sunucu imzasıyla oluşturulur. Masa adı değişebilir.
  İmza anahtarı veya alan adı değişirse kodları yeniden basın. Birden fazla
  açık adisyonda en yenisi seçilir. İzin 15 dakika geçerlidir. Kapalı
  masadan sipariş 403 verir. Konum koruması açıksa şube koordinatları ve
  yarıçap gerekir. Mutfak ve tanımlı haftalık şube saatleri birlikte
  uygulanır. Misafir teyidi isteğe bağlı, garson onayı zorunludur.
- Adisyonun ilk kalemi QR ise satış kanalı `QR_ORDER`, dolu salon
  adisyonuna eklenirse satış kanalı Salon kalır. QR raporu onaylanan
  kalemi ayrıca izler. Satın alma için adisyon ödenmiş, kalem silinmemiş
  ve ikram edilmemiş olmalıdır. Çerez kullanılmaz. Şube raporu kayıtlı
  tüm ziyaretleri yerel saat dilimlerine toplar.

## Sonraki aşamalara bağlantılar

- `delivery/drivers.ts` içindeki `DeliveryDrivers.platform` ve
  `courier` ayrı sözleşmeler döndürür. `DELIVERY_PLATFORM_DRIVER`
  ve `CALLER_ID_DRIVER` varsayılanı `fake`. Gerçek sürücü eklenirken
  dış çağrıların kalıcı iş kuyruğu ve tekrar güvenliği sağlanmalı.
- POS-5 bağlantısı yalnız `DeliveryDrivers.payment.collect(tx, input)`.
  `ONLINE`, `CASH`, `CARD` türü ve `collected` paket kaydındadır.
  Çevrimiçi ödeme için `alreadyPaid` gönderilir. Başarısız doğrulamada
  teslim, kurye bakiyesi ve fiş birlikte geri alınır. Başarılı denemede
  adisyon ödenmiş kapanır. Gerçek ödeme satırı oluşturulmaz.
- POS-6 için `kitchen.send` ve `print`, POS-8 için panel sipariş yanıtında
  `closing.payments` ve `closing.cashFromCouriers`, POS-9 için ürünün KDV
  oranını taşıyan `fiscal.issue` hazırdır. Fiş penceresi yalnız hatada açılır.
- Zamanlayıcı için göçten sonra deponun uygulama rolü izinleri uygulanmalı.
  `pos_delivery_due_accounts()` yalnız işi gelen hesap kimliklerini döndürür.
  Her hesabın işi kendi veritabanı bağlamında yürür.

## Testler

Yerel çalıştırmada aşağıdaki ilk iki komut geçti. API 11 dosyada 106 test,
web 4 dosyada 67 test. Mevcut satış ekranı testlerinde React `act` uyarıları
görüldü. Prisma istemcisi üretildi, şema doğrulandı. `git diff --check`
temiz. `npm run typecheck` API'de geçti. Web'de yalnız bilinen
`FloorDesigner` ve `floorDesigner` harf çakışmasına bağlı TS1149, TS1261 ve
TS2305 kaldı.

```bash
(cd apps/api && npm_config_offline=true npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/pos/*.spec.ts src/pos/delivery/*.spec.ts src/pos/qr/*.spec.ts)
(cd apps/web && npm_config_offline=true npx vitest run src/pages/pos/delivery/Delivery.test.tsx src/pages/pos/PosScreen.test.tsx src/pages/pos/PosTables.test.tsx src/pages/pos/PosTicketOps.test.tsx)
npm run typecheck
```

Yönetici yalnız yalıtılmış PostgreSQL test sunucusunda `TEST_ADMIN_URL`
tanımlı olarak çalıştırmalı. Depodaki hazırlık `isletme_test` veritabanını
silip yeniden kurar.

```bash
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/pos-delivery.e2e-spec.ts test/pos-platform-fake.e2e-spec.ts test/pos-channel-price.e2e-spec.ts test/pos-qr-order.e2e-spec.ts test/rls-coverage.e2e-spec.ts)
```

| Dosya | Denetim |
| --- | --- |
| `workflow.spec.ts`, `menu.spec.ts` | Sabit saat, 11. dakika, 19.30 teslim, yetkisiz adım, kanal kalıtımı, seçenek, slot, sağlayıcılar, fiş, ödeme, bildirim, hesap filtresi, imza, mutfak, konum, PDF |
| `Delivery.test.tsx` | Pano, sayfalama, kurye, çağrı rozeti, tekrar, fiş istisnası, kanal, rapor ve misafir menüsü |
| `pos-delivery` | Adres aktarımı, iki hesap, en az sepet, çağrı ve bildirim, nakit devri, kapıda kart başarısızlığı, zamanlı gönderim |
| `pos-platform-fake` | Eşzamanlı tekrar, ret ve iptal, süre, fiş, otomatik kabul, kapalı platform, mobil iptal yasağı, sayfa dışı sayaç |
| `pos-channel-price` | Satış kaydında salon 100, paket 110, Getir 120 ve kalıtımla gel-al 100 TL |
| `pos-qr-order` | Kapalı masa, sahte imza, başka hesap, tükendi, tek istek, onay öncesi mutfak yasağı, terminal, zil, saatlik doluluk ve dönüşüm |

## Yapılmayanlar

- PostgreSQL ve port gerektiren testler, göçün uygulanması, tarayıcıdaki
  görsel denetim ve birleşik dalın tam test kapısı yöneticiye kaldı.
  İlk boyama ≤ 1 sn ve Lighthouse erişilebilirlik ≥ 95 ölçülmedi.
  Canlı ürün ve oturum bilgileri için statik menü önbelleği eklenmedi.
- POS-5 ödeme, iade, cari ve bölme, POS-6 gerçek mutfak, yazıcı ve KDS,
  POS-8 kasa kapanışına yazma, POS-9 gerçek ÖKC ve resmi belge bu aşamada
  bağlanmadı. POS-4b ve POS-10a çalışmaları ayrı dallarda. Mevcut POS-4
  motoru kullanıldı. QR'da nihai sepet indirimi adisyonda hesaplanır.
- Platform, kurye servisi, santral, Wi-Fi zili ve kapalı uygulama bildirimi
  deneme sürücülerinde. Cihaz, dış hesap ve üretim servisleri kullanılmadı.
  Bellekteki işler yeniden başlatma sonrası kalmaz. Gerçek arka plan
  bildirimi için cihaz izni, kalıcı jeton ve gönderim sağlayıcısı gerekir.
- E·P-19 içeriği yerel kayıtlarda doğrulanamadı. Mobil menü aynı şube
  kataloğunun telefon görünümü olarak uygulandı. Ayrı yerel müşteri
  uygulaması ve mobil bahşiş tahsilatı yapılmadı. Kurye görevi şube
  çalışanları arasından seçilir, genel personel pozisyonu değiştirilmedi.
  Farklı numaralarla kayıtlı kişileri elle birleştirme eklenmedi. Aynı
  telefonun farklı yazımları otomatik birleştirilir.
