# Kardo POS (React web) — Konu A: Adisyon ve kalem işlemleri davranış raporu

Kapsam: `pos/` kaynak haritası (yalnız istemci). Sunucu kodu yok; sunucu kuralları yalnız istemcinin gönderdiği parametrelerden, beklediği yanıt alanlarından ve kod yorumlarından çıkarıldı (bunlar "çıkarım" olarak işaretlendi). Kod çalıştırılmadı.

Genel altyapı:
- Tüm çağrılar `apiRequest(url, method, data)` üzerinden; taban yol `pos_app/api` (yerel sunucu, `target:'cloud'` verilirse bulut). GET'te veri query string'e gider. Her istekte `locale`, `Shop-Id` (çerezden) ve `X-Pos-Capabilities: courses,course_bundles` başlığı var — sunucu marş özelliğini bu yetenek başlığına göre açıyor. — `helpers/http.js` (`buildHeaders`, `apiRequest`)
- Hata dönüşü normalize: `{success:false, status, network_error, data: message|error|errors|error.message, payload: ham gövde}`. HTTP 423 alınınca global `table-lock-conflict` olayı yayınlanır. Çevrimdışı kuyruk yok (yorum: "internet-critical actions are not managed offline"). — `helpers/http.js:apiRequest`
- Toplamlar istemcide hesaplanmaz: adisyonun `amounts.{total,paid,remaining}`, `discount`, `service_fee` alanları sunucudan gelir; istemci yalnız gösterir. Her mutasyon yanıtı tam `receipt` döner ve store'a yazılır (`setReceipt`). — `components/Receipt/ReceiptSummary.js`, `operations/ReceiptItemOperations.js` (tüm `_Make*`)

---

## 1. Adisyon yaşam döngüsü / durum makinesi

Alanlar ve değerler:
- Kalem durumu `order_status`: `'draft'` (sepet, mutfağa gitmemiş) | `'approved'` (gönderilmiş). Ekran bir anda yalnız bir filtreyi gösterir: `currentFilter` = `'approved'` (varsayılan) veya `'draft'`; `GET receipts/:id?filter_by_order_status=` ile sunucu süzer. — `store/slices/receiptSlice.js` (`currentFilter`), `ReceiptItemOperations.js:_GetReceipt` (824)
- `setReceipt` gelen ilk kalemin `order_status`'ünü filtre olarak devralır (yani filtre veriye göre kendini düzeltir). — `receiptSlice.js:57-58`
- Kalem bayrakları: `has_paid` (ödenmiş; seçilemez, kaydırma/silme kapalı, üstü çizili), `is_treat` (ikram), `marked_as_wasted` (zayi), `discount_amount/discount_type/discount_rate`, `original_price` (indirimsiz birim), `price` (indirim düşülmüş SATIR toplamı), `course_no/fired_at/skipped_at` (marş), `note`, `customer_name`, `staff`, `time`, `bundle_components`. — `components/Receipt/ReceiptItem.js`, `helpers/selectedItemsTotal.js:1-4`
- Adisyon alanları: `id`, `name`, `customer_count`, `note`, `draft_count`, `closed_at`, `can_close_v3`, `amounts{total,paid,remaining}`, `discount{amount,discount_type,value,loyalty_card_id}`, `service_fee/service_fee_type ('percentage'|'fixed'|kişi başı)/service_fee_value`, `courses[{course_no,name,state}]`, `owner_staff_id/staff_id`, `tsm_locked_by` (`'none'` | cihaz tipi), `print_single_ticket`, `print_customer_invoice`, `delivery_address`. — `ReceiptItems.js:34-61`, `TableInfo.js:54`, `ReceiptItemOperations.js:_GoToTable` (642)
- "Taslak sepet" kavramı ayrı bir nesne değil: aynı adisyonda `draft` kalemler. Adisyon ilk ürün eklenince (receipt_id boşken) sunucuda yaratılır; yanıtta `table` + `receipt` gelir, URL `/pos/:tableId/:receiptId`'ye çevrilir. — `_CreateReceiptItem` (854-949)
- Durumlar ve geçişler (istemciden görülen):
  1. Masa boş → `POST receipts {id: tableId, delivery_address_id}` (adisyon aç, `_CreateReceipt` 153) veya `POST receipts {id, name, customer_count}` (`_CreateReceiptWithCustomer` 1204) ya da doğrudan ilk kalem eklemesi.
  2. Draft kalemler → **Onayla/Gönder**: `POST receipts/:id/approvals {skip_printing, delivery_payment_method, send_to_tsm}` (`_ApprovePendingItems` 951). Başarıda yönlendirme restoran ayarı `receipt_redirect`'e göre: `'table_screen'` → bölüm, `'same_receipt'` → aynı masa, diğer → oturum kapanır (personel çıkışı). Paket serviste `/orders`. — `components/Receipt/Receipt.js:68-103`
  3. Ödeme ekranına geçiş şartları: `draft_count === 0` (yoksa uyarı + draft görünüme geç), bekleyen marş çözülmüş (`ResolveHeldCourses`). — `ReceiptSummary.js:CheckAndNavigate`
  4. Kapatma: `DELETE receipts/:id {from_summary}`; buton yalnız `draft_count === 0 && amounts.remaining === 0.0` iken (özet) ya da `can_close_v3` (masa bilgisi) iken görünür. Kapanınca paket serviste aynı masaya, diğerlerinde bölüm ekranına dönülür. — `_CloseReceipt` (226), `ReceiptSummary.js:180`, `TableInfo.js:54`
  5. Mali fiş iptali: `DELETE receipts/:id/void_ticket {with_draft}`. — `_VoidFiscalReceipt` (1792)
