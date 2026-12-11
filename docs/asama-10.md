# 10. aşama: gün içi hedef takibi ve telefon bildirimleri

Şube gün içinde ciro hedefinin gerisinde kalırsa ya da açık saatte uzun süre
hiç satış gelmezse yetkililere bildirim gider. Bildirimler uygulamada ve
(açıldığında) telefonda gösterilir; herkes hangi bildirimleri nerede alacağını
kendisi seçer. E-posta ya da SMS eklenmedi.

## Şube ayarları

`PUT /sales-targets/:branchId` 9. aşamadaki alanlara ek olarak şunları alır
(hepsi isteğe bağlı, eski kayıtlar varsayılanla çalışır):

| Alan | Varsayılan | Kural |
| --- | --- | --- |
| `openHour` | 9 | 0–23, şubenin açılış saati |
| `closeHour` | 23 | 1–24, açılıştan farklı; açılıştan küçükse gece yarısını geçer (11. aşama) |
| `intradayEnabled` | false | hedefin gerisinde uyarısı açık mı |
| `intradayThresholdPct` | 80 | 1–100 |
| `intradayFromHour` | 13 | açılış ile kapanış arasında |
| `noSalesMinutes` | 0 | 0 kapalı, yoksa 30–720 dakika |

`GET /sales-targets` her şube için ayrıca `live` (kasa bağlantısının şube
anahtarı son 7 günde veri gönderdi mi) ve `alerts` (son 8 günün en fazla 10
uyarısı) döndürür.

Ekran: **Panel → Satışlar → Ciro hedefleri → Düzenle**. "Gün içi uyarılar"
bölümünde açılış-kapanış, eşik, kontrol başlangıcı ve "satış gelmezse uyar"
süresi. Kasa bağlantısı olmayan şubede bilgi notu çıkar. Tabloda gün içi
uyarının açık olup olmadığı ve son uyarılar görünür.

## Uyarılar nasıl çalışır

Hedef kontrol döngüsü (`SALES_TARGET_CHECK_INTERVAL_MINUTES`) her turda
şunlara bakar. Yalnızca deneme ya da aktif hesaplar, kasa bağlantısı canlı
şubeler, hedefin sıfırdan büyük olduğu (ya da hiç gün girilmemiş) günler ve
şubenin kendi saatine göre açık saatler.

- **Hedefin gerisinde** (`SALES_BEHIND_TARGET`): kontrol başlangıcından sonra,
  o güne kadarki net ciro "bu saate kadar beklenen" cironun eşik yüzdesinin
  altındaysa. Beklenen ciro, şubenin son 4 haftada aynı gün saat saat yaptığı
  satışın payına göre hesaplanır (en az 2 gün geçmiş gerekir). Yeterli geçmiş
  yoksa hedef açık saatlere eşit bölünür. O gün hiç fiş yoksa bu uyarı gitmez
  (bağlantı kopmuş olabilir); bunu "satış yok" uyarısı yakalar. Günde en fazla
  bir kez.
- **Satış yok** (`SALES_NO_ACTIVITY`): açılıştan ya da son satıştan bu yana
  ayarlanan süre geçtiyse. Her sessizlik için bir kez: yeni satış gelip
  ardından yeniden sessizlik olursa yeni uyarı gider.
- Tekrarı `branch_sales_alerts` tablosu engeller (şube, gün, tür, sessizlik
  başlangıcı için tekil). Tablo RLS ile hesaba bağlı.
- Alıcılar: şubeyi `SALES_VIEW` kapsamında gören herkes. Bildirime dokununca
  o günün genel bakışı ilgili şubeyle açılır.

## Bildirim tercihleri

`GET /notifications/preferences` ve `PUT /notifications/preferences`
(`{ categories: [{ code, inApp, push }] }`).

- Türler: Satış ve ciro (`SALES_VIEW` olana görünür), Vardiyalar, Görevler,
  İzinler, Hesap. Hesap bildirimleri kapatılamaz.
- Uygulama içi kapalı tür, o kişiye hiç yazılmaz. Telefon kapalıysa yalnız
  push gönderilmez, uygulamada görünür.
- Dönüş ayrıca kayıtlı telefon sayısını ve sunucuda push'un açık olup
  olmadığını verir.
- Kişisel veri dışa aktarmasına tercihler, hesap dışa aktarmasına uyarılar
  eklendi; kişi kendini silince tercihleri de silinir.

Ekranlar: web'de zildeki **Bildirim ayarları** düğmesi; mobil uygulamada
**Bildirimler → Bildirim ayarları** (her anahtar hemen kaydedilir).

## Telefon bildirimini açmak için

Kod hazır; gerçek gönderim için dışarıdan şunlar gerekir (hiçbiri açılmadı):

1. Expo hesabı ve EAS projesi; `apps/mobile/app.json` içine
   `extra.eas.projectId` (bkz. 6. aşama).
2. iOS için Apple Developer hesabı ve push anahtarı, Android için Firebase
   (FCM) projesi; ikisi de EAS'a yüklenir.
3. Sunucu `.env`: `NOTIFICATION_CHANNELS=push`, `PUSH_DRIVER=expo`,
   isteğe bağlı `EXPO_ACCESS_TOKEN`, `SALES_TARGET_CHECK_INTERVAL_MINUTES=15`.

Testler gerçek Expo yerine bellekteki sahte göndericiyle (`PUSH_DRIVER=memory`)
çalışır.

## Sınırlar

- Gün içi uyarılar satışı kasa bağlantısıyla anlık gelen şubelerde çalışır;
  CSV ile gün sonunda yüklenen şubede gün içi veri olmadığı için kapalıdır.
- Gece yarısını geçen çalışma saatleri (ör. 18:00–02:00) desteklenmiyor.
- Sessiz saatler (ör. gece push gelmesin) yok.
- Saatlik geçmiş, satış zamanı (`soldAt`) doğru gelen kasalarda anlamlıdır.
