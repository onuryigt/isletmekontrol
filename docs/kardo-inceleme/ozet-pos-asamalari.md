# Kardo canlı inceleme: POS-1…10 aşamalarına eşleme

Tarih: 2026-12-13. Kaynak: `venue.kardopos.com` paneli, salt okunur; `pos/01`…`pos/10` dosyaları ve `~/Downloads/kardo-apk-analiz.md`.
**Sınır:** satış ekranı (`kardoapp.com/pos_react`, v1.94.0) üçüncü turda işletme sahibinin girdiği personel PIN'iyle açıldı ve salt okunur gezildi (`pos/11`); dördüncü turda işletme sahibinin onayıyla deneme adisyonları açılıp ödeme ve kasa kapanışına kadar denendi, hepsi kapatıldı (`pos/12`). Önceki turda PIN kabuğu ve JS paketinden çıkarılan akışlar `pos/10`'da. Geri kalanı panel ayarlarından, yetki kataloğundan ve APK raporundan. REA (7.1.0) beşinci turda MCP ile çalıştı (`pos/13`): sınırlar yükseltilince satış ekranı ve yeni panel paketleri çözümlendi; yeni panelin 484 API yolu ve satış ekranının yazdırma kuyruğu buradan.

## POS satış ekranından (pos/10) aşamalara ekler
- **POS-1:** 6 terminal türü (Pos = yalnız sipariş, Servis = kasa, Müşteri Ekranı, Mutfak Ekranı, Kiosk, Yazıcı Servisi); terminal başına yazıcı ve POS servisi köprüsü, görünüm (bilgisayar/tablet/telefon), zil, yazılımsal klavye; PIN + süreli QR giriş ekranı; alt menü (Masalar, Görevler, QR Mesailer, Paket Servis, ⋮); tükenen ürünler ekranı; sürüm güncelleme uyarısı.
- **POS-2:** marş (kurs) atama/ateşleme/atlama; toplu girişte 25 kalem sınırı.
- **POS-3:** masa kilidi, zorla devralma, personel kilidi; masa açılışında müşteri sayısı ve bilgisi.
- **POS-4:** taşı/birleştir onay adımları, kalem taşıma, personele atama; ikram, zayi, iptal uçları; iptal ve red sebepleri; kampanya seçimi; fiyat değişikliği.
- **POS-5:** kısmi ödeme, bahşiş, online ödendi, kapıda ödeme, Halkbank QR, iade, ödenmiş kalem koruması, cari hesap ekranı.
- **POS-6:** mutfak ekranı rotası; yazdırma işleri olay akışı; terminale "garson çağırma" ve Wi-Fi zili.
- **POS-7:** Getir, Delivery Hero (Yemeksepeti) ve Migros siparişleri, iptal sebepleri, kurye durumları, ileri tarihli sipariş, teslimat notları, telefon siparişi ve müşteri arama.
- **POS-8:** kasa başlatma (açılış tutarı), kasa kapanışı (nakit, kart, mobil, gider), giderler, X/Z raporu.
- **POS-9:** ÖKC'ye gönderme kilidi ve iptal isteği, TSM'ye gönder/kaldır, ÖKC fişi, Beko fiş kontrolü, fiş iptali, POS cihazına komut olayı.
- **POS-10:** onay bekliyor (zamanlanmış dahil), onay güncellemesi olayı, **yerinde PIN kararı**; bağlantı göstergesi var ama çevrimdışı satış izi yok.

