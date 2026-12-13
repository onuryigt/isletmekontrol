# 16 — Canlı adisyon/ödeme akışı ve yeni panel (venue)

Tarih: 2026-12-14. Önceki: [pos/15](15-canli-ve-mobil.md). Bu tur pos/15'teki Yapılmayanlar 1 ve 2'yi ele alıyor.

## Nasıl yapıldı
- İşletme sahibi ayrı Chrome penceresinde (yerel kapı 9334) masa açtı, ürün ekledi ve ödeme aldı. Ajan **hiçbir şeye tıklamadı**; REA `inspect_web_page` ile yalnız edilgin kayıt aldı (240 sn). Kanıt: `ev_42a91cb9…`, 54 istek.
- Ardından işletme sahibi yeni panele (venue.kardopos.com) girip sayfalar arasında gezindi. REA iki kez edilgin kayıt aldı: `ev_5e1a7024…` ve `ev_463fef39…` (180 sn). İlk kayıtta API kökü kapsam dışında kaldı. İkinci kayıtta `kardopos.com` da kapsama eklendi ve 50 farklı uç görüldü.
- Kayıtlarda değer yok, yalnız gövde yapısı (alan adı ve tür) var. Ham dışa aktarım dosyaları okunup hemen silindi. Tutar, ad ve kimlik değerleri bu belgeye yazılmadı.

## Satış ekranı: masa → ürün → ödeme (gözlenen akış)
Uçların hepsi `kardoapp.com/pos_app/api/…` altında ve hepsi 200 döndü.

1. **Masaya girişte:**
   - Önceki masanın kilidi bırakılıyor: `DELETE tables/:id/lock`.
   - Masa verisi geliyor: `GET tables/:id`. Gelen alanlar: tutar, açılış zamanı, son sipariş zamanı, adisyon listesi, paket/eve servis bayrakları, `staff_lock`.
   - Kilit alınıyor: `POST tables/:id/lock`. Cevapta `status` ve `holder` var.
   - Adisyon **iki ayrı istekle** okunuyor: `GET receipts/:id?filter_by_order_status=approved` ve `…=draft`. Onaylı ve taslak kalemler ayrı geliyor.
2. **Kilit yaşam döngüsü:** alma `POST`, sürdürme (kalp atışı) `PUT`, bırakma `DELETE`. Kaynak haritasındaki 4 sn kalp atışı ile uyumlu. Kilit gövdesi boş; kilidin sahibi oturumdan çıkarılıyor.
3. **Ürün ekleme:** her dokunuş ayrı bir `POST receipt_items`. Gövde: `product_id`, `table_id`, `amount` (adet), **`price`**, `receipt_item_options_attributes`. Cevap güncel adisyonu, masayı ve `product_sell_count` alanını dönüyor. **Fiyatı istemci gönderiyor.** Sunucunun bu fiyatı yeniden hesaplayıp hesaplamadığı gözlenemedi; kaynak haritası sunucu tarafı tutar diyor. Bizde fiyat yalnız sunucuda belirlenmeli, istemci fiyatı yok sayılmalı.
4. **Siparişi onaylama (taslak → onaylı):** `POST receipts/:id/approvals`, gövde `{send_to_tsm: boolean}`. ÖKC'ye (TSM) gönderip göndermeme kararı bu adımda veriliyor. Cevapta `section_id` dönüyor; ekran salona geri dönüyor.
5. **Ödeme:** `POST receipts/:id/restaurant_transactions`, gövde `restaurant_transaction` nesnesi:
   - `amount` (metin) ve `total_amount` (sayı) ayrı alanlar.
   - `payment_method_id`.
   - **`receipt_item_ids`:** ödeme kaleme bağlanıyor (ürün bazında bölme).
   - **`skip_pos_validation` (boolean):** istemci, POS cihazı doğrulamasını atlatma bayrağı gönderiyor. Bizde bu karar istemciye bırakılmamalı; atlama yalnız sunucu kuralı ve yetkiyle olmalı ve kayda geçmeli.
