# Konu D — Paket sipariş, raporlar, diğer ekranlar (Kardo POS web)

Kapsam: `pages/Orders/**`, `pages/Reports/*`, `pages/SoldOutProducts/*`, `pages/Shifts/Shifts.js`, `pages/Todos/Todos.js`, `components/Pos/CustomerModal.js`, `components/SearchBar/SearchBar.js`, `hooks/useKioskKeyboard.js`, `i18n/**`. Yardımcı olarak okunan: `operations/ReceiptItemOperations.js` (API sarmalayıcıları), `socket/SocketConnection.js`, `components/Footer/Footer.js`, `helpers/utils.js`.
Kök: `/private/tmp/claude-501/s/168960144653/scratchpad/kardo-src/pos/`. Kod çalıştırılmadı; yalnız okundu.

Genel not: İncelenen dosyalarda bize yönelik talimat içeren yorum/metin bulunmadı. Durum makinesinin büyük kısmı **sunucuda**: istemci `delivery_status`, `set_step`, `status_text`, `courier_status` alanlarını hazır alıyor; istemci yalnız "sonraki adım" fiilini gönderiyor.

---

## 1. Ortak sipariş modeli, adaptörler, durumlar

### 1.1 Sipariş kaydının ortak alanları (sunucudan gelen)
- `id`, `source` (sağlayıcı), `delivery_status` (sunucuda tüm sağlayıcılar için normalize), `status_text` (hazır Türkçe etiket), `set_step` (ilerleme çubuğunda aktif adımın 1 tabanlı sırası), `is_scheduled`, `scheduled_date`, `created_at`, `cancel_reason`, `courier_type`, `courier_status`, `courier_id`, `courier_name`, `item_vat_rates` (ÖKC için ürün→KDV), `order_json` (platformun ham yükü). — `Orders.js`, `OrderRow.js`, `StandardDetail.js`, `StandardProgress.js:9`
- `source` değerleri: `yemek_sepeti`, `yemek_sepeti_v2` (Delivery Hero API), `getir`, `trendyol`, `migros`, `fuudy`, `mobile_app` (kendi mobil uygulaması), `pos` (POS'ta açılan eve servis masası). — `OrderRow.js:13-24`, `OrderDetailPanel.js:29-44`

### 1.2 Durum grupları (normalize liste)
- 5 grup + `other`. Bekleyen grubuna ileri tarihli onay bekleyenler ve "ileri tarih için onaylandı" da giriyor. "Yolda" grubunda Getir'e özgü bir durum adı (`order_handed_over_to_getir`) ortak listeye sızmış. — `orderStatus.js:4-10`
- Hızlı onay yalnız `approval_pending` ve `approval_pending_for_scheduled` için anlamlı (`CanQuickApprove`; bu sürümde çağıran yok). — `orderStatus.js:28-30`
- Grup renkleri: bekleyen kırmızı, hazırlanıyor sarı, yolda mavi, tamamlanan yeşil, iptal gri. — `orderStatus.js:19-26`

### 1.3 Geçişler (istemcinin gönderdiği fiiller)
- Tek uç nokta: `PUT orders/{id}` gövde `{delivery_request: {status}}`. Fiiller: `approved`, `prepared`, `handover`, `delivered`, `cancel`, `reject`. İptal/redde `cancel_reason` (sebep kimliği/metni) ve sabit `cancel_description: "Özür dileriz"` eklenir. Başarıda sipariş Redux'ta güncellenir ve detay `GET orders/{id}` ile yeniden çekilir. — `Orders.js:73-87`, `Orders.js:94-101`
- Adım çubuğu: adım sırası < `set_step` → tamamlandı (completedLabel), = `set_step` → tıklanabilir tek buton (bu fiili gönderir), > → bekliyor. Yani **hangi adımın aktif olduğuna sunucu karar verir**; istemci sadece sıradaki fiili tetikler. — `StandardProgress.js:5-63`, legacy `progress/Step.js:97-102`
- Adım setleri (platform/teslimat tipine göre): — `adapters.js:13-43`
  - GENERIC: Onayla & Hazırla → Hazırlandı → Teslim Et (`approved`,`prepared`,`delivered`)
  - PROVIDER_COURIER (platform kuryesi): Onayla & Hazırla → Kurye Çağır → Kuryeye Teslim Et (`approved`,`prepared`,`handover`)
  - TRENDYOL "GO" ve DH rider: ilk 2 adım (kurye çağrıldıktan sonra süreç platformda)
  - MIGROS_RESTAURANT (restoranın kendi kuryesi): Onayla → Hazırlandı → Yola Çıkar → Teslim Et (4 adım)
  - DH_PICKUP ve TAKE_AWAY (gel-al): Onayla → Hazırlandı → Müşteriye Teslim Edildi
  - FUUDY kuryesi: yalnız 1 adım (Onayla & Hazırla)

### 1.4 Adaptör: ham `order_json` → ortak görünüm modeli
- Ortak model alanları: `progressSteps, orderCode, customerName, phones[], paymentText, deliveryTimeText, addressLines[], addressNote, unitText (apartman/kat/kapı), deliveryMethodText, flags[], orderNote, vendorNote, items[{name, qtyText, priceText, oldPriceText, options[{text, struck}], note}], totals[{label, valueText, strong}], okcProducts[{remoteId, quantity, price, name}] | null, courierAssignable, cancelStatus(order), cancelMode?, canCancel?`. — `adapters.js:45-76` (örnek), `StandardDetail.js`
- Adaptör hata atarsa veya `order_json` yoksa `null` döner → eski, platforma özel ekrana düşülür (güvenli geri dönüş). — `adapters.js:492-501`, `OrderDetailPanel.js:16-25`
- Sağlayıcı farkları (adaptör içinden):
  - **YemekSepeti (eski)**: düz alanlar; tek "Toplam"; adres metni "…kullanıcı adresi kuryeye iletilmiştir" içeriyorsa kurye atanamaz (platform kuryesi demek). ÖKC yok. — `adapters.js:45-76`
  - **Getir**: `deliveryType` 1 = Getir kuryesi akışı (PROVIDER_COURIER), 0 = restoran kuryesi; ama `deliveryMethodText` ve `courierAssignable` **ters** yorumluyor (0 → "Getir Kurye" ve atanamaz). Yani adım seti ile kurye etiketi tutarsız; bizde tek bir boolean'dan türetilmeli. İleri tarih: "İleri Tarih - GG/AA/YYYY SS:dd" yoksa "Hemen". Bayraklar: Kapıyı Çalma, Plastik çatal istemiyor. — `adapters.js:78-126`
  - **Trendyol**: satır adedi = `items` içinde `lineItemId` olanların sayısı; satıcı payı kupon + promosyon toplamı indirim olarak düşülür, satırda eski fiyat üstü çizili; toplamlar "Toplam / İndirim / Ödenecek Tutar". Opsiyonlar: modifier (+fiyat), "Ekstra:" (+fiyat), çıkarılan malzeme (üstü çizili). `scheduledDate` +3 saat ile gösteriliyor (UTC→TR elle düzeltme). `GO` = platform kuryesi. — `adapters.js:128-217`
  - **Migros Yemek**: fiyatlar kuruş (`/100`); opsiyonlar özyinelemeli, hariç tutulanlar "−fiyat" ve üstü çizili; `deliveryProvider === 'RESTAURANT'` ise 4 adımlı kendi kurye akışı. `ringDoorBell` **false** ise "Kapıyı Çalma" bayrağı; temassız teslim "Siparişi Kapıya Asın". **Onay beklerken iptal = `reject`, sonra `cancel`** (başlık da "Red sebebi seçin"/"İptal sebebi seçin"). — `adapters.js:219-278`, `MigrosYemek.js:32-35,57`
  - **Delivery Hero (YS v2)**: `expeditionType` delivery/pickup; `riderPickupTime` varsa platform kuryesi (2 adım) ve kurye atanamaz. Sipariş kodu "kısaKod - kod". Gel-al'da ödeme metni "… - Online Ödendi" / "… - Kapıda Ödeme" (`payment.status === 'paid'`). `preOrder` → "İleri Tarihli Sipariş, Teslim Saati: SS:dd". Ürün adı + varyasyon adı birleşik; seçimler ve malzemeler özyinelemeli. İşletme notu (`vendorComment`) ayrı satır. — `adapters.js:280-353`
  - **Fuudy**: `courier_type` fuudy/come_get/diğer → üç farklı akış; +3 saat düzeltmesi. — `adapters.js:390-441`
  - **Mobil uygulama**: ödeme metni sabit "Mobil Ödeme"; teslim saati, `pick_up_time` oluşturulmadan 10 dk'dan sonraysa saat, değilse "Hemen"; gel-al'da ürün notu gizlenir, sipariş notu `extras.note`'tan. **İptal edilemez** (`canCancel:false`). — `adapters.js:443-479`
  - **POS (eve servis masası)**: iptal **serbest metin** (`cancelMode: 'free_text'`); her zaman kurye atanabilir; ÖKC modalı yok (adisyon zaten POS'ta). — `adapters.js:355-388`
- Not: `OrderDetailPanel.js:16-17` yorumu "fuudy, mobile_app adaptörsüz" diyor ama `ADAPTERS` içinde ikisi de var → yorum eskimiş. — `adapters.js:481-490`

### 1.5 Liste ekranı
- Sipariş listesi `GET orders?page=N` (yalnız bulut, `{target:'cloud'}`; çevrimdışı kuyruğa **asla** alınmaz, internet yoksa "Bu ekran internet gerektirir"). Sayfalı (`total_pages`). — `Orders.js:31-45`, `Orders.js:174-177`
- Filtre çipleri: Tümü, Bekleyen, Hazırlanıyor, Yolda, Tamamlanan, İptal, İleri Tarihli; her çipte sayaç; İptal ve İleri Tarihli sayaç 0 ise gizlenir; Bekleyen > 0 ise çip kırmızı vurgulu. Sayaçlar yalnız **o sayfadaki** siparişlerden hesaplanır. — `Orders.js:17`, `Orders.js:57-71`, `Orders.js:103-122`
- Satır: sağlayıcı rozeti, müşteri adı, "GG.AA SS:dd · kurye adı", durum hapı, geçen süre ("az önce" / "N dk önce" / "N sa önce"; ileri tarihlide planlanan tarih). **Bekleyen + ileri tarihli değil + ≥10 dk** ise kırmızı kalın "●" acil işareti. Bekleyen satırların zemini kırmızımsı. Süre her 60 sn yenilenir. — `OrderRow.js:58-102`, `orderStatus.js:47-58`, `Orders.js:52-55`
- Canlı güncelleme: soket `order_update` → Redux'ta sipariş değişir; `new_order_bell` → cihaz ayarında `ring_bell_on_orders` açıksa yerel kabuğa (RN WebView / CefSharp / WebView2) zil mesajı. — `socket/SocketConnection.js:39-51,168-179`
- Alt bardaki sipariş sayacı: her 10 sn `GET orders/count` (en az bir platform entegrasyonu varsa; `custom_instance` ise hiç). — `Footer.js:29-56`, `ReceiptItemOperations.js:1474-1481`
- Platform açık/kapalı (restoran "aktiflik") anahtarı: her platform için çip, yeşil (hepsi açık) / sarı (kısmen) / kırmızı (hepsi kapalı) nokta + "açık/toplam"; modalda şube bazında anahtar. `PUT orders/{entegrasyonId}/restaurant_activity_status {provider, status}`; yanıt restoranı ve mesajı döndürür. — `ProviderToggler.js:11-125`

## 2. Onay / red / iptal, hazırlama süresi, ileri tarih, kurye

- **Onay**: ayrı bir "hazırlama süresi" seçimi **yok**; onay tek tık (`approved`). Hazırlama süresi yalnız harici kurye entegrasyonunda (aşağıda) soruluyor. — `StandardProgress.js:42-53`, `adapters.js:13-43`
- **İptal sebepleri**: platform siparişlerinde `GET orders/{id}/cancel_reasons` → `cancel_reasons: [[etiket, değer], …]`; ilk sebep önceden seçili; sebep seçilmeden gönderilemez. Liste **sunucudan** gelir (dil dosyasında iptal sebebi metni yok). POS siparişinde serbest metin textarea. — `StandardDetail.js:32-56`, `StandardDetail.js:288-320`
- **İptal edilebilirlik**: grup tamamlanan/iptal değilse, `cancel_reason` boşsa ve adaptör `canCancel !== false` ise. Mobil uygulama siparişi iptal edilemez. — `StandardDetail.js:29`
- **Red vs iptal**: yalnız Migros'ta ayrı fiil (`reject` onaydan önce). Diğerlerinde hep `cancel`. — `adapters.js:276`
- İptal edilmiş siparişte üstte kırmızı "Sipariş İptal Edildi: {sebep}" şeridi. — `StandardDetail.js:96-101`
- **İleri tarihli**: `is_scheduled` veya teslim metni "İleri Tarih" ile başlıyorsa mavi "İleri Tarihli Sipariş — {tarih}" şeridi; listede ayrı filtre ve rozet; ileri tarihliler acil sayılmaz. Saatler bazı platformlarda +3 saat elle kaydırılıyor (saat dilimi hatası riski). — `StandardDetail.js:28,103-110`, `OrderRow.js:61,94-98`, `adapters.js:183,401`
- **Kurye atama butonu görünürlüğü**: restoranda `courier_tracking_enabled` açık + adaptör `courierAssignable` + iptal değil + grup tamamlanan/iptal değil; `courier_status` `not_assigned`/`pending` ise "Kurye Ata". Zaten `shop` (kendi kuryesi) atanmışsa yalnız `pending/rejected/delivery_failed/cancelled_by_driver` durumunda "Değiştir"; `maxi_jet` atanmışsa değiştirilemez. — `StandardDetail.js:58-79`
- **Kurye çekmecesi**: `GET orders/couriers` → her kurye için "Aktif Paket" ve "Günlük Paket" sayısı. Seçenekler: kendi kuryesi (`courier_type:'shop', courier_id`), harici MaxiJett (`courier_type:'maxi_jet', prepare_time` 5–60 dk, 5'er adım, varsayılan 10), harici Hesap Kurye (`prepare_time: 0`). Harici seçenekler restoran `courier_integrations.{x}.enabled` ile görünür. Kayıt: `PUT orders/couriers/{orderId}`. — `CourierDrawer.js:14-64,74-126,160-186`, `ReceiptItemOperations.js:1722-1733`
- **Kurye durumları**: `not_assigned`, `pending` (gri), `approved` (sarı), `picked` (mavi), `delivered` (yeşil), `rejected`/`delivery_failed` (kırmızı), `cancelled_by_driver`. — `orderStatus.js:32-45`, `StandardDetail.js:62`
- **Kendi kuryesi vs platform kuryesi**: platform kuryesi (Getir/Trendyol GO/DH rider/Migros/Fuudy kuryesi/YS adres gizli) → kurye atanamaz, adım seti "Kurye Çağır / Kuryeye Teslim Et"; kendi kuryesi → "Hazırlandı / Teslim Et" veya Migros'ta "Yola Çıkar". — §1.3, §1.4

## 3. Sipariş → adisyon, ödeme türü, ÖKC

- **POS kaynaklı (eve servis masası) sipariş**: adisyon POS'ta açılır, `order_json` içinde `receipt_id`, `receipt_active`, `tsm_locked_by` taşır. Beko ÖKC (bulut/TSM) açık restoranda adisyon açık, kilitsiz (`tsm_locked_by === 'none'`) ve iptal değilse "cihaza gönder" butonu: `POST receipts/{receiptId}/send_to_tsm`; başarıda "cihazda devam edin" bildirimi. — `PosOrder.js:20-38`, `ReceiptItemOperations.js:1899-1905`
- **Platform siparişleri**: ayrı bir POS adisyonuna dönüştürülmüyor; mali belge "Pos Fişi Çıkar" ile basılıyor. Koşul `PosIntegrationEnabled`: restoranda `delivery_service_okc_enabled` açık **ve** en az bir ödeme yönteminde `pos_print_payment` var; adaptörün `okcProducts`'ı null değil (Getir, Trendyol, Migros, DH). — `helpers/utils.js:4-6`, `StandardDetail.js:132-144`
- **ÖKC modalı**: her ürün için KDV seçimi (%10, %20, %1), varsayılan `item_vat_rates[ürünId]` yoksa %10; toplam = satır fiyatları toplamı (Trendyol'da satıcı indirimi düşülmüş). Gönderim `POST orders/{id}/print_okc_ticket {vat_rates: {id_<remoteId>: oran}}`; `success && data.sent !== false` değilse sunucu mesajı veya "Pos fişi gönderilemedi" 5 sn hata. — `OkcModal.js:10-39`, `ReceiptItemOperations.js:1823-1831`
- **Ödeme türü**: ortak alan yok; platformun ham metni gösteriliyor (Getir `paymentMethodText.tr`, Trendyol `paymentType`, Migros `payment.type.description`, POS `payment_method`, mobil sabit "Mobil Ödeme"). "Online Ödendi / Kapıda Ödeme" ayrımı yalnız DH gel-al'da hesaplanıyor. — `adapters.js:52,85,181,245,306-308,363,451`
- **Yazdır**: `POST orders/{id}/print` (mutfak/paket fişi, bulut). — `ReceiptItemOperations.js:1482-1490`

## 4. Telefon siparişi ve müşteri modalı

- Modal yalnız `table.is_home_delivery` masasında render edilir; adisyon yoksa, `force_open_customer_selection` ise veya adisyonda müşteri yoksa kendiliğinden açılır. URL `?phone=` adisyondaki müşteriden farklıysa da açılır. — `pages/Pos/Pos.js:702`, `CustomerModal.js:95-105`
- **Arayan numara (caller ID)**: soket `incoming_call` → sol üstte kapanmayan bildirim "{ad - tel} arıyor."; tıklayınca numara store'a yazılır; modal açılınca numara (veya URL `phone`) numara alanına yazılır ve aranır. (Numara değişince otomatik arama kodu yorum satırında, devre dışı.) — `SocketConnection.js:180-199`, `CustomerModal.js:33-40,61-85`
- **Arama**: telefon alanı >5 karakter olunca otomatik; telefon doluysa `phone_i_cont`, değilse ad `name_i_cont` ile `GET delivery_customers?filter[...]` (yerel sunucu, kuyruklanabilir yol). Sonuç yoksa "müşteri yok + oluştur" butonu. — `CustomerModal.js:44-49,117-132`, `ReceiptItemOperations.js:1497-1503`
- **Kayıt alanları**: müşteri `name`, `phone`; adres `address_name`, `address` (zorunlu, textarea), `address_description` (tarif), `contact_phone` (sayısal). Yeni müşteri ilk adresiyle birlikte (`delivery_addresses_attributes`) oluşturulur. — `CustomerModal.js:25,169-192`
- **API**: `POST delivery_customers`, `PUT delivery_customers/{id}`, `POST delivery_customers/{id}/delivery_addresses`, `PUT …/delivery_addresses/{aid}`, `DELETE …/delivery_addresses/{aid}`; adresi adisyona bağlama `PUT receipts/{id} {delivery_address_id}` (adisyon yoksa `POST receipts {id: masaId, delivery_address_id}`); müşteriyi kaldırma = `delivery_address_id: null`. — `ReceiptItemOperations.js:155,163,1507-1579`, `CustomerModal.js:106-116,445-448`
- Adres seçilmeden "ata" çalışmaz. Adres silinince seçim sıfırlanır. Yeni adres eklenince ilk adres seçilir. — `CustomerModal.js:106-109,144-149,228-244`
- Modal açıkken barkod alanının otomatik odaklanması kapatılır (telefon rakamları barkoda kaçmasın); SearchBar da odaklı bir input varken odağı çalmaz. — `CustomerModal.js:29-32`, `SearchBar.js:31-42`

## 5. Raporlar ekranı

- Uçlar: `GET reports {start_date, end_date}` (ilk açılışta boş → sunucu varsayılan aralığı döndürür), `POST reports {…}` = yazdır (aynı veriyi döndürür). — `Reports.js:18-25`
- **Gün sınırı (05:00)**: istemcide **yok**. Varsayılan başlangıç/bitiş `report.start_date` / `report.end_date` olarak sunucudan gelir; tarih alanları `datetime-local`, alt sınır `restaurant_created`, üst sınır yarının gün sonu. 05:00 kuralı varsa sunucudadır. — `Reports.js:67-87`
- **Kartlar (tam rapor)**: Toplam Ciro (`total_revenue ?? transaction_sum ?? 0`), Açık Masa Tutarı (`open_sum`), Toplam Ürün Adedi (`amount_sum`), Toplam Ürün Tutarı (`price_sum`), İkram Tutarı (`treat_sum`), İptal-İade Adedi (`refund_amount_sum`), İptal-İade Tutarı (`refund_price_sum`), İndirim Tutarı (`discount_sum`), Ödeme Adedi (`transaction_count`), Ödeme Tutarı (`transaction_sum`). Formüller sunucuda; istemci yalnız gösteriyor. — `Reports.js` tile tanımları, `deliveryRows.js:9`
- **Ülke kuralı**: restoran ülkesi `NL` ise yalnız Toplam Ciro, Ödeme Tutarı, Ödeme Adedi, İndirim Tutarı (minimal rapor); Yazdır yine görünür. — `Reports.js:12-13,107-113`
- **Tablolar**: Kategori (oran %, ad, adet, tutar), Ödeme tipi (oran, ad, adet, tutar), Paket servis platformları (oran, platform, adet, tutar; yalnız veri varsa). — `Reports.js:149-248`, `deliveryRows.js:1-7`
- Filtre: yalnız tarih-saat aralığı (personel/kasa/şube filtresi yok). — `Reports.js:29-38`

## 6. Tükenen ürünler, vardiya, görevler

### Tükenen ürünler
- İki mod: **Ürünler** ve **Opsiyonlar**; ayrıca çapraz "Tükenenler" hızlı sekmesi. Arama veya Tükenenler aktifken kategori sekmesi yok sayılır, tüm kategoriler taranır, boş gruplar atılır. — `selectVisible.js:1-34`, `SoldOutProducts.js:140-154`
- Varyantlı ürünün kendisi satılabilir değil; her alt ürün ayrı açılıp kapanır, kartta ebeveyn adı alt yazı; arama ebeveyn adına da eşleşir (Türkçe küçük harf). — `SoldOutProducts.js:16-39,107-116`
- Opsiyon grupları zorunlu varyantlar + isteğe bağlı opsiyonlardan toplanır, öğeler id ile tekilleştirilir; `product_variant_id` olmayan eski satırların grubu atlanır (uç 422 verir). Menü (bundle) ürünlerinde slot başına grup. Sekmeler grup **adına** göre (her üründe "Boy" tekrar etmesin). — `collectVariantGroups.js:1-46`, `SoldOutProducts.js:122-135`
- Aç/kapa: tükendiyse `DELETE sold_out_products/{id}` / `DELETE sold_out_variant_items/{id}`, değilse `POST sold_out_products {product_id}` / `POST sold_out_variant_items {product_variant_item_id}`. Her yanıt iki listeyi de (`sold_out_product_ids`, `sold_out_variant_item_ids`, `sold_out_variant_item_count`) döndürür; tek seferde bir işlem (loading guard). — `SoldOutProducts.js:160-186`
- Sayfa her açılışta ürün ağacını yeniden çeker; kategori seçimi yereldir (POS ekranının kategorisini değiştirmez). Soket `sold_out_products` ile diğer cihazlar senkron. — `SoldOutProducts.js:55-69`, `SocketConnection.js:200-201`
- Barkodla eklenen menü ürününün bir slotu tükenmişse "menü kullanılamaz" hatası. — `SearchBar.js:62-73`

### Vardiya (QR mesai)
- Salt okunur liste: `GET shifts` → personel adı, mesai (başlangıç–bitiş), giriş, çıkış (yoksa "-"), mola süresi (dk), molada ise ikon. Giriş/çıkış QR ile mobil tarafta yapılıyor; bu ekranda giriş/çıkış aksiyonu yok. — `Shifts.js:9-87`, `ReceiptItemOperations.js:1368-1371`

### Görevler
- `GET todos` → tamamlanan (başlık, yapan personel, tamamlanma saati) ve bekleyen (başlık, görev saati; fotoğraf gerektirenlerde "!" ikonu). — `Todos.js:26-69`
- Tamamla: `PUT todos/{id} {staff_todo: {completed: true, answer}}`; `answer_required` ise cevap boş olamaz; `image_required` ise POS'tan tamamlanamaz, "mobil uygulamadan onaylayın" notu. — `Todos.js:70-89,118-140`, `ReceiptItemOperations.js:1343-1351`

## 7. Dil dosyası ve ekran klavyesi

- Diller: `tr` (varsayılan ve yedek dil), `en`, `nl`, `ru`, `uz`, `pl`, `ro`, `sr`; i18next + ICU. `tr` 877 / `en` 873 / `nl` 758 / diğerleri 693 satır → yeni anahtarlar (`connectivity`, rapor platform anahtarları) yalnız tr/en'de, diğerleri Türkçeye düşer. — `i18n/index.js`, `i18n/locales/*`
- `tr` üst anahtar grupları: loyalty, messages, keyboard, login, receiptMenu, cash_installation, discounts, todos, soldOut, unpaid_invoices, printer_message, footerMenu, table, table_search, sections, receipt, customer, receipt_item, summary, times, productModal, bundle, balance, campaigns, keyboardValues, alerts, payments, pagination, waitstaff_call, shift, order, notifications, history, expense, closing, kitchen, report, toast_messages, table_names, table_lock, service_customer_count, searchScreen, restaurant_transactions, navigation, pos_connection, customer_display, price_change, courses, pos_approvals, connectivity. — `tr.js` (`grep` ile)
- İşe yarar listeler: `order.filters` (7 filtre + boş mesaj), `order.statuses_and_buttons` (14 adım/buton etiketi), `order.detail` (~45 detay etiketi), `report` (18 etiket), `customer` (31 alan/placeholder), `soldOut` (15), `shift` (5), `connectivity` (2). İptal sebebi metinleri dil dosyasında **yok** (sunucudan). — `tr.js:540-621,693-712,318-349,215-230,533-539,872-876`
- Ekran klavyesi (`useKioskKeyboard`): KioskBoard tabanlı; cihazda `hide_soft_keyboard` açıksa hiç bağlanmaz; callback ref (modal portalı geç çizildiği için); barkod alanı klavyeyi açmadan odaklanabilir (`focusWithoutKeyboard`), dokununca yeniden açılır; unmount'ta klavye DOM'dan temizlenir. — `hooks/useKioskKeyboard.js:6-101`
- SearchBar barkod: Enter'da satırlar 150 ms içinde birleştirilip (çok satırlı karekod) tek barkod olarak gönderilir; yalnız `business_type === 'market'` veya `custom_instance`'ta. Ctrl kısayolları engelli. — `SearchBar.js:53-119`

---

## Bizim için öneri

1. **Durum makinesini sunucuda tut, istemciye "sonraki fiil" ver**: Kardo'nun `set_step` + adım listesi modeli basit ve sağlam. Bizde `next_actions[]` (fiil + etiket) döndürmek, adım setini sağlayıcıya göre istemcide kodlamaktan daha iyi.
2. **Tek normalize model + güvenli geri dönüş**: adaptör hatasında ham görünüme düşme iyi fikir; ama normalizasyonu **sunucuda** yap (Kardo'da yarısı istemcide, +3 saat gibi saat dilimi yamaları ve Getir'de ters boolean hatası var).
3. **Ödeme türünü normalize et**: `payment_channel: online_paid | pay_on_delivery_cash | pay_on_delivery_card` alanı ekle; rapor ve kasa kapanışı buna bağlansın (Kardo yalnız ham metin gösteriyor).
4. **Acil sipariş kuralı**: bekleyen + ileri tarihli değil + ≥10 dk → kırmızı; bunu ayarlanabilir eşik yap ve sesli uyarıyı tekrar ettir.
5. **Platform aktiflik anahtarı** (yeşil/sarı/kırmızı nokta, şube başına) paket ekranının üstünde kalmalı; yoğunlukta platformu kapatmak tek dokunuş olmalı.
6. **İptal sebepleri**: platforma göre sunucudan liste; kendi kanalımızda serbest metin + hazır şablonlar. Red (onay öncesi) ile iptali (onay sonrası) her platformda ayrı fiil yap.
7. **Kurye**: kendi kuryesinde "aktif/günlük paket" sayısını göstermek iyi; buna kurye çıkış/dönüş zamanı ve kapıda tahsilat tutarı eklenmeli (Kardo'da yok).
8. **Hazırlama süresi**: Kardo onayda süre sormuyor; platformların çoğu istiyor. Onayda hızlı süre seçimi (10/15/20/30 dk) ekle.
9. **ÖKC**: platform siparişinde ürün bazlı KDV önerisi (`item_vat_rates`) + elle düzeltme modeli doğru; bizde KDV ürün kartından gelsin, modal yalnız istisnada açılsın.
10. **Raporda gün sınırını görünür yap**: Kardo'da sunucuda gizli; bizde "iş günü başlangıç saati" ayarı ve rapor başlığında aralık açıkça yazılsın; kurye/personel/kanal filtresi ekle.

## POS eşlemesi

- **POS-1 (ekranlar)**: Siparişler (liste+detay), Raporlar, Tükenen Ürünler (ürün/opsiyon/tükenenler), Vardiya (salt okunur), Görevler (cevap/foto kuralı), müşteri modalı (eve servis masası), ekran klavyesi ve barkod davranışı → §1.5, §4, §5, §6, §7.
- **POS-7 (paket)**: normalize durum grupları ve fiiller, platform adaptör farkları, iptal/red, ileri tarih, kurye atama ve kurye durumları, platform aktiflik anahtarı, ÖKC fişi, POS kaynaklı siparişin TSM'e gönderilmesi, caller ID → §1, §2, §3, §4.
- **POS-8 (raporlar)**: kart listesi ve sunucu alan adları, NL minimal rapor kuralı, kategori/ödeme/platform tabloları, tarih aralığı (gün sınırı sunucuda) → §5.

## Alıntı kaydı

Bu raporda doğrudan kod alıntısı yapılmadı; sabitler ve listeler kaynak satırı verilerek özetlendi.

| kaynak dosya:satır | ne için |
|---|---|
| — | (alıntı yok) |
