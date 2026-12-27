# Kişiye özel kampanya: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Bir indirim yalnız seçilen sadakat üyelerine tanımlanır; "ayda bir kez" gibi sınırla birlikte kullanılır ve kalan hak görünür.

## Tanımlama

`POST /pos/ops/promotions` ve `PUT /pos/ops/promotions/:id` gövdesine `memberIds` eklendi (en çok 200 üye).

- Boş dizi: üye koşulu yok. Güncellemede alan hiç gönderilmezse kayıtlı üyeler kalır.
- Sınır var olan alanlarla verilir: `customerLimit` (kaç kez) ve `customerLimitDays` (son kaç günde; boşsa ömür boyu).
- Başka işletmenin üyesi 400 alır.
- Liste ve ayrıntıda `memberIds` ile `members` (`id`, `name`) döner. Silinen üyenin adı anonimdir; kampanyası başkasına açılmaz.
- Deneme ucunda (`simulate`) `memberId` ile o üye olarak denenir.

## Kalan hak

- Panel: `GET /pos/ops/promotions/members/:üyeId` → `{ "member": { "id", "name" }, "promotions": [...] }`. Satış ekranı yönetme yetkisi ister.
- Kasa: `GET /pos/terminal/promotions?ticketId=…` yanıtında `customerRights`. Adisyonda müşteri yoksa boş dizidir.

Satır: `id`, `name`, `personal` (yalnız seçilen üyelere mi), `applyMode`, `endsAt`, `limit`, `limitDays`, `used`, `left`. `limit` boşsa sınırsızdır. `left` müşterinin kalanı ile kampanyanın toplam kalanından küçük olandır. Açık adisyonun kendisi sayılmaz. Panelde müşteri türüne bağlı kampanyalar listelenmez, kasada listelenir.

## Kasada

Üye adisyona telefonuyla ya da kartıyla eklenince indirim kendiliğinden uygulanır; `applyMode` elle ya da kuponsa kasiyer seçer. Başka müşteride uygulanmama nedeni "Bu müşteriye tanımlı değil." yazar. İnternet yokken uygulanmaz, çünkü hak doğrulanamaz. Müşteri uygulamasında ve menüde duyurulmaz.
