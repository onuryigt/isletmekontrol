# Dış asistan izinleri ve kayıtları: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Kişi dış asistanı (ChatGPT, Claude gibi) bağlarken ne okuyacağını ve ne yazacağını tek tek seçer; bağlantının adını değiştirir; asistanın önerdiği satır eşlemesini ve stok kartını onaylar; yazma ve çağrı kaydını süzer.

Yetenek bayrağı: `GET /ai` yanıtındaki `externalAssistants`. Alan yoksa sunucu eskidir; bugünkü ekran kullanılır.

```json
{
  "externalAssistants": {
    "canConnect": true,
    "writeTools": [
      { "name": "fatura_taslagi_yaz", "title": "Fatura taslağı yaz", "description": "...", "kind": "INVOICE_DRAFT", "needsApproval": false },
      { "name": "stok_kalemi_oner", "title": "Yeni stok kartı öner", "description": "...", "kind": "STOCK_ITEM", "needsApproval": true }
    ]
  }
}
```

`writeTools` kişinin bugünkü yetkisi ve açık modüllerle verebileceği araçlardır; boşsa yazma bölümü gösterilmez. `canConnect` yanlışsa bağlama düğmesi gösterilmez, var olan bağlantıların listesi ve kesme düğmesi kalır.

## İzin

Dış asistan bağlamak ayrı izindir: `AI_CONNECT`, "Kendi adına dış asistan bağla". Rol ekranına `GET /permissions` yanıtından kendiliğinden gelir (grup: Yapay zekâ). `AI_USE` ile birlikte geçerlidir.

- Göçte `AI_USE` izni olan her role ve kişiye özel istisnaya aynı kapsamla yazıldı: hiçbir kişi yetki yitirmez. Tek değişen: asistan izni şubeyle sınırlı kişinin bağlantısı artık okuyamadığı şubeye yazamaz. Yeni roller izni ayrıca seçer.
- `AI_CONNECT` ister: bağlantı açma, onay ekranı, yazmayı açma ya da araç seçme.
- Yalnız `AI_USE` ister: listeleme, ad değiştirme, yazmayı kapatma, kesme, arşivleme, kayıtlar.
- İzin sonradan kaldırılırsa kişinin bağlantıları durur (`403 AI_CONNECT_DENIED`), izin gelince yeniden çalışır.
- `AI_USE` ya da `AI_CONNECT` kapsamı kişinin öteki izinlerinden darsa dış asistan yalnız o şubelerde okur, arar ve yazar. Panelde onay, onaylayan kişinin kendi yetkisiyle yapılır.

## 1. Veri grubu seçimi

Raporlar tek tek de seçilebilir: `GET /ai` içinde `externalAssistants.readTools` ve onay ekranının yanıtında `readTools` (`name`, `title`, `category`) kişinin verebileceği raporları sayar; alan yoksa sunucu yalnız grubu bilir. Grubun hepsi seçiliyse ekran grubu gönderir, böylece sonradan eklenen rapor da okunur. Bağlantıda `readTools` boşsa grubun hepsi açıktır. Birkaç grubu birleştiren özetler ve kişi adı içeren raporlar bu listede yoktur.

Gruplar: `SALES`, `FINANCE`, `STAFF`, `OPERATIONS`. İki yerde aynı alanlar geçer: `POST /ai/oauth/approve` (onay ekranı) ve `POST /ai/connections` (elle açılan bağlantı).

| Gönderilen | Sonuç |
|---|---|
| `categories: ["SALES"]` | Yalnız seçilen gruplar |
| `allCategories: true` | Bütün gruplar; `categories` gönderilmez ya da boştur |
| `readTools: ["revenue_today"]` | Yalnız seçilen raporlar. Gruplar bunlardan çıkarılır; `categories` ve `allCategories` birlikte gönderilirse `400 AI_CATEGORY_CONFLICT` |
| `categories: []` ya da `allCategories: false` | `400 AI_CATEGORY_REQUIRED` |
| `allCategories: true` ve dolu `categories` | `400 AI_CATEGORY_CONFLICT` |
| İki alan da yok, `name` (onayda) ya da `writeTools` var | `400 AI_CATEGORY_REQUIRED` |
| İki alan da yok, yeni alan da yok | Eski ekran: bugünkü gibi bütün gruplar |

