# Kardo POS (React satış ekranı): altyapı davranış raporu (Konu C)

Kapsam: gerçek zamanlı kanal, cihaz ve yazdırma köprüsü, onay talepleri, yetki, giriş ve kilit, çevrimdışı, KDS ve müşteri ekranı, API istemcisi.
Kaynak kökü: `kardo-src/pos/`. Satır numaraları o ağaçtaki dosyalara göredir. Kod çalıştırılmadı, yalnız okundu.

Kaynak notları:
- Kodda bize yönelik talimat yok. Yorumlar yalnız geliştirici notu. Bazı yorumlar dış bir sözleşme belgesine işaret ediyor (`POS_ACTION_APPROVALS.md` §3.x). O belge elimizde değil, yalnız ona yapılan atıflar var.
- Kodda sabit gömülü gizli değerler var: ActionCable `connection_key`, yorum satırında Rollbar erişim anahtarı ve Sentry DSN. Bunlar bilerek alıntılanmadı. Yerleri: `socket/connection.js:28`, `App.js:21`, `index.js:38`. Bizim için ders: anahtarı istemci paketine gömme.
- Kodda hâlâ "TEMP DIAGNOSTIC" konsol logları duruyor (`SocketConnection.js:80,106`, `kitchenSlice.js:39`, `KitchenDisplay.js:56,251`). KDS'de sipariş kaybı yaşadıkları anlaşılıyor (bkz. §8).

---

## 1. Gerçek zamanlı kanal (ActionCable bulutta, SignalR yerelde)

**İki mod var; mod adresten seçiliyor.**
- Uygulama `localhost` ya da IPv4 adresinden, 5000 veya üstü bir porttan açıldıysa **offline mod** kabul edilir. Bu durumda yerel "KardoOffline" sunucusu kullanılır. Kaynak: `helpers/utils.js:113-118 isOfflineMode`.
- `DomainResolver` aynı koşulda API yolunu `pos/api`, bulutta ise `pos_app/api` yapar. Bulutta port varsa `:3000` zorlanır. Kaynak: `helpers/utils.js:96-109`.
- Bulut WebSocket adresi `DomainResolver('cable','ws')` ile kurulur; sonuç `ws(s)://host/cable` olur. Kaynak: `socket/cable.js:6-7`.
- Offline SignalR hub'ı aynı host:port üzerinde `/cable` yolundadır. Bağlantı http(s) negotiate ile kurulur. Kaynak: `helpers/utils.js:131-134 CableUrl`.

**Bulut bağlantısı (ActionCable):**
- Kanal adı `ReactPosChannel`. Parametreler: `connection_key` (sabit), restoran kimlik özeti (`auth_hash`), isteğe bağlı `terminal_id`. Kaynak: `socket/connection.js:23-44`.
- Aynı parametrelerle açık bir abonelik zaten varsa yenisi açılmaz (`subscriptions.findAll`). Kaynak: `connection.js:32-33`.
- **İki abonelik açılır.** Birincisi restoran geneli. İkincisi cihaza özeldir ve `terminal_id = device.id` taşır. Bu yüzden aynı mesaj iki kez gelebilir; onay mesajlarında bu tekilleştirilir (§4). Kaynak: `SocketConnection.js:270-279`.
- Kopma: `disconnect()` → `consumer.connection.close({allowReconnect:false})`. Kaynak: `connection.js:40-43`.
- Yeniden bağlanma ActionCable'ın kendi monitörüne bırakılmış; ayrıca bir yeniden deneme kodu yok. KDS ekranı ping tazeliğine ayrıca bakar (§8).

**Offline bağlantı (SignalR):**
- `HubConnectionBuilder().withUrl(CableUrl()).withAutomaticReconnect()`. Kaynak: `connection.js:52-55`.
- Dinlenen yayın olayları: `PosEvent`, `customer_display_update`, `new-order-print`, `kds_event`. Hepsi JSON olarak çözülür ve aynı `DataReceived` işleyicisine gider. Kaynak: `connection.js:9, 57-64`.
- Ayrıca `pos_device_command` ve `print_job` dinlenir (§2, §3). Kaynak: `connection.js:67, 96`.
- **Gruplar:** Sunucuya `invoke("JoinDevice", id)` çağrısı yapılır. Hem `device.pos_target` hem `device.id` grubuna katılınır, çünkü `pos_device_command` pos_target grubuna, `print_job` ise device.id grubuna gönderilir. Kaynak: `connection.js:103-108`, `SocketConnection.js:266-269`.
- **Yeniden bağlanınca gruplar kaybolur.** Bu yüzden `onreconnected` içinde sırayla `OnConnected`, yeniden `JoinDevice` ve bekleyen yazdırma işlerini çekme çalışır. Kaynak: `connection.js:110-115`.
- `start()` hata verirse `OnDisconnected(err)` çağrılır. Elle yeniden deneme kodu yok; ilk bağlantı başarısızsa otomatik yeniden bağlanma da başlamaz (SignalR davranışı). Kaynak: `connection.js:119-130`.

**Bağlantı yaşam döngüsü:**
- `SocketConnection` yalnız `restaurant.id` varken bağlanır. Bağlantı uygulamanın kökünde kurulur ve personel oturumundan bağımsızdır; kilit ekranında da açık kalır. Kaynak: `App.js:74-76`.
- Her bağlanma ve yeniden bağlanmada `bumpSocketEpoch` gönderilir. KDS bunu kopma sonrası bir kerelik yeniden çekme için kullanır. Kaynak: `SocketConnection.js:253-257`, `kitchenSlice.js:75-77`.

**Gelen olaylar (`data.action`) ve durum etkileri.** Hepsi `SocketConnection.js:68-251` içinde.

