# Yanında öneri, kioskta numara ve kiosk ayarları: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Yeni alanların hepsi isteğe bağlıdır. Öneri bağlanmamış ve kiosk ayarı yapılmamış şubede menü, hesap ve sipariş yanıtı bugünküyle birebir aynıdır; bugünkü ekran değişmeden çalışır.

**Yetenek bayrakları**

| Nerede | Bayrak | Anlamı |
|---|---|---|
| `GET /pos/menu?businessId=` kökü | `suggestionLimit: 5` | Üründe `suggestedItemIds` yazılabilir |
| `GET /pos/delivery/:branchId` kökü | `acceptsKioskSettings: true` | 2. bölümdeki uçlar ve QR ayarındaki `suggestions` çalışır |
| Kiosk menüsü | `kioskSettings.callNumber` | Yalnız bu alan varsa siparişe `callNumber` ekleyin |

Bayrak yoksa sunucu eskidir: bilinmeyen alan `400` verir, göndermeyin.

## 1. Ürüne öneri bağlama (panel)

`POST /pos/menu/items` ve `PATCH /pos/menu/items/:id` gövdesine `suggestedItemIds` eklendi (yetki `POS_MANAGE`, işletme düzeyinde). Sıralı tam listedir, en çok 5. `[]` hepsini kaldırır; alan gönderilmezse liste kalır.

```json
{ "suggestedItemIds": ["<kola>", "<patates>"] }
```

`GET /pos/menu` ürünlerinde aynı alan her zaman gelir (`[]`: öneri yok). Ürün kopyalanınca öneriler de kopyalanır.

`400 POS_SUGGESTION_INVALID`: ürün kendisi, başka işletmenin ürünü ya da arşivdeki ürün. Listede dururken arşive giden ürün kayıtta kalır ve yeniden gönderilebilir, misafire gösterilmez. Açık fiyatlı ürün bağlanabilir ama misafir menüsünde satılmadığı için gösterilmez.

**Kasada:** `GET /pos/menu/terminal` ürünlerinde önerisi olan üründe `suggestedItemIds` gelir (sıralı; şubede satılmayan öneri yazılmaz; öneri yoksa alan hiç gelmez). Kasa, seçili kalemin yanında en çok üç öneriyi adisyonun altında gösterir; dokununca ürün kendi ekleme yolundan geçer. Adisyonda olan, tükenen, saati dışındaki, bölümde satılmayan, kasada gizli ve paket ürün gösterilmez. Menü cihazda saklandığı için kesintide de çalışır.

**Bir tur daha:** adisyon kaleminde `sentAt` gelir (mutfağa gönderilme anı; birlikte giden kalemlerde aynı, gönderilmemişte `null`). Masadaki bütün kalemler gönderilmişse kasa en son giden siparişi tek dokunuşla sepete yeniden ekler: aynı adet, seçim ve not, bugünkü fiyat; ikram ve indirim taşınmaz. Tükenen, tartılan, paket, gizli ve saati dışındaki ürün atlanır, adı bildirilir. Mutfağa kendiliğinden gitmez. `sentAt` göndermeyen eski sunucuda düğme çıkmaz.

**Her zamanki:** `GET /pos/tickets/:id/usual` adisyondaki müşterinin bu şubede hep aldığı ürünleri verir: `{ visits, items: [{ menuItemId, name, kind, unitPrice, configKey, quantity, times, children }] }`. Son 180 günün en çok 30 ödenmiş adisyonuna bakılır; aynı ürün aynı seçimlerle en az iki gelişte ve gelişlerin en az dörtte birinde alınmışsa sayılır, en çok dört ürün döner. `quantity` en sık alınan adettir. Kart koduyla ve telefonla açılan adisyonlar birliktedir; numara yalnız üyede durduğu süre için onundur: önceki sahibinin alışverişi gösterilmez, numarasını değiştiren üyeninki kalır. Tamamı iade edilen adisyon ve kalem sayılmaz. Eski not taşınmaz. Kasa bunları henüz sipariş gönderilmemiş adisyonda düğme olarak gösterir; ekleme "Bir tur daha" ile aynı kurallarla ve bugünkü fiyatladır. Eklenen ürünün düğmesi yerinde kalır, yeniden dokunmak aynısından ekler. Satılamayan ve fiyatı elle yazılan ürün çıkmaz. Uç yoksa ya da bağlantı kopuksa düğme çıkmaz.

