# QR menü, kiosk ve uygulama menüsünün içeriği: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Bugünkü ekran değişmeden çalışır: yeni alanların hepsi isteğe bağlıdır, göndermeyen ekran kayıtlı değeri bozmaz, değer yoksa misafir yanıtında yeni alan görünmez. Tutarlar kuruştur.

Bütün yönetim uçları `POS_MANAGE` ister: başka hesabın şubesi `404`, yetkisiz şube `403` döner. `GET /pos/delivery/:branchId` yanıtındaki bayrak yoksa ilgili bölümü göstermeyin.

## Fiyat kaynağı

Bayrak: `GET /pos/delivery/:branchId` yanıtında `priceSources` (seçenek listesi).

| Uç | Alan |
|---|---|
| `POST /pos/delivery/:branchId/menu` | `priceSource`: QR menünün kaynağı |
| `PUT /pos/delivery/:branchId/kiosk` | `priceSource`: kioskun kaynağı; `null` ise QR menününki |

Seçenekler: `QR_ORDER` QR kanal fiyatı (varsayılan), `BRANCH` şube fiyatı, `DINE_IN` masa, `TAKEAWAY` gel-al, `DELIVERY` paket kanalının fiyatı. O kanala fiyat yazılmamış ürün şube fiyatından satılır. `null` varsayılana döner, tanınmayan değer `400`.

Seçilen kaynak menüde, sepet hesabında, adisyonda, kiosk slaytındaki ürün kartında ve basılı menüde aynıdır.

## Uygulama menüsünün şube ayarı

Bayrak: `acceptsAppSettings: true`. Uçlar: `GET` ve `PUT /pos/delivery/:branchId/app`. Yalnız gönderilen alan değişir, `null` varsayılana döndürür.

```json
{ "pickup": true, "hideImages": false, "priceSource": null, "discounts": [{ "target": "category:…", "percentBp": 1000 }] }
```

- `pickup: false`: şube uygulamadan gel-al almaz. `GET /mobile-app/pickup/:branchId`, `/quote` ve `/order` uçları `403 APP_PICKUP_OFF` döner. Telefon siparişi, QR menü ve önceden verilmiş sipariş etkilenmez.
- `hideImages: true`: uygulama menüsünde ürün görseli, logo ve kapak gelmez (`imageUrl: null`, `logo` ve `cover` boş). QR menü ve kiosk değişmez.
- `priceSource`: uygulamanın fiyat kaynağı; `null` ise QR menününki.
- `discounts`: yalnız uygulamadan verilen gel-al siparişinde geçen indirim; uygulamadaki "Masadan sipariş" QR menü fiyatını kullanır. Yanıtta alan varsa sunucu destekliyor demektir. En çok 500 hedef. Liste yazılmaz: `PUT` gövdesinde `discount: { "target", "percentBp" }` yalnız o hedefi ekler ya da değiştirir, `percentBp: null` kaldırır. Böylece açık kalmış eski bir ekran, başkasının kaldırdığı indirimi geri getiremez. `target` `item:<id>` ya da `category:<id>`, `percentBp` 0–9000 (1000 = %10).
  - En yakın hedefin oranı geçer: ürün, kategorisi, üst kategorisi. Üründe `0`, kategorisinin indirimine katılmaz.
  - İndirim seçilen fiyat kaynağının üstüne, ürünün kendi fiyatına uygulanır; seçenek farkları değişmez. Fiyat değişince indirimli fiyat da değişir.
  - Uygulama menüsünde `price` indirimli tutar, `discount` düşülen tutardır. Sepet hesabı ve adisyon satırı aynı tutarı yazar; QR menü ve kiosk değişmez. Kampanya, indirimli fiyatın üstüne işler.
- `GET /mobile-app/branches` her şubede `pickup` döner: `false` ise "Gel-al siparişi" düğmesini gizleyin. Telefon siparişi kapalı ya da menüsü yayında olmayan şubede de `false` gelir.

## Uygulamada görünürlük

