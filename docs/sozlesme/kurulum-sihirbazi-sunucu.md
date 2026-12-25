# Kurulum sihirbazı: sunucu sözleşmesi

Hepsi `POS_MANAGE` yetkisi ister. Yol: `/pos/setup/:branchId`. Kayıt şubeye aittir.
Ürün, masa, kişi ve cihaz sayıları her okumada gerçek veriden gelir; başka sayfada yapılan değişiklik burada da görünür.

## Okuma

`GET /pos/setup/:branchId`

- `version`: her yazmada gönderilir. Kayıt yoksa 0.
- `currentStep`: kişinin kaldığı adım. `next`: ilk yapılmamış adım, hepsi bittiyse `null`.
- `finishedAt`: bitirildiyse zamanı. Bitmiş kurulumun adımları da değiştirilebilir.
- `steps[]`: sırayla `BUSINESS, HOURS, MENU, TABLES, PAYMENT, TEAM, DEVICES, TRIAL`.
  - `status`: `OPEN`, `DONE`, `SKIPPED`. `answer`, `savedAt`, `savedByName`.
  - `ready`: adımın gerçekten tamam olup olmadığı. `status: DONE` ve `ready: false` birlikte olabilir (örneğin ürünler sonradan silindi); ekran bunu göstermelidir.
  - `relevant: false`: bu işletmeye sorulmaz (masası olmayana masa). Gizlenir.
  - `required: true`: atlanamaz (`BUSINESS`, `MENU`, `PAYMENT`).
  - `help`: o adımda ne yapılacağı, istek dilinde bir iki cümle. Adım tamamlanınca (`ready`) metin değişir. Ücretsizdir, yapay zekâ kapalıyken de gelir.
  - `summary`:
    - BUSINESS `{ business, branch, sector, suggestedServices }`
    - HOURS `{ openHour, closeHour, dayCutoffHour, suggested: { openHour, closeHour } }`
    - MENU `{ active, drafts, zeroPrice, sampleSector }`. `zeroPrice` satışta olup fiyatı 0 olan ürün sayısıdır; sıfırdan büyükse uyarı gösterilir. İkram ürünü olabileceği için bitirmeyi engellemez.
    - TABLES `{ areas, tables, suggested: [{ name, count, seats }] }`. `suggested` işletme türünden gelen başlangıç önerisidir; tür tanınmazsa `null`. Kendiliğinden kaydedilmez, kişi görüp değiştirir. Saatler `PUT /branches/:id/working-hours` ile (dakika) ya da ciro hedefinde kaydedilir; ikisi de HOURS adımını tamamlar
    - PAYMENT `{ methods, cash }`
    - TEAM `{ members, pins }`: hesabın bütünü.
    - DEVICES `{ terminals, printers }`
    - TRIAL `{ closedTickets }`
- `batches[]`: son 20 toplu ekleme. `kind` `MENU`/`TABLES`, `source` `AI`/`SAMPLE`/`EXCEL`/`TABLES`, `count`, `createdAt`, `createdByName`, `undoneAt`, `undoneByName`, `canUndo`.

## Yazma

| İstek | Gövde |
|---|---|
| `PUT steps/:step` | `{ version, services? }` yalnız BUSINESS, `{ version, method? }` yalnız MENU (`AI`, `SAMPLE`, `EXCEL`, `MANUAL`), ötekiler `{ version }` |
| `POST steps/:step/skip` | `{ version }` |
| `POST finish`, `POST reopen` | `{ version }` |

`services`: `tables`, `counter`, `delivery`, `qr`; en az biri. Hepsi okumadaki yanıtı döner.

Adımın kendi bilgisi var olan uçlarla kaydedilir (saatler, ödeme yöntemleri, kişiler, kasa eşleştirme). Ekran önce onu kaydeder, sonra adımı `DONE` yapar.

Hatalar:

- 409 `SETUP_CHANGED` `{ version }`: başka ekranda değişti. Yeniden okuyup kişinin yazdığını koruyarak sorulur.
- 409 `SETUP_INCOMPLETE` `{ missing: [adım] }`: `finish` için eksik zorunlu adımlar.
- 400 `SETUP_STEP_REQUIRED`: zorunlu adım atlanmaz.
- 400 `SETUP_ANSWER_INVALID`

## Yapay zekâ

Kredi, onay ve model alanları var olan uçlarla aynıdır (`apps/api/src/pos/onboarding/ai.md`). Hiçbiri kayıt yapmaz.

