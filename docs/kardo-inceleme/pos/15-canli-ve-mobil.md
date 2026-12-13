# 15 — Canlı yakalama (PIN sonrası) ve telefon uygulamalarının kodu

Tarih: 2026-12-13/14. Önceki tur: [pos/14](14-kod-incelemesi.md). Bu tur pos/14'teki "Yapılmayanlar" 1, 4 ve 6. maddeleri ele alıyor.

## Ne yapıldı
- **Hermes çözücü kuruldu** (işletme sahibinin doğrudan onayıyla): hermes-dec, proje içinde ayrı bir sanal ortamda (`.araclar/`, depoya girmiyor). Üç APK'nın JS paketi (POS, Boss, HR) okunur sözde-JS'e çevrildi.
- **İki kod okuma raporu:** [kod/E-mobil-pos.md](../kod/E-mobil-pos.md) (Android POS kabuğu) ve [kod/F-boss-hr.md](../kod/F-boss-hr.md) (Boss ve HR).
- **Canlı yakalama:** İşletme sahibi PIN'i ayrı Chrome penceresinde (yerel kapı 9334) girdi. Ekran 5 dakika boşta beklediği için edilgin izleme istek görmedi. Bunun üzerine işletme sahibinin "Başla her şeyi" talimatıyla REA `capture_browser_scenario` çalıştırıldı. REA aynı sekmede salt okunur ekranlara **adres yazarak gitti**; tıklama yok, form yok, yazma isteği yok. Gezilen ekranlar: Masalar, Siparişler, Kasa Kapanışı, Raporlar, Fiş Geçmişi, Mutfak Ekranı ve yeniden Masalar. Kayıtta 99 HTTP isteği ve 7 anlık bağlantı (WebSocket) var; gidenlerin tamamı GET, hepsi 2xx. Ham kayıt dosyası oturum anahtarı içerdiği için analizden sonra silindi. Kanıt kimliği: `ev_a4c58be3…`.

## Canlı yakalamadan çıkanlar
| Ekran | Çağrılan uç (hepsi GET, `kardoapp.com/pos_app/api/…`) |
|---|---|
| Masalar | `sections` |
| Siparişler | `orders?page=1` |
| Kasa Kapanışı | `register_closings` + `expenses` (giderler aynı ekranda yükleniyor) |
| Raporlar | `reports?start_date=&end_date=` (tarih boşsa sunucu varsayılanı) |
| Fiş Geçmişi | `receipts?page=1` |
| Mutfak Ekranı | `authentications`, `kitchen_displays`, ardından `kitchen_displays/:id` ve `…/activities` (6 sn içinde ikişer kez) |

- **Anlık kanal:** `wss://kardoapp.com/cable` (Rails ActionCable), kanal `ReactPosChannel`. Her sayfa açılışında **iki abonelik** kuruluyor: biri şube bağlantı anahtarıyla, biri ek olarak `terminal_id` ile (cihaza özel kanal). Sunucu 3 saniyede bir `ping` gönderiyor. Kaynak haritasında okunan "bulut ActionCable" yolu canlıda doğrulandı.
- **Güvenlik gözlemi:** Abonelik kimliğinde bağlantı anahtarı ve bir erişim anahtarı düz metin olarak WebSocket çerçevesinde gidiyor (TLS içinde). Değerler buraya yazılmadı. Bizde kanal yetkisi oturum çereziyle ya da kısa ömürlü imzalı bir jetonla verilmeli; uzun ömürlü anahtar çerçeveye konmamalı.
- **Kasa ekranında Google Analytics:** Satış ekranı GA4'e her sayfa için `page_view` ve `scroll` olayı gönderiyor; içeriğinde ekran adresi ve ekran çözünürlüğü var. Kaynak kodda görülmemişti, ilk kez canlıda görüldü. Bizde kasa ekranında üçüncü taraf analitik olmasın; KVKK riski ve gereksiz trafik demek.
- **Mutfak ekranı yoklaması:** `kitchen_displays/:id` ve `activities` kısa aralıkla tekrar çağrılıyor. Bu, kaynak haritasındaki 6 sn yoklama sabitiyle uyumlu. Yani mutfak ekranı canlı kanal varken de yoklama yapıyor.
- **Sınır:** REA her ekrana tam sayfa yüklemesiyle gitti; uygulama içi geçişlerde soket yeniden açılmayabilir. Gözlenen "her sayfada yeni soket" bu yöntemin sonucudur, Kardo'nun davranışı sayılmamalı.

