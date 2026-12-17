# Trendyol Go Yemek ve GetirYemek test mağazası

## İşletme ve destek ekibi

1. [Test ortamı talebi](https://developers.tgoapps.com/docs/canli-test-ortam-bilgileri/index.html) için 0850 210 75 55 üzerinden satıcı bildirimi açın. Yalnızca test mağazası ve test sunucusunun sabit çıkış IP yetkisini isteyin. Mevcut GoPOS bağlantısının korunacağını teyit edin.
2. Satıcının test hesabından alınan [yetkilendirme bilgilerini](https://developers.tgoapps.com/docs/authorization/index.html) yalnızca test sunucusunun gizli ayarlarına girin. Gerçek mağaza anahtarlarını, müşteri bilgilerini ve şifreleri destek kaydına veya sohbete eklemeyin.
3. **Kurulum ve test → Paket ve kurye → Entegrasyon test merkezi** ekranından ilgili şubeyi ve kanalı seçin. Yerel testi çalıştırın. İki kanalda da ayrı ayrı 12 kontrol geçmeli. Eski sürümdeki sekiz kontrol yeni paket denetimini içermez.
4. Yetkili test ortamında oluşturulmuş bir siparişin 64 karakterli paket kimliğini alın. Sipariş numarası, pin veya satıcı kimliği bu alanda kullanılamaz. GetirYemek için Galaxy, Trendyol Yemek için TrendyolGo uygulamasını seçin. [Sağlayıcının örnek sipariş belgesi](https://developers.tgoapps.com/docs/trendyol-go-yemek-entegrasyonu/siparis-entegrasyonu/ymk-test-siparisi-olusturma/index.html) test siparişini oluşturan sisteme orderNumber döndüğünü belirtiyor. Paket kimliği için [paket sorgusundaki](https://developers.tgoapps.com/docs/trendyol-go-yemek-entegrasyonu/siparis-entegrasyonu/ymk-siparis-paketlerini.cekme/index.html) id alanını alın.
5. **Test paketini oku** ile durum, adet, ürün toplamı, ödeme ve teslimat türünü karşılaştırın. Teslimat bedeli ürün toplamına eklenmez. İptal, kabul, ret, teslim, tekrar ve ödeme mutabakatı tamamlanmadan resmî sonucu başarılı işaretlemeyin.

## Teknik kurulum

Ayrı test API sunucusunda TGO_STAGE_READ değerini 1 yapın. TGO_STAGE_BINDINGS gizli ayarı JSON nesneleri dizisi bekler. Her nesnede yalnızca şu metin alanlarını kullanın.

| Alan | Değer |
|---|---|
| accountId, branchId | Bu uygulamadaki yetkili test hesabı ve şubesinin UUID değerleri |
| supplierId, storeId | Sağlayıcıdaki test satıcısı ve test restoranının sayısal kimlikleri |
| agent | Entegratörün 1–30 alfanümerik karakterlik kayıtlı adı |
| executor | İşlemi yapan yetkili için test e-postası |
| key, secret | Yalnızca test ortamına ait API anahtarı ve sırrı |

Bir test mağazasını iki şubeye bağlamayın. Üretimde ve yerel demo paketlerinde ağ sorgusu kapalıdır. Erişimi iptal etmek için okuma ayarını kaldırın ve test sunucusunu yeniden başlatın. Uygulama mağaza şifresini tarayıcıya göndermez. İstek gövdesi ve yetkilendirme başlıklarını ara katmanlarda kaydetmeyin.

Panel sunucuya yalnızca kanal, test sürümü ve paket kimliğini iletir. Sunucu şube yöneticisi yetkisini ve sürümü dış istek öncesi ve sonrasında kontrol eder. Yalnızca stageapi.tgoapis.com üzerinde sabit HTTPS GET çağrısı yapılır. Yönlendirme izlenmez. Yanıt sınırı 512 KiB, süre sınırı 5 saniye. Yanıtın testPackage alanı true olmalı. Satıcı, mağaza, uygulama ve paket kimliği birebir eşleşmeli. Kısmi iptal, belirsiz yemek kartı ve tutarsız toplamlar reddedilir. Başarısız okuma satış veya saha kaydı açmaz.

## Test bağlantısını kontrol etme

**Entegrasyon test merkezi** seçili şubenin durumunu ağ sorgusu yapmadan gösterir. Mağaza erişimi ancak sağlayıcıdan yetkili test paketi okununca sınanır. Tek paket okuması kanal kabulü veya saha onayı vermez.

| Panelde görülen durum | Teknik destek adımı |
|---|---|
| Yalnız yerel kontroller | Mac ve Windows örnek paketlerini değiştirmeden ayrı test sunucusunu kullanın. |
| Okuma kapalı | Test sunucusunda okuma ayarını kontrol edin. Üretimde açmayın. |
| Geçersiz ayarlar | Gizli ayarlardaki JSON dizisini ve zorunlu alanları kontrol edin. |
| Şubeye mağaza bağlanmamış | Hesap ve şube kimliklerini kayıtla karşılaştırın. |
| Eşleştirmeler çakışıyor | Aynı şubenin iki kaydı veya aynı satıcı ve mağazaya bağlı iki şube olup olmadığını kontrol edin. |
| Yapılandırıldı | Yerel kontrollerden sonra ilgili kanalın test paketini sorgulayın. |

Erişim reddinde test hesabı ile çıkış IP yetkisini, bulunamayan pakette seçili mağazayı ve paket kimliğini kontrol edin. Sorgu sınırında veya geçici kesintide bekleyin. Uyuşmayan paketi başarılı işaretlemeyin. Destek için kanal, şube, saat ve ekrandaki açıklama yeterlidir. Ham sağlayıcı yanıtını ve gizli bilgileri paylaşmayın.

## Açık doğrulamalar

Sağlayıcı test hesabıyla henüz erişim yapılmadı. Tek paket yanıtının biçimi, testPackage işareti, kimlik doğrulama, kampanya ve kapıda ödeme sözleşmesi doğrulanmalı. Örnek sipariş, durum ve tam iptal istekleri yalnızca yerel olarak hazırlanıp test ediliyor. Bunları gönderen bir akış açık değil. Örnek siparişte boş kupon nesnesi, boş kampanya listesi ve sentetik adres varsayımı bulunuyor. Tam iptalde paketin tüm packageItemId değerleri ve geçerli neden kodu gerekiyor. Yalnızca işletme kuryesi için manuel yola çıktı ve teslim edildi bildirimi planlanabilir. Panel okuması satış, mutfak, ödeme veya canlı kanal durumunu değiştirmez.

## Satıcı destek bildirimi taslağı

> Karaali Pidecisi için Trendyol Yemek ve GetirYemek POS entegrasyonunu ayrı bir test ortamında denemek istiyoruz. Canlı şubemizde kullanılan GoPOS bağlantısının ve sipariş yönlendirmesinin aynı kalmasını istiyoruz. Lütfen canlı mağazaya işlem uygulamayın.
>
> TrendyolGo ve Galaxy için test satıcısı ve restoran tanımlama sürecini, her iki kanalın aynı test mağazasında denenip denenemediğini, sabit çıkış IP adresini yetkilendirme adımlarını ve entegratör kaydı koşullarını paylaşabilir misiniz? Test hesabı bilgilerini yetkili panelden güvenli şekilde almak istiyoruz.
>
> İlk aşamada yalnız test paketini okumayı planlıyoruz. Sonraki aşama için kabul, ret, iptal, teslim, kısmi iade ve hakediş doğrulamasında kullanılabilen test senaryolarını, desteklenmeyen işlemleri ve onay ölçütlerinizi paylaşmanızı rica ederiz.

Bu taslak gönderilmedi. Başvuruda işletme kimliğini yalnız sağlayıcının resmî satıcı kanalında doğrulayın. Test sunucusunun sabit çıkış IP adresini altyapı sorumlusu teyit ettikten sonra yetkilendirin.