| action | Filtre | Etki |
|---|---|---|
| `service_status` | yok | `result.service_status` ise `setServiceStatus(now)`; `result.pos_status` ise `setPosStatus(now)` (kalp atışı zaman damgası) |
| `new-order-print` | `#kitchen_display_{printer_id}` DOM'da varsa | `updateOrderData(order_data)`; `silent` değilse zil |
| `kds_event` | `activity.id` olmalı | `addNotification({...activity, printer_id})`. Etkinlik alt anahtarda gelir: `activity`, `event` ya da `payload` |
| `order-canceled` | KDS DOM'u varsa | `markOrderCanceled(order_id)` |
| `customer_display_update` | `device_id === bu cihaz` | `setCustomerScreenReceiptId(id)` |
| `qr_code_content` | aynı cihaz | `setQrCodeContent(uuid)` |
| `installation_success` / `installation_error` | aynı cihaz | QR temizlenir; müşteri ekranı değilse "Ödeme Başarılı/Başarısız" modalı açılır |
| `update_table` | yok | Mevcut bölümde masa `mergeTableUpdate` ile birleştirilir; `kardo-table-updated` DOM olayı atılır; masa boşaldıysa (`!opened_at`) `clearCourseReady` |
| `table_lock_taken_over` | yok | `table-lock-taken-over` DOM olayı atılır (§6) |
| `transaction_result` | yok | `setTransactionPayload(result)`; ödeme ekranı sonucu işler |
| `order_update` | yok | `updateOrder(order)` (paket servis listesi) |
| `tip` | müşteri ekranı değilse | "Bahşiş Alındı" modalı |
| `connectivity_changed` | yok | `setNetworkStatus(!!internet_up)` (yerel sunucunun bulut erişimi) |
| `new_order_bell` | yok | zil |
| `incoming_call` | `device.ring_bell_on_orders` | Kalıcı toast; tıklanınca `setCallerIdNumber` çalışır, Header paket servis masasını telefonla açar |
| `sold_out_products` | yok | Tükenen ürün, varyant ve sayım listelerinin **tamamı** değiştirilir (fark değil) |
| `course-ready` | `shouldHandleCourseReady`: KDS cihazı veya müşteri ekranı değilse | `setCourseReady`, toast, zil |
| `pos_action_request_updated` | yok | `handlePosActionRequestUpdate` (§4) |
| `waiter_call` | `device.can_receive_waiter_call_notification` ve `device_ids` içinde bu cihaz var | Toast; `ring_bell_on_waitstaff_call` açıksa zil |

- Bu cihaza gelmeyen olaylar `device_id` ile istemcide süzülüyor; sunucu yayını geniş tutuyor.

## 2. Yazdırma ve ana uygulama (native host) köprüsü

**Köprü arayüzleri.** Aynı web uygulaması üç farklı kabukta çalışıyor:

| Kabuk | Köprü | Not |
|---|---|---|
| Windows WebView2 | `window.chrome.webview.postMessage(json)` | Tartı verisi `window.chrome.webview.addEventListener('message')` ile gelir: `event.data.scale` |
| Windows CefSharp | `window.CefSharp.PostMessage(json)` | |
| React Native (mobil) | `window.ReactNativeWebView.postMessage(str)` | Kamera barkodu `window` üzerindeki `kardo:barcode` olayıyla geri gelir |

Kaynaklar: `connection.js:14-19 forwardToDevice`, `ProductSummary.js:81-92`, `LoyaltyBarcodeInput.js:90-99`.

**Köprüye giden mesajlar:**
- `{action:'new_order'}` (WebView2 ve CefSharp) ve `'ring_bell'` düz metni (React Native): zil. Yalnız `device.ring_bell_on_orders` açıksa gönderilir. Kaynak: `SocketConnection.js:39-51`.
- `{action:'toggle_top_most'}`: alt bardaki sol bloğa 3 saniye içinde 3 tıklama pencereyi "her zaman üstte" moduna alır veya çıkarır (gizli kısayol). Kaynak: `Footer.js:155-166`.
- `{action:'scan_barcode', language}`: React Native kamerasıyla barkod okutma. Kaynak: `LoyaltyBarcodeInput.js:96-99`.
- `pos_device_command` zarfı ve `print_job.envelope`: zarf değiştirilmeden köprüye aktarılır (§3).
- Öncelik sırası: `chrome.webview` > `CefSharp` > `ReactNativeWebView`. Hiçbiri yoksa `console.warn`. Kaynak: `connection.js:14-19`.

**print_job akışı (yalnız offline mod).** Kaynak: `connection.js:70-101`.
- Sunucu `print_job` olayını `{id, envelope}` ile gönderir. Teslimat en az bir kez garantilidir; işler kalıcı kuyrukta tutulur.
- **Native host yoksa onay (ack) gönderilmez.** İş kuyrukta bekler; yazdırabilen bir cihaz alana kadar kalır. Kaynak: `connection.js:85-89`.
- Native host varsa zarf köprüye verilir, ardından `PUT print_jobs/{id}` ile onaylanır. Onay başarısız olursa 3 sn sonra **bir kez** daha denenir. Kaynak: `connection.js:75-79, 90-91`.
- Bağlanınca ve her yeniden bağlanmada `GET print_jobs` ile bekleyen işler çekilip aynı işleyiciden geçirilir. Kaynak: `connection.js:98-101, 114, 125`.
- Onay ve çekme istekleri ham `fetch` ile değil `apiRequest` ile gider, böylece `Shop-Id` ve `locale` başlıkları taşınır. Kaynak: `connection.js:73-74`.
- Kenar durumu: zarf köprüye verildikten sonra fiziksel yazdırma başarısız olsa bile iş onaylanır. Yazıcıdan geri bildirim yok.

**Bulutta yazdırma** sunucu tarafında yapılır; istemci yalnız tetikler:
- `POST receipts/{id}/prints {print_type:'receipt'|'label', items:[ids]}`. Başarı kontrolü `response.data.success` ile; mesajlar `messages.print_success` / `print_error`. Kaynak: `ReceiptItemOperations.js:241-253`.
- `POST receipts/print_last_ticket`. Kaynak: `ReceiptItemOperations.js:1819`.
- `PUT receipts/{id} {print_single_ticket}` / `{print_customer_invoice}`. Kaynak: `ReceiptItemOperations.js:200, 214`.
- `POST receipts/{id}/approvals {skip_printing, delivery_payment_method, send_to_tsm}`: siparişi onaylar ve mutfağa basar. Kaynak: `ReceiptItemOperations.js:952`.
- `POST orders/{id}/print` ve `orders/{id}/print_okc_ticket` buluta (`target:'cloud'`) gider. İnternet yoksa `connectivity.internet_required` gösterilir. Kaynak: `ReceiptItemOperations.js:1485-1489, 1826`.
- `POST drawers {shop_id}`: çekmece açar. `can_open_cash_drawer` yetkisi gerekir. Kaynak: `ReceiptItemOperations.js:85`, `ReceiptAction.js:265`.

