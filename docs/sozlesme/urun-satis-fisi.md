# Kasadan ürün satış listesi

Taslak sözleşme. "Denetim düzeltmeleri" bölümü altındaki metne göre önceliklidir.

Kasadaki X raporuna iki bölüm eklenir: kategoriye göre ürün ürün satış listesi ve kurye özeti. İkisi de ekranda görünür ve kasanın fiş yazıcısından basılır.

Sunucu: `GET /pos/reports/x` yanıtına üç isteğe bağlı alan (`applied`, `products`, `couriers`) eklenir. Yazdırma için yeni bir uç açılır: `POST /pos/reports/x/print`. Bu uç istek kimliğiyle çalışır, aynı istek iki kez gelirse ikinci fiş basılmaz.

Veri: Yeni tablo ve göç yok. Tutarlar satış kaydından (`sale_items`), seçenek ve gerçek iade adedi adisyon satırı ile iade belgesinden okunur.

Rakiplere göre fazlası:
- Ürün listesi aynı aralığın X cirosuna kuruşu kuruşuna bağlanır. Servis ücreti, iade ve ciro dışı satış ayrı satırda görünür, fark varsa gizlenmez.
- İade ve ikram ayrı yazılır.
- Ücretsiz seçenekler de ürünün altında sayılır.
- Kategori seçilerek kısa fiş alınır.
- Kuryenin eldeki ve devrettiği nakdi aynı fişte durur.
- 58 ve 80 mm kâğıtta uzun ad kesilmez, alt satıra geçer.

Yetki bugünkü X raporuyla aynıdır: `POS_REPORTS_VIEW`. Bu çalışma yalnız kod okunarak yapıldı; hiçbir şey çalıştırılmadı.

## Denetim düzeltmeleri

- **medium:** The design fits the code but assumes one drawer per branch. When cok-kasa adds several tills, the product list and the courier slip need to know which till or part they cover, and the courier's handed-over cash must match the drawer movement. **Yapılacak:** Build the list and slip as functions that take a time range and an optional sessionId. Do not expose sessionId until cok-kasa slice 5. Keep the lists outside close(), so a print error can never stop a day end. X printing has no request id today; add one so a retry does not print twice.

## Kurallar