- Masadan çıkarken draft varsa üç seçenekli diyalog: "Onayla ve çık" (approvals) / "Sil ve çık" (`_RemoveReceiptItems([], 'draft')` = tüm draftları sil) / Vazgeç. — `_RedirectToHome` (1063-1105)
- Masaya girişte açılış filtresi: paket serviste hep `draft`; masada özet `draft_count > 0` ise `draft`. Eski sunucu `draft_count` göndermezse adisyon yanıtına bakıp bir kez daha `draft` ile çeker. — `helpers/receiptFilter.js`
- Bir masada birden çok adisyon olabilir (`table.receipts[]`), masa bilgisinde sekmeyle seçilir; yeni adisyon "Ekle" ile açılır. — `TableInfo.js:MultiReceiptArea`, `AddReceipt`
- Zorunlu açılış modalı: `open_customer_name_modal_on_init` / `open_customer_count_modal_on_init` açıksa, masa (paket/self servis değil) ve adisyon yokken ad/kişi sayısı sorulur; kapatılamaz; kişi sayısı tam sayı ≥ 1. — `Modals/ReceiptNameAndCountModal.js:30-80`
- Kenar durumu (hata): `_CreateReceiptWithCustomer` try/catch'e güveniyor ama `apiRequest` hata fırlatmaz; başarısız yanıtta `response.data.table` undefined store'a yazılır ve yine `success=true` döner. — `ReceiptItemOperations.js:1204-1221`
- Kenar durumu (hata): `_SetCustomerCount`, `_ChangeName`, `_SubmitNote`, `_AddServiceFee`, `_RemoveServiceFee`, `_RemoveReceiptDiscount` başarısızlıkta `setLoading(false)` çağırmadan `return false` yapıyor → yükleme perdesi takılı kalabilir. — `ReceiptItemOperations.js:175-195, 1173-1202, 1596-1624, 1709-1720`

## 2. Kalem ekleme (opsiyon / varyant / paket / fiyat / miktar / not / sınırlar)

API: `POST receipt_items` gövde: `product_id, price (SATIR toplamı), amount, receipt_id, table_id, customer_name, note, receipt_item_options_attributes[], [discount_amount, discount_type, discount_reason], [pos_campaign_item_id, campaign_tkn (kampanya anahtarı)], [course_no], [barcode]`. — `ProductModal/receiptItemParams.js:20-104`

Hızlı ekleme (modalsız):
- Ürün kartına tıklama: paket (bundle) → her zaman modal; alt ürünlü (`children`) → alt liste; tartılı / kampanyalı / varyantlı → modal; aksi halde doğrudan `POST receipt_items`. — `components/Pos/Product/Product.js:158-176`
- Miktar: arama çubuğuna yazılan `barcodeAmount` > 0 ise o, değilse 1; eklendikten sonra temizlenir. Varsayılan (default) ve tükenmemiş `product.options` kalemleri `count:1` ile eklenir. — `Product.js:103-156`
- Gönderilen `price = ProductPrice() * amount`; varsayılan opsiyon fiyatları bu toplama EKLENMİYOR (sunucunun yeniden hesapladığı varsayımı; çıkarım). Paket serviste `delivery_price` geçerli fiyat. — `Product.js:52-58, 116`
- Günlük satış limiti: `product.daily_limits[restaurant.wday]` > 0 ve `product_sell_counts[product.id] >= limit` ise ürün kilitlenir; sayaç her ekleme/silme yanıtındaki `product_sell_count(s)` ile güncellenir. — `Product.js:227-237`, `_CreateReceiptItem` (941-945), `_RemoveReceiptItems` (535-537)

