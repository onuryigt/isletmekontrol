# Kesintide indirim, ikram, iptal ve zayi

`kesinti-islemleri.md` 4. adımının sunucu kısmı (simpra-satis-99, simpra-satis-100). Kapalı gelir.

## Ayar ve bayrak

- `PUT /pos/settings` → `offline.allowOps` (boolean, varsayılan `false`). `GET` yanıtında `offline.allowOps` yoksa sunucu eskidir; alan gösterilmez ve gönderilmez.
- `GET /pos/terminal/ops`:
  - `offlineOps.allowed`: çevrimdışı satış ve bu ayar birlikte açık. Alan yoksa ya da `false` ise işlem kuyruğa yazılmaz.
  - `usage: { day, treatAmount, voidCount, voidAmount }`: giriş yapan kişinin şube saatiyle bugünkü kullanımı (kuruş), günlük sınırla aynı sayım. İptal, zayi ve adisyon iptali birlikte sayılır. Kasa buna kendi kuyruğundakileri ekleyip `limit` ile karşılaştırır; `day` değiştiyse sıfırdan başlar.

## İşlem

`DISCOUNT`, `TREAT`, `VOID_LINE`, `WASTE_LINE` bugünkü alanlarıyla, `/pos/replay` ya da `/pos/tickets/:id/commands`:

`{ clientOpId, version, type: "TREAT", lineId, quantity, reason, offline: true, clientAt, offlineAmount: 5000 }`

- `offlineAmount`: ekranda görünen tutar, kuruş. İndirimde bu komutun düştüğü tutar (`addDiscount` ile yalnız eklenen), ötekilerde ürünün indirimsiz tutarı. `lineIds` ile kalemlerin toplamı.
- Sunucu kendi hesabıyla karşılaştırır; farklıysa hiçbir şey yazmaz.
- Yetki, rol sınırı, onay kuralı ve role kapalı indirim aynen geçerlidir. `offline: true` onay yerine geçmez.
- Günlük sınır, işlemin yapıldığı günden sayılır: 23.30'da yapılıp sabah gelen iptal dünün hakkındandır. Cihaz saati 12 saatten eskiyse ya da adisyonun açılışından önceyse güvenilmez, bugünün hakkından düşer.
- Kampanyalar işlemin kesintideki saatine göre hesaplanır; dönüşte saati geçmiş kampanya tutarı değiştirmez.

| Durum | Yanıt |
|---|---|
| Tutar farklı | 409 `POS_OFFLINE_AMOUNT_CHANGED`, `expectedAmount`, `amount` |
| Onay gerekiyor | 403 `POS_APPROVAL_REQUIRED` ya da `POS_NO_APPROVER`, bugünkü ayrıntılarla |
| Ayar kapatılmış | 403 `POS_OFFLINE_OPS_DISABLED` |
| `offlineAmount` başka komutta ya da `offline` olmadan | 400 `POS_COMMAND_INVALID` |

`/pos/replay` içinde bu hatalardan sonra aynı adisyonun sonraki işlemleri `skipped` olur; nakit kuyrukta kalır.

## Dönüşte karar

- **Şimdi onayla:** aynı `clientOpId`, güncel `version`, `approval: { membershipId, pin }` ile `/pos/tickets/:id/commands`. PIN kuyruğa yazılmaz. Sonra kuyruk kaldığı yerden gönderilir.
- **Güncel tutarla uygula:** aynı istek, `offlineAmount` yerine yanıttaki `amount`.
- **Vazgeç:** kayıt düşer; nakit bugünkü "Alınan nakdi bu adisyona işle" akışındadır.

## Kasa ekranı

Ana kasasız şubede, ana kasanın kendisinde ve yanıt veren ana kasaya bağlı ikinci kasada açıktır (`offline/moneyAccess.ts` `moneyRoute`). İkinci kasa ana kasaya ulaşamıyorsa kapalıdır. Tutarı `offline/moneyOps.ts`, dönüş kararını `offline/rebase.ts` verir. Kuyruğa yazılmayan durumlar, nedeni kasada yazılır:

