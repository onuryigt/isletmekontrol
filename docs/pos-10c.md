# POS-10c · Uzaktan onay, el terminali ve sürüm

## Uygulama planı

1. **D·P2, E·S-08** — POS-4 kapısından talep üretme, şube başına onaycı, rol ve kanal seçimi, süre, SMS yedeği, yerinde PIN ve geri çekme.
2. **D·P1, F·M-01, Y-3, Y-5** — kararı uygulamadan ayırma, sürüm ve kilit denetimi, bildirim, canlı liste, süzgeçler, karar notu, ret teyidi ve bağlam kartı. Telefon için 53. pakete dokunmadan mobil web kullanılacak.
3. **E·S-11, E·S-04, E·S-05, KP-111** — süreli QR, son kullanıcılar, mesai ve görev bağlantıları, sunucuda oturum iptali.
4. **E·S-13, C·P3-19, A·S-01, A·S-15** — dar ekranda sipariş ve gönderme, dil seçimi, bağlantı göstergesi. Gönderme POS-6 gelene kadar mevcut kaydetme yolunu kullanacak.
5. **E·S-12** — sürüm bandı, adisyonu koruma ve asgari sürüm denetimi.
6. Birim, bileşen, hesap yalıtımı ve uçtan uca testleri. E·S-09 kuyruk ve çevrimdışı satış POS-10a/b'de, E·S-14 kiosk plan dışında.

## Kullanım ve Kardo karşılaştırması

| Blok | Bu dalda | Görünür ek |
| --- | --- | --- |
| D·P2 | Panelde Satış ekranı → Onay talepleri → Şube → Onaycılar ve kanallar. Yetkili kişi veya rol, kişi başına telefon ya da eşlenmiş terminal, 1–120 dk ve süre sonu davranışı. İşletme kuralını devralma veya şubede açma, kapama ve kuruş eşiği. | Aynı ekranda rol limitleri ve son 30 gündeki eşik üstü işlem sayısı. Onaycısız kayıt 422. |
| D·P1, F·M-01 | Telefonda ve bilgisayarda `/panel/satis-ekrani/onaylar`. Bekleyenler, geçmiş, ayrıntı, karar notu, ret doğrulaması, yetkili yönetici iptali. Şube, durum, işlem, kişi ve tarih adres çubuğunda tutulur. | Medyan karar süresi, süresi dolanların oranı, geri sayım, canlı liste ve ayrıntı bağlantısı. Talep anındaki kalem, miktar, fiyat, indirim ve ödemeler ile personelin şube günündeki ikram ve iptal özeti. |
| E·S-08 | Yönetici onayı penceresinden PIN veya uzaktan talep. Alt çubukta bu adisyon, taleplerim ve tüm açık talepler. İşaretli kalemler, geri çekme ve bekleyen talebi yerinde PIN ile sonuçlandırma. | Karar ve uygulama ayrı gösterilir. Sürüm değişince eski işlem uygulanmaz. Sonuç bildirimi talep eden terminale gider. |
| E·S-11, KP-111 | PIN ekranında son üç kullanıcı, dönen QR. Telefonda oturum açmış personel `/m/qr` veya kamera ile `/m/pos-giris` ekranına geçip girişi doğrular. | 30 sn, tek kullanım, telefon ekranında şube ve terminal teyidi. Çıkış ve otomatik kilitte sunucudan oturum silinir. 401 terminali kilitler. |
| E·S-04, E·S-05 | Alt çubukta Görevler ve Mesai. Geçmiş veya bugün vadesi gelen ve tarihsiz açık görevler, yanıt, fotoğraf, tamamlama. Kontrol listesi, vardiya, QR ve giriş çıkış tablosu mevcut sayfalardan açılır. | Görev sayısı ve içerideki, moladaki kişi sayıları. Vardiyası başlamış ve girişi olmayan personele PIN veya QR sonrası tek dokunuşla mesai başlatma. |
| E·S-13, C·P3-19 | `/satis` içinde otomatik dar ekran, telefon, tablet ve bilgisayar düzenleri. ORDER rolünde ödeme yok. Mevcut hesap isteği korunur. | 360 px için 48 px alt çubuk düğmeleri, dar ekranda açık adisyon çekmecesi, çevrimiçi simgesi. Misafir soruları kapalı, seçeneksiz üründe masa → ürün → Gönder. |
| A·S-01, A·S-15 | PIN ve satış ekranında Türkçe ve İngilizce seçimi. İşletmenin ürün ve kategori çevirileri varsa kullanılır. | Seçim cihazda korunur. Dil kapsamı aşağıda sınırlı. |
| E·S-12 | Servis çalışanı yeni sürümü kurduğunda yenileme bandı. | Boş ekranda beş saniye sonra yenileme, dolu veya işlemdeki adisyonda otomatik yenilemeyi durdurma. Eski istemcide 426 ve zorunlu uyarı. |