**Yazıcıya serbest mesaj** (`printer_messages`):
- En çok 200 karakter (`PRINTER_MESSAGE_MAX = 200`). Etiket yazıcıları listelenmez. Giriş noktası yalnız `restaurant.printer_messages_enabled === true` ve personel oturumu açıkken görünür. Kaynak: `helpers/printerMessage.js:3-16`.
- `POST printer_messages {printer_id, message, table_id?}`. Hata olursa modal açık kalır ve metin korunur. Kaynak: `PrinterMessageModal.js:25-45`.

**Yazıcı ve cihaz durum göstergesi (StatusPanel):**
- Kontrol her 1 sn'de yapılır. `service_status` ve `pos_status` kalp atışlarından son gelenin üzerinden **6000 ms** geçtiyse ilgili gösterge "bağlı değil" olur. Kaynak: `StatusPanel.js:19-27, 114-117`.
- İnternet göstergesi `navigator.onLine && network_status` ile hesaplanır. `navigator.onLine` yalnız yerel ağ bağlantısını görür; gerçek bulut erişimini `connectivity_changed` olayı bildirir. Kaynak: `StatusPanel.js:24-26`.
- Uyarı toast'ları alt ortada 60 sn kalır ve aynı anda tek uyarı gösterilir. Öncelik: internet > servis (`listen_pos_service`) > POS cihazı (`check_pos_connection`). Metinler: "Servisi Bağlı Değil!", "POS Cihazı Bağlı Değil!", "İnternet bağlantınız bulunmamaktadır…". Kaynak: `StatusPanel.js:85-107`, `i18n tr toast_messages`.

## 3. pos_device_command türleri

- **Tarayıcı komut türlerini bilmiyor.** `pos_device_command` zarfı ayrıştırılmadan native host'a aktarılır; komut türleri native host ile sunucu arasındaki sözleşmede tanımlı. Bu kaynakta komut adlarının listesi **yok**. Kaynak: `connection.js:11-13, 66-68`.
- Grup: `device.pos_target`. Bulutta bu olay yok; bulutta mali cihaz komutları sunucu ile cihaz arasında ayrı yoldan gidiyor gibi görünüyor (tarayıcıda karşılığı yok).
- Komutun sonucu tarayıcıya `transaction_result` olarak döner. Ödeme ekranı `restaurant_transaction.id === currentTransactionId` ve `payment_status ∈ {success, failure}` koşulunu arar:
  - `success`: modallar kapanır, adisyon güncellenir. `auto_close` gelirse adisyon kapatılır (bekleyen kurs kontrolü yapılır; `wifi_bell_enabled` ise zil modalı açılır).
  - `failure`: `last_payment_error_msg` / `app_error_msg` hata modalı.
  - Kaynak: `Payment.js:170-212`.
- Ödeme iptali: `PUT receipts/{id}/restaurant_transactions/{tid} {removed:true, payment_status:'failure'}`. Cevap `status:'pending_cancel'` ise cihazdan iade onayı beklenir; `'pending'` döner. Kaynak: `ReceiptItemOperations.js:1301-1330`.
- Desteklenen cihaz markaları (yalnız etiket): ingenico, pavo, in_pos, beko, hugin, pay_go, beko_cloud. Kaynak: `QRScreen.js:9-17`.
- Pavo'ya özel özellikler, varsayılan cihaz **veya** `pos_devices` listesindeki herhangi bir cihaz Pavo ise açılır. Kaynak: `helpers/pavo.js:8-11`.
- Beko TSM: `POST receipts/{id}/send_to_tsm`, `DELETE receipts/{id}/remove_from_tsm`. Masa `tsm_locked_by !== 'none'` ise kilit ikonu gösterilir. Kaynak: `ReceiptItemOperations.js:1900, 1911`, `Table.js:140`.

## 4. Onay talepleri (pos_action_requests)

**Temel ilke: karar yalnız sunucuda.** İstemci yalnız durumu gösterir ve "kapılı" çağrılara `reason` / `request_approval` ekler. Kaynak: `helpers/posActionRequests.js:1-4`.

**Onaya düşebilen işlem türleri** (`ACTION_TYPES`): `item_cancel`, `receipt_cancel`, `treat` (ikram), `price_change`, `payment_removal`, `waste` (zayi), `discount`. Kaynak: `posActionRequests.js:6`.

**Ayar alanları:**
- `restaurant.pos_approval_types` restorandaki açık türleri taşır; `GET authentications` ile gelir. Dizi boşsa onay sistemi tamamen kapalıdır ve hiçbir istek atılmaz. Kaynak: `posActionRequests.js:12-19`, `PosActionRequestSync.js:13,21`.
- Fiyat değişikliği için ek koşul: `item_price_change_enabled === true`. Açıklama zorunluluğu için ayrı bayraklar: `note_required_on_price_change`, `note_required_on_treat`. Kaynak: `Toolbar.js:39,45`, `PriceChangeModal.js:30`, `ReceiptItemOperations.js:299`.

**Düğme modu** (`actionMode`). Kaynak: `posActionRequests.js:22-25`, `Toolbar.js:41-45`, `TransactionItem.js:58`.
- Personelin yetkisi varsa `'direct'`.
- Yetki yok ama tür açıksa `'request'`: düğme "Onay iste" olur.
- İkisi de yoksa `null`: düğme gizlenir.

**İptal kapısı:** Yalnız gönderilmiş (`approved`) kalemlerde uygulanır; taslak (draft) silme kapısızdır. Kaynak: `posActionRequests.js:27-32`.

**Kapı akışı** (`_ApprovalGate`). Kaynak: `ReceiptItemOperations.js:254-288`.
- Tür açıkken onay diyaloğunun yerine **açıklama zorunlu** bir metin diyaloğu açılır. Boş açıklama kabul edilmez. İstemci eşik değerini bilmediği için tür açıkken açıklama her zaman sorulur.
- Sunucu `error_key = reason_required` dönerse açıklama sorulur ve istek **bir kez** yeniden gönderilir. Bu, oturum sırasında ayar değiştiğinde istemcinin eski ayarla kalmasına karşı bir önlem.
- Cevaplar:
  - `HTTP 202 {pending_approval:true, request}`: işlem **uygulanmadı**, talep oluştu. Toast "Onaya gönderildi", seçim temizlenir. Kaynak: `posActionRequests.js:42-44`, `ReceiptItemOperations.js:289-295`.
  - Sepete eklemede kapı çalışırsa `HTTP 200 + pending_approval`: ürün **indirimsiz** eklenir. Çoklu barkodda `requests[]` dizisi gelir. Kaynak: `posActionRequests.js:176-183`.