- Raporu yalnız 'Satış ekranı ve kasa raporlarını gör' izni olan kişi görür ve yazdırır. Ek izin yoktur.
- Aralık X raporuyla aynıdır: 'Vardiyam' ya da süzgeçli şube günü. Liste ve ciro aynı fişlerden hesaplanır.
- Yalnız kapanmış fişler sayılır. Açık adisyondaki ürün listeye girmez, bu ekranda yazar.
- Ürünler kategoriye göre gruplanır. Kategoriler ve ürünler net tutara göre çoktan aza, eşitse ada göre sıralanır. Kategorisi olmayan ürün 'Kategorisiz' altındadır.
- Kategori ve ürün adı satış anındaki kayıttır. Ürün başka kategoriye taşınmışsa iki kategoride ayrı görünür.
- 'Satış' tutarı indirim düşülmüş, KDV dahil tutardır. Ürünün ücretli seçenekleri bu tutara dahildir.
- Ürün adedi yalnız ürünü sayar. Seçenekler ürünün altında ayrı adetle yazılır, ürün adedine katılmaz. Üstteki 'Ürün adedi' kartı ayrı satır olan seçenekleri de saydığı için daha büyük olabilir. Bu ekranda bir cümleyle söylenir.
- Ücretsiz seçenekler de adetle görünür, tutarı ₺0,00'dır. Porsiyon farkı ürünün fiyatındadır, porsiyon satırında tutar yazmaz.
- Menü satışında menünün içindeki ürünler kendi adıyla ve payına düşen tutarla görünür. Menünün tamamı iade edilirse iade menünün adıyla, satış adedi 0 olan bir satırda görünür.
- İade satış adedinden sessizce düşülmez. 'İade' adedi ve tutarı ayrı yazar. Net tutar = satış − iade. Bugün iade edilen dünkü ürün bugünün listesinde yalnız iade olarak görünür.
- Stoğa geri alınmayan iadenin de gerçek adedi yazılır.
- Tam iadede geri verilen servis ücreti ürünlerin iade tutarına paylaştırılmıştır. Bu yüzden bir ürünün iadesi satışından biraz büyük olabilir.
- İkram ve ödenmez satış adede girer, tutarı 0'dır. Kaçının ikram olduğu ayrıca yazılır.
- Tartılı ürün kg, diğerleri adet yazılır. Kategori toplamında kg ile adet toplanmaz, ikisi ayrı gösterilir.
- Liste sonunda ciroya geçiş yazar: ürün satışı − iade + servis ücreti − ciro dışı = ciro. Fark sıfır değilse 'Fark' satırı uyarı renginde görünür, yazdırma engellenmez.
- İki kasiyerin birlikte tahsil ettiği fiş iki kasiyerin vardiya listesinde de tam görünür. Kasiyer listeleri toplanıp şube toplamı yapılmaz. Bu not kişi süzgeci varken ekranda ve fişte yazar.
- Kurye bölümü yalnız teslim edilmiş ve kapanmış siparişleri tutara katar. Müşterinin gelip aldığı siparişler kurye bölümüne girmez.
- 'Vardiyam' görünümünde kurye bölümü, vardiya süresinde şubenin bütün kuryelerini gösterir. Süzgeçte kişi seçilmişse yalnız o kişinin kendi teslimatları görünür.
- Kurye tahsilatı nakit, kart ve çevrimiçi olarak ayrılır. Üçünün toplamı teslimat tutarına eşittir.
- 'Eldeki nakit' kuryenin açık vardiyasında henüz devretmediği tutardır ve rapor anına aittir. 'Devredilen nakit' bu aralıkta kapanan vardiyaların nakdidir. Vardiya aralıktan önce başladıysa bu iki tutar aralıktaki nakit teslimattan farklı olabilir.
- Kasada yapılan iade kuryenin nakdini azaltmaz. Kurye satırında ayrıca 'İade' olarak yazar.
- Terminal seçiliyken kurye nakdi terminale bölünemez. Bu iki tutar '—' görünür.
- Dış kurye firması, platform kuryesi ve kuryesi seçilmemiş teslimatlar ayrı satırdadır, nakit devri tutulmaz.
- Fiş, ekranda en son gösterilen süzgeçle basılır. Sonradan değiştirilen ama uygulanmamış süzgeç kullanılmaz. Tutarlar baskı anında yeniden hesaplanır, fişte baskı saati yazar.
- Fiş kasanın kendi fiş yazıcısına, seçili değilse şubenin varsayılan yazıcısına gider.
- Aynı yazdırma isteği iki kez gelirse tek fiş çıkar. Düğmeye yeniden basmak yeni fiştir.
- Kâğıtta uzun ürün adı kesilmez, alt satıra geçer. Tutar ilk satırda sağdadır.
- Bir rapor fişi en çok 600 satırdır. Daha uzunsa kategori seçmesi ya da seçenekleri kapatması istenir.
- Ürün ve kurye bölümlerinin başlıkları seçilen kasa dilinde basılır: Türkçe, İngilizce, Felemenkçe ve Özbekçe. Rusça, Lehçe, Rumence ve Sırpça seçiliyse İngilizce basılır, çünkü birçok fiş yazıcısı bu harfleri basamaz. Ürün adları kayıtlı adıyla kalır.
- X özetinin kendi başlıkları bugünkü gibi Türkçe basılır.

## Uçlar

### GET /pos/reports/x

- **İstek:** Değişmez. Başlıklar: `Authorization: Bearer <cihaz jetonu>`, `X-Pos-Session: <personel oturumu>`. Sorgu: `scope=shift|branch`, `from` ve `to` (şube saati, `YYYY-MM-DDTHH:mm`), `memberId` (uuid), `terminalId` (uuid), `print=yes`. Örnek: `/pos/reports/x?scope=branch&from=2026-12-21T06:00&to=2026-12-22T06:00`. `print=yes` eski ekranlar için aynen kalır, yeni ekran kullanmaz.
- **Yanıt:** 200. Bugünkü bütün alanlar aynı kalır, üst düzeye üç alan eklenir. Tutarlar kuruş (tam sayı), adetler en çok 3 ondalıklı sayı.