Modal (ProductSummary) kuralları:
- Fiyat: `(birim + Σ varyant.additional_price × count + Σ opsiyon.price × count) × amount`. Dinamik fiyatlı üründe birim kasiyerin yazdığı değer; kutu boşsa katalog fiyatı (placeholder). Paket servis masasında `delivery_price`. — `ProductSummary.js:46-62, 114-123, 569-584`
- Kod hatası: `TotalPrice` opsiyon fiyatını `variantPrice`'a ekliyor, `optionPrice` hep 0 (sonuç aynı ama niyet bozuk). — `ProductSummary.js:581-583`
- Tartılı ürün: miktar↔fiyat çift yönlü; fiyat 2 ondalığa, miktar 5 ondalığa yuvarlanır (`Math.round((x+EPSILON)*100)/100`). Terazi entegrasyonu açıksa WebView mesajıyla miktar dolar. — `ProductSummary.js:81-95, 201-221`
- Ondalık girişi: virgül noktaya çevrilir, tek nokta kalır, `.5` → `0.5`. — `ProductSummary.js:223-235` (`DecimalInputSanitizer`)
- **"25 kalem sınırı"**: kod `amount > 2500` kontrol ediyor ama mesaj "Tek seferde en fazla 25 ürün girilebilir." — sınır ile metin tutarsız (gerçek etkin sınır 2500). Hızlı eklemede bu kontrol yok. — `ProductSummary.js:427-438`
- Çift dokunuş koruması: ekle tuşu 3 sn devre dışı; `creatingReceipt` bayrağı adisyon henüz yokken ikinci isteği yutar. — `ProductSummary.js:408-412`, `_CreateReceiptItem` (855)
- Kampanya listesi varsa ve seçim yapılmadıysa "Kampanya seçiniz" hatası. Sadakat ödül akışında miktar 1'e kilitli ve ekleme `POST loyalty/redeem` ile tek işlemde yapılır. — `ProductSummary.js:101-112, 414-425, 482-509`
- İndirim önceliği: happy hour, satış indiriminin (sale) üzerine yazar (sırayla atanıyor). — `receiptItemParams.js:76-86`
- Tükenme (sold-out) son anda tekrar kontrol edilir (socket yarışı); tükenmiş varyant/opsiyon seçiliyse modal açık kalır. — `ProductSummary.js:365-392`
- Normal (paket olmayan) üründe varyant grubunun `min`'i yalnız başlıkta yazıyor ("Minimum: x - Maksimum: y"), istemcide zorlanmıyor; `max` zorlanıyor. Tek seçimli grup değiştirilir; çoklu grupta ilk seçim `max`'tan bağımsız kabul edilir. — `ProductModalContent.js:150`, `helpers/variantSelection.js:tapVariant`
- Not: kalem notu `#receiptNote` alanından okunur (DOM'dan doğrudan). — `ProductSummary.js:440`

Opsiyonların adede dağıtılması (`distribute_options_across_quantity`):
- Bayrak açıkken isteğe bağlı, sayılabilir seçimler (ürün ekstraları ve `min<1`, `multi + allow_duplicates` varyant grupları) TÜM miktar için toplamdır ("3 sandviç + 3 ekstra tavuk" = adet başı 1). Gönderimde birim başı vektörlere bölünür; aynı vektörlü birimler tek satır olur, farklılar ayrı `POST receipt_items` (sırayla, ara satırlar sessiz). Paket, tartılı, ondalık ve Q≤1 kapsam dışı. Kampanyalı satır bölünemiyorsa reddedilir. Grubun `max`'ı Q ile çarpılır; miktar düşürülünce taşan seçim varsa ekleme reddedilir. — `helpers/distributeOptions.js:18-136`, `ProductSummary.js:396-405, 466-477, 519-528`

Paket (bundle/menü):
- Slot kuralları: `min` boşsa 1, `max = max(1, min, max)`; `alternative_group` etiketi paylaşan slotlar tek adımdır ve yalnız bir dalı seçilebilir. Varsayılanlar yalnız min=1 ve alternatif olmayan slotlarda ön-seçilir. — `helpers/bundle.js:70-78, 90-109, 205-213`
- Menü fiyatı: `taban + Σ seçim.additional_price + Σ alt varyant.additional_price + Σ alt opsiyon.price×count`; aynı bileşen iki kez seçilirse iki kez fiyatlanır. Dinamik menüde taban kasiyer fiyatı, boşsa katalog. — `bundle.js:445-460`
- Gönderim: her seçim ayrı satır (`count:1`), alt seçimler `children_attributes`; ad gönderilmez; seçim notu yalnız doluysa. — `bundle.js:468-507`
- Menü tükenmesi grup farkında: bağımsız slotun tüm seçenekleri bitmişse menü ölü; alternatif grupta tüm dallar bitmişse. — `bundle.js:171-191`
- Eksik adım varsa ekle tuşu devre dışı + adın yazdığı uyarı. — `ProductSummary.js:40, 373-379, 1057-1074`

Ekleme yanıtı kenar durumları: `barcode_search` (barkoddan çoklu eşleşme listesi), `product_has_campaign` (kampanya alt ürün modu), `current_campaign.campaign_status` (`'not_applicable'` → moddan çık), `pending_approval` (kapılı indirim: ürün indirimsiz eklendi, talep açıldı), `approval_error`, `is_restaurant_closed` (hata sonrası zorunlu çıkış). — `_CreateReceiptItem` (858-948)

Kalem sunumu: her birim ayrı satır ("3 x Çay" = üç `amount:1` satır), aynı gruplama anahtarı altındaki satırlar grup olarak gösterilir; grup toplamı `item.price * items.length` (ilk satırın fiyatı ile — gruptaki satırlar farklı indirimli ise yanlış gösterir). — `helpers/draftQuantity.js:3-6`, `ReceiptItemGroup.js:53`

## 3. İndirim, ikram, iptal, zayi, fiyat değişikliği (yetki + onay)

Ortak yetki/onay modeli (pos_action_requests):
- Tür listesi: `item_cancel, receipt_cancel, treat, price_change, payment_removal, waste, discount`. Restoranda açık türler `GET authentications` → `pos_approval_types`. — `helpers/posActionRequests.js:6-19`
- Buton modu: rol izni varsa `'direct'`; yoksa tür açıksa `'request'` (etiket "(Onay iste)"); ikisi de yoksa gizli. — `posActionRequests.js:22-25`, `Toolbar.js:39-46`
- Tür açıkken (eşik istemcide bilinmediği için) her işlemde zorunlu "açıklama" diyaloğu çıkar; açıklama kalem/adisyon notundan ön-doldurulur ve normal onay/not sorusunun yerini alır. Gönderim parametreleri: `reason`, `request_approval: true`. — `ReceiptItemOperations.js:_ApprovalGate` (254-288), `posActionRequests.js:35-40, 158-162`
- Sunucu yanıtları: `202 {pending_approval:true, request}` → işlem UYGULANMADI, "Onaya gönderildi" bildirimi, seçim temizlenir; `error_key:'reason_required'` → açıklama sorulup bir kez yeniden gönderilir; 422 (`no_approvers`, `already_pending` …) → hata mesajı. — `_ApprovalGate.send`, `_HandlePendingApproval` (290-295)
- Talep durumları: `pending, approved, applied, rejected, failed, canceled`; `applied/approved` gelince adisyon yeniden çekilir; olaylar id+status ile tekilleştirilir (iki kanal). Talep listesi `GET pos_action_requests?receipt_id&status`, geri çekme `DELETE pos_action_requests/:id`, PIN ile karar `POST pos_action_requests/:id/pin_decision`. — `operations/PosActionRequestOperations.js:29-52`, `posActionRequests.js:107-110, 125-136`
- Açık talebi olan hedefler `target_keys` (`ReceiptItem:<id>`, `RestaurantTransaction:<id>`) ile işaretlenir. — `posActionRequests.js:57-71`

İkram (treat):
- `POST receipts/:id/treats {ids[], reason?, request_approval?}`; geri alma `DELETE receipts/:id/treats/:id {ids[]}` (onay kapısı YOK, yalnız `can_treat` rolüyle menüde görünür). — `_MakeTreat` (296-356), `_RevertTreat` (357-398), `Toolbar.js:232-234, 488-498`
- `note_required_on_treat` açıksa (ve onay kapısı devrede değilse) adisyon notu yoksa her kalemde not şart. `ids` boş = tüm kalemler. Kaydırma (swipe) ile satır üstünden de ikram/geri alma (yalnız `can_treat`). — `_MakeTreat` (299-311), `ReceiptItem.js:299-320`

İptal / silme (removal):
- `DELETE receipts/:id/removals/:id {ids[], filter_by_order_status, from_payment, reason?, request_approval?}`; `ids` boş = filtredeki tüm kalemler. `from_payment` = ödeme ekranındaysa veya adisyon kapanmışsa. — `_RemoveReceiptItems` (467-552)
- Kapı yalnız `approved` kalemlere uygulanır; draft silme kapısız ve rolsüz personel de draft silebilir. — `posActionRequests.js:29-32`, `ReceiptAction.js:RemoveItemButtonWithoutPermission`
- `note_required_on_cancel`: adisyon notu yoksa silinecek her `approved` kalemde not şart. — `_RemoveReceiptItems` (470-498)
- Ödenmiş kalem silinemez ("ödeme silinmeden kaldırılamaz"); `can_cancel_item` rolünde çift dokunuşla silme. — `ReceiptItem.js:30-52`

Zayi (waste):
- `POST receipts/:id/wastes {ids[], reason?, request_approval?}`; `note_required_on_wasted_product` kuralı ikram ile aynı. Geri alma yok. — `_MarkAsWasted` (1106-1171)

İndirim:
- Kalem indirimi: `POST receipts/:id/discounts {ids[], discount_type: 'unit'|'percentage'|'pre_defined', discount_rate, discount_type_id, filter_by_order_status}`. Oran 0 = kaldırma ve kapısızdır; "Onay iste" modunda kaldırma/sıfırlama yapılamaz (yetkisiz kasiyer sıfırlayamasın). — `_MakeDiscount` (399-466)
- Adisyon indirimi: `POST receipts/:id/receipt_discounts {receipt_discount:{discount_type:'cash'|'percentage', value, discount_reason?}}`; kaldırma `DELETE receipts/:id/receipt_discounts/1` (kapısız, sabit id 1). Seçim yoksa modal adisyon indirimine gider. — `_AddReceiptDiscount` (1626-1672), `_RemoveReceiptDiscount` (1709), `Modals/DiscountModal.js:ApplyDiscount`
- Önceden tanımlı indirimler `restaurant.discount_types[]`; `only_pre_defined_discounts` açıksa serbest tutar/yüzde sekmeleri gizlenir. — `DiscountModal.js`
- Adisyon indirimi görünürlüğü: `receipt_discount_enabled` veya POS-cihaz entegrasyonu yoksa; sadakat indirimi varken manuel indirim gizli (aynı slot, sunucu 422). — `Toolbar.js:256-262`
- İstemci doğrulaması YOK: yüzde > 100, tutar > kalem/adisyon toplamı, negatif değer engellenmiyor (sunucuya bırakılmış). — `DiscountModal.js:ApplyDiscount`

Servis ücreti: `POST receipts/:id/service_fees {customer_count?}` (tip `each_customer` ise kişi sayısı sorulur), kaldırma `DELETE receipts/:id/service_fees/1`. — `_AddServiceFee` (1596), `Toolbar.js:SubmitServiceFee`

Fiyat değişikliği:
- Görünürlük: `restaurant.item_price_change_enabled && pos_roles.can_change_item_price` → direct; değilse tür açıksa request. — `Toolbar.js:39, 45`
- `POST receipts/:id/price_changes {ids[], unit_price (string), reason, filter_by_order_status, request_approval?}`. Yanıtta `changed_count`, `skipped_count`, `message`; kısmi başarı tek bildirimde. — `_ChangeItemPrices` (1674-1707)
- Sebep zorunlu: `note_required_on_price_change` veya onay modu veya tür açık. Fiyat girişi: virgül/nokta, negatif/boş → geçersiz. Mevcut birim fiyat `original_price`, yoksa `price/amount`. — `Modals/PriceChangeModal.js:30-48`, `helpers/priceChange.js`

## 4. Taşıma, birleştirme, kalem taşıma, personele atama, ad / kişi sayısı

- Akış: adisyondan bölüm ekranına `?operation=move_table|merge_table|move_receipt_items&from=<masa>&name=..&receipt_items=<id,id>` ile gidilir; hedef masa kartında işlem tuşu çıkar; "İşlemi iptal" kaynağa döner. — `ReceiptAction.js:225-260`, `Toolbar.js:562-575`, `pages/Sections/Sections.js:112-118, 267-279`
- Masa taşıma: yalnız BOŞ masaya (`opened_at` yok). `POST tables/:id/operations/move {target_table_id}`. Rol `can_move_tables !== false` (varsayılan açık); self-servis/paket'te yok. — `Table.js:85-87`, `_MoveTable` (737-756)
- Birleştirme: yalnız DOLU masaya. `POST tables/:id/operations/merge {target_table_id}`; 422/423 sunucu sebebi gösterilir (ör. iki adisyonda da sadakat kartı). Rol `can_merge_tables !== false`. — `Table.js:89-91`, `_MergeTable` (777-800)
- Kalem taşıma: hedef masa boş/dolu fark etmez. `POST tables/:id/operations/move_receipt_item {target_table_id, receipt_item_ids[]}`; rol `can_move_receipt_items !== false`. Kısmi adet taşıma yok (satırlar zaten birim). — `_MoveReceiptItems` (802-822)
- Başarıda hedef masaya gidilir (`GoToTable(response.data.id)`); 423'te sunucu metni gösterilir. — aynı işlevler
- Personele atama: `POST tables/:tableId/operations/assign {receipt_id, staff_id}`; personel listesi `GET staffs` (mevcut sahip hariç). Görünürlük: `can_assign_tables` rolü VEYA oturumdaki personel adisyonun sahibi (`owner_staff_id ?? staff_id`); boş sahip boş personelle eşleşmez. — `components/Receipt/canAssignTable.js`, `StaffPickerModal.js`, `_AssignTable` (758-776)
- Masa kartında sahip adı: `show_staff_name_on_tables` bayrağı + `owner_name`; socket yamasında anahtar yoksa önceki ad korunur, masa boşalınca silinir. — `helpers/tableSearch.js:tableOwnerName, mergeTableUpdate`
- Adisyon adı: `PUT receipts/:id {name}`; kişi sayısı: `PUT receipts/:id {customer_count}` (istemci doğrulaması yok; yalnız zorunlu açılış modalında ≥1). Diğer PUT alanları: `print_single_ticket`, `print_customer_invoice`, `delivery_address_id`. — `_ChangeName` (1189), `_SetCustomerCount` (175), `_ChangeTicketType` (198)
- Not: `POST receipts/:id/notes {ids[], note, filter_by_order_status}` — seçim boşsa adisyon notu (çıkarım). — `_SubmitNote` (1173)
- Masa araması: `GET tables/search?q=`, 300 ms debounce, boş sorguda istek yok, "nesil" sayacıyla son sorgu kazanır, socket güncellemesinde uçuştaki istek atılmadan takip sorgusu. — `helpers/tableSearch.js:4, 35-118`, `components/Pos/TableSearch.js:17`

## 5. Kurslar (marş)

- Etkinlik: UI yalnız sunucu `receipt.courses` dizisi gönderirse çıkar (istemci `X-Pos-Capabilities: courses,course_bundles` bildirir). Marş adları `restaurant.course_names[n-1]`, yoksa "n. Marş". — `Toolbar.js:72-75`, `helpers/courses.js:courseName`
- Birim durumu: `held` = approved + `course_no` var + `fired_at` ve `skipped_at` yok; menü bileşenleri kendi `course_no/fired_at/skipped_at`'ına sahip (menü marşlara bölünebilir; fiyatlı başlık satırı en düşük marşta ya da marşsız bölümde). — `courses.js:isItemHeld, isComponentHeld, bundleHeaderCourseNo`
- Hedef marş seçimi: `targetCourseNo` yeni eklenen kalemlere `course_no` olarak gider; null = ürün varsayılanı. Seçici yalnız `courses_enabled` ve masa (paket/self-servis değil) iken; masa/adisyon değişince sıfırlanır. — `receiptSlice.js:28-29, 54-55`, `Toolbar.js:143`, `receiptItemParams.js:100-101`
- Ateşleme: `POST receipts/:id/course_fires {course_no, filter}` — `course_no` HER ZAMAN açık gönderilir (boş bırakmak sunucuda "en düşük bekleyen"i ateşler; çift dokunuşta sonraki marşı da ateşlerdi); ayrıca `firingRef` çift dokunuş kilidi. Yanıtta `fired_course_no`. — `_FireCourse` (967-982), `Toolbar.js:78-88`
- Atama/değiştirme: `PUT receipts/:id/course_assignment {receipt_item_ids[], course_no|null, receipt_item_option_ids[]?, filter}`; menü satırı id'si tüm bekleyen bileşenlerini taşır; alt satırdan seçildiyse yalnız o bileşen. Draft menülerde de serbest (2026-11-12 notu). Ön seçim tek marşsa dolu. — `_AssignCourse` (984-997), `courses.js:assignSelectionParams, changeCoursePreselect`
- Atlama: `POST receipts/:id/course_skips {course_no}` veya `{receipt_item_ids, receipt_item_option_ids}`; birim fiyatıyla adisyonda kalır, mutfak düşer, GERİ ALMA YOK; yanıtta `skipped_count` (0 → "atlanacak bir şey yok"). — `_SkipCourse` (999-1014), `Toolbar.js:106-126`
- Ödeme/hızlı ödeme/kapatma öncesi bekçi: bekleyen marş varsa 4 seçenek: Gönder (tümünü sırayla ateşle) / Atla / İptal et (yalnız `can_cancel_item`; menü bütün olarak iptal, liste boşsa "görünmüyor" uyarısı — boş liste "hepsini sil" anlamına geleceği için) / Vazgeç. — `_ResolveHeldCourses` (1016-1061), `helpers/heldCoursesPrompt.js`
- "Marş hazır" socket olayı (`course-ready`) yalnız garson POS'larında (KDS ve müşteri ekranında değil) rozet + kalıcı toast; masa açılınca/boşalınca temizlenir. — `socket/SocketConnection.js:204-215`, `courses.js:shouldHandleCourseReady`, `_GoToTable` (594)
- Bölümleme: kalemler marş bölümlerine ayrılır; marşsız bölüm başta, başlıksız. — `courses.js:groupItemsByCourse`

## 6. Masa kilidi / devralma, masa kartı hesapları, renk zamanlayıcıları

Kilit:
- Uçlar: `POST tables/:id/lock` (al/yenile, idempotent), `PUT tables/:id/lock` (heartbeat; yanıt `status: 'lost'|'exempt'|…`, `holder`), `POST tables/:id/lock/override` (devral), `DELETE tables/:id/lock` (bırak). — `operations/TableLockOperations.js:15-17, 26-39`
- Sabitler: heartbeat 4000 ms, bırakma gecikmesi 500 ms (Pos→Ödeme ekran geçişinde kilit düşmesin diye referans sayacı). Ağ hatasında heartbeat sessizce sonraki tick'i bekler (sunucu TTL'ine güven). Başka masaya geçerken eski kilit açıkça DELETE edilir. — `TableLockOperations.js:3-4, 50-90`
- Masaya giriş (paket/ev servisi hariç): `POST lock` → 423 ise tutan şube/cihaz adı gösterilir; `can_override` true ise "Devral" tuşu → `lock/override`. — `_GoToTable` (595-624)
- Kayıp: heartbeat `lost` veya socket `table_lock_taken_over` veya herhangi bir 423 (`reason:'staff_lock'`) → uyarı + bölüm ekranına atılır. `tsm_lock` / `receipt_closed` sebepli 423'te yalnız bilgilendirme, ekranda kalınır. Olay `table_id` eşleşmezse yok sayılır (eski uçuştaki istek yanlış masayı atmasın). — `hooks/useTableLock.js:16-62`
- Harici ödeme cihazı kilidi (`tsm_locked_by !== 'none'`): bir cihaz tipinde "iptal edip düzenlemeye devam" (`DELETE receipts/:id/remove_from_tsm`) veya "adisyonu sorgula" (`POST receipts/:id/check_<cihaz>_receipt` durum sorgusu); diğer tiplerde düzenleme tamamen kapalı. Kartta kilit ikonu. — `_GoToTable` (642-688), `Table.js` (kilit ikonları)
- Kart üzerinde personel kilidi ikonu `table.staff_lock{shop_name, device_name}`. — `Table.js` (faUserLock)
- Açık adisyon için socket ile canlı kalem güncellemesi yok; tek-yazar garantisini kilit sağlıyor (onay talepleri hariç, onlar adisyonu yeniden çeker). — `socket/SocketConnection.js` (eylem listesi), `PosActionRequestSync.js:38`

