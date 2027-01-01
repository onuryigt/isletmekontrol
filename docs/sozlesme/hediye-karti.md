# Hediye ve ön ödemeli kart (sunucu sözleşmesi)

Ekranlar için uçların ve kuralların özeti. Tutarlar kuruştur.

Panel ekranı hazır: Muhasebe, Hediye kartları (`/panel/finans/hediye-kartlari`). Satış ekranında kart okutma, yükleme ve kartla ödeme henüz yok.

## Para nasıl yürür

- Her kart grubunun bir carisi vardır; kartın parası orada durur. Carinin bakiyesi her zaman grubun kart bakiyelerinin toplamıdır.
- Karta para yüklemek satış değildir. Para kasaya cari tahsilatı olarak girer, gün sonunda "cari tahsilat" içinde görünür.
- Ciro kart harcanınca yazılır: ödeme türü cari (ACCOUNT), yöntemin adı "Hediye kartı".
- Bedelsiz verilen bakiye cariye düzeltme olarak yazılır.
- Grubun yükleme bonusu varsa (`loadBonusBp`, 1000 = %10) yüklenen paranın o oranı aynı işlemde bedelsiz bakiye (`GRANT`, not "Yükleme bonusu") olarak eklenir, kuruşun altı atılır. Kasaya ve "yüklenen" toplamına girmez. Yükleme geri alınınca o gün verilen bonus da düşer; ikisinden biri harcandıysa geri alınamaz. Oran sonradan değişirse eski yüklemeler değişmez. Günlük kartta kullanılmaz (400 `GIFT_GROUP_DAILY_BONUS`).
- Grubun carisi satış ekranında cari olarak açılamaz ve arşivlenemez (409 `GIFT_CARD_PARTY`).
- Kart yalnız satan işletmenin şubelerinde geçer; başka firmada geçen kart ödeme kuruluşu izni ister, bu iş onu yapmaz.

## Panel: `/finance/gift-cards`

Görmek: cari okuma izinleri. Değiştirmek: işletmenin tamamında `FINANCE_MANAGE`. FINANCE modülü açık olmalı.