```json
{
  "applied": { "scope": "branch", "memberName": null, "terminalName": null },
  "products": {
    "pieces": 124,
    "kg": 1.25,
    "categories": [
      {
        "name": "Sıcak içecekler",
        "pieces": 124, "kg": 0,
        "total": 529000, "returnedTotal": 9500, "net": 519500,
        "products": [
          { "name": "Latte", "unit": "PIECE", "quantity": 40, "treatQuantity": 2, "total": 361000, "returnedQuantity": 1, "returnedTotal": 9500, "net": 351500,
            "options": [
              { "group": "Süt", "name": "Yulaf sütü", "quantity": 12, "total": 12000 },
              { "group": "Ekstra", "name": "Ekstra shot", "quantity": 7, "total": 7000 }
            ] },
          { "name": "Çay", "unit": "PIECE", "quantity": 84, "treatQuantity": 0, "total": 168000, "returnedQuantity": 0, "returnedTotal": 0, "net": 168000, "options": [] }
        ]
      },
      {
        "name": "Kuruyemiş", "pieces": 0, "kg": 1.25, "total": 52500, "returnedTotal": 0, "net": 52500,
        "products": [ { "name": "Kuru kayısı", "unit": "KG", "quantity": 1.25, "treatQuantity": 0, "total": 52500, "returnedQuantity": 0, "returnedTotal": 0, "net": 52500, "options": [] } ]
      }
    ],
    "reconcile": { "items": 581500, "returned": 9500, "service": 20000, "nonRevenue": 5000, "revenue": 587000, "difference": 0 }
  },
  "couriers": {
    "rows": [
      { "kind": "MEMBER", "index": 1, "name": "Ahmet Kaya", "delivered": 12, "total": 480000, "cash": 200000, "card": 130000, "online": 150000, "returnedTotal": 0, "failed": 1, "active": 2, "averageMinutes": 34, "cashOnHand": 200000, "cashHandedOver": 0 },
      { "kind": "CARRIER", "index": 2, "name": "MaxiJett", "delivered": 3, "total": 90000, "cash": 0, "card": 0, "online": 90000, "returnedTotal": 0, "failed": 0, "active": 0, "averageMinutes": 41, "cashOnHand": null, "cashHandedOver": null }
    ],
    "totals": { "delivered": 15, "total": 570000, "cash": 200000, "card": 130000, "online": 240000, "returnedTotal": 0, "failed": 1, "active": 2, "cashOnHand": 200000, "cashHandedOver": 0 }
  }
}
```

Alan anlamları:
- `unit`: `PIECE` | `KG` | `LODGING` (gece). LODGING `pieces` toplamına girer.
- `quantity` ikramı içerir, iadeyi düşmez. `total` ücretli seçenekleri içerir. `net = total - returnedTotal`.
- `options[].group` boş olabilir (`null`).
- `reconcile.revenue` = yanıttaki `revenue`. `difference = revenue - (items - returned + service - nonRevenue)`.
- `couriers.rows[].kind`: `MEMBER` | `CARRIER` | `PLATFORM` | `UNASSIGNED`. PLATFORM adı 'Platform kuryesi', UNASSIGNED adı 'Kurye seçilmemiş' gelir, ekran `kind` ile çevirir.
- `averageMinutes` teslimat yoksa `null`. `cashOnHand` ve `cashHandedOver` MEMBER dışındaki satırlarda ve `terminalId` süzgecinde (satırda ve toplamda) `null`.
- `index` yalnız liste anahtarıdır, rapora özeldir. Üyelik kimliği yanıtta yoktur.
- `applied.memberName`: `scope=shift` ise oturumdaki kişi (ya da seçilen kişi), `scope=branch` ise seçilen kişi veya `null`.
- Satış yoksa `categories: []`, teslimat ve açık kurye vardiyası yoksa `rows: []`.
- **Hatalar:** Bugünkü hatalar aynı.
- 401 `POS_TERMINAL_NOT_PAIRED`, 401 `POS_SESSION_REQUIRED`
- 403 `ACCOUNT_READ_ONLY`, 403 `ACCOUNT_SUSPENDED`, 403 `POS_BRANCH_CLOSED`
- 403 kodsuz: 'Bu şube yetki alanınızda değil.' (`POS_REPORTS_VIEW` yok)
- 400 kodsuz: 'Şube saatini girin.' ve 'Geçerli bir tarih aralığı seçin (en çok 92 gün).'
- **Yetki:** `POS_REPORTS_VIEW` (terminalin şubesi) ve geçerli personel oturumu.
- **Uyumluluk:** Yalnız alan eklenir. Eski ekran yeni alanları yok sayar. Yeni ekran `products` ya da `couriers` yoksa (eski yerel sunucu) o sekmeyi göstermez.

### POST /pos/reports/x/print

- **İstek:** Başlıklar GET ile aynı. Gövde (fazladan alan 400 verir):

```json
{
  "clientRequestId": "5f0c0f7e-3c0b-4f0e-9d55-0d6a3f0f6a11",
  "sections": ["PRODUCTS", "COURIERS"],
  "scope": "branch",
  "from": "2026-12-21T06:00",
  "to": "2026-12-22T06:00",
  "memberId": null,
  "terminalId": null,
  "categories": ["Sıcak içecekler"],
  "options": true,
  "language": "tr"
}
```

