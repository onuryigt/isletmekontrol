# F — Kardo Boss ve Kardo HR: koddan davranış raporu


> Not: PII denetimi için kod adlarındaki erişim anahtarı kelimesi `<jeton>`, çerez başlığı adı "Çerez" olarak yazıldı; değer yok.
Kapsam: `kardo-src/apk/boss.js` (Boss, işletme sahibi) ve `kardo-src/apk/hr.js` (HR, personel ve yönetici), hermes-dec ile çözülmüş sözde-JS. Kod çalıştırılmadı, ağa çıkılmadı. Kaynak gösterimi: `dosya:satır` + işlev adı (`fn:Ad`) ya da `_funN` ya da benzersiz dize. Satır numaraları çözülmüş dosyadaki satırlardır.

Güven notu: Akış ayrıntıları sözde-JS'ten okundu. "(çıkarım)" yazan maddeler doğrudan kodda görünmeyen, bağlamdan türetilmiş sonuçlardır.

Prompt injection: İncelenen bölgelerde bana yönelik talimat içeren dize ya da yorum görmedim.

---

## 1. Boss: uzaktan onay (POS Onayları, `pos_action_requests`)

### API
- Dört uç var: liste `GET shops/api/v2/pos_action_requests` (parametre: `restaurant_id`, `status`), detay `GET …/pos_action_requests/:id`, onay `POST …/:id/approve`, red `POST …/:id/reject`. Onay ve red gövdesi aynı: `{restaurant_id, note}`. Kaynak: boss.js:518401–518466, `fn:pos_action_requests`, `fn:pos_action_request_approve`, `fn:pos_action_request_reject`.
- `restaurant_id` her istekte merkezi API sarmalayıcısında Redux `auth.restaurant_id`'den ekleniyor. Kimlik `Access<jeton>` başlığıyla gidiyor, `Accept-Language` sabit `tr`. Kaynak: boss.js:432745–432762 (`_fun24831`, dize `'Access<jeton>'`).

### Ekranlar ve akış
- Rotalar: liste `/(drawer)/approvals` (`PosApprovalsScreen`), detay `/(drawer)/approvals/detail` (`id` parametresiyle). Kaynak: boss.js:515183 (rota haritası `'PosApprovals'`), boss.js:977606 `fn:PosApprovalsScreen`.
- Listede iki sekme var: **Bekleyenler** (`status=pending`) ve **Geçmiş** (`history`). Geçmiş için boş metin "Son 30 günde sonuçlanan talep yok" diyor, yani geçmiş 30 günle sınırlı (sunucu filtresi, çıkarım). Kaynak: boss.js:977633 (`'pending'`), 977824 (`'history'`), locale `posApprovals.emptyHistory` (boss.js:517326).
- Liste ekran odağa geldiğinde (`useFocusEffect`), çekip-yenilemede ve **push geldiğinde** (`subscribePushReceived`) yenileniyor. Periyodik yoklama yok. Kaynak: boss.js:977888 `useFocusEffect`, 977905 `subscribePushReceived`.
- Liste kartında: işlem tipi, tutar, özet, şube/masa, durum rozeti. Kart ayrıca `awaiting_pos_cancel` için "İade izni verildi" etiketi gösteriyor. Kaynak: boss.js:978219–978227 (`fn:renderItem`, `posApprovals.awaitingPosCancelShort`).
- Detayda gösterilen alanlar: şube, masa (`section_name` / `table_name`), talep eden, talep zamanı, açıklama (sebep), talep edilen indirim (`discount_request` / `receipt_discount_request`, yüzde ya da tutar), ürün kalemleri (adet x ürün), yeni birim fiyat (`new_unit_price`), adisyon indirimi, ödeme (`payment.payment_method`, `amount`), karar veren, karar kanalı, karar zamanı, karar notu, sonuç (`failure_reason`). Kaynak: boss.js:975820–976221 (`_fun26367`), yardımcılar boss.js:976750–977314 (`targetsSummary`, `requestedDiscount`, `tableLabel`).
- Talep bir **snapshot** taşıyor (`.snapshot`); "Talepten sonra kalem/ödeme değişti; işlem uygulanmadı" hatası, sunucunun onay anında adisyonu talep anındaki halle karşılaştırdığını gösteriyor. Kaynak: boss.js:977000–977320 (alan `snapshot`), locale `errors.targets_changed`.
- Onay/red düğmeleri yalnız durum `pending` iken görünüyor. Not alanı isteğe bağlı, çok satırlı, en çok 500 karakter. Red için ek onay penceresi var: "Bu işlem POS'ta uygulanmayacak. Reddetmek istiyor musunuz?" Onayda ek pencere yok. Kaynak: boss.js:976154 (`'pending'` kontrolü), 976270 (`'maxLength': 500`), 976300 `fn:confirmReject`.
- **Süre / zaman aşımı:** istemcide onay talebi için süre sayacı ya da `expire_at` kullanımı yok. `expire_at` yalnız kampanya/sözleşme modalında geçiyor. Kaynak: boss.js:982576 (`fn:onPress (982418)`, onay ekranı değil). Zaman aşımı varsa sunucuda ve `withdrawn`/`canceled` durumlarıyla yansıyor (çıkarım).