**Doğum günü:** `GET /pos/tickets/:id/occasion` adisyondaki üyenin doğum günü bugünse `{ birthday: true }` verir. Gün şubenin saat dilimine göredir; 29 Şubat doğumlu, artık olmayan yılda 28 Şubat'ta sayılır. Kasaya tarih, yaş ya da üye bilgisi gitmez. Üye olmayan müşteride ve silinen üyede `false` döner. Kasa bunu adisyonla ödeme arasındaki satırda yazar; indirim ya da hediye kendiliğinden eklenmez. Uç yoksa ya da bağlantı kopuksa yazı çıkmaz.

**Önerinin sonucu:** menü yanıtında `offerStats: true` varsa `POST …/order` gövdesine `offers: { shown, taken }` eklenir: siparişe kadar "Yanına ister misiniz?" diye görünen ürünler ve dokunulup sepette kalanlar. Yanlış ya da uydurma kimlik yazılmaz, siparişi durdurmaz. Sonuç `GET /pos/delivery/:branchId/report` içindeki `offers` alanındadır (`docs/sozlesme/qr-raporu.md`).

## 2. Kiosk ayarları (panel)

| Uç | İş |
|---|---|
| `GET /pos/delivery/:branchId/kiosk` | Bütün alanlar, varsayılanlarıyla |
| `PUT /pos/delivery/:branchId/kiosk` | Yalnız gönderilen alan değişir, `null` alanı kaldırır; yanıt `GET` ile aynı |

Yetki `POS_MANAGE` ve o şube (`403`); başka hesabın şubesi `404`. Kayıt şubenin bütün kioskları içindir ve QR menü ayarından ayrıdır: biri ötekini silmez.

| Alan | Değer | Boşsa |
|---|---|---|
| `outOfService` | `true`: sipariş alınmaz | `false` |
| `idleSeconds` | 15-600 tam sayı | `null`: ekran bugünkü sürelerini kullanır |
| `callNumber` | `OFF`, `OPTIONAL`, `REQUIRED` | `OFF` |
| `tablePlan` | `true`: masa numarası sorulurken salon planı da gelir (yalnız `TABLE`). Yanıtta yoksa sunucu bilmez | `false` |
| `callNumberKind` | `MARKER` (işaretçi: açık adisyonda tek), `TABLE` (masa: aynı masadan birden çok sipariş) | `MARKER` |
| `askPlace` | `true`: sepetten önce "burada mı, paket mi" sorulur; siparişe ve hesaba `place: "HERE"` ya da `"TAKEAWAY"` eklenir. Seçilmeden sipariş `400 POS_KIOSK_PLACE_REQUIRED`. Kiosk menüsünde `kioskSettings.askPlace`. Ekran sormayı bilmeden açılmamalıdır | `false`: her sipariş paket |
| `staffOrderType` | İşletmenin kendi sipariş türlerinden biri (`settings.orderTypes`). `askPlace` açıkken yer sorusuna "Personel siparişi" eklenir (`kioskSettings.staffOrder: true`), sipariş ve hesap `place: "STAFF"` alır. Adisyon paket sayılır ve bu türle işaretlenir. Seçimi yapanın kim olduğu bilinmediği için türün fiyat listesi uygulanmaz; indirimi kasa verir. Tür listeden kalkınca seçenek kapanır: `400 POS_KIOSK_STAFF_OFF`, ekran yeri yeniden sorar | `null`: seçenek yok |
| `menuIds` | Kioskta gösterilecek menü görünümleri (`qr-menu/views`), en çok 10. Sırayla saati uygun olan ilki geçer; menü, hesap ve sipariş aynı menüye bakar. Hiçbiri açık değilse bütün menü | `[]`: bütün menü |
| `suggestions` | `false`: kioskta öneri kapalı | `true` |
| `receiptFooter` | Kiosk siparişinin fişindeki alt metin, en çok 300 karakter. Yalnız yanıtta bu alan varsa gönderin | `null`: şubenin fiş metni |
| `theme`, `color` | QR menüdeki temalar (`LIGHT, DARK, OLIVE, SEA, SPICE`), `#rrggbb` | `null`: QR menününki |
| `categoryIds` | Kioska özel kategori sırası, en çok 200 | `[]`: bugünkü sıra |
| `home` | Ana sayfa öğeleri, en çok 9: `{ "kind": "CATEGORY" ya da "ITEM", "id": "…" }` | `[]` |