**Durumlar:** `pending`, `approved`, `rejected`, `withdrawn`, `canceled`, `applied`, `failed`.
- Açık durumlar: `pending` ve `approved`.
- `failure_reason` anahtarları: `targets_changed`, `receipt_closed`, `apply_error`.
- Kaynak: `posActionRequests.js:8`, `i18n/locales/tr.js pos_approvals`.

**Hedef anahtarı:** `"{kind}:{id}"`. `kind` değeri `ReceiptItem` ya da `RestaurantTransaction` olabilir. Satırdaki "Onay bekliyor" rozeti buna göre gösterilir. Kaynak: `posActionRequests.js:57-69`, `PendingApprovalBadge.js`.

**API uçları** (taban `pos_app/api`):
- `GET pos_action_requests?receipt_id=&status=pending,approved`: varsayılan liste açık talepler. Kaynak: `PosActionRequestOperations.js:29-36`.
- `DELETE pos_action_requests/{id}`: geri çekme. Yalnız `pending` durumunda ve talep eden personel tarafından yapılabilir. Eski sunucu `requested_by_shop_id` göndermiyorsa düğme gösterilir; sunucu `not_requester` ile reddeder. Kaynak: `PosActionRequestOperations.js:46-47`, `PendingApprovalsModal.js:60-61`.
- `POST pos_action_requests/{id}/pin_decision {decision:'approve'|'reject', pin, note?}`: **yerinde yönetici PIN'iyle karar**. Hatalar: 401 geçersiz PIN, 429 çok fazla deneme, 422 `not_approver` / `already_decided`. Kaynak: `PosActionRequestOperations.js:49-53`, `PendingApprovalsModal.js:93-116`.

**PIN alanı:**
- Alan `type="password"` **değil**: düz metin, CSS ile maskeleniyor. `inputmode=numeric`. Parola yöneticilerini (1Password, LastPass, Dashlane) yoksay işaretleri eklenmiş.
- Gerekçe: Android ve iOS otomatik doldurması, WebView içinde kayıtlı parolaları öneriyordu.
- Kaynak: `helpers/approvalPrompts.js:27-43`.

**Gerçek zamanlı güncelleme** (`pos_action_request_updated`). Kaynak: `PosActionRequestOperations.js:63-89`, `posActionRequests.js:118-129`.
- Store'a upsert yapılır.
- **Tekilleştirme:** Mesaj iki akıştan iki kez gelebilir; yan etkiler `id:status` başına bir kez çalışır. Son 500 kayıt tutulur (FIFO).
- "Talep eden cihaz" kararı `request.device_id === bu cihaz` ile verilir, mesajın hangi akıştan geldiğine bakılmaz. Sonuç bildirimi (react-toastify, 5 sn) yalnız talep eden cihaza gösterilir.
- Swal yerine toastify kullanılır, çünkü Swal tekil çalışır ve açık bir iade diyaloğunu kapatırdı. Kaynak: `approvalEffects.js:3-4`.
- `applied` / `approved` olayı açık adisyonu ilgilendiriyorsa `GET receipts/{id}` ile adisyon tazelenir. Kaynak: `PosActionRequestSync.js:36-43`.

**Pavo ödeme iadesi ön izni (§3.6):**
- Onaylanan talep `approved` durumunda kalır ve `awaiting_pos_cancel = true` olur. Sunucu kendisi iptal etmez.
- Personel ödemeyi normal akışla POS'tan siler (`pending_cancel`); cihaz onaylayınca talep `applied` olur.
- Bu izin ödemeye bağlıdır: her POS cihazı ve her personel kullanabilir. Rozet metni "İade izni verildi".
- Kaynak: `posActionRequests.js:104-113`, `TransactionItem.js:56-58`.

**Panel:**
- Kapsamlar: "bu adisyon / taleplerim / tüm açık talepler".
- Masaüstünde alt barda, telefonda üst barda gösterilir. Sayaç tüm açık talepleri sayar.
- Açılışta ve kapsam değişince liste sunucudan tazelenir. Store kalıcı değildir (persist dışında).
- Kaynak: `PendingApprovalsButton.js`, `PendingApprovalsModal.js:26-58`, `posActionRequestSlice.js:4`.

**Zamanlanmış onay:** Bu kaynakta zamanlanmış veya süreli onay mantığı **bulunamadı**. Talepler süre aşımıyla değil yalnız durum değişimiyle kapanıyor. Saat göstergesi yalnız `created_at HH:mm`.

## 5. Yetki ve izin denetimi

**Kaynağı:** `shop.pos_roles`, giriş cevabıyla gelir. Varsayılan şablon `constants/index.js:8-29`.

**İzin anahtarları ve etkileri:**

| Anahtar | Etki (kaynak) |
|---|---|
| `can_get_payment` | Ödeme düğmesi (taslak filtre dışında). `ReceiptSummary.js:127` |
| `can_treat` | İkram düğmesi ve satır ikram simgesi. `Toolbar.js:41,233`, `ReceiptItem.js:300` |
| `can_make_discount` | İndirim. `Toolbar.js:44` |
| `can_make_waste` | Zayi. `Toolbar.js:43` |
| `can_give_free_items` | Ödemede ücretsiz ürün. `Payment.js:236` |
| `can_cancel_item` | Kalem iptali ve sil düğmesi. `Toolbar.js:42`, `ReceiptAction.js:347`, `ReceiptItem.js:33,436` |
| `can_remove_payment` | Ödeme silme. `TransactionItem.js:58` |
| `can_change_item_price` | Fiyat değiştirme (`item_price_change_enabled` ile birlikte). `Toolbar.js:39` |
| `add_can_edit_receipt` | Adisyon geçmişi menüsü ve rota. `Footer.js:735`, `KardoRouter.js:106` |
| `can_see_pos_reports` | Raporlar, kasa kapanışı linki ve rota. `Footer.js:243,1131`, `RegisterClosings.js:26`, `KardoRouter.js:114` |
| `can_manage_sold_out_products` | Tükenenler sayfası ve rota. `Footer.js:723,1109`, `KardoRouter.js:74` |
| `can_manage_running_accounts` | Cari hesaplar menüsü. `Footer.js:436`. Rota korumasız: `KardoRouter.js:120` |
| `can_open_cash_drawer` | Çekmece aç. `ReceiptAction.js:265` |
| `can_move_tables` / `can_merge_tables` / `can_move_receipt_items` | **`=== false` ise** gizlenir (anahtar yoksa izin var sayılır). `ReceiptAction.js:233,254`, `Toolbar.js:565` |
| `can_assign_tables` | Masa atama. Anahtar yoksa yalnız masanın sahibi personel atayabilir (`owner_staff_id ?? staff_id`; boş değer boş oturumla eşleşmez). `canAssignTable.js:5-13` |