## POS iç ekranlarından (pos/11) aşamalara ekler
- **POS-1:** kabuk: üstte personel adı + kilit, altta işletme/cihaz adı, sekmeler ve bağlantı göstergesi; ⋮ menü PIN sonrası 8 öğe; Ürün Satış Durumu (ürün ve opsiyon düzeyinde ikili "Satışta" anahtarı, Tükenenler sayacı). Bazı yollar doğrudan URL'de 404.
- **POS-3:** masa kartı = ad, toplam tutar, son sipariş süresi, açık kalma süresi; sıralama yalnız Varsayılan ↔ Son Sipariş Saati; bölümler arası masa arama; Self Servis = tanımlı bir self servis masası. Uzun açık/negatif adisyon masada işaretlenmiyor.
- **POS-5:** Önceki Adisyonlar tablosu ürün toplamı, tutar ve ödeme toplamını ayrı sütunlarda gösteriyor; Cari ekranı (ad, telefon, cari) menüde değil ödeme akışında.
- **POS-6:** Mutfak Ekranı: KDS seçici, Aktif/Tamamlananlar sayaçlı sekmeler, bildirim paneli, zil, gece kipi; açılışta cihaz kaydı oluşmuyor. Müşteri ekranı tanımsızsa bomboş.
- **POS-7:** Paket Servis iki panelli: Tümü/Bekleyen/Hazırlanıyor/Yolda/Tamamlanan sayaçlı filtreler + detay paneli + elle yenile.
- **POS-8:** Kasa Kapanışı POS'ta: açılış, nakit, kart, mobil + ekran tuş takımı, gider listesi, açık masa uyarısı (engellemiyor), Yazdır; küpür sayımı var (1–200 TL, kuruş yok; `pos/12` düzeltmesi), beklenen–sayılan farkı yok. Giderler: yalnız açıklama + tutar. Raporlar: 05:00 gün sınırı, 10 özet kartı, kategori ve ödeme tipi kırılımı; X/Z ayrımı ve personel/saat kırılımı yok. QR Mesailer: personel giriş-çıkış-mola tablosu.
- **POS-10:** bağlantı göstergesi her ekranda; çevrimdışı kip izi yine yok.

## Deneme adisyonlarından (pos/12) aşamalara ekler
- **POS-3:** adisyon müşteri bilgisi girilmezse ilk üründe sessizce açılıyor; taslak sepet → "Adisyona Ekle" (onay) → masalara otomatik dönüş.
- **POS-4:** kalem menüsü İkram/İptal/Atık/İndirim/Ürün taşı; hiçbiri sebep ya da yetki sormuyor; kalem indirimi kaldırılamıyor; taşıma/birleştirme onaysız; ürün taşıma boş masada yeni adisyon açıyor.
- **POS-5:** kesirli (1/2…1/n) ve kalem bazlı bölme; Seçilen/Ödenen/Kalan/Toplam satırı; kalan sıfırlanınca masa otomatik kapanıyor; ödeme alınmış adisyon tek onayla silinebiliyor.
- **POS-8:** kasa kapanışı açık masada engellemiyor, sonrasında oturum PIN'e dönüyor.

## REA incelemesinden (pos/13) aşamalara ekler
- **POS-5:** tek dokunuşla tam ödeme (`payAllWithPm`).
- **POS-6:** yazdırma sunucu kuyruğu: SignalR cihaz grubu (`JoinDevice`), `print_job`/`pos_device_command` olayları, `print_jobs` çek–onayla, 3 sn yeniden deneme; ana uygulama yoksa iş beklemede. Panelde fiş şablonu tasarımcısı (`receipt_templates` preview/schema), istasyonlar.
- **POS-4/8:** `pos_action_requests` + `pos_approval_settings` (uzaktan onay), `register_closing_banks`, `register_opening_logs`, `receipts/amount_mismatches`; raporlar: ikram, kuver, iptal edilen ürünler, fiyat değişiklikleri, masa özeti.
- **POS-7:** paket platformları: Getir, Yemek Sepeti, Trendyol, Migros, Fuudy, Delivery Hero, Hesap Kurye, Maxi Jet; `delivery_requests`.