- Ürün: `POST /pos/delivery/:branchId/menu` gövdesinde `products[].showOnApp`. `false` ürünü yalnız uygulamada gizler, `true` QR menüde gizli ürünü uygulamada gösterir, `null` ya da yoksa QR menüdeki `hidden` geçer.
- Kategori: `POST /pos/menu/categories` ve `PATCH /pos/menu/categories/:id` gövdesinde `showOnApp` (`true`, `false`, `null`). `null` ise `showOnQr` geçer. `GET /pos/menu` yanıtındaki kategoride `showOnApp` alanı varsa sunucu destekliyor demektir. Üst kategori kapalıysa bütün alt kategoriler de kapalıdır.
- Gizlenen ürün uygulama menüsünde, "yeni dene" ve "yine ister misin" önerilerinde görünmez; hesap ve sipariş `400` döner.
- Alan bütün ürün satırlarında isteğe bağlıdır. Göndermeyen ekran kayıtlı seçimi bozmaz; ekran satırı listeden tamamen çıkarırsa satırın bütün ayarı silinir.

## Hazırlama süresi

- Ürün: `POST /pos/menu/items` ve `PATCH /pos/menu/items/:id` gövdesinde `prepMinutes` (dakika, 1-600; `null` kaldırır). `GET /pos/menu` ürün satırında `prepMinutes` alanı varsa sunucu destekliyor demektir.
- Şubeye özel süre: `POST /pos/delivery/:branchId/menu` gövdesinde `products[].prepMinutes`; `null` ise ürününki geçer.
- Misafir menüsünde (QR, kiosk, uygulama) ürün satırında `prepMinutes` döner. Süre yoksa alan hiç gelmez; ekran da bir şey yazmaz.

## Geniş ürün görseli

Bayrak: `GET /pos/delivery/:branchId` yanıtında `acceptsWideImage: true`. `POST /pos/delivery/:branchId/menu` gövdesinde ürün satırına `wideImageUrl` yazılır; görsel `POST /pos/delivery/:branchId/image` ile yüklenir.

- Misafir menüsünde (QR, kiosk, uygulama) ürün satırında `wideImageUrl` döner; yoksa alan hiç gelmez ve ekran `imageUrl` ile bugünkü gibi çizer. Kare görselin yerine geçmez, ikisi birlikte gelir.
- Önerilen oran 7:2 (örneğin 1050x300). Sunucu oranı denetlemez, kırpmayı ekran yapar.
- Göndermeyen ekran kayıtlı görseli bozmaz, `null` kaldırır. Başka hesabın görseli `400` döner. Uygulamada `hideImages` açıksa bu da gelmez.

## Kanala özel ad ve görsel

Bayrak: `contentChannels: ["QR", "APP", "KIOSK"]`. `POST /pos/delivery/:branchId/menu` gövdesinde ürün satırına yazılır:

```json
{ "itemId": "…", "hidden": false, "rank": 0, "description": "", "allergens": "",
  "channels": {
    "QR": { "name": "Serpme kahvaltı (2 kişi)", "names": { "en": "Breakfast for two" }, "imageUrl": "/pos/images/…/….jpg" },
    "APP": { "name": "Serpme kahvaltı" }
  } }
```

- Yazılan ad ve görsel yalnız o menüde görünür; yazılmayan kanal ürünün kendi adını ve görselini gösterir. Kioskta sıra: kanal görseli, ürünün kiosk görseli, ürün görseli.
- `names` yalnız `name` doluyken geçer; dilleri `GET /pos/menu` yanıtındaki `contentLanguages` listesidir. Çevirisi yazılmayan dilde kanal adı görünür.
- Görsel `POST /pos/delivery/:branchId/image` ile yüklenir (`file` alanı, yanıt `{ "url": … }`). Başka hesabın görseli `400` döner.
- `channels` bütün olarak yazılır: göndermezseniz kayıtlı içerik kalır, `null` hepsini kaldırır. Boş metin gönderilen alan silinir.
- `rank` (0-10000, bayrak `channelRank: true`) ürünün yalnız o menüdeki sırasıdır; yazılmayan ya da `null` olan kanal satırın ortak `rank` değerini izler. Panel bir menüyü sıralarken numarayı bütün ürünlere yazar. Menü çıktısı QR sırasını kullanır; kioskun `categoryIds` seçimi kategori sırasında önceliklidir.
- Adisyon, mutfak, fiş ve raporlar ürünün asıl adını kullanır. Garsona asıl adı göstermeye devam edin.