**Rota koruması** (`ProtectedRoute`):
- `shop.id` yoksa kullanıcı `/` adresine (kilit ekranı) yönlendirilir.
- `requiredRoles` içindeki her anahtar doğru değilse yine `/` adresine yönlendirilir.
- Kaynak: `ProtectedRoute.js:65-76`.

**Rol modeli:** `restaurant_role` alanı var ama POS istemcisinde kullanılmıyor; yetki yalnız boolean bayraklarla belirleniyor.

**Tutarsızlık:**
- Bazı yerlerde "anahtar yoksa izin var" (`=== false` kontrolü), bazı yerlerde "anahtar yoksa izin yok" (truthy kontrolü) uygulanıyor.
- `/running_accounts` rotası korumasız, menüsü korumalı.

## 6. Giriş, PIN, kilit ekranı, QR, oturum zaman aşımı, masa kilidi

**Giriş (Login) sayfası açıldığında:**
- Sırayla şunlar sıfırlanır: shop, adisyon, masa, seçim, loader, otomatik çıkış sayacı, ürün filtresi, wifi zil modalı; `pos_shop_id` çerezi silinir.
- Ardından `GET authentications` (restoran ve cihaz bilgisi), `GET products?skip_daily_hours=true` ve `GET version` çağrılır.
- Kaynak: `Login.js:31-71`, `ReceiptItemOperations.js:64-108`.

**Sürüm kontrolü:**
- Sunucu sürümü `REACT_APP_VERSION`'dan büyükse (semver) kalıcı bir toast çıkar. Tıklanınca `/pos_react?v=timestamp` adresine yenilenir.
- Kaynak: `Login.js:46-68`.

**PIN girişi:**
- `POST authentications {password: pin}`. Başarılıysa `setShop(response)` çalışır, "Hoş geldin" toast'ı gösterilir ve `_ProceedToPos` ile ana sayfaya geçilir (`main_page === 'take_away'` ve self servis masası varsa doğrudan masaya, değilse `/sections`).
- Hata olursa sunucu metni toast olarak gösterilir. İstemcide deneme sınırı yok.
- Kaynak: `LockScreen.js:198-202`, `ReceiptItemOperations.js:109-126, 56-62`.

**PIN alanı:**
- `type="text"`, maskeli; `name/id = "lock-pin"`. Alan adı bilerek "password" değil (parola yöneticisi önerilerini engellemek için). Ekran sayısal klavyesi zorunlu açık.
- Mac Catalyst'te istek göndermeden önce `blur()` yapılır; WebKit donmasına karşı önlem.
- Kaynak: `LockScreen.js:235-249`, `ReceiptItemOperations.js:110-113`.

**Süreli QR:**
- `POST qr_codes` ile `code` alınır. Döngü süresi **15 sn**; ilerleme çubuğu 1 sn'de bir güncellenir ve süre dolunca yeni kod alınır.
- Kodun amacı personelin mobil uygulamayla okutup mesai başlatması (yorumlu tur metni: `LockScreen.js:86`). QR ile POS'a oturum açma bu istemcide görünmüyor.
- Kaynak: `QRScreen.js:19-62`.

**Oturum zaman aşımı (otomatik kilit):**
- `restaurant.auto_logout_time > 0` (saniye) ise her saniye sayaç artar. Ekranda tıklama yapılırsa sayaç sıfırlanır.
- Sayaç şu durumlarda artmaz: `[data-active-screen='true']` olan bir öğe varsa ya da bir Swal modalı açıksa (sağ üst toast hariç).
- Sayaç süreyi aşınca shop, adisyon, masa ve seçim sıfırlanır ve `/` adresine dönülür. Sunucuya çıkış isteği gönderilmez.
- Kaynak: `ProtectedRoute.js:29-63, 78-86`.
- Not: Geri sayım halkası (`autoLogoutTimer`) kodda var ama yorum satırına alınmış, yani ölü kod. Kaynak: `ProtectedRoute.js:24,47`, `StatusPanel.js:133-147`.

**Elle çıkış:** Header'daki "Çıkış" yalnız yerel durumu temizler (`INITIAL_SHOP`); sunucu çağrısı yok. Kaynak: `Header.js:61-67`.

**Oturumun saklanması:**
- `shop` ve `app` redux-persist ile `localStorage` içinde tutulur (anahtar `persist:root`). Sayfa yenilense de personel oturumu sürer.
- Kaynak: `store/store.js:23-27`.

**Masa kilidi (aynı masayı iki cihaz açamasın):**
- Açarken `POST tables/{id}/lock` çağrılır. Cevap `423` olursa `payload.holder{shop_name, device_name}` ve `can_override` gelir. "Masa Kilitli" diyaloğu açılır; `can_override` doğruysa "devral" düğmesi gösterilir ve `POST tables/{id}/lock/override` çağrılır.
- Paket ve eve servis masaları kilitlenmez.
- Kaynak: `ReceiptItemOperations.js:595-624`, `TableLockOperations.js:16-18`.
- Kalp atışı: `PUT tables/{id}/lock` her **4000 ms**.
  - Cevap `status:'lost'` ise kullanıcıya "devralındı" uyarısı gösterilir ve `/sections` adresine yönlendirilir.
  - Cevap `'exempt'` ise kalp atışı durur.
  - Ağ hatasında bir sonraki tick beklenir; sunucu TTL'ine güvenilir.
  - Kaynak: `TableLockOperations.js:3, 27-39`.
- Bırakma: `DELETE tables/{id}/lock`, **500 ms** gecikmeyle. `/pos` ile `/payment` arasındaki geçişte kilit bırakılmasın diye refCount tutulur. Kaynak: `TableLockOperations.js:4, 75-87`.
- Herhangi bir `423` cevabı `table-lock-conflict` DOM olayını tetikler. Kaynak: `helpers/http.js:59-61`.
  - `detail.table_id` mevcut masayla eşleşmezse olay yok sayılır.
  - `reason`: `staff_lock` ise ekrandan atılır. `tsm_lock` veya `receipt_closed` ise yalnız bilgi verilir ve ekranda kalınır.
  - Kaynak: `hooks/useTableLock.js:31-53`.

