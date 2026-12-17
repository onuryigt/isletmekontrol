# Bireysel geliştirici için restoran POS entegrasyonları

**Başlangıç durumu** · Türkiye’de birden fazla işletmenin kullanabileceği bir POS ürünü geliştiriyoruz. Henüz şirket yok. Bir müşterinin satıcı kimliği, gerçek siparişleri veya canlı anahtarları kullanılmayacak. Üç destek talebiyle test erişimi hakkında bilgi istendi. Resmî ortaklık başvurusu yapılmadı.

## Karar tablosu

| Platform | Doğrulanan test yolu | Bireysel erişim ve canlı kullanım |
|---|---|---|
| Trendyol Yemek | Ortak test hesabı veya ayrı test mağazası ve ağ çıkış IP yetkisi. Çağrı merkezi satıcı kimliği istiyor. | Satıcı kimliği olmayan geliştiricinin başvuru kanalı ve kabul koşulları açık değil. |
| GetirYemek | Yeni bağımsız API başvuruları kapalı. Uber Eats Trendyol Go üzerinden ilerleniyor. Paket kaynağı Galaxy. | Aynı test hesabına Galaxy erişimi verilip verilmediği ve ayrı onay gerekip gerekmediği sorulmalı. |
| Yemeksepeti | Geliştirici portalındaki mağaza test ortamı restoranlar için geçerli sayılmıyor. Restoran bağlantısı ayrı. | Türkiye için restoran POS test hesabı, teknik yetkiler ve başvuru kanalı yazılı doğrulama bekliyor. |
| Migros Yemek | Herkese açık resmî restoran POS deneme ortamı ve doğrudan başvuru formu doğrulanamadı. | Teknik iş ortaklığı ekibinden test ve canlı kullanım şartları istenmeli. |

Dört kanalın hiçbirinde incelediğimiz kaynaklar şirketi olmayan bağımsız geliştiriciye test erişimini açıkça garanti etmiyor. Test erişimi ile müşterilere ticari hizmet sunma izni ayrı sorulmalı. Şahıs işletmesinin yeterliliği, sözleşme ve gizlilik şartları, sertifikasyon ve ücretler belirsiz. Yayımlanmış ücret bulamamamız ücretsiz olduğu anlamına gelmez.

## Başvuru ve yönlendirme

**1. Trendyol Yemek ve GetirYemek** · [Test ortamı](https://developers.tgoapps.com/docs/canli-test-ortam-bilgileri/index.html) ve [satıcı destek süreci](https://developers.tgoapps.com/docs/nasil-destek-bildirim-olusturabilirim/destek-bildirimi-olusturma/index.html) 0850 210 75 55 numarasını gösteriyor. Otomatik sistem satıcı ID’si ister. Bu numara bağımsız geliştirici hattı olarak teyit edilmedi. Başka işletmenin kimliğini girmeyin. [Yetkilendirme](https://developers.tgoapps.com/docs/authorization/index.html) belgesinde SelfIntegration satıcının kendi yazılımı için kullanılıyor. [Getir duyurusu](https://developers.getir.com/) ve [paket belgesi](https://developers.tgoapps.com/docs/trendyol-go-yemek-entegrasyonu/siparis-entegrasyonu/ymk-siparis-paketlerini.cekme/index.html) geçişi ve Galaxy ayrımını açıklıyor.

> Türkiye’de restoranlar için bağımsız POS yazılımı geliştiriyorum. Henüz şirketim ve satıcı ID’m yok. Yazılım entegratörleri için başvuru formunu veya teknik ekip iletişim adresini paylaşabilir misiniz? Test hesabında hem TrendyolGo hem Galaxy siparişi oluşturabilir miyim? Ağ çıkış IP yetkilendirmesinde VPS adresleri için hangi koşullar geçerli?

IP uygunluğu onaylanınca [test hazırlığına](tgo-test.md) geçin. Ağ çıkışını test API’sinin çalıştığı ortamdan doğrulayın. Sağlayıcının belgesinde statik IP kısıtı yer alıyor.

**2. Yemeksepeti** · [İşletme desteği](https://partner.yemeksepeti.com/tr) üzerinden isletmedestek@yemeksepeti.com veya 444 5 445 ile yönlendirme istenebilir. [Mağaza API belgesi](https://developer.yemeksepeti.com/en/documentation/introduction) restoranları [ayrı portala](https://integration.yemeksepeti.com/en/) yönlendiriyor. Bu portal araştırma sırasında açılmadı. [Delivery Hero genel POS sürecinde](https://developers.deliveryhero.com/documentation/pos.html#integration-process) açık PGP anahtarı, HTTPS adresi ve yerel temsilcinin test işletmesi var. Desteklenen platformlar listesinde Türkiye görünmediği için bunlar Türkiye şartı sayılmadı.

> Konu — Restoran POS entegratörü için teknik yönlendirme
>
> Merhaba, şirket kurmadan bireysel olarak restoran POS yazılımı geliştiriyorum. Bir restoran adına başvurmuyorum. Türkiye restoran POS entegrasyon ekibine yönlendirebilir misiniz? Satıcı hesabı olmadan test restoranı açılabilir mi? Siparişi doğrudan kasadan kabul ve reddetme, iptal bildirimi ve menü eşleme hangi izinlerle test edilebilir?

**3. Migros Yemek** · [Migros’un yayımladığı uygulama destek numarası](https://play.google.com/store/apps/details?id=com.inomera.sm&hl=tr) 0850 200 40 00. Yalnızca yönlendirme amacıyla kullanın. Migros Yemek web sayfasının içeriğine araştırma sırasında erişilemedi.

> Restoranlar için bireysel olarak POS yazılımı geliştiriyorum. Migros Yemek restoran sipariş entegrasyonlarından sorumlu teknik ekibin başvuru adresini paylaşabilir misiniz? Şirket veya müşteri hesabı olmadan deneme restoranına, örnek siparişlere ve teknik belgelere erişmek istiyorum.

## Teknik ekiplerden yazılı istenecek ortak bilgiler

1. Test ve ticari açılışın hangisinde vergi kaydı veya şirket gerekiyor? Şahıs işletmesi yeterli mi? Referans restoran şartı var mı?
2. Gizlilik, veri işleme, iş ortaklığı ve destek sözleşmelerinden hangileri gerekli? Her restoranın yetkilendirmesi nasıl alınır ve iptal edilir?
3. Kurulum, test, sertifika, yıllık kullanım, sipariş veya şube başına ücret var mı? Asgari hacim veya taahhüt var mı?
4. Hangi kabul senaryoları ve teknik onaylar gerekli? Test siparişi, iptal, iade, kurye, bildirim tekrarı ve kesinti senaryoları destekleniyor mu?
5. Şirket kurulduğunda test hesabı, uygulama kimliği ve onaylar devredilebilir mi?

## Geliştirme sırası

Örnek verilerle dört kanaldaki yerel provalar devam edebilir. İlk dış doğrulama, yetkili test hesabında tek siparişi okumak ve doğru kanala ait olduğunu karşılaştırmak. Gerçek test hesabı olmadan kabul, ret, iptal, teslim ve iade onaylanmaz. Canlı müşteri kurulumu ve veri aktarımı beklemede.