## Karar ve uygulama

- Terminal `POST /pos/terminal/approvals/ticket/:id` ile sürüm ve `clientOpId` taşıyan POS-4 komutunu gönderir. PIN bu uca kabul edilmez. Tutar, yetki, şube kuralı, limit ve işlem özeti POS-4'ün aynı `gate()` çağrısından gelir. Onay istemeyen deneme geri alınır. Aynı işlemin tekrarı ikinci talep üretmez.
- `PosApprovalRequest` bekleyen talebi ve anlık görüntüyü saklar. POS-4'ün değiştirilemeyen `PosApproval` günlüğüne uygulama sırasında aynı kimlikle tek kayıt eklenir. İşlem günlüğünde kişi ve PIN veya REMOTE görünür. Karar kanalı ve 500 karaktere kadar not talepte kalır. Zayiye uzaktan onay verirken not gerekir.
- Karar satırı kilitlenir. Talep eden kendi talebini onaylayamaz. Karar verecek kişinin o şubede POS_APPROVE ve işlem yetkisi tekrar kontrol edilir. Bekleyen talep onaylanır, reddedilir, yönetici tarafından iptal edilir, isteyen tarafından geri çekilir veya süresi dolar. İkinci karar 409, süre geçtiyse 409 APPROVAL_EXPIRED döner.
- Onay ayrı bir veritabanı işleminde uygulanır. Kaynak ve varsa hedef adisyon, sürüm, kira, terminal ve yetkiler yeniden denetlenir. Başarısızlıkta adisyon değişmez, karar ve neden görünür. Karar ile uygulama arasında süreç durursa zamanlayıcı sonuçsuz onayı tekrar ele alır.
- `NotificationsService` uygulama içi kaydı üretir. POS_APPROVAL verisi hesap ve talep kimliğini taşır. Telefon ve terminal bildirimi için `MemoryPushSender`, SMS için `MemorySmsSender` kullanılır. Dış kanallar kapalıdır. Açık sayfa SSE ve servis çalışanı mesajını dinler. Aynı bildirim üç saniye içinde ikinci kez ayrıntıyı açmaz. Aynı karar olayı kimlik ve durumla ayıklanır.

## Varsayımlar ve sonraki aşamalar

- Şube ayarı yoksa o işlemi onaylayabilecek diğer yöneticiler seçilir. Kişi ve rol seçimi uzaktan kanalı sınırlar. İadede seçilenlerden uygun kimse kalmazsa istek hesap sahibine gider. Yerinde PIN için POS-4 yetkileri geçerlidir. Eşik önizlemesi POS olay tutarlarını sayar, geçmişteki rol ve muafiyetleri yeniden hesaplamaz. Şüpheli işareti en az beş iptal veya zayi, adisyon iptali ya da en az yüzde 30 oran için verilir.
- Bekletme politikasında varsayılan beşinci dakikada SMS, bir karar aralığı daha geçince kesin bitiş vardır. Otomatik rette ilk aralık sonunda talep süresi dolmuş sayılır, geçersiz bağlantı gönderilmez. Denetim aralığı 10 saniyedir. SMS imzası hesap, kişi, talep ve bitişe bağlıdır. Telefonda oturum açılması gerekir.
- Yeni göç `20270301001500_pos_10c`. Üç tablo da hesap filtresi ve zorunlu satır güvenliği kullanır. Zamanlayıcı için yalnız vadesi gelen hesap kimliklerini döndüren işlevin izni `scripts/apply-app-role.js` içinde. Göçten sonra uygulama rolü izinlerini yenileyin. Mevcut terminal eşlemesi kalır, eski personel oturumları için tekrar giriş gerekir.
- Oturum üst sınırı mevcut 12 saat, otomatik kilit süresi terminal ayarından gelir. Sunucuda yalnız oturum ve QR özetleri tutulur. Ağ tümüyle kesikken yerel kilit işler, sunucuya iptal bildirimi ulaşamayabilir.
- İstemci `X-Pos-Version: 2` yollar. Başlıksız sürüm 1 sayılır. `POS_MIN_CLIENT_VERSION` varsayılan 1. Açılış, adisyon komutu ve terminal onay yazmalarında alt sınır denetlenir. Zorunlu güncellemede elle yenilenirse kayıtlı adisyon tekrar açılabilir.
- Canlı yayın POS-3 gibi tek API sürecindedir. Liste süzgeçleri tarayıcıda uygulanır. Büyük geçmişler için sunucuda sayfalama ve ölçümlerin ayrı sorguya taşınması değerlendirilmeli.

