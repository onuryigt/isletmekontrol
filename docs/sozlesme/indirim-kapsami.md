# Tanımlı indirimde kategori oranı, şube ve ad çevirisi: ekran sözleşmesi

Panelde İşlem kuralları → İndirim türleri ekranı bu alanları kullanır; satış ekranının penceresi de kategori oranını uygular. Eski ekran değişmeden çalışır; alanlar gönderilmezse kayıttaki değerleri korunur.

**Yetenek bayrağı:** `GET /pos/ops` → `discounts[].categoryRates` alanının varlığı. Yoksa bu alanlar gönderilmez.

## Tanımlama

`POST /pos/ops/discounts` ve `PATCH /pos/ops/discounts/:id` üç isteğe bağlı alan alır; `GET /pos/ops` aynı alanları döner.

| Alan | Anlamı |
|---|---|
| `branchIds: ["uuid"]` | Geçerli olduğu şubeler. Boş liste: hepsi. |
| `categoryRates: [{ "categoryId", "value" }]` | Kategoriye göre oran, on binde (`5000` = %50). `0`: bu kategori indirilmez. Boş liste: tek oran. |
| `nameI18n: { "en": "…" }` | Diğer dillerdeki ad; `null` hepsini siler. |

- Kalem, kendi kategorisinden üst kategorilere doğru ilk tanımlı oranı alır. Hiçbiri tanımlı değilse genel `value` geçerlidir.
- "Yalnız bu kategorilerde" demek için `value: 0` gönderin. `value: 0` yalnız sıfırdan büyük en az bir kategori oranıyla kabul edilir.
- Kategori oranı yalnız yüzde türünde ve `maxAmount` boşken verilir. Hata: `400 POS_DISCOUNT_INVALID`, `POS_CATEGORY_NOT_FOUND`, `POS_BRANCH_NOT_FOUND`.
- Listede `value: 0` olan indirimde "%0" değil "Kategoriye göre" yazın.

## Satış ekranı

`GET /pos/terminal/ops` → `discounts` yalnız o şubede geçerli olanları verir; `categoryRates` ve `nameI18n` alanları vardır.

- Kaleme ya da seçilen kalemlere (`lineId`, `lineIds`) uygulanınca her kalem kendi oranını alır. Uygun olmayan kalem seçildiyse hiçbiri yazılmaz: `400 POS_DISCOUNT_NOT_FOR_ITEM`.
- Bütün adisyona seçilince (`lineId` yok) sunucu indirimi uygun kalemlere **kalem indirimi** olarak dağıtır. Ödenmiş, ikram ve zaten indirimli kalem atlanır; hiç uygun kalem yoksa `POS_DISCOUNT_NOT_FOR_ITEM`. Yanıtta `result.bulk` vardır, `ticket.discount` boş kalır.
- Sonradan eklenen ürün indirim almaz; aynı indirim yeniden seçilince yalnız indirimsiz kalemlere işler.
- `addDiscount: true` ile kullanılamaz (`POS_COMMAND_INVALID`).
- Onay bir kez, toplam tutar ve en yüksek oranla istenir. İndirim başka şubeye aitse `400 POS_DISCOUNT_NOT_IN_BRANCH`.
- Adisyonda indirimin Türkçe adı saklanır; ekran çeviriyi `nameI18n` ile gösterir.

## Kişiye bağlı ve referans isteyen indirim

**Yetenek bayrağı:** `discounts[].staffRequired` alanının varlığı (`GET /pos/ops` ve `GET /pos/terminal/ops`).

- **Tanım ekranı:** `staffRequired` ve `referenceRequired` (açık/kapalı). Gönderilmezse kayıttaki değer korunur.
- **Kişi listesi:** `GET /pos/terminal/discount-staff` → `{ staff: [{ membershipId, name }] }`. Bu şubede çalışan etkin kişiler; kasa PIN'i olmayan da gelir. Yalnız indirim kişi istediğinde çağırın.
- **Uygulama:** `DISCOUNT` komutuna `discountStaffId` ve `discountReference` (1–60 karakter) eklenir. Kalem, toplu ve adisyon indiriminde aynıdır.
- **Hatalar:** `422 DISCOUNT_STAFF_REQUIRED`, `422 DISCOUNT_REFERENCE_REQUIRED`, `400 DISCOUNT_STAFF_INVALID`. Tanımsız (elle) indirimde bu alanlar `400 POS_COMMAND_INVALID` alır.
- Zorunlu olmayan indirimde de gönderilebilir, saklanır.
- **İşlem kaydı:** `GET /pos/ops/log` → `events[].staffName` ve `events[].reference`; yoksa `null`.
- Eski satış ekranı zorunlu indirimde hata iletisini gösterir ama kişi soramaz. Tanım ekranı, satış ekranıyla aynı sürümde ya da sonra çıkmalıdır.

## Yayın

Geçiş yalnız boş değerli sütun ekler. Eski sürüme dönülürse kategori oranı ve şube seçimi uygulanmaz: indirim bütün şubelerde görünür ve genel oranı kullanır. Dönmeden önce bu indirimler pasife alınmalıdır.