- `clientRequestId`: zorunlu, uuid. Her düğme basışında yeni üretilir, ağ hatasında aynı kimlikle yeniden gönderilir.
- `sections`: zorunlu, tekrarsız 1-3 öğe: `SUMMARY` (bugünkü X fişi), `PRODUCTS`, `COURIERS`. Baskı sırası her zaman SUMMARY, PRODUCTS, COURIERS.
- `scope`: zorunlu, `shift` | `branch`. `from`, `to`, `memberId`, `terminalId`: isteğe bağlı, GET ile aynı anlam, boşsa gönderilmez ya da `null`.
- `categories`: isteğe bağlı, en çok 50 ad, her biri en çok 200 karakter. Yanıttaki `categories[].name` aynen gönderilir. Yalnız PRODUCTS bölümünü daraltır. Boş ya da yoksa hepsi. Listede artık olmayan ad yok sayılır.
- `options`: isteğe bağlı, varsayılan `true`. `false` ise seçenek satırları basılmaz, tutarları üründe kalır.
- `language`: isteğe bağlı, `tr|en|nl|ru|uz|pl|ro|sr`, varsayılan `tr`.
- **Yanıt:** 200:

```json
{
  "clientRequestId": "5f0c0f7e-3c0b-4f0e-9d55-0d6a3f0f6a11",
  "jobId": "b2f1d6a0-7a43-4f0b-8e6c-9c1a1c2f7a10",
  "status": "PENDING",
  "duplicate": false,
  "printerName": "Kasa yazıcısı",
  "language": "tr"
}
```

- `status`: `PENDING` | `DISPATCHED` | `PRINTED` | `FAILED` | `CANCELLED`. 200 fişin çıktığı anlamına gelmez, kuyruğa alındığı anlamına gelir.
- `duplicate: true`: bu kimlikle iş zaten vardı, yeni fiş basılmadı, var olan işin durumu döndü.
- `language`: başlıklarda kullanılan dil. `ru`, `pl`, `ro`, `sr` istenirse `en` döner.
- **Hatalar:** - 400 kodsuz: gövde doğrulama hatası (`message` metin listesi), 'Şube saatini girin.', 'Geçerli bir tarih aralığı seçin (en çok 92 gün).'
- 400 `POS_NO_BILL_PRINTER`: 'Şubede varsayılan (adisyon) yazıcısı yok. Panelden bir yazıcıyı varsayılan yapın.' (var olan kod ve metin)
- 422 `POS_REPORT_EMPTY`: 'Bu aralıkta yazdırılacak kayıt yok.' (SUMMARY istenmemiş ve istenen bölümlerin hepsi boş)
- 422 `POS_REPORT_TOO_LONG`: 'Liste bir fiş için çok uzun ({satir} satır, en çok {sinir}). Kategori seçin ya da seçenekleri kapatın.' Gövdede ayrıca `lines` (sayı) ve `limit` (600).
- 401 ve 403: GET ile aynı.
- Hata biçimi: `{ "statusCode": 422, "code": "POS_REPORT_TOO_LONG", "message": "…", "lines": 742, "limit": 600 }`. Hatada iş açılmaz ve hareket kaydı yazılmaz.
- **Yetki:** `POS_REPORTS_VIEW` (terminalin şubesi) ve geçerli personel oturumu.
- **Uyumluluk:** Yeni uç. Eski sunucuda 404 döner. Ekran, X yanıtında `products` yoksa bu ucu çağırmaz, bugünkü `GET …&print=yes` yolunu kullanır.

### GET /pos/print/requests/:clientRequestId

- **İstek:** Değişmez. POST'ta gönderilen `clientRequestId` ile çağrılır. Rapor işi kuyruğa `req:<clientRequestId>` anahtarıyla yazıldığı için bu var olan uç sonucu verir.
- **Yanıt:** 200, var olan biçim: `{ "clientRequestId": "…", "status": "PRINTED", "errorCode": null, "error": null, "noBridge": false, "duplicate": false, "jobs": [ … ] }`. Ekran yalnız `status`, `noBridge`, `errorCode` ve `error` alanlarını kullanır.
- **Hatalar:** 404: istek sunucuya ulaşmamış. 401 ve 403 aynı.
- **Yetki:** Var olan uçtaki gibi terminal ve personel oturumu.
- **Uyumluluk:** Değişiklik yok.

### GET /pos-admin/drawers/:id

- **İstek:** Değişmez (`from`, `to`, `memberId`, `terminalId`).
- **Yanıt:** `stats` içine aynı `products` ve `couriers` alanları eklenir (`applied` eklenmez). Biçim GET /pos/reports/x ile birebir aynıdır.
- **Hatalar:** Değişmez.
- **Yetki:** `POS_REPORTS_VIEW`.
- **Uyumluluk:** Yalnız alan eklenir. Panelde fiş yazdırma düğmesi yoktur, var olan 'Yazdır / PDF' kalır.