### İşlem tipleri, durumlar, kanallar, hatalar (locale tablosu)
- Tipler: kalem iptali, adisyon iptali, ikram, fiyat değişikliği, ödeme silme, zayi, indirim. Kaynak: boss.js:517294 `fn:get` locale, `posApprovals.types`.
- Durumlar: `pending`, `approved`, `rejected`, `withdrawn` (POS talebi geri çekti), `canceled`, `applied` (POS'ta uygulandı), `failed` (uygulanamadı). Onay ile uygulama ayrı adımlar: önce karar, sonra POS'ta uygulama sonucu. Kaynak: boss.js:517331 `posApprovals.status`.
- Karar kanalları (`decided_via`): `boss_app`, `sms_link`, `pos_pin` (yetkili POS'ta PIN girerek), `shop_panel`, `venue_panel`. Aynı talep beş farklı yoldan karara bağlanabiliyor. Kaynak: boss.js:517294 locale `posApprovals.via`.
- Hata kodları: `not_approver`, `already_decided`, `targets_changed`, `receipt_closed`, `receipt_locked` (adisyon ÖKC'ye kilitli), `paid_amount_exceeded`, `note_required` (zayi için not zorunlu), `price_change_failed`, `payment_removal_failed`, `apply_error`. Kaynak: boss.js:517335 `posApprovals.errors`; eşleme `fn:errorLabel` boss.js:976900, `fn:apiError` 977314.
- İade akışı: kartlı ödemenin silinmesi onaylanınca durum "İade izni verildi; ödemenin POS'tan iptal edilmesi bekleniyor" (`awaiting_pos_cancel`). Onay, ÖKC'deki iptali otomatik yapmıyor; kasiyerin cihazda iptal etmesini bekliyor. Kaynak: boss.js:975782–975803 (`posApprovals.awaitingPosCancel`).

### Push bildirimleri
- FCM <jeton> `POST shops/api/v2/notification_<jeton>s` ile kaydediliyor, çıkışta `DELETE shops/api/v2/auth/sign_out` gövdesinde `notification_<jeton>` gönderilip siliniyor. Kaynak: boss.js:518375 `fn:update_fcm_<jeton>`, 518386 `fn:sign_out`.
- Push yönlendirmesi: yalnız `data.type === 'pos_action_request'` ve `data.id` olan bildirim doğrudan onay detayına açılıyor. Aynı `id` 3 saniye içinde ikinci kez gelirse yok sayılıyor (çift açılmayı önleme). Kaynak: boss.js:217798–217802 (sabitler), `fn:openFromNotification` boss.js:217823 (`r0 = 3000`).
- Ön planda gelen push, açık onay listesini yeniliyor (`notifyPushReceived` / `subscribePushReceived`). Kaynak: boss.js:217976, 218000.
- Diğer bildirimler genel listede: `GET shops/api/v2/general_notifications`, okundu `POST …/:id/mark_as_read`, duyurular `GET shops/api/v2/customer_notifications`. Kaynak: boss.js:518689–518717.
- "Bildirim Ayarları" ekranında üç anahtar var (Kasa Açılış, Paket Servis, Şüpheli İşlem) ama **sabit kodlu ve yalnız yerel state**; API'ye yazılmıyor, kalıcı değil. Kaynak: boss.js:997351 `fn:NotificationSetting` (`{'id': 1, …, 'isActive': false}`), 997641 `fn:toggleSwitch`.

## 2. Boss: canlı satış, adisyon, kayıp raporları, gün sonu

### API (hepsi `shops/api/v2/…`, hepsi GET; `venue_api/v1` ya da `pos_app/api` yolu Boss'ta yok)
- Özet: `summary_reports`. Adisyonlar: `receipts`, `receipts/:id`. Zayi: `marked_as_wasteds/`, `…/:id`. İkram: `treats/`, `…/:id`. İndirim: `discounts/`, `…/:id`. İptal (silinen kalem): `removed_items/`, `…/:id`. Raporlar: `sale_reports/`, `payment_method_reports/`, `product_reports/`, `discount_reports/`, `discount_types/`, `campaigns/`. Paket sipariş: `orders`, `orders/:id`. Kaynak: boss.js:518468–518676 (her biri `Original name` ile).
- İki API katmanı var: eski axios sözlüğü (boss.js:518352) ve RTK Query `kardoApi` (boss.js:726168). RTK ayarı: `refetchOnMountOrArgChange: 120`, `keepUnusedDataFor: 120`. Yani veri en fazla 2 dakikalık önbellekle geliyor. Kaynak: boss.js:726168, 726376.
- **Canlı akış yok:** WebSocket/ActionCable aboneliği bulunmadı, `onCacheEntryAdded` yalnız log yazıyor. "Canlı" görünüm elle yenilemeyle sağlanıyor. Kaynak: boss.js:726376–726418 (`getReceipts`, `logCacheLifetime`).
- Elle yenileme sınırı: 60 saniyelik pencerede en çok 2 yenileme (`REFRESH_WINDOW_MS = 60000`, `REFRESH_LIMIT = 2`). Aşılırsa "Az önce yenilediniz…" uyarısı. Kaynak: boss.js:604544–604554 ve 604705–604707 (`_fun2056`), kullanım 744173 (`_fun21853`).

### Ekranlar (özet sekmesi)
- Açık adisyon (`active-bill`, `receipts` + `filter: 'active'`), adisyon sayısı (`bill-count`, `filter: 'all'`), iptaller (`canceled`), zayi (`loss-total`), indirim (`discount`), ikram (`treats`), paket (`orders`), maliyet (`cost`), hesap başı ürün (`product-per-bill`), açık adisyon tutarı, ortalama hesap, özel özet raporu. Kaynak: boss.js:515183 rota haritası; boss.js:841337 (`{'filter': 'active', …}`), 846247 (`{'filter': 'all', …}`).
- Adisyon detayı: ürünler (ikram / atık / iptal etiketleri), indirim, ödenen/kalan tutar, **ödeme geçmişi** (başarılı/başarısız, maskeli kart no), servis ücreti, personel alımı. Kaynak: locale `activeBillDetail` (boss.js:517294 bloğu); alan adları `payment_history`, `masked_card_number`, `payment_status`, `service_fee`, `staff_purchase` (boss.js 700000 sonrası özellik taraması).
- Kayıp raporları kişi bazlı: iptalde `removed_by`, zayide "Atık Notu", indirimde "İndirim Sebebi" ve "Personel Alımı" alanı. Kaynak: locale `cancelDetail`, `lossDetail`, `discountDetail`; alan `removed_by`, `discount_reason`.
- Satış kanalı raporu kaynakları (`source_key`): `pos`, `yemek_sepeti_v2`, `getir`, `trendyol`, `migros`. Kaynak: boss.js:960398–960414 (`_fun16497`).
- Özet yanıtında `pos_integration_active`, `service_fee`, `delivery_total`, `report_date_range` alanları okunuyor. Kaynak: boss.js:726771–726785 (`_fun21726`).
- Tarih filtresi: Bugün / Dün / Hafta / Ay / özel aralık (saatli). Özel aralık en çok 45 gün. İş günü başlangıcı şubenin `work_start_hour` alanından alınıyor (gece yarısını geçen işletmeler için gün sonu ayarı). Kaynak: locale `filter.maxRange`; boss.js:850153 (`_fun22407`, `work_start_hour`).
- **Kasa kapanışı / Z raporu / gün sonu ekranı Boss'ta yok.** "Kasa" yalnız bildirim ayarındaki "Kasa Açılış" anahtarında geçiyor. Kaynak: boss.js dize taraması (`cash|kasa|z_report|end_of_day` sonuçsuz).

## 3. Boss: POS ayarları uygulamadan değiştirilebiliyor mu?
- **Hayır.** Boss'taki yazma uçları yalnız: giriş/çıkış/<jeton> yenileme, FCM <jeton>, onay/red, bildirim okundu, sözleşme görüldü (`approvals/`), sözleşme imzası yükleme (`sign_requests/:id`, `signature.png`). Onay ayarı, yazıcı, ödeme yöntemi, ürün tükenme gibi bir uç yok. Kaynak: boss.js:518352 uç sözlüğü (34 anahtar), RTK uçları aynı yollar.
- Onay politikası (hangi işlem onaya düşer, kim onaylar) Boss'ta görünmüyor. `not_approver` hatası onaylayıcı listesinin sunucuda/panelde tutulduğunu gösteriyor (çıkarım). Kaynak: locale `posApprovals.errors.not_approver`.

## 4. HR: personel uygulaması (ve içindeki yönetici modu)

### Giriş ve roller
- Giriş: telefon numarası **veya** e-posta + şifre, `POST /shops/api/v1/auth/sign_in`. Biyometrik giriş ekranı var. Kullanıcı tipi seçimi: "İşletme Kullanıcısı" / "Üniversite Kullanıcısı"; üniversite tipi base URL'i başka bir sunucuya çeviriyor. Kaynak: hr.js:795462 (`LOGIN_URL`), hr.js:796629 (`{'type': 'university', …}`), hr.js:796969 (log dizesi).
- Şifre unutma/sıfırlama uçları ve kurallar (en az 6 karakter, rakam, büyük/küçük harf). Kaynak: hr.js:795558–795566, hr.js:835791.
- Ana sayfada "Personel Modu / Yönetici Modu" geçişi. Yönetici işlevleri `has_hr_access` ve panelden açılan yetkilere bağlı; kapalıysa "Lütfen panelden Personel Yönetimi > Mesai Yönetimi bölümünü aktif hale getirin" gibi yönlendirme. Kaynak: hr.js:863801–863804, 903249 (`has_hr_access`), 896849–896864.
- Profilde "Yönetici Paneli" ayrı bir yönetici uygulamasını (özel URL şemasıyla) açıyor ya da mağazaya yolluyor. Ayrıca `/isletme` web paneli uygulama içi WebView'de, `access_<jeton>` sorgu parametresiyle açılıyor. Kaynak: hr.js:910151–910257 (`MANAGER_APP_SCHEME`), hr.js:969067 (`RESTAURANT_URL`, `PanelWebview`).

### QR mesai ve mola
- Tek kamera ekranı (`/(tabs)/qr`) QR içeriğine göre dallanıyor: `shift-qr-break-mode` içeriyorsa mola aç/kapa, `shift-qr` içeriyorsa mesai başlat/bitir, `car-plate:` ile başlıyorsa servis aracı sayfası; kalan durumda personel alımı/ödeme QR'ı (çıkarım, dal sırası). Kaynak: hr.js:912703 `fn:HandleBarcodeDetection` (dizeler `'shift-qr-break-mode'`, `'shift-qr'`, `'car-plate:'`, `'shift_start'`, `'shift_end'`, `'break_start'`, `'break_end'`).
- Mesai/mola QR'ı: `POST /shops/api/v1/staffs/shift_check` ve `…/staffs/break_with_qr`, gövde `{uuid, access_<jeton>}`. QR'da şubeye ait bir `uuid` var; yanıt güncel `staff` durumunu (`shift_started`, `in_break`) döndürüyor. Okutmadan önce onay modalı ("Mesai Başlat/Bitir", "Molaya Çık/Mesaiye Dön"). Kaynak: hr.js:911660 `fn:BreakWithQR`, hr.js:911783 `fn:ShiftWithQR`, hr.js:912633 `fn:handleConfirm`.
- Uygulama içi mola düğmesi: `POST staffs/toggle_break`. İşletmede `qr_break_only` açıksa düğme personeli QR ekranına yönlendiriyor; bugüne shift yoksa mola engelleniyor ("Bugün için shift tanımlanmamış…"). Kaynak: hr.js:896618–896701 (`_fun31708`, `qr_break_only`, `TOGGLE_BREAK_URL`).
- Mola kuralları personel kartında: `max_break_count` (mola hakkı), `max_break_time` (toplam dakika, en fazla 999), "Mola Aşımı", "Fazla Mesai", "Eksik Mesai" hesapları. Kaynak: hr.js:953200, 917580–917676; alanlar `max_break_count`, `max_break_time`, `break_list`, `work_time`.

### Görevler (todos / staff_tasks)
- Personel: `GET /shops/api/v1/todos`, "Görevlerim", tamamlarken zorunlu fotoğraf ve/veya yazılı cevap. Kaynak: hr.js:966966 (`TODOS_URL`), 967936–967964.
- Yönetici: `staff_tasks` CRUD. Görev alanları: `title`, `content`, `task_type` (tek sefer, günlük sıralı/çoklu, haftalık belirli günler, aylık belirli günler), `target_type` (`single` bireysel, `team` ekip, `role_based` rol tabanlı), `answer_required`, `image_required`, `is_emergency` ("ACİL"), `notify` (görev zamanı yaklaşınca bildirim), `staff_task_responders_attributes`. Kaynak: hr.js:980420–980540 (`_fun34310` civarı), 982530–982551.

### Satış hedefi ve prim
- Hedefler: `GET /shops/api/v1/targets`. Hedefin kademeleri `bonus_steps`: her adımda `start` (minimum satış), `finish` (maksimum satış), `reward` (satış başı ücret, TL). Kapsam `resource_json` içindeki adların listesi (ürün/kategori, çıkarım). `target_type_i18n`, başlangıç/bitiş tarihi, ilerleme. Kaynak: hr.js:988833–989050 ("Minimum Satış:", "Maksimum Satış:", "Satış Başı Ücret:"), hr.js:989656 (`resource_json`), 989230 (`TARGETS_URL`).
- Primler: `GET /shops/api/v1/bonuses`, kalemler `{title, description, amount, status}`. Hesap sunucuda; istemci yalnız gösteriyor. Kaynak: hr.js:959570 (`BONUSES_URL`), 959550–960400.
- **Bahşiş:** HR ve Boss'ta bahşiş/tip alanı ya da ekranı yok. "Hakediş" sekmesi prime değil, davet (referans) kazançlarına ait. Kaynak: hr.js:903818 (`{'id': 'Hareketler', 'title': 'Hakediş'}` davet ekranında); `bahşiş|tip` taraması sonuçsuz.

### Personel puanı ve POS'la bağlantı
- **`staff_product_points` adı iki uygulamada ve pos.js'te geçmiyor.** En yakın yapı: personelin `staff_points` bakiyesi ("Günlük Puan, ücretsiz ürün alımı için gerekli puanı ifade eder") ve personel kartındaki `free_items` ("Günlük Ücretsiz İçecek"). Kaynak: hr.js:974699–974798, 952453/952847 (`free_items`); grep `staff_product_point` = 0.
- Personel alımı akışı (POS bağlantısı): personel POS'un gösterdiği QR'ı okutuyor → `GET /shops/api/v1/shoppings/new?access_<jeton>=…&uuid=…` → yanıt `shopping_request` (`payable_with_staff_points`, `paying_points`) ve personelin `staff_points`'i; "Gerekli Puan / Mevcut Puan / Yetersiz Puan" gösteriliyor → kabulde `POST /shops/api/v1/shoppings` gövde `{uuid, access_<jeton>, pay_with_staff_points}` → "Ödeme Başarıyla Tamamlandı". Red için `shoppings/1` ucu tanımlı. Boss tarafında bu alımlar "Personel Alımı / Personel Tüketimi" olarak raporlarda. Kaynak: hr.js:912024 `fn:PayWithQR`, 911918 `fn:Accept`, 912060–912431; boss locale `productReport.staffConsumption`, `discountDetail.staffPurchase`.
- POS girişiyle bağ: yönetici personel eklerken "Satış Ekranı PIN Kodu" tanımlıyor ("Personelin POS ekranına kendi hesabı ile giriş yapması için kullanacağı şifre"). Personel profilinde PIN değiştirme var. Kaynak: hr.js:953848–953879, 972725 ("PIN başarıyla değiştirildi").
- Personel formu alanları: `email`, `password` (PIN), `employment_start_at`, `free_items`, `break_time`, `shift_enabled` ("Mesai Aktif"), `staff_role_id`, `restaurant_role`, `manager_name`, `manager_surname`, `profile_attributes`, `staff_attributes`. Kaynak: hr.js:952740–952870 (`_fun33561`).

### Diğer HR modülleri (odak dışı, kısaca)
- Vardiya planlama (çoklu gün seçimi, çakışmada "Hepsini Üzerine Yaz / Mevcutları Koru"), hızlı stok sayımı (barkod/QR, günlük sayım oturumu), servis aracı, davet/referans (IBAN ile ödül). Kaynak: hr.js:977304–977424, 985584–988057, 795530, 904024–908555.

## 5. Ortak: kimlik, bildirim altyapısı, çoklu şube

- **Kimlik:** iki uygulama da access + refresh <jeton> kullanıyor, yerelde AsyncStorage `(yerel jeton anahtarı)`. Boss: `POST shops/api/v2/auth/sign_in`, yenileme `PUT shops/api/v2/auth/refresh`, istekte `Access<jeton>` başlığı. HR: v1 uçları, <jeton> çoğu istekte **gövdede ya da sorgu dizesinde** `access_<jeton>` olarak gidiyor (başlıkta değil). Biyometrik giriş bayrağı `biometric_enabled` (AsyncStorage anahtarı). Kaynak: boss.js:518353–518386, 432760 (`'Access<jeton>'`), 1010988 `fn:Login` (`(yerel jeton anahtarı)`); hr.js:838980, 863300, 912051 (`'?access_<jeton>='`).
- **Bildirim altyapısı:** FCM (+ yerel gösterim). Boss'ta tipli yönlendirme var (yalnız `pos_action_request`). HR'da bildirimler tek "Default Channel"da genel başlık/gövde olarak gösteriliyor, tip bazlı yönlendirme yok; <jeton> `POST /shops/api/v1/notification_<jeton>s` (`device: android`, `shop_profile`). Kaynak: boss.js:218018 `fn:registerNotificationOpenHandlers`; hr.js:838884–839142, 839297 `setupNotifications`.
- **Çoklu şube:** Boss'ta oturum `authenticated_restaurants` listesini getiriyor, seçili şube Redux'ta `restaurant_id`; şube seçicide "Tüm Şubeler" seçeneği var. `restaurant_id` her API çağrısına otomatik ekleniyor; onay listesinde her talep "Şube" alanıyla geliyor. Ayrı bir "network/zincir" nesnesi istemcide yok. Kaynak: boss.js:856431 (`authenticated_restaurants`), 516430 (auth state), 516509 `fn:setRestaurantId`, 515946 `fn:showBranchesList` (`branch.allBranches`). HR'da da `authenticated_restaurants` alanı var. Kaynak: hr.js özellik taraması.
- Para birimi Boss state'inde (`currencySymbol: '₺'`, `currency: 'TRY'`), arayüz 9 dil. Kaynak: boss.js:516430; locale blokları boss.js:517294–518211.

## 6. Ekran / rota listesi

### Boss (expo-router, drawer + tabs)
- Kök: `/` (Splash), `/onboarding`, `/login`, `/biometric-login`.
- Drawer: `notification`, `notification-setting`, `profile`, `contract` (+ `detail`), `approvals` (+ `detail`).
- Tab `summary`: `index`, `active-bill-total`, `average-bill-total`, `product-per-bill`, `cost`, `custom-summary-report`, `card-detail`, `active-bill` (+ `detail`), `bill-count` (+ `detail`), `canceled` (+ `detail`), `loss-total` (+ `detail`), `discount` (+ `detail`), `treats` (+ `detail`), `orders` (+ `detail`).
- Tab `sales`: `index`, `sales-report`, `campaign-report`, `cancel-product-report`, `cancel-product-stats`, `discounted-product-report`, `discounted-product-stats`, `discount-report`, `discount-stats`, `payment-type-report`, `payment-type-stats`, `product-report`, `product-stats`, `sales-channel-report`, `custom-sales-report`.
- Kaynak: boss.js:515183 (eski ad → yol haritası), boss.js:408191 `fn:metroContext` (dosya listesi).

### HR (expo-router + src/screens)
- `(auth)`: `login`, `biometric_login`, `onboarding`, `reset_password`.
- `(tabs)`: `home`, `shift`, `qr`, `invite`, `profile`.
- İtilen ekranlar: `Bounties` (primler), `Targets` (+ detay modal), `Missions` / görevler, `Home/Notifications`, `Camera`, `Invite`, `Profile/EditProfile` (+ `InputChange`, PIN, şifre, telefon), `PanelWebview`, `Stok` (+ `qr_camera`, `stok_detail`), `Shift/Employes/Employees`, `Shift/Manager` (`ManageShift/AddShift`, `DesignEmployeeShift`, `ManageTasks/AddTask`, `ManageTasks/AllTasks`, `StaffManage/AddStaff`, `StaffManage/EditStaff`).
- Kaynak: hr.js dize taraması (`./(auth)/…tsx`, `./(tabs)/…tsx`, `./src/screens/…`).

---

## Bizim için öneri

1. **Onayı iki aşamalı durum makinesi yap:** `pending → approved/rejected/withdrawn/canceled`, sonra `approved → applied/failed`. "Onaylandı ama uygulanamadı" durumunu sahibe ve POS'a ayrı göster. Kardo'nun en güçlü fikri bu.
2. **Talep anında snapshot al, onay anında karşılaştır.** Adisyon arada değiştiyse (`targets_changed`), kapandıysa ya da ÖKC'ye kilitliyse hiçbir şey uygulama. Hata kodlarını Kardo'daki gibi sabit bir sözlükte tut.
3. **Karar kanalı alanı (`decided_via`) ekle:** sahip uygulaması, SMS linki, POS'ta yönetici PIN'i, panel. Denetim kaydında kimin hangi kanaldan onayladığı görünsün. POS'ta "yönetici PIN'iyle yerinde onay", internet yokken de iş görür.
4. **Kartlı ödeme iadesini "izin verildi, cihazda iptal bekleniyor" ara durumuyla modelle.** Onay ÖKC'yi otomatik iptal etmesin; kasiyere görev olarak düşsün.
5. **Push'u tipli ve derin bağlantılı gönder** (`type` + `id`), istemcide kısa süreli tekrar engeli koy. Push gelince açık liste yenilensin. Kardo'nun zayıf yanı bildirim ayarlarının sahte olması; biz gerçek, sunucuda saklanan bildirim tercihleri (kasa açılış, şüpheli işlem, paket) yapalım.
6. **Canlı izlemede Kardo'yu geçebileceğimiz yer:** Boss'ta WebSocket yok, 2 dk önbellek ve dakikada 2 yenileme sınırı var. Açık masalar ve onay kuyruğu için anlık akış (SSE/WebSocket) farkı yaratır.
7. **Gün sonu / kasa kapanışı ekranı** Boss'ta yok. Yönetim uygulamamızda Z raporu, kasa farkı ve kapanış onayı göstermek doğrudan bir boşluğu doldurur. `work_start_hour` benzeri "iş günü başlangıç saati" ayarını baştan koy.
8. **Mesai/mola QR'ını şube `uuid`'li QR ile yap ve "yalnız QR'la mola" anahtarı ekle.** Ucuz ve konum hilesine dayanıklı. QR içeriğine önek koyup tek kamera ekranından dallandırmak iyi bir UX.
9. **Personel alımını POS'ta QR ile, personel puanı/ücretsiz hak ile bağla.** Kasiyer personel alımını başlatır, personel kendi telefonundan onaylar; rapora "Personel Tüketimi" olarak düşer. Ürün bazlı puan istiyorsak (Kardo'da istemcide yok) bunu fark olarak tasarlayabiliriz.
10. **Güvenlik dersi:** HR access <jeton>'ı sorgu dizesinde ve gövdede taşıyor; biz yalnız `Authorization` başlığı ve kısa ömürlü <jeton> kullanalım.

## POS eşlemesi

- **POS-4 (onaylı işlemler):** Onaya düşen yedi tip: kalem iptali, adisyon iptali, ikram, fiyat değişikliği, ödeme silme, zayi (not zorunlu), indirim (yüzde/tutar, kalem ya da adisyon). POS talepte sebep, kalemler, yeni fiyat, indirim ve ödeme bilgisini snapshot olarak gönderir; personel talebi geri çekebilir (`withdrawn`). Ödenmemiş tutarı aşan iptal ve ÖKC'ye kilitli adisyon reddedilir. Kaynak: boss.js:517294 locale `posApprovals.types`, `errors`.
- **POS-8 (kasa/rapor):** Boss'un okuduğu raporlar: özet, açık/kapanan adisyon, iptal, zayi, ikram, indirim, ödeme tipi, ürün, kampanya, satış kanalı (POS + paket platformları), paket sipariş, maliyet. Kasa kapanışı/Z raporu yok; bizde POS-8 bunu kapsamalı. Kaynak: boss.js:518468–518676, 515183.
- **POS-10 (onay):** Karar kanalları: uzak (sahip uygulaması, SMS linki, panel) ve yerinde (POS'ta yetkili PIN). Onay sonrası POS uygular ve `applied/failed` bildirir; kartlı ödeme iadesinde "POS'ta iptal bekleniyor" ara durumu. Kaynak: boss.js:517294 `posApprovals.via`, 975782.
- **Yönetim:** Şube seçici + "Tüm Şubeler", her çağrıda `restaurant_id`; 45 günlük tarih aralığı sınırı; iş günü başlangıç saati; POS ayarları mobilde değiştirilemez (yalnız web panel). Kaynak: boss.js:516430, 515946, 850153.
- **Personel:** POS girişi için personel PIN'i HR'dan atanır/değişir; mesai/mola QR'ı; görevler; kademeli satış primi (`bonus_steps`); personel puanı ve QR ile personel alımı POS'la doğrudan bağlı. Kaynak: hr.js:953848, 911660–912431, 988833–989050.

## Alıntı kaydı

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