- onay isteyen ya da günlük sınırı aşan işlem,
- ödeme alınmış ya da çakışması olan adisyon,
- kampanyalı ya da tutarı kesin olmayan adisyon, indirimli kalemin bir kısmı, üst üste indirim,
- henüz gönderilmemiş kısmi ikramdan doğan parça,
- toplu işlem (`lineIds`), ana kasa bağlantısı hata veren kasa (`shellCode`),
- ikinci kasada son işlemleri ana kasaya henüz gitmemiş ya da tutarı ana kasadakinden farklı adisyon.

Gerçek sunucu ve Chromium ile denendi: bağlantı kesikken ikram, bir adet iptal, %10 indirim ve nakit; bağlantı gelince dördü sırayla işlendi. Gerçek cihazda denenmedi.

## Ana kasa

`/pos/hub/replay` bu dört işlemi `offline: true` ve `offlineAmount` varsa, gövdede `approval` yoksa kabul eder; değilse 422 `HUB_ONLINE_ONLY`. `offlineAmount` imzaya girer. Ana kasada verilen PIN gövdenin dışında gider: `ops[].approval: { membershipId, pin }`. Onaylayan, işlemi yapandan farklı olmalıdır. `/pos/replay` bu alanı 400 `HUB_APPROVAL_NOT_ALLOWED` ile reddeder. 

Yerel ağda:

- Ana kasa durum yayınında `hub.moneyOps: true` bildirir. İkinci kasa bu işlemleri yalnız bunu görürse gönderir; eski ana kasada düğmeler kapalıdır.
- Ana kasa işlemi kendi bildiği hesapla yeniden hesaplar. Tutar farklıysa, ödeme alınmış ya da alınıyorsa, hesapta zaten indirim varsa `MONEY_REFUSED` ile reddeder; kayıt ikinci kasanın kuyruğundan düşer ve kasiyere nedeni yazılır. Ana kasanın kendi işlemi de aynı sıradan geçer (`HubLink.localMoney`).
- Tanımlı indirimin kuralı `entry.discountRule` ile gider: yalnız ana kasanın görüntüsü içindir, imzaya ve buluta girmez.
- Kuyrukta bu işlemlerden biri varsa yayındaki `lineOps` (`opId` → tür) satırlara işlenmiş bütün kuyruk işlemlerini sayar. Gönderen kasa satırları yayından alır, bunları kendi ekranında ikinci kez uygulamaz. Kısmi ikramdan doğan parçaya, buluta varana kadar hiçbir kasadan işlem yapılamaz.

Bu pakette yok: çevrimdışı yönetici onayı, iptal fişinin kasadan basılması. Kodda denendi: `test/pos-kesintide-indirim-iptal.e2e-spec.ts`. Gerçek sunucu ve iki Chromium penceresiyle denendi (yerel ağı deneme köprüsü taşıdı): ikinci kasadan ikram ve %10 indirim, ana kasadan iptal; bağlanınca sunucu ve iki ekran 90,00 TL'de buluştu, işlemler bir kez işlendi. Gerçek iki cihazda denenmedi.

Masa planı: kesintide ana kasada açılan masa ikinci kasada planından açılır, süresi gerçek açılış saatinden sayılır; cihazda açılan masa hesaplanan tutarıyla görünür (kesin değilse 0).

İnternet varken açılmış adisyon: ana kasanın kuyruğunda ikinci kasaya ait olmayan bir işlem varsa ikinci kasa kalemleri ve tutarı yayından alır (`offline/hub/adapt.ts` `seenAtHub`); müşteri, garson ve değişmeyen kalemin ayrıntısı eldeki kopyadan kalır. Yayın daha eski sunucu sürümünden geliyorsa ya da ana kasa `lineOps` bildirmiyorsa eldeki kopya geçer; tutar farkında ödeme ve indirim yine durur. Masa planındaki tutar da aynı kaynaktan gelir.
