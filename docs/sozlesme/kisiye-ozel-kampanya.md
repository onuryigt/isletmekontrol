# Kişiye özel kampanya: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Bir indirim yalnız seçilen sadakat üyelerine tanımlanır; "ayda bir kez" gibi sınırla birlikte kullanılır ve kalan hak görünür.

## Tanımlama

`POST /pos/ops/promotions` ve `PUT /pos/ops/promotions/:id` gövdesine `memberIds` eklendi (en çok 200 üye).

- Boş dizi: üye koşulu yok. Güncellemede alan hiç gönderilmezse ya da `null` gönderilirse kayıtlı üyeler kalır. `customerTypeIds` de aynıdır.
- **Kopyalama:** panelde "Kopyala" yeni kampanyaya `memberIds` ve `customerTypeIds` alanlarını da taşımalıdır. Taşımazsa kopya herkese açık olur. Bugünkü ekran taşımıyor.
- Kampanyanın adına kişi adı yazılmaması için ekranda uyarı gösterilir: ad o üyenin fişinde ve internet yokken kasada görünür.
- Sınır var olan alanlarla verilir: `customerLimit` (kaç kez) ve `customerLimitDays` (son kaç günde; boşsa ömür boyu).
- Başka işletmenin üyesi 400 alır.
- Liste ve ayrıntıda `memberIds` ile `members` (`id`, `name`) döner. Silinen üyenin adı anonimdir; kampanyası başkasına açılmaz.
- Deneme ucunda (`simulate`) `memberId` ile o üye olarak denenir.

## Kalan hak

- Panel: `GET /pos/ops/promotions/members/:üyeId` → `{ "member": { "id", "name" }, "promotions": [...] }`. Satış ekranı yönetme yetkisi ister.
- Kasa: `GET /pos/terminal/promotions?ticketId=…` yanıtında `customerRights`. Adisyonda müşteri yoksa boş dizidir.

Satır: `id`, `name`, `personal` (yalnız seçilen üyelere mi), `applyMode`, `endsAt`, `limit`, `limitDays`, `used`, `left`. `limit` boşsa sınırsızdır. `left` müşterinin kalanı ile kampanyanın toplam kalanından küçük olandır. Ödemesi başlamamış adisyonun kendisi sayılmaz; ödeme alınca sayılır. Panelde müşteri türüne bağlı kampanyalar listelenmez, kasada listelenir.

## Kampanyanın sonucu

`GET /pos/ops/promotions/:id/summary` yanıtında `memberEffect`: seçilen üyelerin kampanyadan önceki ve sonraki gelişi ile harcaması. Alan yoksa sunucu eskidir; `null` ise kampanya herkese açıktır, hiç açılmamıştır ya da bir hafta aralıksız açık kalmadan kapanmıştır.

- İlk hafta dolana kadar `{ "readyOn": "2027-01-08" }`: karşılaştırmanın çıkacağı gün.
- Dönem, kampanyanın en az bir hafta aralıksız açık kaldığı ilk sürenin başından sayılan tam haftalardır (en çok 12 hafta); pasif ve arşivde geçen gün girmez, açma ve kapama işlem kaydından okunur. Önceki dönem, kampanyanın ilk açıldığı günden hemen önceki aynı sayıda gündür ve üyelerin yarısının üye olmadığı günlere uzatılmaz. Bugün girmez.
- `discount` yalnız kıyaslanan üyelere verilen indirimdir; iade edilen adisyonda iade payı düşer.
- `members` kıyaslanan üye, `fresh` önceki dönem başladıktan sonra üye olduğu için kıyaslanmayan. Liste bugünkü hâliyle okunur.
- `visits` iş günü sayısıdır: aynı gün açılan ikinci hesap ayrı geliş değildir, elle puan verilen ziyaret geliştir. `spend` iade düşülmüş ve indirimden sonraki tutar (kuruş); satışlar birden çok para birimindeyse `null`.
- `others` kampanyada olmayan üyelerin aynı dönemlerdeki gelişidir; önceki dönemde 20 gelişten azsa `null`. Herkesin gelişi arttıysa neden kampanya olmayabilir; ekranda bu uyarıyı yazın.

```json
{ "memberEffect": { "from": "2026-12-01", "to": "2026-12-14", "prevFrom": "2026-11-17", "prevTo": "2026-11-30", "days": 14, "members": 12, "fresh": 2,
  "came": 9, "cameBefore": 5, "visits": 26, "visitsBefore": 14, "spend": 790000, "spendBefore": 420000, "discount": 65000, "others": { "members": 80, "visits": 104, "visitsBefore": 100 } } }
```

## Kasada

Üye adisyona telefonuyla ya da kartıyla eklenince indirim kendiliğinden uygulanır; `applyMode` elle ya da kuponsa kasiyer seçer. Dondurulmuş ve arşivdeki üye indirimi almaz. Otomatik kampanya başkasının adisyonunda hiç görünmez; elle ya da kuponla seçilirse "Bu müşteriye tanımlı değil." yazar. İnternet yokken uygulanmaz, çünkü hak doğrulanamaz. Müşteri uygulamasında ve menüde duyurulmaz.

Müşteri uygulamasından verilen siparişte üye indirimini kendiliğinden alır: gel-al sepetinin hesabında, ödenen tutarda ve adisyonda aynı tutar görünür. Masa siparişi üyeye bağlanınca (`POST /mobile-app/orders`) adisyon yeniden hesaplanır ve sürümü artar; kasa bunu her zamanki adisyon olayıyla öğrenir.

## Eski sürüme dönüş

Eski sürüm `member_ids` alanını okumaz ve kişiye özel kampanyayı herkese uygular. Eski sürüme dönmeden önce üye listesi dolu kampanyalar panelden kapatılır.