**Eski ekranla geçiş.** Bugünkü ekran hiçbir grup seçilmediğinde grup alanını göndermez ve kişiye bütün grupların açılacağını yazar. Bu istek bilerek kabul edilir; yoksa bugünkü ekran ve kesintideki eski cihaz bağlantı açamazdı. Yeni ekran bu yola düşmemek için her zaman `categories` ya da `allCategories` gönderir. Yeni ekran yayımlanıp eski sürüm kullanımdan kalkınca sunucudaki geçiş (`chosenCategories`) kapatılır.

Ekran davranışı: başta hiçbir kutu işaretli değildir, onay düğmesi kapalıdır. "Bütün gruplar" ayrı bir seçenektir, kutular boş diye kendiliğinden seçilmez.

### `GET /ai/oauth/request`

Eski alanlara eklenenler: `suggestedName` (ad kutusunun ilk değeri), `requiresCategoryChoice: true`, `writeTools` (yukarıdaki biçimde). `canWrite` eskisi gibidir.

### `POST /ai/oauth/approve`

```json
{
  "clientId": "...", "redirectUri": "https://...", "codeChallenge": "...", "state": "...",
  "name": "Muhasebe asistanım",
  "categories": ["FINANCE", "OPERATIONS"],
  "writeTools": ["fatura_taslagi_yaz", "satir_eslemesi_oner"],
  "days": 30
}
```

`name` 1-60 karakter; verilmezse asistanın kendi adı yazılır. Yanıt değişmedi: `{ "redirectTo": "https://..." }`.

### `POST /ai/connections`

`{ "name": "Depo", "days": 30, "categories": ["OPERATIONS"], "writeTools": [] }`. Yanıt değişmedi (`token` yalnız bir kez döner).

## 2. Araç başına yazma izni

`writeTools` verilirse yazma iznini o belirler: boş dizi yalnız okur, dolu dizi seçilen araçları açar. Verilmezse eski `write: true` alanı geçerlidir ve klasik beş aracı açar.

`PUT /ai/connections/:id/write`:

```json
{ "enabled": true, "tools": ["vardiya_taslagi_yaz"] }
```

`tools` verilmezse seçim değişmez, yalnız açılıp kapanır (bugünkü anahtar). Yanıt: `{ "ok": true, "writeEnabled": true, "writeTools": ["vardiya_taslagi_yaz"] }`.

| Araç | `kind` | Onay |
|---|---|---|
| `fatura_taslagi_yaz` | `INVOICE_DRAFT` | Taslak yazılır |
| `tahsilat_taslagi_yaz` | `COLLECTION_DRAFT` | Taslak yazılır |
| `vardiya_taslagi_yaz` | `SHIFT_DRAFT` | Taslak yazılır |
| `cari_kart_oner` | `PARTY_CREATE` | Panelde onay bekler |
| `cari_kart_guncelleme_oner` | `PARTY_UPDATE` | Panelde onay bekler |
| `satir_eslemesi_oner` | `LINE_MATCH` | Panelde onay bekler |
| `stok_kalemi_oner` | `STOCK_ITEM` | Panelde onay bekler |
| `stok_kategorisi_oner` | `STOCK_CATEGORY` | Panelde onay bekler; içi boşsa geri alınır |
| `recete_oner` | `RECIPE` | Panelde onay bekler. Yalnız reçetesi olmayan satış ürünü (`urunAnahtari`) ya da yarı mamul (`yariMamulId`); var olanın üstüne yazmaz, onaydan sonra elle değişen reçete geri alınmaz |
| `satir_eslemesi_guncelle_oner` | `LINE_MATCH_UPDATE` | Panelde onay bekler. Yalnız verilen alanlar değişir, tedarikçi değişmez; stok kartı değişiyorsa birim ve çarpan da istenir. Ayrıntıda eski ve yeni değer yan yana gelir |
| `satir_eslemesi_kaldir_oner` | `LINE_MATCH_REMOVE` | Panelde onay bekler; kural arşive gider, geri alınınca döner |
| `stok_maliyeti_oner` | `STOCK_COST` | Panelde onay bekler. Gün öneride belli olur. Kartta daha yeni maliyet varsa yalnız geçmişe yazılır ve ayrıntıda söylenir (`historyOnly`). Geri alma maliyet kaydını iptal eder |
| `recete_guncelle_oner` | `RECIPE_UPDATE` | Panelde onay bekler. Ana malzemelerin yeni tam listesi; seçenek malzemeleri, satış fiyatı ve ek maliyetler kalır. Yazılmayan fire oranı kayıtlı değerinde kalır ve ayrıntıda görünür. Sürümle yönetilen reçetede öneri kabul edilmez |
| `secenek_recetesi_oner` | `OPTION_RECIPE` | Panelde onay bekler. Boy, çeşit ya da ekstranın malzemeleri; grubu kullanan bütün ürünlerin reçetesine yazılır (`items`). Boş liste malzemeleri kaldırır. Geri alınca her ürün kendi eski malzemesine döner |