- `POST /pos/onboarding/:branchId/ai/tables` `{ …, description }`: "Bahçede 8, salonda 12" yazısını `{ areas: [{ name, count, check }] }` taslağına çevirir. `check: true`: ad ya da sayı yazıyla kesin eşleşmedi; ekran o satırı işaretler, kişi bakar. Taslak ekranda düzeltilir, sonra `POST tables` ile önizlenip eklenir. Bölüm adı küçük harfle gelebilir.
- `POST /pos/onboarding/:branchId/ai/guide` isteğe bağlı `step` alır (kurulum adımı); öneri oradan başlar. Soru yazılmasa da o adım listenin başında kalır. Yönergeler Türkçedir.
- `POST …/ai/business` ve `POST …/ai/extract` değişmedi.

## Toplu masa

`POST tables` `{ dryRun, areas: [{ name, count, seats?, prefix? }] }`

`count` bölümde olması istenen **toplam** masadır. Eksik kadarı eklenir, fazlasına dokunulmaz; aynı isteği yinelemek ikinci kez eklemez. Bölüm adı büyük/küçük harf ayırmaz. Önek verilmezse `Masa`, kişi sayısı verilmezse 4. Bölüm başına en çok 200, istekte en çok 20 bölüm.

Yanıt: `{ dryRun, batchId, created, areas: [{ name, areaId, newArea, existing, added: [ad] }] }`. Eklenecek bir şey yoksa `batchId` boştur.

Hatalar: 400 `SETUP_AREA_REPEATED`, 400 `POS_LAYOUT_FULL` (hiçbiri eklenmez).

## Geri alma

`POST batches/:id/undo` `{ dryRun, includeEdited? }`

Yanıt: `{ dryRun, kind, removed: [{ id, name }], kept: [{ id, name, reason }], groups: [{ id, name }] }`. `groups` kaldırılan kategori ya da bölümlerdir.

Ekran önce `dryRun: true` ile neyin kalkacağını ve neyin kalacağını gösterir, sonra onay alır.

`reason`: `OPEN_TICKET` açık adisyonda, `USED` satışta ya da adisyonda kullanılmış, `RECIPE` reçetesi var, `IN_SET` menü ürününde ya da seçim grubunda (bölümü dolduran kategorinin kendi ürünleri dahil, alt kategorisininkiler değil), `LINKED` platform eşlemesi, kampanya, sadakat, ödül, dış program kodu, hazır not, QR görünümü ya da slayt bu ürünü gösteriyor, `EDITED` eklendikten sonra düzenlenmiş ya da açık fiyat taslağında. QR menüde yalnız açıklaması değişen ürün `EDITED` sayılmaz; yazı arşivdeki ürünle durur. `includeEdited: true` yalnız `EDITED` olanları da kaldırır; öteki nedenler hiçbir zaman aşılmaz.

- Hiçbir ürün silinmez, arşive kalkar. Aynı ad ve kodla yeniden yüklenince kendi kimliğiyle ama yeni açılmış gibi gelir: yalnız yüklemede yazan bilgi vardır; eski fiyat, birim, KDV grubu, barkod, görsel, seçenek, etiket, QR yazısı, yazıcı ve fiyat taslağı taşınmaz. Eski ayarıyla istenen ürün arşivden elle geri alınır. Kişinin kendi arşivlediği ürün yükleme ile açılmaz.
- Kesintide yapılıp daha gelmemiş satış geri alma anında görülemez. O satış ürünü arşivde bulur; ürün arşivden geri alınınca yeniden gönderilir. Bağlantısı kopuk kasa varken ekran uyarmalıdır.
- Yüklemenin açtığı kategori boş kaldıysa ve başka bir ayar onu göstermiyorsa silinir. Adı, görseli ya da sırası değişmişse `includeEdited` ister.
- Masa ve bölüm arşive kalkar. Bölümün yerleşimi kaydedildiyse o bölümün bütün masaları `EDITED` sayılır.
- Menü bütün işletmenindir: yalnız işletme düzeyinde yetkili kişi geri alır (403). `canUndo` bunu söyler.
- 409 `SETUP_BATCH_UNDONE`: daha önce geri alınmış.
- Yüklemede (Yapay zeka, örnek menü, Excel) 409 `POS_CATALOG_CHANGED`: yeniden açılacak ürünü o anda başkası arşivden aldı. Hiçbir ürün eklenmez; aynı istek yeniden gönderilir.

Bu sürümden önce yapılan yüklemelerin kaydı yoktur, listede görünmez.

## Deneme satışı

Deneme satışını silen bir uç bilerek yok: gerçek nakit satıştan güvenle ayrılamıyor, geç gelen internetsiz kayıt da silineni geri açabilir. Deneme satışı gün sonundan önce iade edilir; TRIAL adımının `help` metni bunu söyler.