```json
{ "outOfService": false, "idleSeconds": 45, "callNumber": "REQUIRED", "callNumberKind": "MARKER", "categoryIds": ["<tatlılar>", "<içecekler>"], "home": [{ "kind": "CATEGORY", "id": "<içecekler>" }, { "kind": "ITEM", "id": "<burger>" }] }
```

- Tek tuşla hizmet dışı: `PUT … { "outOfService": true }`.
- `400 POS_KIOSK_REFERENCE`: kategori ya da ürün bu işletmede yok ya da arşivde. Aynı öğe iki kez gönderilirse `400`.
- `callNumber: "REQUIRED"` ancak kiosk ekranı numara sorabiliyorsa seçtirilmelidir; numara sormayan ekran sipariş veremez.
- `GET /pos/delivery/:branchId/kiosk/choices` seçtirilecek menüleri (`menus`) ve türleri (`orderTypes`) verir. Yanıtta `menuIds` yoksa sunucu eskidir; `menuIds` ve `staffOrderType` göndermeyin, bu ucu çağırmayın.
- Kioskun kendisini açan `qr.kiosk` anahtarı ve slaytlar bugünkü yerindedir.

QR menüde öneriyi kapatmak için `POST /pos/delivery/:branchId/menu` gövdesine `suggestions: false`. Gönderilmezse kayıtlı değer kalır; hiç yazılmadıysa açıktır.

## 3. Misafir menüsünde öneri

`GET /pos/qr` ve `GET /pos/qr/kiosk` ürünlerinde, o anda önerilebilecek ürün varsa `suggestions` gelir (sırayla, en çok 5 ürün kimliği). Kimlikler aynı yanıtın `items` listesindedir; ad, görsel, fiyat ve seçenek oradan okunur. Tükenen, gizli, şubede kapalı, saati dışında, açık fiyatlı ve o menü görünümünde olmayan ürün listeye girmez. QR ve kiosk ayrı süzülür.

```json
{ "id": "<burger>", "name": "Burger", "price": 10000, "suggestions": ["<kola>", "<patates>"] }
```

- Ürün sepete eklenince: `suggestions` içinden sepette olmayanları gösterin (menü ürünü bileşeni de sepette sayılır).
- Sepet onayında: `POST /pos/qr/quote` ve `/pos/qr/kiosk/quote` yanıtındaki `suggestions` sepetin tamamı içindir; sepettekileri sunucu düşmüştür. Alan yoksa öneri yoktur. Fiyat gizliyken `{ "total": null, "suggestions": […] }` gelir. Sepet alt sınırın altındaysa hesap `400 QR_MINIMUM` döner (`qr-alt-sinir.md`), öneri gelmez; o zaman menüdeki listeyi kullanın.
- Zorunlu seçimi olan ürün (`groups`, `slots`) ve kilogramlı ürün tek dokunuşla eklenmez, ürün penceresi açılır.
- Öneri siparişi durdurmamalıdır. Tutarı sunucu hesaplar.
- Üye uygulamasının gel-al menüsü QR menüden beslenir; ürünlerde `suggestions` orada da gelir, gel-al hesabında gelmez.

## 4. Kiosk menüsü ve siparişi

`GET /pos/qr/kiosk` yanıtına, yalnız doldurulan ayarlarla `kioskSettings` eklenir (hiçbiri yoksa alan yoktur):

```json
{
  "open": true,
  "kioskSettings": {
    "outOfService": true,
    "idleSeconds": 45,
    "callNumber": { "required": true, "kind": "MARKER", "maxLength": 12 },
    "home": [
      { "kind": "CATEGORY", "id": "…", "name": "Sıcak", "names": { "en": "Hot" }, "path": ["İçecekler", "Sıcak"], "imageUrl": "/pos/images/…" },
      { "kind": "ITEM", "id": "<burger>" }
    ]
  }
}
```