## Adımlar

- 1. Sunucu, ürün listesi: `products` ve `applied` alanları, birim testleri, panel yanıtı. Ekranda görünmez, tek başına yayımlanabilir.
- 2. Ekran, 'Ürünler' görünümü: kategori çipleri, arama, seçenek, iade, ikram ve ciroya geçiş; yedi ek dil karşılığı. Kasada ve panelde görünür.
- 3. Ürün listesini yazdırma: `POST /pos/reports/x/print` (SUMMARY ve PRODUCTS), 32/42/48 fiş düzeni, fiş dilleri, tek fiş güvencesi ve yazdırma penceresi. simpra-rapor-personel-31 burada kapanır.
- 4. Kurye bölümü: `couriers` alanı, 'Kuryeler' görünümü ve COURIERS baskısı. simpra-rapor-personel-32 ve simpra-satis-68 burada kapanır.
- 5. İzleme sonrası: yeni ekranlar yaygınlaşınca eski `GET …&print=yes` yolunu kaldırma. Ayrı ve isteğe bağlı iş.

## Sunucu işleri

- report.ts `sales()`: `items.select` içine `name`, `note`, `treat` ekle. Başka tüketicilerin sonucu değişmez.
- Yeni dosya apps/api/src/pos/drawer/report-lists.ts içinde saf işlev `productList(rows, optionLines, refundDocs, units)` yaz. Girdi `report()` çıktısındaki `rows` olduğundan süzgeç ve ciro aynı kalır. Anahtar: kategori + (`productKey` ya da ad).
- Seçenek satırlarını tek parametreli SQL ile oku: `pos_tickets t JOIN pos_ticket_lines l JOIN pos_ticket_lines p ON p.id = l.parent_line_id AND p.account_id = l.account_id`, koşullar `t.branch_id`, `t.closed_at >= from AND < to`, `l.removed_at IS NULL`, `l.kind IN ('OPTION','PORTION')`. Alanlar: ticket_id, name, group_name, product_key, quantity, parent adı ve parent product_key. Sonucu `rows` içindeki SALE fişlerine göre süz.
- Bir satış kaleminin seçenek sayılması için iki koşul birlikte aranır: `note` ilk 300 karakterde '<üst ürün adı> seçeneği' ve aynı adisyonda aynı `product_key` ile o ada sahip üst satırın seçenek satırı var. İkisi yoksa kalem normal ürün satırıdır. Böylece para hiçbir durumda kaybolmaz.
- Seçenek adedi adisyon satırından, tutarı satış kaleminden gelir. PORTION ve ücretsiz seçenek tutarı 0'dır.
- İade tutarı RETURN satışının kalemlerinden gelir. İade adedi `pos_refunds` kaydından gelir (`saleId` RETURN satışına eşit, `lines[].productKey`, `lines[].quantity`). Belge yoksa satış kaleminin adedi kullanılır. `pos_refunds` sorgusunu kimlik listesi yerine `sales` birleşimi ve tarih aralığıyla yap, 92 günde parametre sınırına takılmasın.
- `unit`: `pos_menu_items` içinde `saleUnit` değeri PIECE olmayan ürünlerden `productKey` eşlemesiyle bulunur.
- `reconcile` değerlerini aynı `rows` üzerinden hesapla. Toplamlar `money()` sınır denetiminden geçsin.
- Aynı dosyada `courierList(tx, p, { memberId, terminalId })` yaz. Teslimat: `status='DELIVERED'`, `courier <> 'PICKUP'`, adisyonun `closedAt` değeri aralıkta, istenirse `ticket.terminalId`. Tutar `ticket.total`, tür `paymentChannel`. Grup: `shift.membershipId`. Vardiyasızda `courier` değerine göre CARRIER (`LABELS`), PLATFORM ya da UNASSIGNED.
- `failed`: aralıkta kapanan FAILED teslimatlar. `active`: şu an CALLED, HANDOVER ya da ARRIVED olanlar. `cashOnHand`: açık vardiyaların `cash` toplamı. `cashHandedOver`: `closedAt` aralıkta olan vardiyaların `cash` toplamı. `returnedTotal`: aralıktaki RETURN satışlarının adisyonu bu kuryenin teslimatıysa tutarı. Ortalama süre Kurye hesabındaki formülle: oluşturma → tamamlanma.
- Aynı adlı kuryeler için `staffLabels` işlevini dışa aç ve kullan. Üyelik kimliğini yanıta koyma.
- Kurye bölümüne `memberId` yalnız kullanıcı süzgeçte kişi seçtiyse geçir. `scope=shift` içindeki varsayılan `ctx.membershipId` buraya geçmez.
- drawer.service.ts: `x()` içindeki kapsam ve aralık hesabını `private async collect(tx, ctx, query, now)` olarak ayır. `x()` ve yeni `printX()` bunu kullanır. `panel()` da iki listeyi `stats` içine ekler. `close()` (Z) listeleri hesaplamaz.
- drawer.dto.ts: `ReportPrint` sınıfı ekle (sözleşmedeki alanlar, `ArrayUnique`, `ArrayMinSize(1)`, `ArrayMaxSize(50)`, `IsIn(POS_LANGUAGES)`). Uç `@Post('reports/x/print') @HttpCode(200)`.
- `printX()` sırası: yetki (`coveredBranch` POS_REPORTS_VIEW) → `req:<clientRequestId>` işi bu şubede varsa onu `duplicate: true` ile dön → `billPrinter(tx, ctx)` → raporu hesapla → boş ve uzunluk denetimi → `queue.enqueue` (kind REPORT, dedupeKey `req:<id>`) → yalnız `duplicate` değilse 'X' hareket kaydı. `timeoutMs: 20000`.
- print-types.ts: `ReportReceiptData` içine isteğe bağlı `sections`, `scopeLines`, `products`, `couriers`, `withOptions`, `language` ekle. Alanlar yokken X ve Z fişi bayt bayt aynı kalır.
- receipt-render.ts: `sections` varsa işletme şablonunun TITLE ve FOOTER blokları kullanılır, SUMMARY istendiyse CATEGORIES, PAYMENTS ve SUMMARY blokları da basılır. PRODUCTS ve COURIERS alt metinden önce, her zaman basılır. Şablon kataloğuna yeni blok ekleme: özel şablonda kapalı gelirdi.
- Fiş düzeni bütün genişliklerde aynı ve normal puntodadır: kategori adı ve net tutarı kalın satır; `31 x Izgara köfte` ve sağda satış tutarı; girintili `+ 12 x Yulaf sütü` ve tutarı (0 ise tutar yazılmaz); girintili `İkram 2`; girintili `İade 1` ve `-95,00`. KG ürününde `1,25 kg x Kuru kayısı`. Hepsi `Out.row` ile, `money()` kullanılır, ₺ yazılmaz (CP857'de iki harf olup satırı taşırır).
- Başlık altında kapsam satırları: 'Vardiya: <ad>' ya da 'Bütün şube', varsa 'Personel', 'Terminal', 'Kategori' ve 'Baskı: <saat> · <yazdıran>'. Kişi süzgeci varken ortak ödenen fiş notu da basılır.
- Yeni dosya apps/api/src/pos/printing/report-words.ts: tr, en, nl, uz başlıkları. ru, pl, ro, sr için en döner. Metinlerde yalnız CP857'de bulunan harfler kullanılır.
- Yeni hata metinlerini `tmsg` ile yaz, apps/api/src/i18n/locales altındaki altı dile (en, de, fr, es, ru, ar) çevirisini ekle.
- docs/pos-8.md içine kısa kural ve sözleşme bölümü ekle.

## Ekran işleri

- types.ts: sözleşmedeki `applied?`, `products?`, `couriers?` türlerini isteğe bağlı olarak `Stats` içine ekle.
- Report.tsx: 'Kategoriler' düğmesinden önce 'Ürünler', sona 'Kuryeler' düğmesi ekle. `products` yoksa Ürünler, `couriers` yoksa ya da `rows` boşsa Kuryeler görünmez. Açılışta bugünkü 'Kategoriler' seçili kalır.
- Ürünler görünümü: üstte kategori çipleri (çoklu seçim, 'Tümü') ve 'Ürün ara' alanı. Altında her kategori için başlık satırı (adet, kg, net) ve tablo: Ürün, Adet, İade, Satış, Net. Uzun ad `overflowWrap: 'anywhere'` ile kırılır, sayılar sağa yaslıdır.
- Ürünün altında küçük yazıyla seçenekler ('+ 12 × Yulaf sütü · ₺120,00') ve varsa 'İkram 2'. 'Seçenekleri göster' anahtarı ekranı ve fişi birlikte etkiler.
- Tablonun altında ciroya geçiş: 'Ürün satışı', 'İade', 'Servis ücreti', 'Ciro dışı', 'Ciro'. `difference` 0 değilse uyarı: 'Ürün listesi ile ciro arasında ₺X fark var. Kasa uyuşmazlıklarını kontrol edin.' Kategori çipi ya da arama etkinken bu bölüm listenin tamamına aittir, 'Bütün liste' başlığıyla durur.
- Sabit notlar: 'Açık adisyonlar listeye girmez.' ve 'Seçenekler ürün adedine katılmaz.' Kişi süzgeci varken: 'Birden çok kişinin tahsil ettiği fiş her kişinin listesinde tam görünür.'
- Kuryeler görünümü: Kurye, Teslimat, Nakit, Kart, Çevrimiçi, Toplam, İade, Ortalama süre, Eldeki nakit, Devredilen nakit. `null` değer '—'. `failed` ve `active` adın altında '1 teslim edilemedi · 2 yolda'. Not: 'Eldeki nakit rapor anındaki tutardır.'
- Drawer.tsx: son başarılı X isteğinin parametrelerini `applied` durumunda sakla (yalnız gerçekten gönderilenler). 'Yazdır' düğmesi küçük bir pencere açar: 'Özet', 'Ürün listesi', 'Kurye özeti' kutuları (açık görünüme göre önceden seçili), seçili kategoriler ve 'Seçenekleri yazdır'. Süzgeç değişmiş ama uygulanmamışsa pencerede 'Fiş, ekrandaki son sonuca göre basılır.' yazar.
- Rapor hiç yüklenmemişken 'Yazdır' kapalıdır. İstek sürerken düğme kapalıdır.
- Yazdırma: `newOpId()` ile kimlik üret, `api.drawer.post('/reports/x/print', body)`. Ağ hatasında 'Yeniden dene' aynı kimlikle gönderir. Başka her basış yeni kimliktir. `products` alanı yoksa eski GET yolunu kullan.
- Kuyruk iletisi: 'Rapor {yazıcı} yazıcısına gönderildi.' Ardından `/print/requests/:id` 2 saniye arayla en çok 5 kez sorulur. PRINTED: 'Rapor yazdırıldı.' FAILED: gelen `error`. `noBridge`: 'Yazıcı bağlantısı yok. Fiş bağlantı gelince basılacak.' Hâlâ bekliyorsa ilk ileti kalır.
- 422 `POS_REPORT_TOO_LONG` gelince pencere açık kalır, sunucu iletisi ve kategori çipleri görünür.
- Boş durumlar: 'Bu aralıkta ürün satışı yok.' Aramada: 'Bu ada uyan ürün yok.'
- Her yeni metin `t('Türkçe', 'English')` ile yazılır ve terminalWords.ts içine nl, ru, uz, pl, ro, sr karşılığı eklenir. Ürün ve kategori adları çevrilmez. Fiş İngilizceye düşecekse pencerede 'Fiş başlıkları İngilizce basılır.' yazar.
- Klavye ve ekran okuyucu: çiplerde `aria-pressed`, tablolarda `aria-label` ('Ürün satışları', 'Kurye özeti'), iletilerde `role="status"`, hatada `role="alert"`. Dar ekranda tablo yatay kayar, ürün adı sütunu en az 140 px'dir.

## Testler

- Sunucu birim (report-lists.spec.ts): indirimli, ikramlı ve ücretli seçenekli satışta ürün toplamı seçeneği içerir, seçenek ayrı ürün olmaz, `items` kart 'Ürün tutarı' ile aynıdır.
- Notu elle 'Latte seçeneği' yazılmış normal ürün seçenek sayılmaz, tutarı listede kalır.
- Ücretsiz seçenek ve porsiyon adetle görünür, tutarı 0'dır ve toplamı değiştirmez.
- Stoğa alınmayan 3 adetlik iade `returnedQuantity: 3` verir (satış kalemi adedi 0 iken). İade belgesi yoksa satış kalemine düşülür.
- Dünkü fişin bugünkü iadesi: `quantity: 0`, iade dolu, net eksi. Servis ücretli tam iadede ve ciro dışı üründe `difference` 0'dır.
- Kalemleri fiş toplamını tutmayan bozuk satışta `difference` sıfırdan farklıdır ve rapor hata vermez.
- Menü satışında bileşenler görünür. Tartılı ürün `kg`, konaklama `pieces` toplamına girer.
- Kurye birim: nakit + kart + çevrimiçi = toplam. PICKUP girmez. Açık ve kapanmış vardiya nakdi ayrıdır. Terminal süzgecinde nakit alanları null'dır. Aynı adlı iki kurye ayrı kalır, yanıtta üyelik kimliği yoktur.
- Fiş (receipt-render.spec.ts): ürün ve kurye bölümleri 32, 42 ve 48 sütunda anlık görüntü. 80 karakterlik ad, boşluksuz 60 harfli ad ve 7 haneli tutarda hiçbir satır taşmaz, tutar kaybolmaz.
- Var olan X ve Z anlık görüntüleri değişmez. CATEGORIES bloğu kapalı özel şablonda da istenen ürün listesi basılır.
- Dil: tr, en, nl, uz başlıklarının tamamı CP857 tablosunda karşılık bulur (kesme işareti dahil). ru, pl, ro, sr için `en` döner.
- Uçtan uca (pos-day-end ya da yeni pos-x-print.e2e): izinsiz kasiyer GET ve POST'ta 403 alır. Yetkili kişi yazdırır, iş REPORT türündedir ve kasanın kendi yazıcısına gider.
- Aynı `clientRequestId` art arda ve eşzamanlı iki kez: tek iş, tek 'X' hareket kaydı, ikinci yanıtta `duplicate: true`.
- Vardiya devrinden sonra 'Vardiyam' yalnız devirden sonraki ürünleri verir. Kurye bölümü şubenin bütün kuryelerini gösterir.
- Başka hesabın ve başka şubenin satışı, kuryesi ve yazdırma kimliği görünmez ya da kullanılamaz.
- Hatalar: yazıcı yok 400 `POS_NO_BILL_PRINTER`, boş liste 422 `POS_REPORT_EMPTY`, 600 satırdan uzun 422 `POS_REPORT_TOO_LONG`. Üçünde de iş ve hareket kaydı oluşmaz.
- Kurye uçtan uca (deliveryKit): nakit teslim, vardiya kapama ve iade sonrası satırdaki tutarlar kuruşu kuruşuna doğrudur.
- Eski `GET …&print=yes` çalışmaya devam eder.
- Ekran (Drawer.test.tsx): `products` yokken sekme yok ve eski yazdırma yolu kullanılır. Kategori seçimi istekte `categories` olarak gider. Uygulanmamış süzgeç baskı isteğine girmez. Ağ hatasında aynı kimlik, yeni basışta yeni kimlik gönderilir.
- Ekran: fark uyarısı, boş durum, '—' nakit, FAILED ve `noBridge` iletileri. Yeni metinlerin altı ek dilde karşılığı vardır.

## Riskler

- Seçenek ayrımı satış kalemindeki not metnine ve adisyon satırına dayanır, çünkü `sale_items` üst satırı tutmaz. Not biçimi mirror.ts'de değişirse seçenekler ayrı ürün gibi görünür (para kaybolmaz). İki dosya ortak bir sabit kullanmalı ve test bunu sınamalı.
- Aynı adisyonda adı aynı, anahtarı farklı iki üst ürün varsa ücretli seçenek tutarı ilkine yazılır. Toplam doğru kalır.
- Ciro dışı kategoriden satılan ürün iade edilince bugünkü X cirosu bu iadeyi düşer, çünkü iade kaleminde ciro dışı bilgisi yok (payments.ts:898-913). Liste ciroyla tutar ama ciro eksik kalabilir. Bu mevcut bir sorundur, ayrı işte ele alınmalı.
- Üstteki 'Ürün adedi' kartı ile listenin adedi seçenekler yüzünden farklı olabilir. Kartın anlamı değiştirilmedi, ekranda açıklama var.
- Bir fişi iki kasiyer tahsil ettiyse kişi listeleri toplamı şubeyi aşar. Kural bugünkü X raporundan gelir, not ile açıklanır.
- Kiril, Arap ya da Lehçe harfli ürün adı metin kipindeki yazıcıda '?' çıkar. Bugünkü fişlerde de böyledir. Windows programının resim kipinde sorun yoktur.
- Uzun aralık (92 gün) kasada ağır sorgu olabilir. Seçenek sorgusu tek seferde çalışmalı ve 20 saniye sınırı içinde büyük veriyle ölçülmeli. `pos_tickets.closed_at` için indeks yok, ama var olan rapor da aynı süzgeci kullanıyor.
- 600 satır sınırı, köprünün 60 saniyelik baskı onayına göre seçilmiş güvenli bir tahmindir. Gerçek yazıcıda ölçülmedi.
- Kurye eldeki nakdi anlıktır. Geçmiş bir gün süzülünce bugünkü nakit görünür. Bu yüzden notu fişte de yazılmalı.

## Veri geçişi

Göç yok. Yeni tablo, sütun ya da indeks gerekmez. Var olan tabloların satır güvenliği aynen geçerlidir ve bütün sorgular `db.run` içinde çalışır. Eski satışlar da listelenir. Adisyon satırı bulunmayan eski kayıtta seçenekler ayrı ürün satırı olarak görünür, tutar korunur. Yayın sırası: önce sunucu, sonra ekran. Geri almada ekran eski yola döner, veri değişmez.
