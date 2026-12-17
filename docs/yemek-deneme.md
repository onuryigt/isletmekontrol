# Yemek platformlarını deneme

## Entegrasyon test merkezi

Trendyol Yemek ve GetirYemek için 12, diğer iki kanal için 8 yerel kontrol var. [Test mağazası sorgusu ve erişim adımları](tgo-test.md) ayrı test sunucusuna yöneliktir.

**Firma denemesi** açıldıktan sonra aynı tarayıcıdan [Kasa provası](http://127.0.0.1:35190/panel/satis-ekrani/kurulum?adim=prova) sayfasına gidin. Adres yalnız kendi bilgisayarınızdaki Firma uygulaması açıkken çalışır. Panelde **Kurulum ve test → Paket ve kurye** bölümünde de aynı merkez var. Şubeyi kontrol edin.

1. Yemek kanalını seçin. Kapalı kanalda da **Yerel testi çalıştır** kullanılabilir. Kanal kendiliğinden açılmaz. Örnek ürün kodu ve not, eksik eşleme, kabul, ret, iptal, teslim, tekrar ve çakışan bildirim kontrollerini inceleyin. Bu adım gerçek mağazanın ürünlerini veya bağlantısını sınamaz.
2. **Test erişimi ve kontrol adımları** bölümünü açın. Sağlayıcının test mağazası ve gerekli erişimleri olmadan resmî sonucu beklemede bırakın. Yerel Mac ve Windows paketlerinde dört kanalda da **Başarılı bildir** kapalıdır. **Sorun bildir** kullanılabilir. Daha önce alınmış başarı onayları bu modda beklemede gösterilir. Ayrı test sunucusunda temsilciyle yapılan denemeden sonra başarılı veya sorunlu sonucu elle kaydedin. Bu kayıt operatör beyanıdır. Uygulama sağlayıcıdan otomatik sertifika almaz.
3. **Şube saha testlerine git** ile o şubedeki denemeyi kaydedin. Kapalı kanal veya resmî denemesi eksik kanal başarılı işaretlenemez. Kapsam dışında kalan kapalı kanalı kullanılmıyor seçebilirsiniz. Gerçek siparişleri yönlendirmeyin.
4. Firma desteğinde **Hesaplar → ilgili hesap → Kasa raporunu getir → Yemek kanalı testleri** bölümünde her şubenin sonuçlarını karşılaştırın. Yeniden test, bağlantı değişikliği ve sonuç sıfırlama eski onayları kaldırır. Açık saha arızası kaybolmaz.

Yerel sonuçlar aynı kurulumdaki şube veritabanında kalır. Başka bir bilgisayarda boş paketi açmak yeni bir deneme oluşturur. İki ayrı deneme arasında otomatik eşitleme yapılmaz.

## Kasada beş dakikalık prova

Yeni yerel Kasa paketini boş bir klasöre açın. Kasa sorumlusu olarak girin. Bu deneme örnek işletmeye özeldir. Gerçek müşteri bilgisi veya API anahtarı girmeyin.

1. **Paket servis → Platform siparişi dene** ekranında **Kaynak** listesinden bir kanal seçin.
2. **Gel-al** seçin, bir ürün ekleyin. **Dış sipariş no** alanına DENEME-1 yazın. İlk ürünün platform kodunu boş bırakın.
3. **Deneme siparişini al** düğmesine basın. Kabulden önce mutfakta ürün olmamalı. Kabul ettiğinizde tek kayıt oluşmalı.
4. Aynı kanalda aynı numarayı yeniden deneyin. İkinci adisyon açılmamalı. Kabul edilen siparişi geçerli bir gerekçeyle iptal edin. Mutfakta aktif kalmamalı.
5. Yeni numara ile ikinci siparişi reddedin. Mutfak ve tahsilat oluşmamalı. Diğer kanallarda tekrarlayın.

Dört seçenek aynı yerel simülatörü kullanır. Bu prova platformların mesaj biçimini, imza kontrolünü, kuryelerini veya gerçek ödeme mutabakatını doğrulamaz.

## Sipariş listesini kasayla karşılaştırma

Bu prova için yeni yerel **Kasa** denemesini kullanın. Kasa ve Firma denemelerinin kayıtları ayrıdır.

1. **Paket servis → Platform siparişi dene → Getir → Gel-al** ile birer çay içeren üç deneme siparişi açın. Dış sipariş numaraları sırasıyla `TEST-01`, `TEST-02` ve `TEST-03` olsun. Siparişleri beklemede bırakın.
2. Aynı bilgisayarda Kasa uygulamasının gösterdiği örnek işletme hesabıyla [yerel panele](http://127.0.0.1:34190/giris) girin. **Paket ve QR → Sipariş karşılaştırma** ekranında Getir kanalını ve şubeyi kontrol edin.
3. Bu örneği başlıkla birlikte yapıştırın ve **Siparişleri karşılaştır** düğmesine basın.

```text
Sipariş No;Tutar;Durum
TEST-01;35,00;Aktif
TEST-02;35,01;Aktif
TEST-03;35,00;İptal
TEST-04;35,00;Aktif
```

Beklenen sonuç **1 eşleşme, 3 inceleme**. İkinci kayıtta bir kuruş tutar farkı, üçüncüde platform iptali, dördüncüde kasaya hiç gelmeyen sipariş görünür. Karşılaştırmayı iki kez çalıştırın. Kasadaki üç siparişin durumu ve ödeme kayıtları değişmemeli.

Liste tek kanala ve tek mağazaya ait olmalı. Bir seferde 1–500 sipariş ve 256 KiB kabul edilir. Excel'den sekmeyle ayrılmış üç sütun da yapıştırılabilir. Başında sıfır olan sipariş numaralarını metin olarak koruyun. İptal için de ilk tutarı yazın. Durum alanındaki Aktif, iptal edilmemiş siparişleri kapsar. Müşteri bilgisi, adres veya iletişim alanı eklemeyin. Hatalı satırda liste gönderilmez.

CSV seçeneği yalnız verilen sipariş numaralarını kontrol eder. Sağlayıcıdan tarihçe çekmez. Listede hiç yer almayan kasadaki siparişleri, komisyonu, hakedişi ve banka iadesinin gerçekleşip gerçekleşmediğini doğrulamaz. Fark gördüğünüzde siparişi tekrar açmadan önce ilgili mağazada sipariş numarasıyla kontrol edin. İptal ve iade için normal yetki ve onay süreci devam eder.

## Hakediş kontrolü

Bu kontrol, platformun çevrim içi tahsil ettiği siparişler içindir. Platformun dönem raporunu sipariş bazında hazırlayın. Aynı sipariş için farklı tarihlerdeki iade ve kesintileri birleştirin. Her siparişin ilk brüt tutarı bir kez yer almalı. Kapıda tahsilatları veya kurye nakit devirlerini bu listeye katmayın.

### Yerel prova

1. Yeni yerel Kasa denemesinde **Paket servis → Platform siparişi dene → Getir → Gel-al** ile bir çay ekleyin. Ödemeyi **Çevrimiçi ödendi** seçin. Dış sipariş numarasına `HAK-01` yazıp siparişi alın.
2. Kasa açıkken aynı örnek işletmenin panelinde **Paket ve QR → Sipariş karşılaştırma → Getir → Hakediş kontrolü** bölümüne geçin.
3. Aşağıdaki örneği başlıkla birlikte yapıştırın ve **Hakedişi karşılaştır** düğmesine basın.

```text
Sipariş No;Brüt;İade;Komisyon;Kesinti;Hakediş
HAK-01;35,00;5,00;0,00;1,00;30,00
```

Hesaplanan net 29 TL olmalı. Bildirilen hakediş 30 TL olduğu için 1 TL fark var. Kısmi iade, kasada bulunmayan 5 TL iade ve henüz kapanmamış sipariş ayrıca incelenir. Bildirilen hakedişi 29 TL olarak değiştirip tekrar deneyin. Net uyarısı kalkmalı, iade kontrolü kalmalı.

### Sonucu yorumlama

- Tüm tutarlar TL olarak girilir. Ondalık ayırıcı virgüldür. Yalnız hakediş negatif olabilir. En çok 500 farklı sipariş kabul edilir. Kişisel veri ve banka bilgisi eklemeyin.
- Hesaplanan net, bildirilen ilk brütten toplam iade, komisyon ve diğer kesintiler çıkarılarak bulunur. Diğer kesintilerin doğruluğu platform belgesiyle kontrol edilir. Sözleşmedeki KDV, kampanya veya ek ücretler ayrıca değerlendirilmelidir.
- Kasa tahmini, sipariş anında kayıtlı komisyon oranını kasadaki iade sonrası tutara uygular ve sipariş başına en yakın kuruşa yuvarlar. Sözleşmedeki iade ve komisyon kuralları farklı olabilir. Kanal performans raporu iade öncesi tahminleri gösterir.
- Kısmi iadeler ve negatif net tutarlar inceleme gerektirir. **Hesap tutarlı** ifadesi paranın hesaba geçtiğini doğrulamaz. Karşılaştırma fiş kapatmaz, muhasebe kaydı veya banka iadesi oluşturmaz. Paket adisyonuna normal masa iadesi uygulanmaz. Platformdaki iadenin tamamlandığını ayrıca doğrulayın.

## Günlük sipariş geçmişi

Ayrı test sunucusunda [geçmiş sorgusu](../apps/api/src/pos/delivery/BRIDGE.md#şube-günü-için-geçmiş-sorgusu) destekleyen köprü gerekir. Yerel Mac ve Windows paketlerinde CSV seçeneği bulunur. Gerçek platform anahtarlarını bu paketlere girmeyin.

1. **Paket ve QR → Sipariş karşılaştırma** bölümünde şube, kanal ve mağaza kodunu doğrulayın. **Günlük rapor** için etkin test bağlantısı gerekir.
2. **Şube günü** alanına tek bir takvim günü girin. İlk denemede bitmiş bir gün seçin. **Günü karşılaştır** ile sorguyu başlatın. Şubenin saat dilimi kullanılır. Bugünün sonuçlarına gün içinde yeni siparişler eklenebilir.
3. Platformdan gelen satırlarda önce iptalleri, ödeme kontrolü gerekenleri ve eksik siparişleri inceleyin. **Yalnız kasada görünenler** listesi varsa numaraları komşu günlerde de arayın. Platformdaki sipariş günüyle kasaya varış günü farklı olabilir.
4. Boş yanıtı eşleşme onayı olarak kullanmayın. Günlük sorgu 500 platform siparişiyle sınırlıdır. Eksik sayfa veya değişen liste halinde işlemi yeniden başlatın. Büyük raporlarda CSV ile parça parça kontrol yapılabilir. Bu yöntem ters yöndeki farkları tespit etmez.

## Resmî test erişimi

| Kanal | Doğrulanan bilgi | Sıradaki işlem |
|---|---|---|
| Trendyol Go Yemek | [Test hesabı ve IP yetkisi](https://developers.tgoapps.com/docs/canli-test-ortam-bilgileri/index.html) canlıdan ayrı. [Sipariş oluşturma](https://developers.tgoapps.com/docs/trendyol-go-yemek-entegrasyonu/siparis-entegrasyonu/ymk-test-siparisi-olusturma/index.html) ve [webhook testi](https://developers.tgoapps.com/docs/trendyol-go-yemek-entegrasyonu/webhook-entegrasyonu/servisler/ymk-webhook-test-siparisi-olusturma/index.html) belgelenmiş. | 0850 210 75 55 üzerinden satıcı bildirimi açarak test hesabı ve test sunucusunun çıkış IP'si için yetki isteyin. Yalnız stage kullanın. |
| GetirYemek | [Geliştirici portalı](https://developers.getir.com/) yeni API başvurularını kapatıp Uber Eats Trendyol Go'ya yönlendiriyor. | GetirYemek için Galaxy uygulamasını seçin ve test mağazasını doğrulayın. |
| Yemeksepeti | [Açık mağaza belgeleri](https://developer.yemeksepeti.com/en/documentation/introduction) restoranları ayrı portala yönlendiriyor. [Delivery Hero](https://developers.deliveryhero.com/documentation/pos.html#integration-process) test işletmesi bilgilerini yerel temsilcinin verdiğini açıklıyor. | Türkiye restoran erişimini ve [POS üzerinden kabul ve ret yetkisini](https://developers.deliveryhero.com/documentation/pos.html#direct-flow) temsilciden doğrulayın. |
| Migros Yemek | Herkese açık resmî restoran test ortamı doğrulanamadı. | Entegrasyon ekibinden test restoranı ve sertifikasyon koşullarını isteyin. |

## Sağlayıcıya iletilebilecek talep

Restoran POS entegrasyonumuzu canlı satışlara dokunmadan test etmek istiyoruz. Test restoranı, ayrı API erişimi, IP yetkilendirmesi, HTTPS bildirim adresi ve imza doğrulama koşullarını paylaşabilir misiniz? Menü eşleme, yeni sipariş, tekrar bildirim, POS'tan kabul ve ret, müşteri iptali, hazır, teslim ve çevrim içi ödeme mutabakatı için test senaryolarınızı ve onay sürecinizi öğrenmek istiyoruz. Mevcut POS bağlantısında değişiklik yapılmasını istemiyoruz.

## Saha öncesi

Her kanal için gelen sipariş numarası, POS adisyonu, mutfak kaydı ve platformdaki son durum karşılaştırılmalı. Kesintiden sonra tekrarlanan olaylar çift adisyon veya tahsilat oluşturmamalı. Test hesabı ile canlı hesap ayrı tutulmalı. Erişim bilgileri sohbet veya Git üzerinden paylaşılmamalı.

## İade kontrolü

Ayrı test sunucusunda [iade dökümünü](../apps/api/src/pos/delivery/BRIDGE.md#tek-sipariş-için-iade-dökümü) destekleyen etkin bir test bağlantısı gerekir. Yerel deneme paketlerinde bu sekme gizlidir.

1. **Paket ve QR → Sipariş karşılaştırma** altında mağazayı seçin. **İade kontrolü** ekranında kasaya alınan test siparişinin platform numarasını yazıp **İadeleri sorgula** düğmesine basın.
2. Örneğin 100 TL siparişte kasada henüz iade yoksa 30 TL başarılı, 10 TL bekleyen ve 5 TL başarısız bildirim için fark 30 TL olmalıdır. Tekrar sorgulamada tutar aynı kalmalıdır.
3. Fark varsa ikinci bir ödeme veya iade başlatmadan önce referansları platform kayıtları, banka hareketleri ve mali belgelerle karşılaştırın. Sıfır fark da banka veya mali cihaz onayı vermez. Sipariş değiştiğinde ya da sorgu başarısız olduğunda önceki sonuç ekranda kalmamalıdır.