## 7. Çevrimdışı davranış

**İki katman var:**
- (a) **Yerel sunucu (KardoOffline) modu:** Uygulama yerel sunucudan servis edilir, API ve SignalR da yereldir.
- (b) **Bulut modu:** Bağlantı kopunca özel bir davranış yok.

**İstek kuyruğu: YOK.**
- Koddaki not: internete bağlı kritik işlemler çevrimdışı yönetilmiyor (karar tarihi 2026-11-06). Kaynak: `helpers/http.js:32-33`.
- Bulut gerektiren istekler (paket servis platformları, kurye, OKC fişi) `{target:'cloud'}` ile doğrudan bulut adresine gider. Adres `REACT_APP_CLOUD_HOST` ya da varsayılan bulut alan adıdır. Kaynak: `helpers/utils.js:123-127`, `http.js:34-35`.
- `apiRequest` hata gövdesi: `network_error = !error.response`. Bu durumda ekranlar `connectivity.internet_required` ya da "İnternet bağlantısı yok. Bu ekran internet gerektirir." gösterir. Kaynak: `http.js:57-68`, `pages/Orders/*`.
- Bekleyen yazdırma işleri sunucuda kalıcı kuyrukta tutulur (§2). İstemci yeniden bağlanınca bunları çeker; bu, istemci tarafındaki tek "kuyruk benzeri" mekanizma.

**İnternet durumu:**
- Yerel sunucu `connectivity_changed {internet_up}` olayını gönderir. Arayüz bu değeri `navigator.onLine` ile birleştirir. Kaynak: `SocketConnection.js:174-176`, `StatusPanel.js:26`.

**Yerel depolama anahtarları:**

| Anahtar | Tür | İçerik / kaynak |
|---|---|---|
| `persist:root` | localStorage | redux-persist; `shop` + `app` (restoran, bölümler, ürün ağacı dahil). `store.js:23-27` |
| `kds_theme` | localStorage | KDS açık/koyu tema. `useKdsTheme.js:4` |
| `pos_shop_id` | çerez | Oturumdaki personel id'si, `Shop-Id` başlığı olarak gönderilir. `shopSlice.js:19-22` |
| `user_locale` | çerez | Elle seçilen dil. `appSlice.js:26` |
| `table_order` | çerez | Masa sıralama tercihi. `Sections.js:43,66` |
| `IPOS_IDENTIFIER_DEVELOPMENT` | çerez (kabuk yazar) | `Custom-User-Agent` başlığı. `index.js:26-33` |

## 8. Mutfak ekranı (KDS) ve müşteri ekranı

**KDS rotası:** `/kitchen-display`. Rota korumasız, personel oturumu gerekmez. Kaynak: `KardoRouter.js:139-142`.

**KDS uçları:**
- `GET kitchen_displays`: yazıcı listesi. İlk yazıcı varsayılan seçilir.
- `GET kitchen_displays/{printer_id}`: aktif siparişler.
- `GET kitchen_displays/{printer_id}?status=served`: tamamlanan siparişler.
- `GET kitchen_displays/{printer_id}/activities`: etkinlik akışı.
- `PUT kitchen_displays/{order_id} {status:'served'}` / `{status:'pending'}`: tümünü hazırla / geri al.
- `PUT kitchen_displays/{order_id}/items/{item_id} {status}`: kalem bazında işaretleme.
- Kaynak: `ReceiptItemOperations.js:1737-1785`.

**Modlar:**
- `restaurant.approve_orders_separately_on_kds` ise **mod B**: kalem bazında onay kutusu ve "Tümünü hazırla" düğmesi.
- Değilse **mod A**: tek "Hazır" düğmesi.
- Kaynak: `KitchenDisplay.js:30`, `OrderCard.js:13,111,136`.

**Sipariş durumları:**
- Siparişler: `pending`, `served`, `canceled`.
- Kalemler: `held` (bekletilen kurs), `pending`, `served`, `canceled`.
- Tümü `served` veya `canceled` olan sipariş "servis edildi" sayılır. İptal edilen sipariş hiçbir zaman servis edilmiş sayılmaz; "İPTAL" rozetiyle görünür kalır ve elle kapatılır.
- Kaynak: `kitchenHelpers.js:4-14`, `KitchenDisplay.js:216`.

**Aciliyet:**
- Süre sayacı, hazırlanmakta olan kalemlerin en eski `fired_at` değerinden başlar; yoksa `created_at` kullanılır. Yalnız bekletilen kalem varsa sayaç gösterilmez.
- Eşikler: **5 dk** uyarı, **10 dk** geç.
- Kaynak: `kitchenHelpers.js:19-26`, `KitchenDisplay/helpers/urgency.js:2-15`.

**Sıralama ve kararlılık:**
- Siparişler FIFO (`created_at`) sıralanır. Tamamlananlar en yeniden eskiye sıralanır.
- Sunucu kalemleri farklı sırayla gönderse bile önceki görünüm sırası korunur; yeni kalemler sona eklenir.
- Kaynak: `kitchenHelpers.js:28-65`.