- `outOfService`: `open` da `false` gelir, bugünkü ekran başlat düğmesini gizler. Yeni ekran "Mutfak kapalı" yerine "Hizmet dışı" yazmalıdır.
- `idleSeconds`: siparişteki 90 saniyelik boşta süresinin yerine geçer. Karşılama ekranının 60 saniyelik yenilemesi kalmalıdır; hizmet dışından çıkış oradan öğrenilir.
- Kategori sırası `items` dizisinde uygulanmıştır; bugünkü ekran da bu sırayı gösterir. Listede olmayan kategori sona kalır, alt kategori en yakın üstünün sırasını alır.
- `home`: `CATEGORY` öğesine basınca `categoryPath` değeri `path` ile başlayan ürünler gösterilir. Satışa açık ürünü kalmayan kategori ve satılmayan ürün listeden düşer.
- Tema ve renk `style` içinde hazır gelir.

`POST /pos/qr/kiosk/order` (ve isteğe bağlı olarak `/quote`) gövdesine `callNumber` eklenir: en çok 12 harf, rakam, tire.

```json
{ "session": "…", "requestId": "…", "ticketToken": "…", "lines": [{ "menuItemId": "…", "quantity": 1 }], "callNumber": "17" }
```

```json
{ "id": "…", "status": "APPROVED", "number": "17", "orderNumber": "245" }
```

`tablePlan` açıkken menüde `callNumber.plan` gelir: `[{ name, cols, rows, places: [{ kind, label?, x, y, w, h }], tables: [{ name, x, y, w, h, round? }] }]`. Ölçüler ızgara hücresidir, döndürme uygulanmıştır. Masanın dolu olup olmadığı yazılmaz. Dokunulan masanın `name` değeri `callNumber` olarak gönderilir; 12 karakterden uzun ya da boşluklu ad da geçer; boşluksuz yazılan ad ("masa3") tek masaya uyuyorsa o masanın adıyla yazılır. Silinmiş masanın uzun ya da boşluklu adı `400 POS_CALL_NUMBER_INVALID` döner, ekran masayı plandan kaldırır ve yeniden sorar. Sipariş masanın adisyonuna eklenmez, masanın adı teslim yeri olarak yazılır.

Numara adisyonun `callNumber` alanıdır; mutfak ekranı, mutfak fişi, adisyon fişi, numaratör ve `track` yanıtındaki `number` onu gösterir. `orderNumber` adisyon numarasıdır, yalnız numara girildiyse gelir. Numara girilmeden önce `quote` çağrılabilir; zorunluluk yalnız siparişte aranır. Numarayı hesapta da gönderirseniz çakışma erken görülür. `MARKER` numarası kasada elle girilen zil numarasıyla da çakışmaz; `a7` ile `A7` aynı numara sayılır. Adisyon kapanınca (ödenince) numara yeniden alınabilir.

| Durum | Kod | Ekranda |
|---|---|---|
| `403` | `POS_KIOSK_OUT_OF_SERVICE` | Hizmet dışı ekranı, menüyü yenileyin |
| `400` | `POS_KIOSK_CALL_NUMBER_REQUIRED` | Numara sorun |
| `400` | `POS_KIOSK_CALL_NUMBER_OFF` | Ayar kapandı; menüyü yenileyin |
| `400` | `POS_CALL_NUMBER_INVALID` | Biçim hatası |
| `409` | `POS_CALL_NUMBER_TAKEN` | Numara açık başka siparişte; yeniden sorun |

Sipariş yanıtı kaybolursa aynı `requestId` ile yineleyin: kiosk bu arada hizmet dışına alınsa da ilk siparişin sonucu döner. Yinelemede farklı `callNumber` gönderilse de kayıtlı numara geçerlidir; ekran yanıttaki `number` değerini göstermelidir. QR (masa) siparişinde `callNumber` `400` verir.

## Sadakat hakkını ödemeden önce söylemek

Müşterisi olan açık adisyonda kasa `GET /pos/tickets/:id/loyalty` yanıtını kendisi okur (`rewardHint.ts`) ve kullanılabilecek hak varsa öneri şeridinde tek düğme gösterir: yeten ilk ödülün adı ya da kullanılabilecek tutar. Düğme bugünkü sadakat penceresini açar, ödeme kendiliğinden alınmaz. Adisyon değişince 0,6 saniye durulduktan sonra bir kez yeniden sorulur. Bu adisyonda sadakat kullanıldıysa, bağlantı yoksa ya da yanıt okunamazsa düğme çıkmaz.