## Misafirin telefonunda bahşiş seçenekleri

İşletme ayarı: `PUT /pos/settings` (`settings` tam listedir). Yalnız işletme katmanında yazılır; profil ve terminal gönderirse `400 POS_SETTINGS_INVALID`. `GET` yanıtındaki `keys` içinde `mobileTipKind` varsa sunucu destekliyor demektir.

| Alan | Değer |
|---|---|
| `mobileTips` | Öneriler açık mı (bugünkü anahtar) |
| `mobileTipKind` | `PERCENT` (varsayılan) ya da `AMOUNT` |
| `tipPresets` | Yüzdeler (bugünkü liste, kasada da kullanılır) |
| `mobileTipAmounts` | Tutarlar, kuruş; en çok 5 |
| `mobileTipDefault` | Önceden seçili değer; geçerli listeden biri olmalı, `null` seçimsiz |

Son üç yeni alanı göndermeyen ekran kayıtlı değeri silmez; `null` kaldırır. Yüzde listesinden çıkan varsayılan kendiliğinden düşer.

`POST /pos/qr/quote` yanıtı:

```json
{ "total": 10000, "tipOptions": { "kind": "AMOUNT", "options": [{ "value": 2000, "amount": 2000 }, { "value": 5000, "amount": 5000 }], "default": 2000 } }
```

`PERCENT` biçiminde `value` yüzde, `amount` kuruş karşılığıdır ve eski `tips` listesi de döner. `AMOUNT` biçiminde `tips` dönmez; eski ekran o zaman öneri göstermez. Öneri bilgi içindir: adisyon ve ödeme tutarını değiştirmez.

## Cariye karekodla yüklemede hazır tutarlar

İşletme ayarı: `PUT /pos/settings`. Yalnız işletme katmanında yazılır. `GET` yanıtındaki `keys` içinde `topUpAmounts` varsa sunucu destekliyor demektir.

| Alan | Değer |
|---|---|
| `topUpAmounts` | Hazır tutarlar, kuruş; en çok 6, küçükten büyüğe döner. Ayar yapılmamışsa bugünkü 100, 250 ve 500 TL; boş liste hiç düğme göstermez |
| `topUpDefault` | Önceden seçili tutar; listeden biri olmalı, `null` seçimsiz |

Göndermeyen ekran kayıtlı değeri silmez, `null` kaldırır. Listeden çıkan varsayılan kendiliğinden düşer.

Kasada `GET /pos/accounts/:id` yanıtında `account.topUpOptions` gelir: `{ "amounts": [10000, 50000], "default": 50000 }`. `account.qrTopUp` açıksa tutarları düğme olarak gösterin; başka tutar yazmak yine serbesttir. Alan yoksa (eski sunucu) bugünkü tutar kutusu kalır.

**Ayarların bir bölümünü kaydetme.** `PUT /pos/settings` → `changes: { "tipPresets": [10], "topUpAmounts": null }`: yalnız verilen anahtarlar değişir, `null` varsayılana döndürür, ötekiler kayıtlı hâliyle kalır. `settings` ile birlikte gönderilirse 400. Müşteri uygulaması › Ayarlar bunu kullanır; aynı anda satış ekranı ayarlarını değiştiren yöneticinin kaydı geri dönmez. Listeden çıkan önceden seçili bahşiş ya da yükleme tutarı kendiliğinden düşer.

## Alerjisi olan misafir

