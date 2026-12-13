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

## Android POS kabuğu → `kod/E-mobil-pos.md`

| kaynak (pos.js işlev/dize) | ne için |
|---|---|
| 390870 `window.KardoNative = Object.assign(… { barcodeScanner: true })` | web'e bildirilen tek yerel yetenek |
| `MessageReceived` 391896, `'ring_bell'` / `'scan_barcode'` | işlenen köprü mesajları |
| `BarcodeScanned` 392199, `CustomEvent('kardo:barcode', { detail: … })` | uygulamadan web'e barkod olayı |
| 392114 `'https://kardoapp.com'` + `'/pos_app'` | yüklenen ana adres |
| 391992 `'/pos_react/customer-display?v='` | müşteri ekranı adresi |
| 392118 `Çerez: IPOS_IDENTIFIER_DEVELOPMENT=""` | boş kimlik çerezi |
| 391452 `'Android->com.kardoapp.KardoPOS/(#version_number='` ve `&device_uuid=` vb. | User-Agent'ta cihaz kimliği biçimi |
| 391574 `'kardo-device-uuid'` | AsyncStorage kimlik anahtarı |
| `onNavigationStateChange` 392144, `'arka-ekran'`, `'customer-display'`, `endsWith('/pos_app')` | tam ekran ve bildirim kurulum tetiği |
| `sendFcm<jeton>` 406670, `'/devices/api/notification_<jeton>s'`, `{device_type:'android', fcm_<jeton>}` | push jetonu kaydı |
| 406382 `{'id': 'KardoPos', 'name': 'KardoPos', 'sound': 'bell'}` | bildirim kanalı |
| `RingBell` 391829, `'bell.wav'` | zil sesi |
| 427945 barkod türleri dizisi | desteklenen barkod biçimleri |
| 427947 dil anahtarları `tr, en, ru, uz, pl, ro, sr, nl` | tarayıcı dilleri |
| `HandleScanned` 428335, `Vibration.vibrate(80)` | çift okuma kilidi ve titreşim |
| WebView prop nesnesi: `webviewDebuggingEnabled: true`, `mixedContentMode: 'compatibility'` | güvenlik bulgusu |
| MainActivity.java `getWindow().addFlags(128)`, `moveTaskToBack(false)` | ekranı açık tutma, geri tuşu |
| AndroidManifest `usesCleartextTraffic="false"`, `screenOrientation="fullUser"` | ağ ve yön yapılandırması |

## Boss ve HR → `kod/F-boss-hr.md`

| kaynak | ne için |
|---|---|
| boss.js:518352 (uç sözlüğü anahtarları) | Boss API uç adlarının listesi |
| boss.js:518401–518466 (`fn:pos_action_request_approve/reject`) | Onay/red yolu ve gövde alanları `{restaurant_id, note}` |
| boss.js:517294 locale `posApprovals.types` | Onaya düşen işlem tiplerinin adları |
| boss.js:517331 locale `posApprovals.status` | Onay durum kodları |
| boss.js:517294 locale `posApprovals.via` | Karar kanalı kodları |
| boss.js:517335 locale `posApprovals.errors` | Onay uygulama hata kodları |
| boss.js:975803 `posApprovals.awaitingPosCancel` | İade sonrası ÖKC iptal ara durumu |
| boss.js:976270 (`'maxLength': 500`) | Karar notu sınırı |
| boss.js:217798–217802, 217823 (`'pos_action_request'`, `3000`) | Push türü ve tekrar engeli süresi |
| boss.js:604544–604707 (`REFRESH_WINDOW_MS`, `REFRESH_LIMIT`) | Yenileme sınırı sabitleri |
| boss.js:726168 (`refetchOnMountOrArgChange: 120`) | RTK önbellek süresi |
| boss.js:997361–997378 (`NotificationSetting` dizisi) | Bildirim ayarlarının sabit kodlu olması |
| boss.js:960398–960414 (`source_key` değerleri) | Satış kanalı kaynak anahtarları |
| boss.js:515183 (rota haritası) | Boss ekran/rota listesi |
| boss.js:432760 (`'Access<jeton>'`) | Boss kimlik başlığı adı |
| hr.js:795462–795578 (`KardoEndpoints`) | HR API uç adları ve yolları |
| hr.js:912703 (`'shift-qr-break-mode'`, `'shift-qr'`, `'car-plate:'`) | QR içerik önekleri |
| hr.js:911660, 911783 (`{uuid, access_<jeton>}`) | QR mesai/mola istek gövdesi |
| hr.js:896662 (`qr_break_only`) | Yalnız-QR mola anahtarı |
| hr.js:912024–912431 (`shopping_request`, `pay_with_staff_points`) | Personel alımı/puan akışı alanları |
| hr.js:988833–989050 ("Minimum Satış:", `bonus_steps.start/finish/reward`) | Kademeli prim yapısı |
| hr.js:980420–980540 (`target_type`: `single`/`team`/`role_based`) | Görev atama tipleri |
| hr.js:953848–953879 ("Satış Ekranı PIN Kodu") | POS PIN'inin HR'dan atanması |
| hr.js:974798 ("Günlük Puan, …") | Personel puanının anlamı |
| hr.js:952740–952870 (personel formu anahtarları) | Personel kaydı alanları |
| hr.js dize taraması (`./(auth)/…`, `./(tabs)/…`, `./src/screens/…`) | HR ekran/rota listesi |