**İyimser güncelleme:**
- Kalem önce yerelde `served` yapılır. Sunucu hata dönerse (boş dizi sentinel'i) ya da istek düşerse geri alınır.
- Servis edilmiş bir kaleme tıklamak "geri al?" onayı ister.
- Kaynak: `KitchenDisplay.js:162-208`.

**Bağlantı sağlığı** (`useKitchenConnection`):
- Her 3 sn'de ActionCable `monitor.pingedAt` kontrol edilir. Son ping **8 sn**'den eskiyse bağlantı kopuk sayılır.
- Kopuk sayılınca `ensureActiveConnection()` çağrılır. Kopukluk **5 sn**'yi geçerse 10 dk'lık bir hata toast'ı gösterilir.
- Kopukken her **6 sn**'de polling ile tam yeniden çekme yapılır.
- Bağlantı geri gelince additive `mergeOrderData` yapılır: socket ile gelmiş siparişler, gecikmeli ya da boş bir besleme tarafından silinmesin diye.
- Kaynak: `useKitchenConnection.js:30-69`, `helpers/connection.js:1-7`, `KitchenDisplay.js:91-120`.
- Ek güvence: socket epoch değişince bir kerelik `Resync` çalışır. Kaynak: `KitchenDisplay.js:112-120`.

**Socket olayları:**
- `new-order-print`, ekranda `#kitchen_display_{printer_id}` öğesi **varsa** işlenir. Seçili olmayan bir yazıcının siparişi yok sayılır; yazıcı değiştirince veri tekrar çekilir.
- `silent` bayrağı yoksa zil çalar. Kaynak: `SocketConnection.js:78-94`.
- `kds_event`: etkinlik akışına eklenir. Akışta en çok **50** kayıt tutulur, tekilleştirilir ve kalıcı değildir. Socket'ten gelenler `printer_id` ile süzülür. Kaynak: `kdsNotificationSlice.js:5-29`, `KitchenDisplay.js:237-240`.
- Bildirime tıklanınca ilgili kart görünüme kaydırılır ve 2 sn vurgulanır. Kaynak: `KitchenDisplay.js:220-231`.

**Zil koşulları** (§2):
- `ring_bell_on_orders`: sipariş ve kurs hazır zili.
- `ring_bell_on_waitstaff_call`: garson çağrısı zili.
- Kaynak: `SocketConnection.js:40, 245`.

**Kurs hazır (course-ready):**
- Masa rozeti gösterilir. KDS cihazında (`terminal_type === 'kitchen_display'`) ve müşteri ekranında gösterilmez.
- Masa açılınca ya da boşalınca temizlenir.
- Kurs adı yoksa varsayılan `"{n}. Marş"`.
- Kaynak: `helpers/courses.js:5-13`, `ReceiptItemOperations.js:593`.

**Müşteri ekranı** (`/customer-display`, korumasız):
- Açılışta `GET customer_displays` çağrılır: `sliders[]` (resim veya video, `data-duration` ms) ve `restaurant` gelir. Kaynak: `CustomerDisplay.js:22-36`.
- `customer_display_update {id, device_id}` gelince `GET customer_displays/{id}` ile adisyon çekilip gösterilir. `'clear'` değeri ekranı boşaltır. Kaynak: `CustomerDisplay.js:38-48`, `customerScreenSlice.js:4`.
- `qr_code_content {uuid}`: ödeme QR'ı gösterilir. QR **60 sn** sonra kendiliğinden kalkar; `installation_success/error` olayında da temizlenir. Kaynak: `CustomerDisplay.js:50-58`, `SocketConnection.js:115-143`.
- Müşteri ekranında POS modalları (bahşiş, ödeme sonucu) açılmaz. Bu, `.customer-display` sınıfının DOM'da var olup olmadığına bakılarak kontrol ediliyor. Kaynak: `SocketConnection.js:54,120,133`.

## 9. API istemcisi

**Taban adres:**
- Bulut: `{protocol}//{host}/pos_app/api`.
- Yerel: `.../pos/api`.
- Yalnız bulut uçları için `CloudDomainResolver('pos_app/api')`.
- Kaynak: `helpers/http.js:7-9, 35`, `utils.js:96-127`.

**İstek biçimi:**
- GET parametreleri `qs` ile sorgu dizesine eklenir. Diğer yöntemlerde parametreler JSON gövdesinde gider.
- Ortak `axios` örneği yok; her istekte `axios(requestOptions)` çağrılıyor.
- Kaynak: `http.js:11-16, 38-51`.

**Başlıklar:**
- `locale`: önce `user_locale` çerezi, yoksa uygulama dili, yoksa `'tr'`.
- `X-Pos-Capabilities: courses,course_bundles`: istemci yetenek bildirimi; sunucu buna göre yanıt verir.
- `Shop-Id`: `pos_shop_id` çerezi varsa eklenir.
- `Custom-User-Agent`: global axios interceptor'ı ekler; değer `IPOS_IDENTIFIER_DEVELOPMENT` çerezinden okunur. Native kabuk cihazı bu çerezle tanıtıyor.
- Kaynak: `http.js:18-29`, `index.js:26-33`.

**Kimlik:**
- Ayrı bir yetki başlığı (Authorization) yok. Cihaz kimliği çerez ve oturumla taşınıyor gibi görünüyor (`authentications` cihaz bağlamını döndürüyor).
- Personel kimliği yalnız `Shop-Id` başlığıyla taşınıyor.
- Socket için `restaurant.auth_hash` kullanılıyor.
- Kaynak: `SocketConnection.js:270`, `http.js:26-27`.

**Cevap sarmalayıcısı:**
- Başarı: `{success:true, status, data}`.
- Hata: `{success:false, status (yoksa 500), network_error, data: message|error|errors|error.message, payload: ham gövde}`.
- Uygulamanın geri kalanı hata **fırlatmaz**; `success` alanına bakar.
- Kaynak: `http.js:50-69`.

**Hata işleme:**
- **401 için genel bir davranış YOK**: interceptor yok, oturumdan otomatik atma yok. 401 yalnız PIN kararında "geçersiz PIN" anlamında, sunucu metniyle gösteriliyor. Kaynak: `PendingApprovalsModal.js:113`.
- **423** global olarak ele alınıyor: `table-lock-conflict` olayı tetikleniyor (§6). Kaynak: `http.js:59-61`.
- Makine-okunur hata anahtarı: `payload.error_key` (`reason_required`, `not_requester` …). Kaynak: `posActionRequests.js:116`.

**Hata izleme:**
- Rollbar yalnız production ortamında açık. Erişim anahtarı ortam değişkeninden alınıyor (`Main.js`); App.js'deki yorum satırında eski bir sabit anahtar duruyor.
- Kaynak: `Main.js:9-31`.

**Diğer kabuk davranışları:**
- Ctrl/Cmd+J, Ctrl/Cmd+P ve **tüm Ctrl kombinasyonları** engelleniyor (kiosk davranışı). Kaynak: `App.js:32-63`.
- Taban yol `PUBLIC_URL` (`/pos_react`). Kaynak: `KardoRouter.js:147`, `Login.js:56`.

---

## Bizim için öneri

1. **Tek olay zarfı, tek yönlendirici.** Kardo'da bulut (ActionCable) ve yerel (SignalR) olayları aynı `data.action` işleyicisine düşüyor; bu iyi. İşletmekontrol'de olay adlarını tek bir sabit listede (enum) toplayıp tipleyelim. Kardo'da `new-order-print` ve `order_update` gibi kebab-case ile snake_case karışık kullanılıyor; bunu baştan önleyelim.
2. **Bir mesaj iki akıştan gelecekse tekilleştirmeyi tasarıma koyalım.** `id:status` deduper'ı (500 kayıt) tüm durum olaylarında kullanılsın, yalnız onaylarda değil. Daha iyisi sunucu tarafında tek akış ve `event_id` göndermek.
3. **Yazdırmada uçtan uca onay olsun.** Kardo zarfı native host'a verir vermez işi onaylıyor; fiziksel yazdırma başarısız olursa iş kayboluyor. Bizde ack native host'tan gelmeli (`printed` / `failed` + hata kodu), sunucu kuyruğu yeniden deneme ve "yazıcı hatası" bildirimi üretmeli. Yeniden bağlanmada bekleyen işleri çekme (`GET print_jobs`) desenini aynen alalım.
4. **Onay sistemi: "karar sunucuda" ilkesini ve 202 sözleşmesini aynen alalım.** `pending_approval` bayrağı, `reason_required` gelince bir kez yeniden deneme, düğme modları (`direct` / `request` / gizli), yerinde PIN kararı ve 401/429/422 ayrımı kullanılabilir. Kardo'da olmayan iki şeyi ekleyelim: talebin süre aşımı (`expires_at`) ve onaylayıcının uzaktan bildirimi (yönetici telefonuna push).
5. **Yetkiyi rol bayrağı yığını yerine izin anahtarı kümesi olarak verelim, varsayılan "yok" olsun.** Kardo'da `=== false` ile truthy kontrolleri karışık ve bir rota (`/running_accounts`) korumasız kalmış. Yetkileri tek bir `can(perm)` yardımcısıyla kontrol edelim; aynı kontrol hem rotada hem düğmede çalışsın; asıl denetim sunucuda yapılsın.
6. **Oturum ve kilit sunucuda da bitmeli.** Kardo'da çıkış ve otomatik kilit yalnız istemci durumunu temizliyor ve `persist:root` localStorage'da personel oturumunu tutuyor. Bizde kısa ömürlü personel oturum belirteci, sunucu tarafında iptal, 401 gelince otomatik kilit ekranına dönüş ve PIN deneme sınırı olsun.
7. **Masa kilidi desenini alalım:** 4 sn kalp atışı, TTL, devralma (`can_override`), 423 ile sebep ayrımı (`staff_lock` / `tsm_lock` / `receipt_closed`) ve /pos→/payment geçişi için refCount + 500 ms bırakma gecikmesi. Çok terminalli restoranda çakışmayı ucuza çözüyor.
8. **Çevrimdışını baştan net tanımlayalım.** Kardo "kuyruk yok, yerel sunucu var" yolunu seçmiş. Bizim için yerel ağ sunucusu (LAN hub) ve sınırlı, idempotent bir yazma kuyruğu (yalnız sipariş ve mutfak fişi; ödeme ve iade kuyruğa girmesin) değerlendirilmeli. Her istek bir idempotency anahtarı taşısın; Kardo'nun kendi notu bile idempotency eksikliğinden çift ödül riskine değiniyor.
9. **KDS sağlamlığı:** ping tazeliği (8 sn), kopukken polling (6 sn), yeniden bağlanınca **additive merge**, iyimser güncellemede geri alma ve görünüm sırasını koruma. Bunlar sipariş kaybına karşı iyi bir ağ. Kardo'daki "DOM'da `#kitchen_display_X` var mı" kontrolü ise kırılgan; biz bunu store'daki seçili yazıcıyla yapalım.
10. **Native köprüyü tek arayüze sarmalayalım.** `bridge.post(action, payload)` / `bridge.on(event)` yazalım; WebView2, CefSharp ve React Native farkları bu katmanın arkasında kalsın. Kardo'da `ring_bell` bir yerde düz metin, bir yerde JSON; tartı ve barkod da farklı kanallardan geliyor. Ayrıca anahtar ya da erişim belirtecini istemci paketine gömmeyelim (Kardo'da `connection_key` sabit).