Masa kartı:
- Toplam: `table.current_amount` (sunucu), yalnız `last_order_time || opened_at || current_amount>0` iken; aksi "-". Açılış süresi `opened_at`'tan sayaç (saniyesiz); "son sipariş" `last_order_time`'dan sayaç. `custom_instance` modunda toplamlar gizli. — `Table.js:150-195`
- Renk: `restaurant.table_colors = [[renk, dakika], …]`; son siparişten (`last_order_time`, açılıştan değil) geçen süre ≥ eşik olan SON eşleşen renk uygulanır (dizi sıralı varsayılıyor); sayaç her tick'te yeniden hesaplar. `color_change_on_checkout_print` açıkken hesap fişi basıldıktan sonraki 5 dk gri (`#cbd5e1`). — `Table.js:22-50`
- Masa üzerindeki kalem sayısı: tartılı ürünler ayrı (kg), diğerleri adet toplamı. — `TableInfo.js:31-47`

## 7. Yuvarlama ve para hesabı

- Para hesabının otoritesi sunucu: `amounts.total/paid/remaining`, indirim ve servis ücreti tutarları sunucudan. İstemci yalnız ön izleme (modal toplamı) ve seçili toplam hesaplıyor. — `ReceiptSummary.js`, `ReceiptItems.js`
- Ön izleme formülleri float (JS `Number`) ile, kuruş tam sayısı kullanılmıyor; gönderilen `price` da float satır toplamı. — `ProductSummary.js:569-584`, `bundle.js:451-460`
- Tartılıda fiyat 2, miktar 5 ondalık (`EPSILON` düzeltmeli `Math.round`). — `ProductSummary.js:207, 218`
- Seçili kalemler toplamı = Σ `price` (satır toplamı, indirim düşülmüş; adetle çarpılmaz — eski hata yorumla belgelenmiş). Ödeme ekranında 2 ondalığa yuvarlanır. — `helpers/selectedItemsTotal.js:1-4`, `pages/Payment/Payment.js:160-162`
- Hesap bölme: `round(kalan / n, 2)`; n 2…999; ödeme yapıldıkça kişi sayısı 1 azalır ve kalan yeniden bölünür (son kişide kuruş farkı otomatik kapanır çünkü her seferinde kalan bölünüyor). — `helpers/splitPayment.js:4-46`
- Kapatma tuşu `remaining === 0.0` katı eşitliğiyle görünüyor (sunucu tam 0 döndürmezse tuş çıkmaz). — `ReceiptSummary.js:180`
- Gösterim: `Intl.NumberFormat` para birimi, 2 ondalık sabit; yüzde 2 ondalık. — `helpers/utils.js:136-172`
- Satırdaki eski fiyat çizgisi `original_price × amount`, indirim rozeti yüzde ise `-%rate`, değilse tutar. — `ReceiptItem.js:377-386`