## Kod incelemesinden (pos/14) aşamalara ekler
- **POS-1:** iki kip (yerel SignalR sunucusu / bulut ActionCable, port ≥5000 kuralı); üç kabuk köprüsü (WebView2, CefSharp, React Native): zil, en üstte tutma, barkod, tartı; 8 dil.
- **POS-2:** marş numarası her zaman açık gönderilir; atla geri alınamaz, fiyat kalır; ödeme/kapatma öncesi bekleyen marş sorusu.
- **POS-3:** kalem `draft`→`approved`; kilit 4 sn kalp atışı, 500 ms bırakma, devralma, 423 sebepleri; açık adisyona itme yok; masa rengi son siparişe göre, hesap fişi sonrası 5 dk gri.
- **POS-4:** onay kapısı (7 tür, 202 `pending_approval`, `reason_required`, yerinde PIN); taşıma yalnız boş masaya, birleştirme yalnız dolu masaya; indirimde doğrulama yok; 2500/25 sınır çelişkisi.
- **POS-5:** üç ödeme biçimi (tam/kalem/tutar); 1/n 2–999, kuruş farkı son kişide; para üstü kaydedilmiyor, bahşiş yok; kart cihazı 10/90 sn; QR 500 ms sorgu; iade = ödeme silme (onaylı).
- **POS-6:** yazdırma işi ana uygulamaya verilince onaylanıyor (fiziksel hata kayboluyor); KDS 8 sn sinyal, 6 sn sorgu, silmeden birleştirme, 5/10 dk aciliyet.
- **POS-7:** sunucu durum makinesi + sonraki fiil; 5 normalize grup; sebepler sunucudan; hazırlama süresi yalnız dış kuryede; ödeme türü normalize değil; caller ID.
- **POS-8:** küpürler 1–200; beklenen–sayılan yok; gün sınırı sunucuda; NL için 4 kartlı rapor.
- **POS-9:** Pavo varsa fatura müşterisi (VKN/TCKN sağlaması yok); ÖKC KDV %1/%10/%20; Beko TSM gönder + kilit; geri çekme ve fiş kontrolü arayüzde yok; cihaz komutu tarayıcıda çözülmüyor.
- **POS-10:** onaylarda süre aşımı yok; çevrimdışı kuyruk bilinçli olarak yok; yetki bayrakları tutarsız, bir rota korumasız; çıkış sunucuya gitmiyor.