## Canlı yakalama → `pos/15-canli-ve-mobil.md`

| kaynak | ne için |
|---|---|
| REA ev_a4c58be3 (istek adresleri) | ekran başına çağrılan uç adları |
| REA ev_a4c58be3 (WebSocket çerçeveleri) | kanal adı `ReactPosChannel`, ping aralığı; anahtar değerleri alınmadı |

## Canlı adisyon ve panel → `pos/16-canli-adisyon-ve-panel.md`

| kaynak | ne için |
|---|---|
| REA ev_42a91cb9 (istek adresleri ve gövde yapıları) | masa, kilit, kalem, onay ve ödeme uçları; alan adları (değer yok) |
| REA ev_463fef39 (panel istekleri ve gövde yapıları) | venue_api uç listesi, zarf biçimi, restaurant_settings alan adları (değer yok) |

## Ek tur (pos/16 "Ek tur" bölümü)
| Alıntı / bulgu | Kaynak |
|---|---|
| `CloseReceipt` → `DELETE receipts/:id {from_summary}`, başarı/başarısız uyarı metin anahtarları | POS kaynak haritası `operations/ReceiptItemOperations.js` 226-240 |
| `UpdateBackScreen(show)` → `back_screens`, yalnız masa servisinde | `operations/ReceiptItemOperations.js` 1495; `pages/Payment/Payment.js` 146-148 |
| `skip_pos_validation` ödeme yöntemi ayarından | `pages/Payment/Payment.js` 378, 570 |
| Ürün fiyatı istemcide `product.price`/paket slotlarından | `components/Pos/Product/ProductModal/receiptItemParams.js` |
| Panel 30 sayfa → uç eşlemesi, ortak çağrılar, `sessions/ws_ticket`, Clarity/Sentry/Cloudflare | REA `ev_8a75bc7d…`, `ev_45c60f44…`, `ev_2623b5b3…`, `ev_adf277a1…`, `ev_df467c4c…` (salt okunur adres gezintisi; gövde ve başlık değeri alınmadı; ham paket silindi) |

## pos/17 (çevrimdışı davranış)
| Alıntı / bulgu | Kaynak |
|---|---|
| "No offline queue … (2026-11-06 decision)" (çeviriyle), `apiRequest` hata dönüşü, `target: 'cloud'` | POS kaynak haritası `helpers/http.js` 30-69; REA `ev_7f951d8f…`, iz `ev_1f1c199f…` |
| `isOfflineMode` / `DomainResolver` / `CloudDomainResolver` / `CableUrl` koşulları | `helpers/utils.js` 96-135 |
| SignalR bağlantısı, `OFFLINE_EVENTS`, `print_job` kalıcı kuyruk + onay + bekleyeni çekme, `pos_device_command` kabuğa iletim | `socket/connection.js` 1-145 |
| İnternet göstergesi koşulu (`navigator.onLine && network_status`) | `components/Footer/StatusPanel.js` 19-27, 85-106 |
| `connectivity_changed`, `transaction_result`, `new-order-print` | `socket/SocketConnection.js` 70-180 |
| Masa kilidi kalp atışı 4 sn, ağ hatasında sessiz | `operations/TableLockOperations.js` |
| Ödeme hata penceresi, durum sorgusu | `operations/ReceiptItemOperations.js` 1238-1297; `pages/Payment/Payment.js` 350-357 |
| redux-persist beyaz listesi `shop`, `app` | `store/store.js` 23-27 |
| "İnternet bağlantısı yok…" metinleri | `i18n/locales/tr.js` 714-716, 872-875 |
| Çevrimdışı yeniden açılış: önbellekten 200, API'ler `ERR_INTERNET_DISCONNECTED`, worker 0, PIN ekranı | REA `ev_3141c5cd…` (capture_browser_scenario), `ev_c589e821…`, `ev_79809160…` (inspect_web_page) |
| Hermes çıktısı ayrıştırılamadı; APK envanteri; JADX yok | REA `ev_c8333296…`, `ev_75b6b035…`; search_android_classes hata yanıtı |
| Telefon uygulamaları Java katmanı (kabuk sınıfları, AsyncStorage, WebView, NetInfo yok) | REA 7.1.0 CLI + JADX 0.8.0: inspect_android_class `ev_d2cb9527…`, search_android_classes |