- Reçete ya da seçenek öneriden sonra elle değiştiyse onay `409 AI_WRITE_STALE`, onaydan sonra değiştiyse geri alma `409 AI_WRITE_LOCKED` döner. Kimlikler `kayit_ara` `tur: "recete"` ve `"secenek"` ile, şimdiki malzemeleriyle birlikte bulunur.
- Eşleşme öneriden sonra elle değiştiyse onay `409 AI_WRITE_STALE` döner, öneri beklemede kalır; onaydan sonra değiştiyse geri alma `409 AI_WRITE_LOCKED`. Var olan eşleşmenin kimliği `kayit_ara` `tur: "esleme"` ile bulunur.
- Önceden açılmış bağlantılar ilk beş aracı korur; sonrakiler onlara kendiliğinden açılmaz, kişi ayrıca seçer.
- Kimlik araması (`kayit_ara`) seçilmez, en az bir araçla birlikte gelir ve yalnız o araçların gerektirdiği türleri arar.
- Kişi kendisinin kullanamadığı aracı kendi bağlantısına veremez: `403 AI_WRITE_TOOL_DENIED`. Yönetici başkasının bağlantısını değiştirebilir; araç yine sahibinin yetkisiyle çalışır.
- `enabled: true` ile boş `tools`: `400 AI_WRITE_TOOL_REQUIRED`.

## 3. Bağlantı listesi ve ad: `GET /ai/connections`, `PATCH /ai/connections/:id`

Satıra eklenen alanlar:

| Alan | Anlamı |
|---|---|
| `allCategories` | Bütün gruplar açık. `false` ise yalnız `categories` |
| `writeTools` | İzinli araçlar. `writeEnabled` yanlışken de doludur: anahtar açılınca geçerli olacaklar |
| `approvedBy` | `{ membershipId, name, at }`; yalnız `AI_MANAGE` iznine dolu gelir, ötekilere `null` |

Ad: `PATCH /ai/connections/:id` `{ "name": "Depo asistanı" }`, yanıt güncel satır. Kişi kendi bağlantısını, yönetici hepsini değiştirir; başkası `404` alır. İşlem geçmişine "Dış asistan bağlantısının adı değişti" olarak eski ve yeni adla düşer.

## 4. Satır eşlemesi ve stok kartı önerisi

Öneriler bugünkü yazma listesindedir (`GET /ai/write-actions`) ve aynı uçlarla onaylanır, reddedilir, geri alınır (`POST /ai/write-actions/:id/approve | reject | undo`). Onaylanmadan hiçbir kayıt açılmaz. Sunucu yazamayacağı öneriyi (olmayan kart, dolu ad, başka işletme) baştan geri çevirir, listeye düşmez.

`details` bu iki türde dolu, ötekilerde `null` gelir; kimlikler ada çevrilmiştir ve onay kartında alt alta gösterilir:

```json
{
  "kind": "LINE_MATCH", "kindLabel": "Fatura satırı eşlemesi", "status": "PENDING",
  "summary": "Fatura satırı eşleme önerisi: \"UN TİP 550 25 KG\" -> Un",
  "details": [
    { "field": "businessId", "label": "İşletme", "value": "Merkez Kafe" },
    { "field": "lineText", "label": "Fatura satırı", "value": "UN TİP 550 25 KG" },
    { "field": "supplierPartyId", "label": "Tedarikçi", "value": "Değirmen Un" },
    { "field": "productId", "label": "Stok kartı", "value": "Un" },
    { "field": "unitId", "label": "Birim", "value": "Kilogram" },
    { "field": "multiplier", "label": "Çarpan", "value": "25" }
  ]
}
```

Tedarikçi "Bütün tedarikçiler" ise kural her tedarikçiye uygulanır; ekran bunu vurgular.

| Geri alma | Sonuç |
|---|---|
| Satır eşlemesi | Kural arşive gider; önceden kesilmiş faturalar değişmez |
| Satır eşlemesi, onaydan sonra elle değiştirilmiş | `409 AI_WRITE_LOCKED` |
| Stok kartı | Kart arşive gider |
| Stok kartının bakiyesi var | `409`, ileti nedeni söyler; işlem uygulanmış kalır |
| Kayıt silinmiş | `409 AI_WRITE_GONE` |

