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

## Kasada

Üye adisyona telefonuyla ya da kartıyla eklenince indirim kendiliğinden uygulanır; `applyMode` elle ya da kuponsa kasiyer seçer. Dondurulmuş ve arşivdeki üye indirimi almaz. Otomatik kampanya başkasının adisyonunda hiç görünmez; elle ya da kuponla seçilirse "Bu müşteriye tanımlı değil." yazar. İnternet yokken uygulanmaz, çünkü hak doğrulanamaz. Müşteri uygulamasında ve menüde duyurulmaz.

Müşteri uygulamasından verilen siparişte üye indirimini kendiliğinden alır: gel-al sepetinin hesabında, ödenen tutarda ve adisyonda aynı tutar görünür. Masa siparişi üyeye bağlanınca (`POST /mobile-app/orders`) adisyon yeniden hesaplanır ve sürümü artar; kasa bunu her zamanki adisyon olayıyla öğrenir.

## Eski sürüme dönüş

Eski sürüm `member_ids` alanını okumaz ve kişiye özel kampanyayı herkese uygular. Eski sürüme dönmeden önce üye listesi dolu kampanyalar panelden kapatılır.