## Telefon uygulamalarından çıkanlar (özet; ayrıntı kod/E ve kod/F)
- **Android POS (2.2.0) ince bir WebView kabuğu.** Ana WebView `pos_app` adresini açıyor. Yazıcı, ÖKC, tartı ve çevrimdışı katman için yerel kod yok.
- **Kabuk yalnız iki mesaj işliyor:** `ring_bell` ve `scan_barcode`. `print_job`, `pos_device_command`, `toggle_top_most` ve `new_order` sessizce düşüyor. Web `print_job`'u teslim edince onayladığı için **bu kabukta fiş sessizce kaybolabilir**. Bu, pos/14'teki "teslimde onay" bulgusunun en ağır sonucu.
- **Web'e bildirilen tek yetenek `barcodeScanner`.** Barkod web'e `kardo:barcode` olayıyla gidiyor.
- **Cihaz kimliği User-Agent'ta taşınıyor** (sürüm + cihaz kimliği). Yeni sipariş uyarısı FCM push ile geliyor; jeton kaydı başarısız olursa yeniden denenmiyor.
- **Müşteri ekranı:** harici ekranda ikinci bir WebView açılıyor. İki ekran arasında yerel bağ yok, eşitleme sunucu üzerinden.
- **Ön plana her dönüşte WebView yeniden yükleniyor.** Açık sepet kaybolabilir. Sürüm derlemesinde WebView hata ayıklaması açık.
- **Boss onay akışı:** `pos_action_requests` için liste, detay, onay ve red uçları var. Not isteğe bağlı, en çok 500 karakter. İstemcide süre sayacı yok.
- **Onay iki aşamalı:** önce karar (bekliyor/onaylandı/reddedildi/geri çekildi/iptal), sonra POS'ta uygulama (uygulandı/başarısız). Hata kodları `targets_changed`, `receipt_closed`, `receipt_locked`.
- **Karar beş kanaldan verilebiliyor:** Boss uygulaması, SMS bağlantısı, POS'ta yetkili PIN'i, işletme paneli, venue paneli. Kartlı iadede "POS'tan iptal bekleniyor" ara durumu var.
- **Boss salt okunur bir izleme uygulaması.** Canlı akış yok, 2 dakikalık önbellek var, elle yenileme dakikada 2 kez. Kasa kapanışı ya da Z ekranı yok, POS ayarı değiştirilemiyor.
- **HR:** QR ile mesai, mola ve servis aracı kaydı. `qr_break_only` ayarı açıksa mola yalnız QR ile alınabiliyor. Personel POS'taki QR'ı okutup puanla alım yapabiliyor. Prim kademeli. **Bahşiş yok**; `staff_product_points` adı hiçbir pakette yok.

## Öncekinden farklı (pos/14'e göre)
1. pos/14'te `pos_device_command` türleri "ana uygulamada duruyor" denmişti. Android kabuğu bu komutu **hiç işlemiyor**. Windows kabuğu hâlâ incelenmedi.
2. pos/14'te fiş onayının teslimde verildiği yazılmıştı. Android kabuğunda teslim edilen iş yerelde **hiç işlenmiyor**; yani onay gerçek baskıyı hiç göstermiyor.
3. pos/14'te onay kapısı 7 türle ve "süresiz" olarak anlatılmıştı. Boss tarafı bunu doğruluyor ve üç şey ekliyor: ikinci aşama (POS'ta uygulama), snapshot çakışma kodları ve beş karar kanalı.
4. Satış ekranında Google Analytics: yeni bulgu.
5. ActionCable'da terminale özel ikinci abonelik: yeni bulgu (kaynak haritasında yalnız kanal adı vardı).