Onaylayan ve geri alan kişinin kendi yetkisi aranır: satır eşlemesi `INVOICE_CREATE`, stok kartı `STOCK_MANAGE`; ikisi de Stok modülü ister.

## 5. Yazma kaydı süzgeci: `GET /ai/write-actions`, `GET /ai/write-actions/export`

İki uç aynı süzgeçleri alır ve aynı satırları verir; dosya artık beş bin satırda kesilmez. Ekran dosyayı listede seçili süzgeçlerle ister.

| Parametre | Açıklama |
|---|---|
| `from`, `to` | Önerinin günü, `YYYY-AA-GG`, İstanbul saatiyle, iki uç dahil; biri boş olabilir |
| `kind` | Yukarıdaki `kind` değerlerinden biri |
| `decidedById` | Onaylayan ya da reddeden kişinin üyeliği |
| `status`, `connectionId`, `all`, `page`, `pageSize` | Eskisi gibi |

Yanıta eklenenler: `kinds: [{ key, label }]` ve `deciders: [{ id, name }]` süzgeç kutularının seçenekleridir; `deciders` yalnız kişinin görebildiği kayıtlardan gelir. Geçersiz tarih, ters aralık ve bilinmeyen tür `400` döner. `kindLabel` ve `statusLabel` artık istek dilindedir.

## 6. Çağrı kaydı: `GET /ai/connections/calls`

| Parametre | Açıklama |
|---|---|
| `from`, `to` | Gün, İstanbul saatiyle, iki uç dahil. Boşsa son 30 gün; en çok 366 gün |
| `connectionId` | Tek bağlantı; başkasınınki `404` |
| `result` | `ok` ya da `error` |
| `tool` | Aracın adı, tam |
| `all` | `true`: hesabın bütün bağlantıları, `AI_MANAGE` ister (`403`) |
| `page`, `pageSize` | `pageSize` 1-100, varsayılan 50 |

```json
{
  "from": "2027-03-09", "to": "2027-03-10", "page": 1, "pageSize": 50,
  "total": 135, "errors": 2,
  "days": [{ "day": "2027-03-09", "calls": 3, "errors": 0 }, { "day": "2027-03-10", "calls": 132, "errors": 2 }],
  "items": [{
    "id": "uuid", "connectionId": "uuid", "connectionName": "Depo", "personName": "Ayşe Kaya",
    "method": "tools/call", "tool": "critical_stock", "ok": false, "error": "Araç hata döndürdü",
    "durationMs": 41, "createdAt": "2027-03-10T09:00:00.000Z"
  }]
}
```

`days` aralıktaki her günü taşır (çağrısız gün sıfırdır), süzgeçle birlikte değişir ve toplamı `total` ile aynıdır. `tool` boşsa çağrı araç çağrısı değildir (`tools/list` gibi). `GET /ai/connections` içindeki `recentCalls` eskisi gibi son 30 çağrıdır.

## Hata kodları

| Kod | Durum | Ne zaman |
|---|---|---|
| `AI_CATEGORY_REQUIRED` | 400 | Veri grubu seçilmedi |
| `AI_CATEGORY_CONFLICT` | 400 | Hem hepsi hem tek tek grup seçildi |
| `AI_WRITE_TOOL_REQUIRED` | 400 | Yazma açık, araç yok |
| `AI_WRITE_TOOL_DENIED` | 403 | Kişi seçtiği aracı kendisi kullanamıyor |
| `AI_CONNECT_DENIED` | 403 | Yazmayı açan kişinin ya da çağrı yapan bağlantının sahibinin bağlama izni yok |
| `AI_WRITE_STATE` | 409 | Öneri bu arada karara bağlandı; liste yenilenir |
| `AI_WRITE_LOCKED`, `AI_WRITE_GONE` | 409 | Geri alınamaz |

Bağlantı açma ve onay uçlarında izin eksikliği genel `403` yanıtıdır.

## 7. Yenilikler: `GET /ai/connections` içindeki `changes`

`[{ "key": "STOCK_WRITES", "at": "2026-12-30", "tools": [{ "name": "recete_oner", "title": "...", "needsApproval": true }] }]`, en yenisi üstte. Araçlar kişinin verebilecekleriyle sınırlıdır; hiçbiri kalmazsa satır gelmez. `tools` boşsa yenilik araçla ilgili değildir. Ekran metni `key` değerinden seçilir, tanımadığı anahtarı göstermez. Alan yoksa bölüm çizilmez. Yeni yazma aracı ekleyen `apps/api/src/ai/assistant-changes.ts` listesine de yazar; birim testi eksik aracı söyler.