6. **Ödemeden hemen sonra:** `DELETE receipts/:id`, gövde `{from_summary: true}`. Üç ödemenin üçünde de görüldü. Ödenen adisyonu özet ekranından kapatma/kaldırma olduğu düşünülüyor (çıkarım; cevap yalnız `success`).
7. **`POST receipts/:id/back_screens {show: boolean}`:** ödeme ekranına giriş ve çıkışta çağrılıyor. Müşteri ekranına "ödeme göster/gizle" sinyali olduğu düşünülüyor (çıkarım).
8. **Anlık kanal:** bu kayıtta yeni WebSocket görülmedi. Bağlantı kayıttan önce açılmıştı; REA sonradan bağlandığı için eski bağlantının çerçevelerini göremiyor.

### Adisyon nesnesinin alanları (yapı, değer yok)
- **Tutarlar:** `amounts` içinde `total`, `paid`, `remaining`, `discount_amount`, `service_fee`. Ayrıca metin olarak `total_amount`, `paid_amount`, `gross_price`, `vat_amount`, `total_discount_amount`.
- **Numara:** `check_no` (sayı) ve `check_number` (metin), `creation_id`.
- **Durum:** `state`, `pos_status`, `active`, `closed_at`, `closed_by_staff_id`, `draft_count`.
- **Personel:** `owner_staff_id` (adisyonun sahibi) ve `staff_id` (son işlem yapan) ayrı alanlar.
- **Mali alanlar:** `pavo_id`, `tsm_locked_by`, `etab_status`, `etab_doc_id`, `invoice_customer_id`, `print_customer_invoice`.
- **İndirim:** `discount` nesnesi (`discount_type`, `value`, `amount`, `discount_reason`, `loyalty_card_id`).
- **Servis ücreti:** `service_fee`, `service_fee_type`, `service_fee_value`.
- **Sadakat:** `loyalty_card`, `loyalty_spend_*`.
- **Diğer:** `customer_count`, `note`, `name`, `print_single_ticket`, `wifi_bell`, `report_date`, `day_period_id`.

## Yeni panel (venue.kardopos.com)
- **Mimari:** Panel `venue.kardopos.com` adresinde, API ayrı alanda: `kardopos.com/venue_api/v1/…`. Her istekten önce CORS ön isteği (`OPTIONS`) gidiyor.
- **Zarf biçimi:** her cevap `{data, meta:{code,status,title,detail}, links:{first,prev,current,next,last}}` biçiminde; sayfalama `meta.pagination` içinde.
- **Hata biçimi:** `{errors:[…]}`. Görülen hatalar: `ai_config` 404, `wegs_config` 404, `wegs_incoming_invoices` 422.
- Cloudflare RUM ölçümü var (`cdn-cgi/rum`).
- **Panel kendiliğinden yazıyor:** rehber ilerlemesi için `POST guide/states`.
- **Ana sayfa göstergeleri (ayrı uçlar):**
  - `dashboard_overview`: ortalama adisyon, açık masa sayısı ve tutarı, ödenmemiş tutar, karşılaştırma aralığı.
  - `dashboard_channel_breakdown`: doğrudan satış ile pazar yeri platformları ayrı.
  - `dashboard_hourly_sales`: saatlik dağılım, en yoğun saat.
  - `dashboard_top_products`.
  - `dashboard_payment_breakdown`.
  - `dashboard_stock_pulse`: kritik stok, fire sayısı ve değeri, stok takibi olmayan ürün sayısı.
  - `dashboard_leave_requests`: izin talepleri.
  - `dashboard_alerts`: uzun süre açık masa eşiği, ikram oranı eşikleri (`treat_rate_min_points`, `treat_rate_relative_margin_pct`).
