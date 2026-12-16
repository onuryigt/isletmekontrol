# RC3 ödeme, iade ve kasa güvenilirliği

## Kanıt ve kapsam

Simpra WebPOS 5.4.65 Windows paketinde ayrı çoklu ödeme ve hesap kapama akışları ile kısmi ödeme bakiye göstergeleri bulundu. Mahalle POS 1.8.41 paketinde SQLite bekleyen işlemler ve ayrı PAX bileşeni bulundu. Bunlar REA'nın paket envanteri ve ayrıştırılmış kod gözlemleri. Ağ kopması, gerçek banka cevabı ve ödeme sırası uygulamalar çalıştırılarak doğrulanmadı. [POS kod incelemesi](pos-rc2-kiyas.md)

Kardo'nun Chrome üzerinden incelenen ödeme yöntemi ayarları cihaz türü, entegrasyonsuz kapanış, fiş ve çekmece seçeneklerini gösteriyor. Kapanan adisyon denetimi adisyon toplamı ve başarılı ödeme toplamı arasındaki farkı görünür kılıyor. Bu gözlemlerden cihaz iadesinin veya ÖKC verisinin nasıl kaydedildiği çıkarılamıyor. [Ödeme ve cihaz ayarları](kardo-inceleme/pos/04-odeme-yontemleri-cihazlar.md), [Adisyon ve kasa](kardo-inceleme/pos/08-adisyon-kasa-cari.md)

| Alan | RC3 incelemesi ve sonuç |
| --- | --- |
| Hesap kapama ve bölme | Sunucu tutar, kalem ve kişi bazlı bölmeyi hesaplıyor. Tahsil edilen, cihazda bekleyen ve yeni tahsilata açık tutarlar ayrı. Çekim isteği adisyon işleminden sonra çıkıyor. Aynı komut kimliğinin tekrarı yeni çekim oluşturmuyor. Cihaz iptali belirsizken yeni ödeme komutları ve otomatik kapanış duruyor. |
| QR | QR görüntüsünün yerel süresi dolduğunda cihaz sorgulanıyor. Belirsiz sonuç tahsilata açık tutarı değiştirmiyor, geç onay işleniyor. Sahte sürücüde süresi geçmiş ve sonucu olmayan QR için kesin zaman aşımı davranışı sürüyor. |
| Cihaz iptali | Kesin ret varsa ödeme geçerli kalıyor. Belirsiz yanıt mevcut tahsilatı koruyup işlemi beklemede bırakıyor. Cihaz kökenli bir ödeme, sürücü yokken yerel olarak iptal edilmiyor. |
| İade | Cihaz parçalarının tamamı onaylandıktan sonra satış, yerel ödeme, stok, sadakat ve ÖKC işleniyor. Cihaz isteği gönderilmeden önce adisyon kilidi altında kayda alınıyor. Bir kart onaylanıp diğeri belirsiz kalırsa veya reddedilirse yeniden gönderim engelleniyor. Bekleyen iadeler şube terminalinin bekleyen işlemler çekmecesinde cihaz parça sonuçları ve iade kimliğiyle görünür. |
| Kasa ve raporlama | Bekleyen kart iptali kasa ve ödeme raporlarında tahsilat olarak kalıyor. Ödeme raporunun silinmiş süzgeci yalnız kesinleşen silmeleri içeriyor. İade raporu satış fişine bağlı kayıtları alıyor. Kasada bekleyen cihaz ödemesi, iptal veya iade varsa kasa kapama denetimi duruyor. |
| ÖKC ve mutabakat | ÖKC belgesi cihaz iadesi onaylandıktan sonra oluşuyor. Terminal listesindeki bekleyen iade veya iptal, operatörün doğru adisyonu ve cihaz işlemini bulmasına yardımcı oluyor. Sağlayıcıdan doğrulama alan iade veya iptal mutabakat komutu henüz yok. |

## Operatör yolu

Terminalde **Bekleyen ödemeler** çekmecesini açın. **Yenile** ile şubedeki son durumu alın. **Bekleyen iadeler** alanındaki iade kimliği, adisyon numarası, oluşturma saati, operatör adı ve parça durumuyla banka cihaz kaydını eşleyin. Cihazın onayladığı parçayı yeniden göndermeyin. Bekleyen iptalde çekmece genel tahsilat sorgusunu ve ikinci iptal komutunu göstermiyor. Cihaz kaydıyla POS kaydı arasında fark varsa referansı, tutarı ve iade kimliğini ödeme desteğine iletin. Uygulama bu aşamada banka adına bir sonuç üretmiyor.

## Doğrulama ve kalan kapsam

- Dört API birim paketi 52 test, dört ödeme arayüzü paketi tek Vitest çalışanıyla 46 test geçti. Çekmece testi son Yenile eklemesinden sonra ayrıca geçti. Testlerde sahte terminal kullanıldı.

- PostgreSQL doğrulaması için `pos-payment-concurrency`, `pos-refund`, `pos-approval-targets`, `pos-payment-reports`, `pos-drawer-session`, `pos-fiscal-fake` ve `pos-offline-payment` e2e paketleri gerekli. Özellikle gerçek satır kilidi, RLS/şube kapsamı, eski satış gününden iade, kasa gün sınırı ve satış/kalem/stok etkileri bu paketlerle kontrol edilmeli.
- Terminal listesi mutabakat için görünürlük sağlıyor. Cihaz iadesi veya iptali tamamlandıktan sonra uygulama süreci yanıtı kaydetmeden kapanırsa, cihaz sonucu yetkili bir sağlayıcı entegrasyonu üzerinden ayrıca doğrulanmalı. Banka idempotensi veya status API davranışı fiziksel cihaz olmadan doğrulanamaz.
- Gerçek kart, banka QR ve ÖKC cihazıyla işlem yapılmadı. Bu çalışma akışında DB uçtan uca testi veya derleme çalıştırılmadı.