## Test kapısı

- API birim testleri 14 dosyada 121 geçti. Web bileşen ve mantık testleri 7 dosyada 115 geçti. Web testlerinde bazı eşzamansız güncellemeler için `act` uyarısı var.
- API tür denetimi geçti. Web tür denetimi macOS üzerinde bilinen `FloorDesigner.ts` ve `floorDesigner.ts` çakışmasına takıldı. Bu dosyalar değiştirilmedi.
- Yeni e2e dosyasındaki 11 senaryo eşik ve rol limiti, bildirim, SMS, iki eşzamanlı karar, SSE ile iki saniye sınırı, değişen adisyon, sahte cihaz ve ödeme engelleri, ret, iptal, PIN, süre aşımı, iki hesap, QR ve oturum iptalini kapsıyor.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/pos/*.spec.ts src/db/tenant-filter.spec.ts src/notifications/*.spec.ts)
(cd apps/web && npx vitest run src/pages/pos/ src/pages/panel/pos/posOps.test.tsx src/pages/kiosk/kiosk.test.tsx)
NODE_OPTIONS=--max-old-space-size=4096 npm run typecheck
```

Yönetici, yalnız test veritabanı için `TEST_ADMIN_URL` tanımlı ortamda aşağıdaki komutu çalıştırabilir. Test kurulumu test veritabanını yeniden oluşturur.

```sh
(cd apps/api && npx jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/pos-approval-remote.e2e-spec.ts test/pos-terminal.e2e-spec.ts test/pos-ticket-ops.e2e-spec.ts test/pos-stream.e2e-spec.ts)
```

## Yapılmayanlar

- Veritabanı, port ve fiziksel cihaz gerektiren doğrulamalar yöneticiye bırakıldı. Göç uygulanmadı. SSE gecikmesi gerçek sunucuda ölçülmedi. 360 px akışı bileşen testiyle sınandı, fiziksel ekranda ölçülmedi.
- 53–56 kapsamındaki yerel uygulamaya POS sekmesi eklenmedi. F·M-01 ve Y-5 telefon akışı mobil webde. Android paketi üretilmedi. Gerçek bildirim için cihaz kaydı, servis çalışanında bildirim açma ve sağlayıcı bağlantısı, SMS için canlı sürücü gerekir.
- POS-5 ödeme silme, iade ve gerçek ödeme sınırı ile POS-9 ÖKC kilidi bağlanmadı. Ara durum etiketi ve sahte engeller var. POS-6 mutfak ve yazıcı çağrısı yok. Gönder mevcut POS-4 kayda geçirme işlemini kullanıyor.
- E·S-09 çevrimdışı kuyruk, internetsiz açılış ve çevrimdışı ödeme POS-10a/b'ye ait. Çevrimdışıyken uzaktan talep açılmaz. Yerinde PIN doğrudan sunucuya gider ve kuyruğa yazılmaz. Sunucuya da erişilemiyorsa yetki doğrulanamaz, işlem uygulanmaz.
- İngilizce kapsamı kısmi. Eski ayrıntı pencereleri, bazı onay ve hata metinleri, seçenek ve menü bölümü adları hâlâ Türkçe olabilir. Tam dil eşitliği, işletme düzeyinde etkin diller ve Kardo'nun ek dilleri tamamlanmadı. E·S-14 kiosk plan dışında.