- **Gezilen diğer uçlar:** `restaurant_settings`, `restaurants/:id`, `subscription`, `year_end_campaign`, `invoices`, `franchises/revenue_report`, `product_categories` (+`cache_status`), `products`, `product_variants`, `stock_units`, `product_costs`, `sections`, `table_color_timers`, `pos_campaigns`, `happy_hours`, `timed_discounts`, `discount_types`, `payment_methods`, `delivery_addresses`, `pre_defined_notes`, `devices`, `printers`, `order_status_boards`, `accountings`, `accounting_tags`, `accounting_items`, `shop_accountings`, `fixed_costs`, `suppliers`, `shops`, `register_closings`, `reports/financial_other_payments_summary`, `receipts/daily_summary`, `ai_credit_balance`, `profile`, `tickets`.
- **Yapay zekâ kredisi:** aylık birim, ek yükleme, tahmini konuşma sayısı ve kendi anahtarını getirme (`ai_byok_active`). Panelde yapay zekâ asistanı var ve kredi ile ölçülüyor.
- **`profile` personel kişisel verisi taşıyor:** banka hesabı, kan grubu, eğitim, engellilik durumu gibi alanlar. Bizde bu tür veri ayrı, erişimi kısıtlı bir İK modülünde tutulmalı.

### İşletme ayarları (`restaurant_settings`, 127 alan) — satış ekranına dokunanlar
- **Gerekçe zorunluluğu:** `note_required_on_cancel`, `_discount`, `_price_change`, `_treat`, `_wasted_product`; ayrıca `note_visible_on_print`.
- **İndirim:** `allowed_discount_rates`, `only_pre_defined_discounts`, `free_item_limit`.
- **Yazdırma tetikleri:** `print_on_cancel`, `_new_couvert`, `_table_change`, `_table_close`, `_table_merge`, `print_receipt`, `receipt_print_count`, `print_logo`, `group_bundle_items_on_print`, `small_text_on_kitchen_prints`, `use_own_printers_on_products`, `print_delivery_requests_on_approve`, `take_away_print_enabled`, `color_change_on_checkout_print`.
- **Ödeme:** `default_payment_amount`, `disable_payment_confirmation`, `single_pos_receipt_on_partial_payment`, `allow_multiple_receipt`, `allow_cash_installation`, `check_pos_connection`, `pos_integration_type`, `ingenico_v2`, `halkbank_terminal_id`.
- **Adisyon/masa:** `auto_close_receipt`, `auto_close_tables`, `tables_active`, `list_my_tables`, `list_open_tables`, `open_customer_count_modal_on_init`, `open_customer_name_modal_on_init`, `show_staff_name_on_tables`, `show_receipt_id`, `distribute_options_across_quantity`, `show_stay_on_product_option`.
- **Servis sırası:** `courses_enabled`, `course_names`, `bundle_kitchen_routing_active`.
- **Oturum ve personel:** `auto_logout_time`, `staff_break_active`, `remind_unapproved_shifts`, `bonus_percentage`, `branches_can_set_staff_points`.
- **Diğer:** `kiosk_enabled`, `scale_integration_active`, `wifi_bell_enabled`, `phone_order_active`, `running_account_active`, `drop_stock_on_sale`, `validate_product_request`, `show_request_price`, `minimum_cart_amount`, `work_start_hour`/`work_end_hour` (iş günü sınırı), `service_fee`/`service_fee_configuration`.
- **Çevrimdışı:** `offline_configuration` ve `offline_test_active` ayarları var. İçerikleri görülmedi. pos/15'teki "hiçbir istemcide çevrimdışı kuyruk yok" bulgusu istemci kodu içindi; sunucuda bir çevrimdışı yapılandırması olabilir.
- **Bahşiş:** `mobile_app_tips` ayarı var, yani müşteri mobil uygulamasında bahşiş var. pos/14 ve pos/15'teki "bahşiş yok" bulgusu yalnız satış ekranı ve personel uygulaması için geçerli.

## Öncekinden farklı
1. Ödeme kaleme bağlı (`receipt_item_ids`) ve istemci `skip_pos_validation` gönderebiliyor: yeni bulgu.
2. Ürün eklerken fiyatı istemci gönderiyor. pos/14'teki "sunucu tarafı tutar" bulgusu, sunucunun bu fiyatı yok sayıp saymadığı doğrulanmadan kesin sayılmamalı.
3. Siparişi onaylarken ÖKC'ye gönderme kararı (`send_to_tsm`) veriliyor.
4. Bahşiş müşteri mobil uygulamasında var (düzeltme).
5. Çevrimdışı ayarı sunucuda var (düzeltme; içeriği bilinmiyor).
6. Panel API'si ayrı alanda, JSON:API benzeri zarfla çalışıyor; ana sayfa 8 ayrı gösterge ucundan oluşuyor.