---

## Bizim için öneri

1. **Para tam sayı kuruşta**: Kardo istemcide float ile satır toplamı (`price`) gönderiyor ve hızlı eklemede varsayılan opsiyon fiyatını eklemiyor. Biz istemciden fiyat almayalım (dinamik fiyat hariç, o da `unit_price_kurus` olarak); tüm toplamlar sunucuda `integer kuruş` + tek yuvarlama kuralıyla. `remaining === 0` yerine kuruş tam sayısı karşılaştırması.
2. **Sınırları tek yerde ve tutarlı tanımla**: "25" mesajı ile `2500` kontrolü çelişiyor, hızlı eklemede hiç yok. Bizde `MAX_AMOUNT_PER_ADD` sunucu sabiti + istemci aynı değeri ayar uç noktasından okusun; varyant `min` de istemcide zorlansın (Kardo yalnız yazıyor).
3. **İşlem kapısını tek çağrı noktasına topla**: Kardo'nun `_ApprovalGate` + 202 `pending_approval` modeli iyi (eşik sunucuda, istemci yalnız `reason/request_approval` ekliyor). Bunu alalım ama eksikleri kapatalım: ikram geri alma ve indirim/servis kaldırma da denetim izine (audit) girsin; geri alma işlemlerinin kendi türü olsun.
4. **Sebep kodu + serbest metin**: Kardo sebebi serbest metin olarak topluyor (nottan ön-dolduruyor). Biz iptal/ikram/zayi/fiyat için yapılandırılabilir sebep listesi + isteğe bağlı açıklama tutalım; raporlanabilir olur.
5. **Yükleme/hata durumlarını garanti et**: Kardo'da birçok işlev hata dalında yükleme perdesini kapatmıyor, `_CreateReceiptWithCustomer` başarısızlığı başarı sayıyor. Biz her mutasyonu `try/finally` ile saran tek bir "komut" sarmalayıcı ve idempotency anahtarı (çift dokunuşa karşı) kullanalım; Kardo bunu 3 sn tuş kilidi ve özel bayraklarla parça parça çözüyor.
6. **Satır modeli**: Kardo her birimi ayrı satır tutuyor ve grubun toplamını ilk satır fiyatı × adet ile gösteriyor (karışık indirimlerde yanlış). Biz satır = (ürün, seçim imzası, miktar) tutup bölme/taşıma/ödeme için kısmi miktar destekleyelim; gösterim toplamı satırların gerçek toplamından gelsin.
7. **İndirim doğrulaması**: yüzde ≤ 100, tutar ≤ hedef toplam, negatif yok — hem istemci hem sunucu. Kalem + adisyon indiriminin birlikte uygulanma sırasını (önce kalem, sonra adisyon, servis ücreti hangi tabana) açıkça belgeleyip testle sabitleyelim; Kardo'da bu tamamen sunucuda ve görünmez.
8. **Kilit modelini al, sadeleştir**: 4 sn heartbeat + TTL + override + 423'te sahip bilgisi iyi bir desen. Biz ek olarak açık adisyona sunucu itmeli (socket) kalem güncellemesi verelim (Kardo vermiyor), override'ı ayrı yetkiye bağlayıp devralma kaydını loglayalım.
9. **Marş akışı**: Kardo'nun "ödeme/kapatma öncesi bekleyen marş bekçisi" ve `course_no`'yu her zaman açık gönderme kuralı doğrudan alınmalı. Ek olarak atlamaya geri alma (kısa süreli) ve marş ateşleme sırasının (bir önceki gönderilmeden sonrakini uyar) kuralını ekleyelim.
10. **Masa rengi ve süre**: renk eşiklerini "son siparişten geçen süre" yerine seçilebilir taban (açılış / son sipariş / son marş) ile yapalım ve eşik dizisini sunucuda sıralı doğrulayalım.

