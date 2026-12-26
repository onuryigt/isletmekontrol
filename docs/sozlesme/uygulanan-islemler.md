# Adisyona işlenmiş işlemler (`appliedOps`): ekran sözleşmesi

Sunucu hazır, ekran yapılmadı.

Kasa, kuyruğundaki işlemi sunucudaki adisyonun üstüne ekleyerek gösterir. Yanıtı kaybolan ya da ana kasanın taşıdığı işlem bir süre iki yerde birden durur. Bu alan ikisini kimliğinden ayırır; tutardan tahmin gerekmez.

## Alan

Kasaya dönen her tam adisyonda (`GET /pos/tickets`, `GET /pos/tickets/:id`, komut yanıtı, `POST /pos/replay` ve `POST /pos/hub/replay` sonucu, `GET /pos/ops/:clientOpId`):

```json
"appliedOps": ["<clientOpId>", "<clientOpId>"]
```

- Bu yanıttaki `version` hâline girmiş kasa işlemlerinin `clientOpId` değerleri, işlendiği sırayla ve birer kez. Açılış, kalem ve ödeme dahil bütün komut türleri.
- Doğrudan, cihazın kendi kuyruğundan ya da ana kasa üzerinden gelmesi fark etmez.
- "Alınmadı" diye kapatılan ödemenin kimliği listede yoktur (aşağıda).
- Kimliği olmayan işlemler (panel, QR, dış sipariş) listede yoktur.
- Adisyon birleştirilince ya da kalem taşınınca kimlik, işlemin gönderildiği adisyonda kalır.

## Ekran kuralı

1. Kuyruktaki kaydın `opId` değeri `appliedOps` içindeyse o kayıt görünüme **bir daha eklenmez**: ne kalemi ne ödemesi. Etkisi zaten `lines`, `payments` ve toplamlardadır.
2. Karşılaştırma, tabanda kullanılan adisyon yanıtının kendi listesiyle yapılır. Başka andaki listeyle yapılmaz.
3. Listede olmaması "uygulanmadı" kanıtı **değildir**: yanıt eski olabilir. Ödemeyi yeniden almadan önce yine `GET /pos/ops/:clientOpId` sorulur.
4. Alan hiç yoksa sunucu eskidir; bugünkü davranış sürer. `appliedOps: []` ile karıştırılmaz.
5. Ana kasa, yayınladığı adisyona tabanının listesini de koyar. İkinci kasa kendi `relayed` kayıtlarını bununla düşer.

## Kasa farkına yazılan nakit

Ana kasadan geçen nakdin **tamamı** kasa farkına yazıldıysa (`held.applied = 0`) ödeme adisyona girmemiştir ve `appliedOps` içinde yoktur. İşlem yine de sonuçlanmıştır: ana kasa sonucu ikinci kasaya bildirir, ikinci kasa kaydı ödenen tutara eklemeyi bırakır ve "iade/kontrol gerekli" uyarısını gösterir. Bildirim ulaşmadıysa `GET /pos/ops/:clientOpId` aynı bilgiyi verir: `applied: false`, `cashDiff` dolu. Bir kısmı işlendiyse kimlik listededir, kalan tutar `cashDiff` içindedir.

## Yanıtı kaybolan ödemeyi kesinleştirme

`GET /pos/ops/:clientOpId` yanıtını şubede oturum açmış her personel okur; başlatan kişi olması gerekmez.

`applied: false` tek başına **kesin değildir**: istek hâlâ yolda olabilir. Kesin sonuç için:

```
POST /pos/ops/:clientOpId/abandon
{ "ticketId": "…", "startedByMembershipId": "…", "amount": 2000, "approval": { "membershipId": "…", "pin": "…" } }
```

Sunucu, ödemeyle aynı kilitte şunlardan birini yapar ve `GET /pos/ops/:clientOpId` ile aynı biçimde yanıt verir:

| Yanıt | Anlamı | Ekran |
| --- | --- | --- |
| `applied: true`, `payment` dolu | Ödeme işlenmişti, kapatılmadı | Niyet kaydını sil, "Ödeme alınmış" de |
| `applied: false`, `abandoned: { at, byName }` | Kimlik kapatıldı, geç gelen aynı ödeme işlenmez | Niyet kaydını sil, tahsilatı aç |
| `applied: false`, `cashDiff` dolu | Nakit kasa farkına yazılmıştı, kapatılmadı | Kasa farkı uyarısını göster, yeniden tahsil etme |

- İşlem tekrarlanabilir, ikinci istek aynı sonucu döner. Adisyonun `version` değeri değişmez.
- `startedByMembershipId` niyet kaydındaki kişidir. Oturumdaki kişi değilse ve onay yetkisi yoksa 403 `POS_ABANDON_APPROVAL_REQUIRED`: yetkilinin PIN'i `approval` ile gönderilir. Kapatan, başlatan ve onaylayan işlem kaydında ve adisyon geçmişinde görünür.
- Kapatılmış kimlikle ödeme gelirse 409 `POS_PAYMENT_ABANDONED`. Kuyruktaki kayıt silinmez; kasiyere sunucunun iletisi gösterilir. Ana kasadan aktarılan nakit bu durumda kasa farkına yazılır.
- Yalnız para **alınmadıysa** çağrılır. Para alındıysa aynı `clientOpId` ile ödeme yeniden gönderilir.
- Çevrimdışıyken çağrılamaz: karar cihazda "sunucuda kapatılacak" diye saklanır ve bağlantı gelince, o ödemenin kuyruktaki kopyasından **önce** gönderilir. O zamana kadar cihazdaki karar geçicidir. Sunucu `applied: true` derse ödeme geçerlidir ve ekran bunu bildirir.
- Eski sunucuda uç 404 döner: hesap tahsile açılmaz, yalnız `GET` ile işlenip işlenmediği izlenir.
- Ödeme cihazında bekleyen kart bu yolla kapatılmaz; sunucuda kaydı olduğu için `applied: true` döner ve bugünkü "cihaza sor" adımları sürer.