## POS-1…10 eşlemesi (ekler)
- **POS-2/3 adisyon:** onaylı ve taslak kalemler ayrı okunabilsin. Kilit için alma, sürdürme ve bırakma yaşam döngüsü kurulsun. Adisyonda `owner_staff_id` ve `staff_id` ayrı tutulsun.
- **POS-4 onaylı işlemler:** gerekçe zorunluluğu her işlem türü için ayrı ayar olsun (iptal, indirim, fiyat değişikliği, ikram, fire).
- **POS-5 ödeme:** kaleme bağlı ödeme. POS doğrulamasını atlama yalnız yetkiyle ve kayıtlı olsun. Kısmi ödemede tek ÖKC fişi seçeneği sunulsun.
- **POS-6 yazdırma:** yazdırma tetikleri ayar olsun (iptal, masa değişimi, birleştirme, kapanış, kuver).
- **POS-8 rapor:** ana sayfa göstergeleri ayrı uçlardan gelsin (genel bakış, kanal, saatlik, en çok satan, ödeme, stok, izin, uyarı). Uyarılara uzun açık masa ve ikram oranı eşikleri girsin.
- **POS-9 ÖKC:** gönderme kararı onay adımında verilsin. Cihaz bağlantı kontrolü bir ayar olsun.
- **POS-10:** çevrimdışı yapılandırmayı bir sunucu ayarıyla açıp sınamak için bir test kipi olsun.
- **Güvenlik:** fiyat ve doğrulama atlama kararını istemciye bırakmayalım. İK kişisel verisini profil ucundan ayıralım.

## Ek tur: kaynak koddan doğrulama ve panelin geri kalanı
**Kaynak haritasından doğrulananlar** (`operations/ReceiptItemOperations.js`, `pages/Payment/Payment.js`):
- `DELETE receipts/:id {from_summary}` = **adisyonu kapatma** (`CloseReceipt`). Başarılı olursa "ödeme alındı ve adisyon kapandı" uyarısı çıkıyor. Paket serviste masaya, masada ise salona dönülüyor. Başarısız olursa "ödeme alındı ama adisyon kapanmadı" hatası veriliyor; ödeme ve kapanış iki ayrı istek. Bizde bu ikisi tek sunucu işleminde olmalı.
- `back_screens {show}` = **müşteri ekranı** (`UpdateBackScreen`). Ödeme ekranı açılınca `true`, kapanınca `false` gidiyor; paket serviste hiç gönderilmiyor.
- `skip_pos_validation` istemcinin serbest kararı değil. Değer **ödeme yöntemi ayarından** okunup iletiliyor; o ödeme yöntemi kart cihazı istemiyorsa `true` oluyor. Yine de ayar sunucuda belli olduğu halde istemciden geri yollanıyor; bizde sunucu ayarı kendisi okusun.
- Ürün fiyatı istemcide ürün kaydından hesaplanıyor (`receiptItemParams.js`; menü paketlerinde slot fiyatlarıyla). Fiyat değişikliği ayrı bir işlem; gerekçe ayarı var.