## POS eşlemesi

- **POS-1 Kabuk / terminal:** Mod tespiti (`isOfflineMode`, port 5000 ve üstü), taban adresler, `Custom-User-Agent` cihaz kimliği, `X-Pos-Capabilities`, kiosk tuş engelleme, "her zaman üstte" gizli kısayolu, sürüm kontrolü ve yenileme toast'ı, PIN ve kilit ekranı, 15 sn QR döngüsü, `auto_logout_time`, persist anahtarları, StatusPanel kalp atışları (6 sn), masa kilidi. Bölümler: §1, §6, §7, §9.
- **POS-6 Yazıcı / KDS:** `print_job` kalıcı kuyruğu, ack ve yeniden deneme, bekleyen işleri çekme, `receipts/{id}/prints` (receipt/label), `print_last_ticket`, `printer_messages` (200 karakter, etiket yazıcısı hariç), KDS uçları, mod A/B, aciliyet 5/10 dk, bağlantı sağlığı 8 sn / 6 sn, etkinlik akışı (50 kayıt), zil koşulları, müşteri ekranı slider'ı ve QR (60 sn). Bölümler: §2, §8.
- **POS-9 Cihaz komutları:** `pos_device_command` (zarf ayrıştırılmadan native host'a; tür listesi bu kaynakta yok), `JoinDevice(pos_target, device.id)`, `transaction_result` ile ödeme sonucu, `pending_cancel` iade beklemesi, Pavo ve Beko TSM bayrakları, tartı (`event.data.scale`), kamera barkodu, çekmece (`POST drawers`). Bölümler: §2, §3.
- **POS-10 Onay / çevrimdışı:** `pos_action_requests` uçları ve durumları, `pos_approval_types`, 202/200 `pending_approval`, `reason_required` ile yeniden deneme, PIN kararı (401/429/422), tekilleştirme, Pavo ön izni; çevrimdışında kuyruk yok, `target:'cloud'`, `network_error`, `connectivity_changed`. Bölümler: §4, §7.

## Alıntı kaydı

Bu raporda kod bloğu biçiminde alıntı yapılmadı. Aşağıdakiler satır içi olarak kelimesi kelimesine aktarılan kısa ifadelerdir (olay adı, sabit, alan adı).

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
