# Formdan başlatılan fatura okuma

Fatura formunda fotoğraf ya da PDF okutulunca okuma sunucuda sürer. Kişi sayfadan çıkabilir; form sonucu almazsa bildirim gider ve belge bildirimden formda açılır. Yüklenen dosya ve okunan taslak toplu okuma tablolarında (`invoice_read_batches`, `invoice_read_items`) tek belgelik parti olarak durur.

`GET /finance/invoice-reader` yanıtında `background: true` yoksa sunucu bunu bilmez; form eski `POST /finance/invoice-reader/read` yolunu kullanır. XML, CSV, metin, JSON ve HTML her zaman eski yoldan okunur.

Kök: `/finance/invoice-reader/batches`. Hepsi `INVOICE_CREATE` ister.

| Uç | İş |
|---|---|
| `POST ?businessId&form=1&model` (`files`: tek dosya) | Okumayı başlatır. Parti yanıtındaki `items[0].id` belgenin kimliğidir. |
| `GET /items/:id/form` | `status` (`QUEUED`, `READING`, `READ`, `FAILED`, `CONFIRMED`, `DISMISSED`), `error`, kredi bittiyse `code: AI_CREDITS_EXHAUSTED`, `duplicate`, `hasFile`, `invoiceId`. `READ` iken `result`, eski `/read` yanıtıyla aynıdır. |
| `POST /items/:id/seen` | Form sonucu aldı: bildirim gitmez. Okuma bittikten sonra 8 saniye içinde gelmezse kişi çıkmış sayılır. |
| `POST /items/:id/reread` `{ model? }` | Aynı belgeyi yeniden okur. `model` verilmezse önceki seçim kalır, `null` kendiliğinden seçer. |
| `POST /items/:id/link` `{ invoiceId }` | Kaydedilen alış faturasını belgeye bağlar. İkinci fatura bağlanmaz (409). |
| `GET /form-items?businessId` | Kişinin son 7 günde okutup kaydetmediği belgeler (en çok 5). |

Bildirim: `FINANCE_INVOICE_BATCH_READ`, bağlantı `/panel/finans/faturalar/yeni?tur=alis&okunan=<belge>`.

Toplu okumada model: `POST ?businessId&model`, `POST /:id/files?model` ve `POST /:id/resume` `{ model? }` aynı seçimi alır. Eklemede verilmezse kendiliğinden seçilir; `resume` içinde verilmezse belgenin önceki modeli kalır. Ekran seçimi yalnız `GET /finance/invoice-reader` birden çok `models` verince gösterir.

## Süren iş günü

`GET /sales-reports/:slug` yanıtındaki `businessDay` ve `GET /pos/kitchen/report` yanıtındaki `today`, seçilen şubelerin süren iş gününün en ilerisidir. 04.00'te kapanan şubede gece 01.00'de takvimin bir gün gerisindedir. Hazır "Bugün" bu günü kullanır; alan yoksa cihazın günü kalır.
