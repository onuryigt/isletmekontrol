# Karaali pilotunda hangi akışları örnek alalım?

**Öncelik**, bir telefon veya pazaryeri siparişini ikinci kez oluşturmadan mutfağa, kuryeye ve tahsilata ulaştırmak. İlk prova örnek şubede yapılmalı. GoPOS açık kalmalı. Hiçbir canlı kanalı iki kasaya birden yönlendirmeyelim.

## Kanıt düzeyi

1. **Belge veya doğrudan ekran.** GoPOS [Veri API](https://developers.gopos.com.tr/) ve [Kurye API](https://developers.gopos.com.tr/courier.html) yayımlanmış sözleşmelerdir. [Kardo panel notları](kardo-inceleme/00-site-semasi.md) ve [terminal incelemesi](kardo-inceleme/ozet-pos-asamalari.md) yalnız görülen alanları doğrular. Terminal incelemesi PIN ekranında durmuş. Simpra ve Mahalle'nin [önceki ekran değerlendirmesi](pos-rc2-kiyas.md) yerleşimi karşılaştırmaya yeter.
2. **Üretici beyanı.** [GoPOS kasa](https://www.gopos.com.tr/restoran-adisyon-programi/), [Android arama](https://www.gopos.com.tr/ozellikler/), [GoKurye](https://www.gopos.com.tr/kurye-takip-sistemi/), [Simpra paket](https://simprasuite.com.tr/restoran-otomasyonu/paket-servis-programi/), [Mahalle](https://mahalle.app/), [Kardo Asistan](https://kardopos.com/tr/yapay-zeka-restoran-yonetimi) ve [önceki kanal incelemesi](pos-rc5-kiyas.md) aday özellikleri gösterir. Karaali hesabında hangilerinin açık olduğu bilinmiyor.
3. **Teknik iz.** Yerel REA kaydı `modules-rea.json` (ev_3a83d1a193f3) iki farklı dosya yerleşiminde 8 eklenen yol, 7 çıkarılan yol ve bir kök farkı raporluyor. Simpra örneğinde adisyon kapatma ve çoklu ödeme adları, Mahalle örneğinde ana süreç, ön yükleme ve arayüz ayrımı görülüyor. Bunlar dosya farkları. Özellik sayısı ya da yenilik sırası çıkarılamaz.

`features.json` özetinde Simpra için 6/6, Mahalle için 3/3, Kardo için iki grupta toplam 6/6 kaynak ayrıştırılmış. Simpra örneğinde ödeme 751, eşitleme 157 kez, Mahalle örneğinde ödeme 457, eşitleme 168 kez işaretlenmiş. Kardo verisinde çoğu terim yalnız bir kez işaretlenmiş. Paketler farklı derlendiğinden bu sayılar sadece ilgili inceleme konusuna işaret ediyor. Gerçek hız, çevrimdışı güvenilirlik, şifreleme veya özellik üstünlüğü ölçülmedi. GoPOS için aynı tarama yapılmadı. Bu turda mevcut kayıtlar ve kendi kaynaklarımız kullanıldı. Rakip oturumu açılmadı, müşteri verisi alınmadı.

## Kararlar ve kod karşılıkları

Aşağıdaki ilk sütunda gözlem, ikinci sütunda öneri, son sütunda mevcut uygulama ve sınırları var. Kaynak yolları depo köküne göredir.

| Konu ve gözlem | Pilotta karar | Kendi uygulamamız |
|---|---|---|
| İşletme sahibi · GoPOS eğitim başlıklarında şube seçimi ve rapor dışa aktarımı, Kardo panelinde yetki ayrımı var. | Şube adı, iş günü ve filtreler raporun yanında görünsün. Gün devri sırasında bekleyen tahsilat ayrıca gösterilsin. | `apps/web/src/pages/pos/FloorHandover.tsx` ve `apps/api/src/pos/delivery/reports.ts`. Raporların aynı günlük net tutarı verdiği saha mutabakatı bekliyor. |
| Garson · Mahalle fotoğraflı ürün ve sabit sepet kullanıyor. Kardo terminal ayarlarında ekran türü ve ekran klavyesi var. GoPOS masa gruplarını tanıtıyor. | Standart ürün tek dokunuşla sepete girsin. Not satıra dokununca açılsın. Zorunlu seçenek varsa önce o sorulsun. Telefon ve tablet aynı anda iki klavye göstermesin. | `apps/web/src/pages/pos/` içinde `Handheld.tsx`, `NoteEditor.tsx`, `NoteKeyboard.tsx`, `delivery/OrderForm.tsx`. Gerçek iPad ve Windows dokunmatik testi gerekli. |
| Kasiyer · Simpra ödeme özetini görünür tutuyor. GoPOS ürün, kişi ve tutar bazında bölmeyi tanıtıyor. | Ödenen ve kalan tutar sabit görünsün. Kart sonucu belirsizse tekrar çekmeden önce sonucu doğrula. | Aynı dizinde `PaymentDialog.tsx` ve `ConnectionPanel.tsx`. Fiziksel cihazın zaman aşımı davranışı ayrıca denenmeli. |
| Paket ve kurye · GoPOS dış kurye olaylarını belgeliyor. Simpra atama ve tahsilat takibini, Mahalle kasadan kabulü, Kardo kanal özetini tanıtıyor. | Kaynak, mutfak, taşıma ve ödeme durumunu ayrı göster. Kurye çağrısı zaman aşımında ilk talebi sorgula. Bekleyen siparişi tekrar geldi diye onaylama. | `apps/api/src/pos/delivery/` altında `courier.ts`, `orders.service.ts` ve [köprü sözleşmesi](../apps/api/src/pos/delivery/BRIDGE.md). Dört kanal için ortak istemci var. Her kanalın yetkili dönüştürücüsü ve test mağazası gerekiyor. |
| Şube ayarı · Kardo terminal tercihleri ve GoPOS telefon siparişi ayrı ihtiyaçlara işaret ediyor. Rakiplerde aynı açma kapama seçeneklerinin olduğu doğrulanmadı. | Yeni şubede süre, kendi kuryesi ve ileri tarih kapalı başlasın. Şube istediklerini açsın. Aramayı müşteri aramasına dönüştür, kendiliğinden satış açma. | `settings.ts`, `caller.controller.ts`, [Android denemesi](pos-karaali-android.md). Mevcut şubelerde eski ayarlar korunabilir. Telefon izni ve gerçek hat doğrulaması ayrı. |
| Yapay zekâ · Kardo, yetki kapsamındaki raporlardan yanıt ve stokla eşleştirilmiş fatura taslağı sunduğunu açıklıyor. | Önce şube kurulum adımları ve menü taslağı. Sonraki aşamada salt okunur rapor sorularına şube, tarih, rapor bağlantısı ve hesaplanan toplamla yanıt ver. Fatura eşleşmesini kullanıcı onaylasın. | [Mevcut kapsam](../apps/api/src/pos/onboarding/ai.md) ve `ai-guide.ts`. Kurulum önerisi kontrol adı ve durumlarını kullanır. Rapor sohbeti ile fatura okuma bu özelliğin dışında. |
| Firma yönetimi ve sürüm · Kardo erişim menüsü ve sürüm uyarısı görülmüş. Rakiplerin aşamalı dağıtım algoritmaları bilinmiyor. | Firma ekibini müşterinin garson ve işletme yöneticisinden ayır. Yalnız izinli şubede süreli ayar desteği ver. Güncelleme duyurusu aktif ödeme sırasında sayfayı yenilemesin. | [Firma rolleri](../apps/api/src/platform/staff.md), `apps/api/src/platform/delivery-settings.controller.ts`, [kademeli yayın](../apps/api/src/platform/pos-rollout.md). Pilot, yaklaşık %10 ve tüm hesaplar aşamaları üç görünüm ayarını yönetir. Sürüm etiketi uygulama dosyası kurmaz. |
| Geçmiş aktarımı · GoPOS Veri API şube erişimi ve veri kataloğunu belgeliyor. Satırların gerçek biçimi henüz doğrulanmadı. | Önce anonim tek iş günü ile tutar eşlemesi. Müşteri ve adres önizlemesi ayrı yapılsın. Sonra birden çok gün ve tekrar aktarım kontrolü. | `apps/api/src/pos-hub/adapters/gopos.ts` satış, ödeme, vergi ve iadeyi yorumlar. Gün sonu belgeleri gelmez. `apps/api/src/pos/delivery/legacy.ts` müşteri ve adres içindir. Tüm geçmişin eksiksiz taşındığı söylenemez. |

## Pilot kabul senaryoları

Bunlar bu incelemede yürütülmüş test sonuçları değildir. İki örnek şube, iki ayrı personel hesabı ve test verileri kullanın.

| Öncelik | Deney | Geçiş ölçütü |
|---|---|---|
| P0 | A şubesinden B'ye geçin. A'ya yetkisiz kullanıcıyla rapor ve dışa aktarma deneyin. | B ekranı ve dosyasında A satırı yok. Yetkisiz istek reddediliyor. |
| P0 | İki kasadan aynı bekleyen dış siparişi eşitleyin. Ardından bir daha eşitleyin. | Tek adisyon, onaydan önce sıfır mutfak çıktısı, onaydan sonra bir mutfak talebi. |
| P0 | Dış kurye kabul ederken bağlantıyı kesin. Aynı talebi sorgulayın. | Bir kurye referansı var. Teslim olayı nakit borcunu kendiliğinden kapatmıyor. |
| P0 | Örnek 350 TL'lik adisyonda 150 TL nakit alın. 200 TL kart sonucu geciksin, bildirim iki kez dönsün. | Tek kart kaydı, kalan sıfır, gün toplamı 350 TL ve stoktan tek düşüş. |
| P0 | Gece yarısını aşan iş gününü iptal, parçalı ödeme ve iadeyle iki kez aktarın. Bir satırda ödeme toplamını bozarak yeniden deneyin. | Tekrar sonrası adet, net ve vergi aynı. Bozuk gün kısmen yazılmıyor. Müşteri önizlemesinde onay öncesi kayıt açılmıyor. |
| P0 | Şube 15 dakikalık paket ayarı izni versin. Başka şubede, süre bitince ve izin verenin yetkisi kaldırılınca tekrar deneyin. | Her üç durumda erişim reddediliyor. Firma rolü kendiliğinden müşteri üyeliği oluşturmuyor. |
| P0 | Kimliği doğrulanmış test terminalinde pilot açın, ödeme sırasında duyuru değiştirin, sonra duraklatın. | Pilot dışındaki hesap etkilenmiyor. Ödeme ve sepet korunuyor. Sonraki bildirimde seçenekler kapanıyor. Yerel bağımsız ZIP bu test için yeterli değil. |
| P1 | Tablette standart ürün ekleyip satırdan not yazın. Süre ve kurye seçeneklerini tek tek açıp kapatın. | İlk dokunuşta not penceresi yok. Tek klavye var. Kapalı alan siparişi engellemiyor. |
| P1 | Aynı çağrı olayını iki kez gönderin, ardından gizli numarayı deneyin. | Yinelenen çağrı ikinci satış oluşturmuyor. Gizli numarada yanlış müşteri kartı açılmıyor. |
| P1 | Asistanı izinsiz şubede ve onaysız deneyin. İzinli örnekte eksik fiyatlı menü kullanın. | İlk iki durumda sağlayıcıya veri gitmiyor. Eksik fiyat uydurulmuyor, taslak kendiliğinden kaydedilmiyor. |

**Canlıya geçiş koşulu** olarak P0 sonuçlarını ve kullanılacak her P1 özelliğinin sonucunu ayrı kaydedelim. Örnek verilerle çalışan köprü, fiziksel ödeme cihazı, gerçek hat ve kanal bazında yetkili test mağazası doğrulamasının yerini tutmaz.
