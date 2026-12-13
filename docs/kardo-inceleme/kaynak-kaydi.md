# Kaynak kaydı: Kardo kodundan alınan parçalar

Kardo satış ekranının (pos_react v1.94.0) kaynak haritasından okunan koddan raporlara alınan her sabit, ifade ya da kısa parça burada. Amaç: gerektiğinde görmek ya da çıkarmak. İzin: işletme sahibi 2026-12-13 oturumda doğrudan verdi; Kardo tarafının onayı işletme sahibinin beyanıdır.

Kaynak yollar `pos_react` kaynak haritasındaki uygulama yollarıdır (ör. `store/slices/receiptSlice.js`). Kod bloğu alıntısı yapılmadı; tekil sabitler, alan/olay adları ve formüller aktarıldı. Gizli değerler (bağlantı anahtarı, hata izleme anahtarları) bilerek alınmadı.

## Adisyon ve kalem → `kod/A-adisyon.md`

| kaynak dosya:satır | ne için |
|---|---|
| components/Pos/Product/ProductModal/ProductSummary.js:427-430 | `amount > 2500` kontrolü ve "25 ürün" mesajı tutarsızlığı |
| operations/TableLockOperations.js:3-4 | HEARTBEAT_MS=4000, RELEASE_GRACE_MS=500 sabitleri |
| helpers/posActionRequests.js:6 | onay türleri listesi |
| helpers/posActionRequests.js:22-32 | direct/request modu ve iptal kapısının yalnız approved kalemlere uygulanması |
| helpers/bundle.js:70-78, 451-460 | slot min/max normalizasyonu ve menü fiyat formülü |
| helpers/distributeOptions.js:117-124 | dağıtılmış toplam formülü (Q × (taban + birim seçimler) + Σ toplamlar) |
| helpers/selectedItemsTotal.js:4 | seçili toplam = Σ price |
| helpers/splitPayment.js:4, 21-25 | bölme formülü ve 999 üst sınırı |
| components/Pos/Table.js:22-36 | renk eşiği ve 5 dk baskı sonrası gri kuralı |
| components/Receipt/ReceiptSummary.js:180 | `remaining === 0.0` kapatma şartı |
| helpers/http.js (buildHeaders) | `X-Pos-Capabilities` başlığı |

## Ödeme ve kasa → `kod/B-odeme.md`

| kaynak dosya:satır | ne için |
|---|---|
| `helpers/splitPayment.js:4` | `MAX_SPLIT_COUNT = 999` sabiti |
| `helpers/splitPayment.js:24` | bölme yuvarlama formülü `Math.round(amount / divisor * 100) / 100` |
| `helpers/splitPayment.js:43` | süren bölmede kişi sayısını azaltma kuralı |
| `helpers/selectedItemsTotal.js:4` | seçili kalem toplamı (`price` toplamı, çarpım yok) |
| `pages/Payment/Payment.js:339` | para üstü formülü |
| `pages/Payment/Payment.js:567-575` | ödeme isteği gövdesi alan adları |
| `operations/ReceiptItemOperations.js:1313` | ödeme silme gövdesi `{removed: true, payment_status: 'failure'}` |
| `pages/RegisterClosings/RegisterClosing.js:19` | küpür dizisi `[1, 50, 5, 100, 10, 200, 20]` |
| `pages/Orders/details/shared/OkcModal.js:10-14` | ÖKC KDV seçenekleri %10/%20/%1 |
| `helpers/utils.js:139-144` | para formatı (Intl, 2 ondalık) |
| `helpers/posActionRequests.js:6-7` | onay türleri listesi |
| `helpers/loyalty.js:403-404` | loyalty–ödeme yöntemi engel kuralı |
| `helpers/unpaidInvoices.js:7-8` | `STATUS_POLL_MS = 3000`, `LIST_REFRESH_MS = 10 dk` |

## Altyapı → `kod/C-altyapi.md`

| kaynak dosya:satır | ne için |
|---|---|
| socket/connection.js:9 | `OFFLINE_EVENTS` olay adları listesi |
| socket/connection.js:27 | ActionCable kanal adı `ReactPosChannel` (anahtar değeri alıntılanmadı) |
| socket/connection.js:67, 96, 105 | `pos_device_command`, `print_job`, `JoinDevice` adları |
| socket/connection.js:76-78 | `print_jobs/{id}` PUT ack ve 3 sn tek yeniden deneme |
| socket/SocketConnection.js:43, 46, 49 | Köprü mesajları `ring_bell` / `{action:'new_order'}` |
| components/Footer/Footer.js:164 | `{action:'toggle_top_most'}` köprü mesajı |
| components/Loyalty/LoyaltyBarcodeInput.js:96-99 | `{action:'scan_barcode'}` köprü mesajı |
| helpers/posActionRequests.js:6-9 | Onay türleri ve açık durum sabitleri |
| helpers/posActionRequests.js:42-44 | 202 `pending_approval` kuralı |
| operations/PosActionRequestOperations.js:52 | `pos_action_requests/{id}/pin_decision` yolu |
| helpers/approvalPrompts.js:31-43 | PIN alanı nitelikleri (adlar) |
| helpers/http.js:25 | `X-Pos-Capabilities: courses,course_bundles` başlığı |
| index.js:27-31 | `Custom-User-Agent` başlığı ve kaynak çerez adı |
| operations/TableLockOperations.js:3-4 | `HEARTBEAT_MS = 4000`, `RELEASE_GRACE_MS = 500` |
| pages/KitchenDisplay/helpers/connection.js:1-2 | `STALE_MS = 8000`, `TOAST_MS = 5000` |
| pages/KitchenDisplay/helpers/urgency.js:2-3 | `WARN_MIN = 5`, `LATE_MIN = 10` |
| store/slices/kdsNotificationSlice.js:5 | `MAX_NOTIFICATIONS = 50` |
| helpers/printerMessage.js:3 | `PRINTER_MESSAGE_MAX = 200` |
| components/LockScreen/QRScreen.js:22 | `timerLimit = 15` |
| components/Footer/StatusPanel.js:22-23 | Kalp atışı eşiği 6000 ms |
| i18n/locales/tr.js (pos_approvals, toast_messages) | Durum ve hata anahtarları, uyarı metinleri |

## Paket ve rapor → `kod/D-paket-rapor.md`

| kaynak dosya:satır | ne için |
|---|---|
| — | (alıntı yok) |