**Panelin geri kalanı (REA, salt okunur adres gezintisi, 30 sayfa):** İşletme sahibi işi ajana bıraktı ("iş yönetimi sende"). Ajan panelde yalnız adres yazarak sayfa açtı; tıklama, form ya da kaydetme yok. Kanıt: `ev_8a75bc7d…`, `ev_45c60f44…`, `ev_2623b5b3…`, `ev_adf277a1…`, `ev_df467c4c…`. Gövde alınmadı.
- **Her sayfada ortak çağrılar:** `permissions`, `profile`, `restaurants`, `verifications`, `general_notifications`, `changelog_entries`, `guide`, `ai_credit_balance`, `copilot/conversations`, `copilot/model_options` ve **`POST sessions/ws_ticket`**. Panel anlık bağlantı için her açılışta kısa ömürlü bir bilet alıyor. Bu, pos/15'te satış ekranında görülen "anahtar çerçevede" modelinden daha iyi; bizde bu bilet modelini kullanalım.
- **Panelde izleme araçları:** Microsoft Clarity (oturum kaydı ve ısı haritası), Sentry (hata) ve Cloudflare Insights. Clarity yönetici ekranlarını kaydedebiliyor; bizde panelde oturum kaydı aracı kullanılmasın.
- **Sayfa → uç eşlemesi:**
  - POS onay ayarları → `pos_approval_settings`.
  - POS işlem talepleri → `pos_action_requests`, `shops`.
  - İşletme ayarları → `restaurant_settings`, **`shift_rules`**.
  - Personel rolleri → `staff_roles`.
  - API sayfası → `api_keys`, `api_credit_balance`, `api_changelog`, `api_write_events`. İşletmelere açık bir API var; kredi ile ölçülüyor ve yazma olayları kaydediliyor.
  - POS kategorileri → `product_categories`, `products`.
  - Personel ürün puanı → **`staff_product_points`**. Bu uç panelde var; kod/F'deki "hiçbir pakette yok" bulgusu yalnız telefon uygulamaları için geçerli.
  - Masa özeti, ikram, silinen ürün, indirim, personel satış, kuver ve ödeme yöntemi karşılaştırması → `reports/…` altında ayrı uçlar.
  - Çalışma saatleri → `reports/management_work_hours_summary`.
  - Muhasebe → `receipts`, **`receipts/amount_mismatches`** (adisyon tutarı uyuşmazlıkları için kontrol raporu), `register_closings`, `restaurant_transactions` (+`banks`).
  - Personel → `targets`, `staff_tasks`, `break_times`, `shop_discounts` (personel indirimi).
  - Stok → `wasted_products`, `stock_items/category_counts`.
  - Paket servis → `delivery_requests` (+`stats`, `filter_options`).
  - Sadakat → `loyalty/settings` (+`onboarding`, `preview_banner`).
  - Müşteriler → `customers`.
- Fiyat değişiklikleri, kasa açılış kayıtları ve paket servis ayarları sayfaları açılışta veri istemedi; bu sayfalar filtre seçilince yükleniyor olmalı (çıkarım).
- **Bizim için:** `receipts/amount_mismatches` benzeri bir tutarlılık raporu (adisyon toplamı ile kalemler ve ödemeler arası fark) POS-8'e eklensin. Rapor uçları tek tek ayrı olsun. Anlık kanalda bilet modeli kullanılsın.

**Kapanış:** Ayrı Chrome penceresi kapatıldı. Oturum çerezlerini içeren geçici profil klasörü silindi.

## Yapılmayanlar
1. **Yanıt değerleri:** alınmadı, yalnız yapılar alındı; kişisel ve mali veri içeriyor.
2. ~~`from_summary` ve `back_screens` anlamı~~: ek turda kaynak koddan doğrulandı.
3. **Sunucunun istemci fiyatını kullanıp kullanmadığı:** test edilmedi. Test etmek için farklı fiyatla istek üretmek gerekir; bu, ajanın istek üretmeme kuralına aykırı.
4. **Panel:** ek turda 30 sayfa gezildi. Kapsam dışı istekler: Clarity, Sentry, Cloudflare ve Google Fonts. Gezilmeyenler: kayıt ya da düzenleme formları (`/new` sayfaları), ödeme ve abonelik satın alma sayfaları (yazma riski), muhasebe entegrasyon ayarları (Paraşüt, WeFact, ERP) ve sadakat alt sayfalarının çoğu. Statik API listesi (pos/13, 484 yol) bunların uçlarını zaten içeriyor.
5. **Bu oturumun anlık kanal çerçeveleri:** görülmedi (bağlantı kayıttan önce açılmıştı). pos/15'teki kayıt kanal yapısını zaten gösteriyor.
