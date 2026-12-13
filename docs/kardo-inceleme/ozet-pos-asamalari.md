# Kardo canlı inceleme: POS-1…10 aşamalarına eşleme

Tarih: 2026-12-13. Kaynak: `venue.kardopos.com` paneli, salt okunur; `pos/01`…`pos/09` dosyaları ve `~/Downloads/kardo-apk-analiz.md`.
**Sınır:** satış ekranının kendisi (`kardoapp.com/pos_app`) giriş gerektirdiği için canlı görülmedi. Aşağıdakiler POS'u yöneten panel ayarlarından, yetki kataloğundan ve APK raporundan çıkarıldı. REA kurulmadı; inceleme yalnız Chrome araçlarıyla yapıldı.

| Aşama | Kardo'da görülen | Kaynak | Bizim için hedef |
|---|---|---|---|
| **POS-1** modül, terminal eşleme, katalog, ödeme yöntemleri, hızlı satış | Aktivasyon koduyla cihaz eşleme; menü ağacı (Liste/POS ızgarası) ve "Değişiklikleri POS'a Aktar" yayın adımı; ürün formu (yazıcılar, fiyat, paket fiyatı, birim Adet/Kg, KDV grubu, etiket, menü ürünü, stok, dinamik fiyat); ödeme yöntemleri (POS tipi Nakit/Kart/Mobil/Multinet/Sodexo, çekmece, para üstü, entegrasyonsuz kapatma); hızlı satış ve masalı satış anahtarları; PIN ile giriş, otomatik kilit süresi | 01, 04, 06 | Kanal başına fiyat; terminal profilleri; yayın öncesi fark ekranı |
| **POS-2** seçenek, porsiyon, set menü | Opsiyon grupları (tekli/çoklu, zorunlu/opsiyonel, min/maks); ürüne zorunlu ve isteğe bağlı bağlama; menü slotları (bileşen, min/maks, tekrar seçim); opsiyonları adet boyunca dağıtma; menü tek satırda yazdırma. Porsiyon ayrı bir kavram değil. | 01 | Porsiyonu birinci sınıf kavram yapmak; koşullu opsiyon; slot fiyat farkı |
| **POS-3** masa planı, adisyon, kilit | Bölüm ızgarası (satır×sütun), tasarımcı + aksesuarlar; POS'ta tasarım modu; masa renk zamanlayıcıları; çoklu adisyon; müşteri adı ve sayısı sorma; "Benim masalarım"; masa kilidi ve devralma yetkisi; ÖKC'ye adisyon kilidi (APK) | 02, 06, 07 | Serbest yerleşim, zengin masa durumları, kilidin görünür olması |
| **POS-4** taşıma, birleştirme, ikram, iptal, indirim | Masa taşıma, birleştirme, ürün taşıma, personele atama (yetki); kalem/adisyon iptali, ikram, zayi, fiyat düşürme, indirim; not ve sebep zorunlulukları; indirim türleri, izinli oranlar, "sadece tanımlı indirim"; kampanya, happy hour, süreli indirim; taşıma/birleşme/iptal yazdırma | 02, 03, 06, 07 | Tek promosyon motoru; rol başına limit |
| **POS-5** ödeme, bölme, bahşiş, cari, iade | Ödeme yöntemleri, ödenmez ödeme, sadakat ödemesi, cari hesap (aktif anahtarı, POS'ta yönetme yetkisi), ödeme silme/düzenleme yetkisi, servis ücreti (tip, tutar, otomatik), tutar hatalı adisyon denetimi (0,20 ₺ eşiği). Bölme ve bahşiş arayüzü görülemedi (POS kapalı). İade onayı APK'da var. | 04, 06, 08, 09 | Görsel hesap bölme; bahşiş dağıtımı; kapanışta tutar eşitliği zorunlu |
| **POS-6** mutfak, KDS, yazıcı | Yazıcı türü Yazıcı/KDS; termal/etiket/nokta vuruşlu; Ethernet/USB; 48/42 karakter; ürün başına yazıcı yönlendirme; KDS'e menü bileşeni yönlendirme; marş (kurs) sistemi; adisyon/mutfak/rapor fiş şablonları ve tasarımcı; 14 yazdırma ayarı; numaratör ekranı (sırada/hazırlanıyor/hazır) | 05, 06 | Birinci sınıf KDS (istasyon, expo, gecikme renkleri); yazıcı sağlığı ve yedeğe aktarma |
| **POS-7** paket, kurye, platform | Telefondan sipariş alma, kurye atama, paket servis adresleri (müşteri defteri, XLSX), paket fiyatı, paket çıktısı onaylanınca, numaratör (paket ve kiosk). Teslimat entegrasyonu ve paket sipariş sayfaları bu hesapta yetkisiz; platform adları görülemedi. Arayan numara izi bulunamadı. | 05, 06, 08 | Platform toplayıcı (tek kuyruk), arayan numara → müşteri kartı |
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