Menüde "Alerjim var" açılınca 14 alerjenin hepsi sorulur; ürünün `allergenCodes` alanına bakılır. Seçileni içeren ürün menüden, önerilerden, kampanya görsellerinden ve geçen siparişlerden kalkar; kaç ürünün gizlendiği ve mutfakta bulaşma olabileceği yazar. Alerjeni kodla girilmemiş ürün güvenli sayılmaz, "Alerjen bilgisi girilmemiş. Personele sorun." uyarısıyla kalır; seçenekli ürün ve menüde de uyarı çıkar. Bilgisi eksik ürün "Yanına ister misiniz?" ve kampanya görsellerinde önerilmez. Sepetteki ürün alerjeni içeriyorsa ya da bilgisi eksikse adıyla söylenir, silinmez. Seçim yalnız ekranda durur: sunucuya gitmez, saklanmaz, siparişe yazılmaz. Hiçbir üründe kod yoksa düğme çıkmaz.

## Kararsız misafire öneri

"Ürün önerilerini göster" açıkken `GET /pos/qr` yanıtında `style.suggest: true` gelir; kapalıyken ve kioskta alan yoktur. Beş üründen az satılabilen menüde düğme çıkmaz.

Misafir "Karar veremedim, bana öner"i açıp kişi başı üst sınırını (basamaklar menünün fiyatlarından çıkar) ve acelesi olup olmadığını (15 dakikaya kadar) seçer. Ekran üçer üçer önerir, "Başka öner" sıradakilere geçer:

- Panelde yan ürünü bağlanmış ürünler önce, yalnız yan ürün olanlar en sonda gelir; içeride bugün çok satan öndedir. Her kategoriden bir ürün verilmeden aynı kategoriden ikincisi çıkmaz.
- Üst sınır, ürünle yanındakinin toplamına uygulanır; zorunlu seçimin en ucuzu katılır. Seçimli üründe "tutarından başlar" yazar ve ürün açılır, sepete kendiliğinden girmez.
- Seçilen alerjeni içeren ya da alerjen bilgisi eksik ürün, tükenen ve saati gelmemiş ürün önerilmez. Etiket süzgeci uygulanır.

Hesap telefonda, gelen menüyle yapılır: yapay zekâ ve kredi kullanılmaz, seçimler sunucuya gitmez ve saklanmaz. Öneriden sepete eklenen ürün, menüden eklenen gibi bakılan ürün sayılır.

## Memnun kalmayan misafir masadayken haber

Masanın karekodundan 1-2 yıldız ya da "Kötü" gelirse ve o masada açık hesap varsa, şubede satış ekranını yönetenlere (`POS_MANAGE`) `POS_COMPLAINT_GUEST` bildirimi gider: masanın adı, verilen puan, varsa yorumun başı. Kişi "Şikâyetler" bildirim tercihiyle kapatabilir. Yorum şikâyet kaydı açtıysa bağlantı kayda, açmadıysa QR görüşlerine gider.

Menü yanıtında `feedbackTicket: true` varsa görüş gövdesine menünün `ticketToken` değeri de konur (isteğe bağlı alan). Puan yalnız o hesap hâlâ açıksa haber doğurur: kalkmış misafirin puanı masaya yeni oturanlara yazılmaz. Menüyü hesap açılmadan okutan misafirin sayfasında kod yoktur: hesap menüyü açtıktan sonraki yarım saatte açıldıysa ve o andan beri o masada hesap kapanmadıysa, masaya hesap taşınmadıysa ya da masadan taşınmadıysa masadaki tek açık hesap onundur, yoksa görüş yalnız kaydedilir.

Hesap başına bir kez gönderilir; aynı masadaki ikinci düşük puan yeni bildirim doğurmaz, yeni hesapta yeniden sayılır. İyi puanını düşüren misafir de sayılır. Masasız menüden gelen görüşte ve hesap kapandıktan sonra bildirim gitmez. Özel formda yıldız sorularının ortalamasına bakılır.