## POS-1…10 eşlemesi (bu turun ekleri)
- **POS-1 kabuk:** yetenek el sıkışması (`capabilities`) ve `{id,type,payload}` → `{id,ok,error}` köprü protokolü. Bilinmeyen mesaja `unsupported` cevabı. Ön plana dönüşte körlemesine reload yapılmasın. Sürüm derlemesinde hata ayıklama kapalı.
- **POS-4 onaylı işlemler:** iki aşamalı durum (karar → uygulama), onay anındaki snapshot ile çakışma kontrolü, kanal bilgisi (`decided_via`), isteğe bağlı süre.
- **POS-6 yazıcı/KDS:** yazdırma onayı yalnız yazıcıdan "basıldı" gelince verilsin, kalıcı kuyruk olsun. KDS'te canlı kanal varken yoklama yedek olarak kalsın, aralığı ayarlanabilsin.
- **POS-8 kasa/rapor:** kasa kapanışı ekranı giderleri de birlikte getirsin (Kardo'da öyle). Raporlarda tarih boşsa varsayılan aralık açıkça gösterilsin.
- **POS-9 ÖKC/cihaz komutları:** komut şeması ve yanıt kodları açık olsun; cihaz yeteneği bildirilsin.
- **POS-10 çevrimdışı:** Kardo'nun hiçbir istemcisinde çevrimdışı kuyruk yok. Bu, bizim için açık bir fark.
- **Genel:** kasa ekranında üçüncü taraf analitik olmasın. Soket kanal yetkisi kısa ömürlü olsun.

## Yapılmayanlar
> Güncelleme: madde 1 ve 2 [pos/16](16-canli-adisyon-ve-panel.md) ile kapandı (işletme sahibi tıkladı, ajan edilgin izledi).

1. **Masa açma, ürün ekleme ve ödeme ekranının canlı yakalanması:** yapılmadı. Bu adımlar tıklama ister. Masa açmak kilit ve taslak adisyon yazabilir; işletme sahibinin yazma izni yalnız açıkça söylediği kayıtlar için geçerli. Bu yüzden yalnız salt okunur ekranlara adresle gidildi. Gereken: işletme sahibi bu adımları kendisi yaparken edilgin kayıt (`inspect_web_page`), ya da demo hesabında açık izin.
2. **Yeni panel (venue.kardopos.com) canlı yakalaması:** yapılmadı. Panel giriş istiyor; ajan giriş yapmıyor. İkinci sekme şu an satış ekranında. Gereken: işletme sahibinin panele girmesi.
3. **Yanıt gövdelerinin yapısı:** alınmadı. Senaryo yalnız istek ve yanıt meta verisini kaydetti (gövde kapalıydı; müşteri ve personel verisi içerir). Kaynak haritası alan adlarını zaten veriyor.
4. **Windows kabuğu (WebView2/CefSharp):** incelenmedi. `pos_device_command`, ÖKC ve yazıcı mantığı büyük olasılıkla orada. Gereken: Windows kurulum paketi.
5. pos/14'teki madde 2 (panel kaynak haritası yok), madde 3 (REA sınırı) ve madde 5 (Ghidra sürümü) değişmedi.
6. **Kapananlar:** pos/14 madde 1 (PIN sonrası canlı yakalama) salt okunur ekranlar için yapıldı. Madde 4 (Hermes) yapıldı. Madde 6 (pos_device_command) Android için cevaplandı: kabuk bu komutu işlemiyor.