| Uç | İş |
|---|---|
| `GET groups?businessId&archived=true` | Gruplar; kart sayısı, kartlarda duran para (`balance`), `loaded`, `granted`, `spent`, `smsEnabled`, `canManage`, `acceptsLoadBonus` (yoksa sunucu `loadBonusBp` tanımaz, gönderilmez) |
| `POST groups` | `businessId, name, branchIds?, validDays?, smsRequired?, dailyAmount?, loadBonusBp?`. İlk grupta kasanın "Hediye kartı" ödeme yöntemi kendiliğinden açılır; yanıtta `paymentMethod` |
| `PATCH groups/:id` | Aynı alanlar ve `archived`. Müşteri parası duran grup kaldırılamaz (409 `GIFT_GROUP_HAS_BALANCE`) |
| `GET cards?businessId&groupId&batchId&q&state&page` | Kart listesi (50'lik sayfa) |
| `GET results?businessId` | `groups` yanıtında `results: true` varsa. `{ days: 90, bills, card, extra, extraBills, idle: { days: 60, cards, balance }, expiring: { days: 30, cards, balance } }`. `bills`: kartla ödenip kapanan hesap; `card` karttan, `extra` aynı hesaplarda başka yöntemle ödenen (iade düşülmüş), `extraBills` üstüne ödeme yapılan hesap. `idle`: parası olup 60 gündür hareketi olmayan, `expiring`: parası varken 30 gün içinde süresi dolacak kartlar. Kapalı, kaldırılmış ve günlük kartlar girmez. Aynı kartlar listede `state=IDLE` ve `state=EXPIRING` ile süzülür |
| `POST cards/generate` | `requestId, groupId, count (1-5000), amount?, expiresOn?`. 16 haneli, tahmin edilemeyen numara |
| `POST cards/import` | `requestId, groupId, cards: [{number, holderName?, phone?, amount?}]` (en çok 5000). Ya hepsi ya hiçbiri; hatada `rows` dosyadaki satır sıralarıdır |
| `PATCH cards/:id` | `holderName, phone, expiresOn, blocked, blockedReason, number`. `number`: kayıp kartın yerine yeni numara, bakiye taşınır |
| `POST cards/grant` | `requestId, groupId, cardIds?, amount, note`. `cardIds` yoksa gruptaki kullanılabilir bütün kartlar. Eksi tutar yalnız tek kartta |
| `GET movements?businessId&groupId&cardId&branchId&kind&from&to&page` | Hareketler ve türüne göre toplamlar |
| `GET cards/export`, `GET movements/export` | Aynı süzgeçler ve `format=xlsx,csv,pdf` |

`requestId` tekrar gönderilirse iş ikinci kez yapılmaz, yanıtta `duplicate: true` gelir. Aynı kimlikle başka içerik 409 `REQUEST_ID_REUSED`.

Dosyayı ekran okur, satırları `cards` olarak gönderir.

### Günlük kart

`dailyAmount` doluysa bakiye her iş günü başında bu tutara döner (0: sıfırlanır). Böyle karta para yüklenmez, çünkü ertesi gün silinirdi (409 `GIFT_CARD_DAILY`). Dünkü ödemenin iadesi bugünkü hakka eklenmez. Kartı olan grupta günlük bakiye açılıp kapatılamaz.

## Satış ekranı: `/pos/gift-cards`

| Uç | İş |
|---|---|
| `POST lookup {number}` | Bakiye, durum, son 20 hareket. `usable, validHere, smsRequired, canLoad, canReverse, phoneEnd` |
| `POST :id/load` | `clientRequestId, amount, method, note?, sessionId?`. Nakit ve kart için ödeme alma yetkisi yeter; öteki yöntemler cari yönetme yetkisi ister. Yanıtta `bonus` (kuruş) ve `card.loadBonusBp`: ekran yükleyeceği bonusu önceden söyleyebilir |
| `GET loads/:id` | `id`: yüklemenin `clientRequestId`'si. Hiçbir şey yazmaz; süren istek varsa bitmesini bekler. `{ recorded: false }` ya da `{ recorded: true, cardId, amount, bonus, method, note, createdAt, reversed }`. Yalnız bu şubenin yüklemesi; ödeme alma yetkisi |
| `POST loads/:id/reverse` | `reason, sessionId?`. Ödeme silme yetkisi. Yüklenen para harcandıysa 409 `GIFT_CARD_BALANCE_LOW` |
| `POST :id/code` | Kart sahibine SMS kodu (5 dakika, tek kullanım) |

Ödeme, var olan komutladır: `PAY` + `provider: "GIFT_CARD"` yöntemi + `giftCardNumber` + (grup istiyorsa) `giftCardCode`. Bakiye yetmezse 422 `GIFT_CARD_BALANCE`, gövdede `balance`: ekran bu tutarı `mode: AMOUNT` ile alıp kalanı başka yöntemle tamamlayabilir. Yönetici onayıyla aşılamaz.

Ödeme silinince ya da iade edilince para karta döner; kart kapalı ya da süresi dolmuş olsa da döner.

On dakikada 10 yanlış numaradan sonra kasa 10 dakika bekler (429 `POS_COUPON_LOCKED`; kupon koduyla ortak sayaç).

Ekran gelene kadar "Hediye kartı" yöntemine basılırsa sunucu "Kart numarasını okutun ya da yazın" der (400 `GIFT_CARD_REQUIRED`).

Ödeme yöntemi formu bu yöntemi `provider: null` ile kaydetse de sağlayıcı ve tür korunur; ad, kısayol ve bayraklar değişir, yöntem arşivlenebilir.

Nakit sınırı kart başına sayılır: kart isimsizdir, iki kartın aynı kişinin olduğu bilinmez.

## İlk yükleme hediyesi

- Ayar Sadakat programı sayfasındadır: `GET/PUT /loyalty/first-load-gift` (`LOYALTY_MANAGE`), `{ businessId, giftProductId | null, minAmount }`. Hediye, müşteri uygulamasının hediye kataloğundan seçilir. Kapalı gelir; yüzde indirim programında verilmez.
- Kartın üyesi: kart numarası üye kart koduysa o üye, değilse kartın telefonundaki en eski üye. Üyesi olmayan kartta hediye yoktur.
- Üyenin kartlarındaki ilk yükleme `minAmount` ve üstündeyse aynı işlemde puansız bir hediye kodu açılır (`mobile_gift_redemptions.load_id`). İlk yükleme eşiğin altındaysa sonrakiler hediye vermez. Hediye tükendiyse ya da katalogdan kalktıysa yükleme yine geçer.
- `POST :id/load` ve `GET loads/:id` yanıtında `gift`: `{ name, code, expiresAt }` ya da `null` (kullanılmış ve iptal edilmiş kod gösterilmez).
- Yükleme geri alınınca kullanılmamış kod iptal olur, stok geri döner; üye yeniden yüklerse yine hediye alır. Kullanılmış hediye yüklemenin geri alınmasını engellemez, ama ikinci kez verilmez.
- Ayardan önce yapılmış yüklemeler de sayılır: daha önce yükleyen üye hediye almaz.

## Üyenin kartı ve bonus bakiye

- Üye kartında (Sadakat, Üyeler) üyenin telefonuna kayıtlı kartlar ve bakiyesi görünür. Ayrı bonus cüzdanı yoktur: bonus, karta nedeni yazılarak verilen bedelsiz bakiyedir; yanlışsa aynı pencereden düşülür.
- Kartı olmayan üyeye üye kart koduyla kart açılır (`cards/import`, bakiyesiz). Günlük gruplar sunulmaz.
- Üyenin telefonu değişince üye koduyla açılmış kartın telefonu da değişir, bekleyen SMS kodu geçersiz olur.
- Üye silinince telefonu ya da kodu onun olan kartlardan ad ve telefon silinir. Bakiye ve kart numarası durur.
- Kasada bu kartla ödeme almak için üye kodu kart numarası gibi yazılır.

## Eski sürüme dönüş

Yükleme bonusunu bilmeyen sürüm bonus vermez; bonuslu bir yüklemeyi geri alırsa yalnız parayı düşer, bonus kartta kalır.

Eski sürüm yeni tabloları okumaz. Dönülürse "Hediye kartı" yöntemi arşivlenir; eski sürüm onu sıradan cari yöntemi sayar. O arada kart ödemesi iade edilirse para cariye döner, karta dönmez.
