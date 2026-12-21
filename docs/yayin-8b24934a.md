# Kasa ve CRM · 21 Aralık 2026 sürümü

**Canlıya çıkan sürüm** [8b24934a428d](https://github.com/onuryigt/isletmekontrol/commit/8b24934a428d88231c641c7d4c2d15e796804654) · Önceki sürüm `df9c700fad6b`

Kasa ile CRM aynı üretim sürümünü sunuyor. Test sitesi de aynı kodu kendi ortamında çalıştırıyor. Üretim ortamında satış, ödeme veya müşteri kaydı oluşturulmadı. Aşağıda uygulama sürümünden ayrı olarak VPS’e kurulan dağıtım aracı da anlatılıyor.

## İşletme açısından değişenler

| İş | Kullanıcıya etkisi | Kontrol edilecek nokta |
|---|---|---|
| Panel ve raporlar | Gruplu menü, komut araması, sayfa rehberleri ve dönem karşılaştırmaları ile işlem bulma ve sapma inceleme kolaylaşıyor. | Yönetici, yetkisi olmayan bağlantıda eksik yetkiyi görebilmeli. |
| Stok ve satın alma | Açık sayıma ürün eklenebiliyor. Kapalı sayımdan sonra aynı gün ek sayım açılabiliyor. Eski ölçüm ve çakışan onaylar kontrol ediliyor. | Mal kabulünde yüzde 20 ve üzerindeki fiyat farkında onay akışını deneyin. |
| Kasa ve tahsilat | Deneme ödemesi içeren adisyonun gerçek satış olarak kapanması engelleniyor. Çevrimdışı fiş ayarlarının sunucudakiyle aynı olması test ediliyor. | Fiziksel yazıcı, kart terminali ve gerçek tahsilat için ayrıca saha testi gerekiyor. |
| Personel ve finans | Havale ve EFT ödemeleri banka ekstresiyle eşlenebiliyor. Eşleştirme kaldırılmadan tutar değiştirilemiyor. | Gerçek banka bağlantısı ve ekstre satırı eşleştirme farklı işlevlerdir. |
| Dil ve belgeler | Üye ekranı, panel, sunucu uyarıları ve raporlarda Türkçe yanında altı dil destekleniyor. Arapça PDF’lerde yazı tipi ve karışık sayı gösterimi iyileştirildi. | Tüm kasa metinleri ve hukuki belgeler için yedi dil kapsamı iddia edilmiyor. Uzun Arapça metinler anadil kontrolü bekliyor. |
| Asistan | Fiş, fatura ve cari sorularından yetki kapsamındaki kayda yönlendirme eklendi. | Canlı sağlayıcı anahtarları ve ücretli hizmetler bu yayınla yapılandırılmadı. |

## İş bölümü

**Claude ve ekibinden devralınanlar.** [152 numaralı değişiklik](https://github.com/onuryigt/isletmekontrol/pull/152) işletme panelindeki işlevlerin önemli bölümünü içeriyor. Rehberler, pano, dil desteği, stok, personel, finans, sadakat, asistan ve seçili adisyonların PDF/Excel çıktıları bu çalışmanın örnekleri. Ayrı çalışma kopyasındaki üç kayıt, altyapı dahil 428 dosyalık sunucu dili çalışmasını içeriyordu. Bu kayıtlar daha sonra alındı. [Devir kaydı](https://github.com/onuryigt/isletmekontrol/blob/kardo/ustunluk/docs/kardo-ustunluk/DEVIR-2112.md) ve [kapanış raporu](kardo-ustunluk/k5-kapanis.md).

**Codex ve doğrulama ekipleri.** [153 numaralı değişiklikte](https://github.com/onuryigt/isletmekontrol/pull/153) ayrı dal birleştirildi. Beş çakışma çözüldü. Aynı gün ek sayım, deneme tahsilatı korumaları, üye dil geçişleri, çok kelimeli adların korunması, çevrimdışı fiş kopyaları, kamera izinleri ve Arapça belge yazı tipleri ele alındı. Test ve canlı geçişi ayrıca yürütüldü. Bu ayrım iş paketlerine dayanıyor. İki sürüm arasındaki 2.085 dosyanın tamamını tek ekibe atfetmiyoruz.

## Yayın ve doğrulama

- [GitHub çalıştırması](https://github.com/onuryigt/isletmekontrol/actions/runs/50819594963) 17/17 başarılı. Web 3.683, API birim 2.758, API veritabanı 2.605 ve mobil 213 olmak üzere 9.259 test geçti. Varsayılan koşuda atlanan iki test ayrı ortamda çalıştırıldı.
- Ayrı yerel ölçümde 1.000 sentetik şubede 240 isteğin 210’u başarılı oldu, 30 yetkisiz istek reddedildi. Başarılı isteklerin yüzde 95’i 185,12 ms içinde sonuçlandı. Tam örnek veri denemesi 28 gün ve 15.162 fişi kapsadı. Bunlar üretim kapasitesi garantisi değildir.
- Kasa ile CRM geçişinde dışarıdan bir 502 yanıtı görüldü. Ardından üç ardışık ölçümde iki alan adı da hedef sürüm ve sağlıklı veritabanı yanıtı verdi. Satış ve CRM sayfaları ile giriş betikleri HTTP 200 döndü. Bu ölçüm kesintinin tam süresini göstermez.
- Kıyı Kahve demo hesabının mesai API’si tek şube olan Alsancak’ı önerdi. Yedi dilde doğrulama uyarısı kontrol edildi. Bu denemeler test ortamındaydı. Üretimde oturum açılmış ekranları, baskıyı ve cihazları görsel olarak doğrulamadık.

## Nasıl yayınlanacak?

[Canlı yayın kılavuzu](../deploy/kasa-release/README.md) · [Sunucuya kurulmuş sürüm](https://github.com/onuryigt/isletmekontrol/tree/039f2a9a/deploy/kasa-release)

Test dalı ve CI aynı kaydı işaret etmeli. Canlıya çıkış için ayrıca o sürümün onay dalına alınması gerekiyor. Otomasyon üç dakikada bir kontrol ediyor. Onaylı sürümün testte çalışan imajları kullanılıyor. Yedek denemesi ve dosya arşivi kontrolünden sonra migrasyon, uygulama geçişi ve sağlık kontrolü geliyor. Canlı ayarlar korundu. Yeni zamanlayıcıların tamamı kendiliğinden açılmadı.

Uygulama açılmazsa önceki imajlara dönülür. Veritabanı otomatik olarak eskiye çevrilmez. Yarım kalan migrasyon işlemi uzman incelemesi gerektirir. Yayın ve onay izinleri için GitHub dal ve etiket korumaları yönetici hesabından doğrulanmalı. Bu sürümde operatör işlemleri GitHub ve sunucu üzerinden yapılıyor. Firma panelinde görsel yayın ekranı henüz yok.

## Rakipler ve tasarım

Bu değerlendirme [Kardo ekran envanteri](kardo-ustunluk/00-rea-harita.md), [beşinci inceleme](kardo-ustunluk/denetim5/denetim5-kapatma.md), [önceki POS araştırması](pos-rc2-kiyas.md), [paket servis karşılaştırması](pos-rc5-kiyas.md) ve [entegrasyon planına](urun-entegrasyon.md) dayanıyor. Rakiplerin canlı uygulamalarında bu yayın sırasında yeni bir test yapılmadı.

| Referans | Güçlü olduğumuz veya iyi ilerlediğimiz yer | Henüz kanıtlamamız gereken |
|---|---|---|
| Kardo | Şube yetkileri, rapordan işleme geçiş, stok ve finans kontrollerinde geniş kapsam | İç denetimdeki 297 maddede 205 lehimize, 77 eşit, 14 Kardo lehine ve 1 geçersiz. Satış uygulaması ve genel merkez ekranlarına erişilmedi. Bu sonuç genel ürün sıralaması değildir. |
| Simpra | Merkezi operasyon, izinler ve tahsilat korumaları | Canlı kanal anlaşmaları, banka POS’u ve mali belge iletimi. Birden çok vardiyada kesinti ve toparlanma ölçülmeli. |
| Mahalle POS | Neon mint seçimi, açık ve koyu kullanım, adisyon ve ürün odaklı ekranlar | Ekran sadeliğini, okunabilirliği ve işlemi öğrenme süresini gerçek kullanıcıyla kıyaslamak gerekiyor. |
| GoPOS | Aktarım, kurye ve çağrı akışları için planlanmış kontroller | Gerçek geçmiş veri mutabakatı, Android arayan kimliği ve şubedeki bütün kanallarla uçtan uca saha testi. |

**Tasarım önerisi.** Önceliği sipariş ve ödeme akışına verelim. Aynı siparişi dokunmatik Windows, tablet ve telefonda deneyelim. Yeni bir garson ürün bulsun, porsiyon ve not seçsin, masayı taşısın, üç kişiye bölüp nakit ve kartla kapatsın. Her adımda süreyi, yanlış dokunmayı ve yardım ihtiyacını kaydedelim. Ardından yöneticiye iptal nedenini buldurup dönem raporuna ulaştıralım. Bunlar gelecek denemenin görevleridir. Pilot verisiyle gerçek para alınmadan başlayalım.