## Canlı yakalama ve telefon uygulamalarından (pos/15) aşamalara ekler
- POS-1: kabuk yetenek el sıkışması + `{id,type,payload}`→`{id,ok,error}` köprü; bilinmeyen mesaja `unsupported`; ön plana dönüşte reload yok; sürümde hata ayıklama kapalı. (Kardo Android kabuğu `print_job`'u sessizce düşürüyor.)
- POS-4: onay iki aşamalı (karar → POS'ta uygulama), snapshot çakışma kodları, karar kanalı kaydı.
- POS-6: yazdırma onayı yalnız gerçek baskıdan sonra; kalıcı kuyruk; KDS'te soket + yedek yoklama.
- POS-8: kasa kapanışı ekranı giderleri birlikte getirir; rapor tarihi boşsa varsayılan aralık görünür olsun.
- POS-9: açık komut şeması ve yanıt kodları; cihaz yeteneği bildirimi.
- POS-10: Kardo'nun hiçbir istemcisinde çevrimdışı kuyruk yok; açık fark alanı.
- Genel: kasa ekranında üçüncü taraf analitik yok; soket kanal yetkisi kısa ömürlü.

## Canlı adisyon ve panelden (pos/16) aşamalara ekler
- POS-2/3: onaylı ve taslak kalem ayrı okunur; kilit al/sürdür/bırak döngüsü; adisyonda sahip ve son işlem yapan personel ayrı.
- POS-4: gerekçe zorunluluğu işlem türü başına ayar (iptal, indirim, fiyat, ikram, fire).
- POS-5: kaleme bağlı ödeme; POS doğrulamasını atlama yalnız yetkili ve kayıtlı; kısmi ödemede tek ÖKC fişi seçeneği.
- POS-6: yazdırma tetikleri ayar (iptal, masa değişimi/birleştirme/kapanış, kuver).
- POS-8: panel ana sayfası 8 ayrı gösterge ucu; uyarı eşikleri (uzun açık masa, ikram oranı).
- POS-9: ÖKC'ye gönderme kararı sipariş onayında.
- POS-10: çevrimdışı yapılandırma ve test kipi sunucu ayarı.
- Güvenlik: fiyat ve doğrulama atlama istemciye bırakılmaz.

## Ek turdan (pos/16 "Ek tur") aşamalara ekler
- **POS-5 (ödeme):** ödeme kaydı ve adisyon kapanışı tek sunucu işlemi olsun (Kardo'da iki ayrı istek; ödeme alınıp adisyon açık kalabiliyor). Kart cihazı gerekip gerekmediğine sunucu ödeme yöntemi ayarından kendisi karar versin.
- **POS-5:** müşteri ekranı aç/kapa ödeme ekranına bağlı olsun (yalnız masa servisinde).
- **POS-8 (raporlar):** "adisyon tutarı uyuşmazlıkları" kontrol raporu eklensin. Rapor uçları tek tek ayrı olsun.
- **Anlık kanal:** panel ve satış ekranı her açılışta kısa ömürlü bir bağlantı bileti alsın (Kardo panelinde böyle).
- **Gizlilik:** yönetici panelinde oturum kaydı aracı (Clarity benzeri) olmasın.

## Çevrimdışı davranıştan (pos/17) aşamalara ekler
- **Yeni öncelik, çevrimdışı satış:** Adisyon, kalem ve ödeme işlemleri cihazda kalıcı kuyruğa (IndexedDB) yazılsın. Kimlik anahtarıyla gönderilsin, bağlantı gelince sırayla gitsin. Kardo bulut kipinde bunu bilerek yapmıyor.
- **POS-5 (ödeme):** cevabı kaybolan ödeme aynı anahtarla sorgulanabilsin; çift tahsilat olmasın.
- **Gösterge:** gerçek internet durumu (sunucu yoklaması ve anlık kanal) ekranda görünsün.
- **Kabuk:** service worker ile ekran ve son menü çevrimdışında açılsın; PIN yerelde doğrulansın.
- **Masa kilidi:** kesintide yerelde tutulsun, dönüşte çakışma gösterilsin.
- **Yazdırma:** kalıcı kuyruk, onay ve bağlanınca bekleyenleri çekme modeli kullanılsın (Kardo'nun yerel kipindeki gibi).
- **Yerel ağ sunucusu:** ikinci adım olarak değerlendirilsin.

## Görülemedi
- **Kapsam dışı bırakıldı ya da demo veride yok:** opsiyon/varyant penceresi (demo menüde seçenekli ürün yok), kart ödemesi, bahşiş, cariye yazma, ÖKC'ye gönderme, Self Servis masası, kasa kapanışı sonrası rapor (PIN gerekti), yazdırma çıktıları.
- **Veri olmadığı için:** paket sipariş kartı ve detay paneli, KDS sipariş kartı ve süre renkleri, görev kartı, mesai satırı, müşteri ekranı içeriği.
- **Panelde yetki yok:** TSM ayarları, teslimat ayarları, paket siparişler, kasa açma geçmişi.

| Aşama | Kardo'da görülen | Kaynak | Bizim için hedef |
|---|---|---|---|
| **POS-1** modül, terminal eşleme, katalog, ödeme yöntemleri, hızlı satış | Aktivasyon koduyla cihaz eşleme; menü ağacı (Liste/POS ızgarası) ve "Değişiklikleri POS'a Aktar" yayın adımı; ürün formu (yazıcılar, fiyat, paket fiyatı, birim Adet/Kg, KDV grubu, etiket, menü ürünü, stok, dinamik fiyat); ödeme yöntemleri (POS tipi Nakit/Kart/Mobil/Multinet/Sodexo, çekmece, para üstü, entegrasyonsuz kapatma); hızlı satış ve masalı satış anahtarları; PIN ile giriş, otomatik kilit süresi | 01, 04, 06 | Kanal başına fiyat; terminal profilleri; yayın öncesi fark ekranı |
| **POS-2** seçenek, porsiyon, set menü | Opsiyon grupları (tekli/çoklu, zorunlu/opsiyonel, min/maks); ürüne zorunlu ve isteğe bağlı bağlama; menü slotları (bileşen, min/maks, tekrar seçim); opsiyonları adet boyunca dağıtma; menü tek satırda yazdırma. Porsiyon ayrı bir kavram değil. | 01 | Porsiyonu birinci sınıf kavram yapmak; koşullu opsiyon; slot fiyat farkı |
| **POS-3** masa planı, adisyon, kilit | Bölüm ızgarası (satır×sütun), tasarımcı + aksesuarlar; POS'ta tasarım modu; masa renk zamanlayıcıları; çoklu adisyon; müşteri adı ve sayısı sorma; "Benim masalarım"; masa kilidi ve devralma yetkisi; ÖKC'ye adisyon kilidi (APK) | 02, 06, 07 | Serbest yerleşim, zengin masa durumları, kilidin görünür olması |
| **POS-4** taşıma, birleştirme, ikram, iptal, indirim | Masa taşıma, birleştirme, ürün taşıma, personele atama (yetki); kalem/adisyon iptali, ikram, zayi, fiyat düşürme, indirim; not ve sebep zorunlulukları; indirim türleri, izinli oranlar, "sadece tanımlı indirim"; kampanya, happy hour, süreli indirim; taşıma/birleşme/iptal yazdırma | 02, 03, 06, 07 | Tek promosyon motoru; rol başına limit |
| **POS-5** ödeme, bölme, bahşiş, cari, iade | Ödeme yöntemleri, ödenmez ödeme, sadakat ödemesi, cari hesap (aktif anahtarı, POS'ta yönetme yetkisi), ödeme silme/düzenleme yetkisi, servis ücreti (tip, tutar, otomatik), tutar hatalı adisyon denetimi (0,20 ₺ eşiği). Bölme ve bahşiş arayüzü görülemedi (POS kapalı). İade onayı APK'da var. | 04, 06, 08, 09 | Görsel hesap bölme; bahşiş dağıtımı; kapanışta tutar eşitliği zorunlu |
| **POS-6** mutfak, KDS, yazıcı | Yazıcı türü Yazıcı/KDS; termal/etiket/nokta vuruşlu; Ethernet/USB; 48/42 karakter; ürün başına yazıcı yönlendirme; KDS'e menü bileşeni yönlendirme; marş (kurs) sistemi; adisyon/mutfak/rapor fiş şablonları ve tasarımcı; 14 yazdırma ayarı; numaratör ekranı (sırada/hazırlanıyor/hazır) | 05, 06 | Birinci sınıf KDS (istasyon, expo, gecikme renkleri); yazıcı sağlığı ve yedeğe aktarma |
| **POS-7** paket, kurye, platform | Telefondan sipariş alma, kurye atama, paket servis adresleri (müşteri defteri, XLSX), paket fiyatı, paket çıktısı onaylanınca, numaratör (paket ve kiosk). Teslimat entegrasyonu ve paket sipariş sayfaları bu hesapta yetkisiz; platform adları REA ile paketten çıkarıldı (pos/13). Arayan numara izi bulunamadı. | 05, 06, 08 | Platform toplayıcı (tek kuyruk), arayan numara → müşteri kartı |
| **POS-8** kasa, gün sonu | Kasa kapanışı (açılış tutarı, kupür sayımı, nakit/kart/mobil, giderler); kapanış onay/düzenle/sil yetkileri; kasa açma geçmişi; para çekmecesi açma yetkisi; "POS ekranında rapor görme" yetkisi. X/Z ve nakit giriş-çıkış POS'ta (görülemedi). | 07, 08 | Kör sayım, vardiya bazlı kasa oturumu, tek zaman çizelgesi |
| **POS-9** ÖKC, e-fatura | POS cihazı: marka Ingenico/Pavo/inPos/Beko/Hugin/PayGo/Beko Cloud/Pay.nl; model; seri; IP/port ya da USB; sicil no; yönetici PIN; işletmede entegrasyon tipi Yok/Ingenico/Hugin; TSM ayarları (yetkisiz); e-fatura için Paraşüt, WeFact, WEGS entegrasyonları; ürün KDV oranları | 04 | Sağlayıcı soyutlaması; terminal sağlık paneli; GİB e-Arşiv/e-Fatura akışı |
| **POS-10** uzaktan onay, çevrimdışı, el terminali | POS onayları: 7 işlem türü × eşik, onaycılar, Boss push, cihaza giden POS push, SMS yedeği (1–120 dk); onay talepleri geçmişi. Çevrimdışı kip bulunamadı (yalnız entegrasyonsuz kapatma). El terminali: tanımlı cihaz eşleme ve mobil POS uygulaması; "Benim masalarım" sekmesi garson kullanımına işaret ediyor. | 07, 09 | Çevrimdışı öncelikli mimari; onayda bağlam kartı; yerinde PIN onayıyla birleşik kayıt |

## APK raporuyla karşılaştırma
- **Ek bulgu:** APK'da ÖKC SDK'sı yoktu. Panel ÖKC'nin **ağ üzerinden (IP/port) ya da üretici bulutundan (Beko Cloud)** sürüldüğünü ve desteklenen marka listesini gösteriyor. Bu, APK raporundaki "bulut/ağ üzerinden" çıkarımını destekliyor.
- **Ek bulgu:** yeni panel ayrı bir alan adında (`venue.kardopos.com`, API `kardopos.com/venue_api/v1`). APK raporu "`api.kardopos.com` hiç geçmiyor" diyordu; panel `api.kardopos.com`'u herkese açık API olarak tanımlıyor. Yani uygulamalar eski (`kardoapp.com`), panel yeni altyapıda; geçiş sürüyor.
- **Ek bulgu:** onay akışının ayrıntısı. Tutar eşiği, onaycı muafiyeti, SMS yedeği, KardoPos bildiriminin cihaza gitmesi ve otomatik promosyonların onaydan muaf olması APK'da yoktu.
- **Çelişki yok.** APK'daki "personel puanı ile ücretsiz ürün" paneldeki "Personel İndirimleri / Ürün Puanları" ile tutarlı.

## En önemli 10 bulgu
1. Satış ekranı hâlâ eski `kardoapp.com/pos_app` adresinde, panel yeni `venue.kardopos.com` adresinde. İki alan adında ayrı oturum var.
2. Eşikli uzaktan onay olgun: 7 işlem türü, tutar eşiği, Boss ya da cihaz push'u, SMS yedeği.
3. ÖKC ağ veya bulut üzerinden sürülüyor; 8 marka destekleniyor. "Entegrasyonsuz kapatma" kaçış yolu var.
4. Yetkiler ikili ama POS'a çok ayrıntılı: masa kilidi devralma, ürün taşıma, ödenmez ödeme, çekmece açma.
5. Menü değişiklikleri "POS'a Aktar" ile elle yayınlanıyor.
6. KDS bir yazıcı türü olarak modellenmiş; marş (kurs) sistemi ve menü bileşen yönlendirmesi var.
7. Paylaşımlı terminal modeli: PIN ile giriş, işlemden sonra şifre ekranı ve otomatik kilit süresi.
8. Tutar hatalı adisyon denetimi (0,20 ₺) hata oluştuktan sonra yakalıyor; önlemiyor.
9. Kasa kapanışında kupür sayımı ve giderler var; kör sayım yok.
10. Çevrimdışı çalışma izi yok. Kardo'ya karşı en net farklılaşma fırsatı bu.