## POS eşlemesi

- **POS-2 Kurslar (marş)**: Bölüm 5 tamamı — `course_fires` (açık `course_no` zorunlu), `course_assignment` (menü bileşeni düzeyi), `course_skips` (geri alınamaz, fiyat kalır), `targetCourseNo`, bekleyen marş bekçisi (Gönder/Atla/İptal/Vazgeç), `course-ready` socket rozeti, yetenek başlığı ile özellik açma.
- **POS-3 Masa / kilit**: Bölüm 6 (lock/heartbeat 4000 ms/grace 500 ms/override/423 sebepleri, harici cihaz kilidi, kart toplamı ve renk zamanlayıcısı), Bölüm 4 (taşıma yalnız boş masaya, birleştirme yalnız dolu masaya, kalem taşıma, personele atama ve sahiplik kuralı, masa araması 300 ms), Bölüm 1 (çoklu adisyon, zorunlu açılış modalı, masadan çıkarken draft diyaloğu).
- **POS-4 Kalem işlemleri**: Bölüm 2 (ekleme, varyant/opsiyon, paket, dağıtma, limitler, günlük satış limiti), Bölüm 3 (ikram/iptal/zayi/indirim/fiyat değişikliği, `pos_action_requests` onay modeli, not zorunluluğu bayrakları), Bölüm 4 (ad, kişi sayısı, not).
- **POS-5 Ödeme**: Bölüm 7 (sunucu otoriteli `amounts`, seçili toplam = Σ satır `price`, bölme `round(kalan/n,2)` n≤999, kapatma şartı), Bölüm 1 (ödemeye geçiş şartı `draft_count=0` + marş bekçisi, F1–F12 hızlı ödeme kısayolu `payment_methods[].shortcut`, hızlı ödeme yöntemleri, `DELETE receipts/:id` kapatma), Bölüm 3 (servis ücreti, adisyon indirimi, sadakat indirimiyle çakışma), ödenmiş kalemin silinememesi.

Not: İncelenen kaynakta bana yönelik talimat içeren yorum/metin bulunmadı.

## Alıntı kaydı

Bu raporda kod bloğu alıntısı yapılmadı; yalnız tekil sabit/ifade adları ve formüller (tek satırlık, metin içi) aktarıldı. Bunların kaynakları:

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
