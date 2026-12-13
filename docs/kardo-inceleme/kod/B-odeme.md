# Konu B — Ödeme, kasa, mali belge (Kardo POS web, davranış raporu)

Kapsam: `pos/` altındaki React kaynakları; yalnız okundu, çalıştırılmadı. Kaynak kökü: `kardo-src/pos/`. Satır numaraları dosyanın kendi satırlarıdır. Kod içinde bize yönelik talimat içeren yorum/metin görülmedi.

Genel gözlem: istemci "ince"dir. Tutar, KDV, kısmi ödeme işaretleme, kapanış beklenen tutarı gibi hesapların neredeyse hepsi sunucudadır; istemci `receipt.amounts.{total,paid,remaining}` alanlarını gösterir ve ödeme isteğini kurar. Kararların çoğu (onay kapısı, loyalty uygunluğu, ödeme yöntemi reddi) sunucu tarafında son sözle verilir, istemci yalnız erken uyarır.

---

## 1. Ödeme ekranı akışı

### 1.1 Giriş ve ön koşullar
- Ödemeye geçiş: adisyonda onaylanmamış (draft) kalem varsa (`receipt.draft_count > 0`) ödeme ekranına gidilmez; hata diyaloğu açılır ve draft kalemler yeniden çekilir. Bekletilen kurslar (held courses) varsa önce `ResolveHeldCourses` sorulur. — `components/Receipt/ReceiptSummary.js:33-54`
- "Ödeme Al" butonu yalnız `shop.pos_roles.can_get_payment` ve filtre draft değilken görünür. — `ReceiptSummary.js:126-127`
- Özet panelinde dört satır: Seçilen (seçili kalemlerin toplamı), Ödenen (`amounts.paid`), Kalan (`amounts.remaining`), Toplam (`amounts.total`). Seçilen tutar istemcide hesaplanır, diğerleri sunucudan. — `ReceiptSummary.js:106-124`
- "Masayı Kapat" butonu yalnız `draft_count === 0` ve `amounts.remaining === 0.0` iken görünür. — `ReceiptSummary.js:179-186`
- Ödeme ekranı masa kilidini canlı tutar (`useTableLock`): başka personel masayı devralırsa uyarı + bölümler ekranına atılır; 423 `tsm_lock`/`receipt_closed` ise yalnız uyarı, ekranda kalınır. — `hooks/useTableLock.js:10-65`, `Payment.js:110`
- Ödeme ekranı açılınca müşteri ekranına (arka ekran) bilgi gider, çıkınca kapanır: `POST receipts/:id/back_screens {show}`. — `Payment.js:145-151`, `ReceiptItemOperations.js:1495`

### 1.2 Tutar alanı ve tuş takımı
- Tuş takımı: 0–9, ",", "Sil", 1/2, 1/3, 1/4, 1/n. Görünen "," aslında "." ekler; ikinci ondalık ayırıcı ve boş alana ayırıcı engellenir. Seçili kalem varken tuş takımı devre dışıdır (tutar kalemlerden gelir). — `Payment.js:294-302`, `:1200-1310`
- Tutar alanı boşsa placeholder olarak kalan tutar görünür. — `Payment.js:1303-1309`
- Kalem seçilince alan = seçili kalemlerin toplamı, 2 haneye yuvarlanmış; toplam 0 ise boş. Kalem seçimi bölmeyi iptal eder. — `Payment.js:157-168`
- Seçili kalem toplamı: `price` alanı satırın indirim düşülmüş toplamıdır, adet/kg ile ÇARPILMAZ (eski çarpma hatası yorumda anlatılıyor). — `helpers/selectedItemsTotal.js:1-4`
- Tümünü seç: yalnız `has_paid` olmayan kalemler seçilir; ödenmiş kalemler seçilemez, üstü çizili/soluk gösterilir. — `ReceiptItemOperations.js:569-580`, `components/Receipt/ReceiptItem.js:40,290`

### 1.3 Kesirli bölme (1/n) ve "süren bölme"
- 1/2, 1/3, 1/4 sabit; 1/n bir modal ile kişi sayısı alır: yalnız rakam, 2 ≤ n ≤ 999 (`MAX_SPLIT_COUNT`), en çok 3 hane. — `helpers/splitPayment.js:4-18`, `pages/Payment/SplitCountModal.js:14-64`
- Bölünecek taban: kalem seçiliyse alandaki tutar, değilse `amounts.remaining`. Sonuç `Math.round(amount / n * 100) / 100`. Taban boş/NaN ya da bölen 0 ise alan değişmez. — `splitPayment.js:21-25`, `Payment.js:304-311`
- Süren bölme (kalem seçili değilken): bölme durumu `{parts, receiptId, paid, share}` tutulur. Her ödeme sonrası `amounts.paid` arttıysa kişi sayısı 1 azalır (en az 1) ve yeni pay = kalan / kalan kişi. Böylece kuruş farkı son kişiye kalır (1000/3 → 333,33 + 333,33 + 333,34). Kalan ≤ 0 ya da adisyon değişirse bölme biter. — `splitPayment.js:27-45`
- Kasiyer alana bölme payından farklı bir tutar yazarsa bölme sessizce iptal olur. — `Payment.js:70-83`
- "Sil" bölmeyi de sıfırlar. — `Payment.js:318-321`

### 1.4 Ödeme isteğinin kurulması (tam / kısmi / kalem bazlı)
`CompletePayment` üç dal kurar — `Payment.js:541-575`:
1. **payAll (hızlı ödeme)**: seçili kalem ve girilen tutar yok sayılır, `amount = amounts.remaining`, kalem id'si gönderilmez. Gerekçe (yorum): kalem id'si gönderilirse sunucu Σfiyat ile kıyaslayıp indirim/servis ücretli adisyonda ödemeyi yanlışlıkla "kısmi" işaretliyor.
2. **Kalem bazlı**: seçili kalemlerin id'leri `receipt_item_ids` olarak gider; `amount` alandaki (seçili toplam) değerdir.
3. **Tutar bazlı kısmi**: alanda > 0 tutar varsa `receipt_item_ids = []`, `amount` = girilen.
4. **Tam ödeme (alan boş)**: ödenmemiş tüm kalem id'leri gönderilir, `amount` boş string kalır.
- Gövde: `POST receipts/:id/restaurant_transactions` `{restaurant_transaction: {receipt_item_ids, skip_pos_validation, total_amount: remaining, amount, payment_method_id, [pos_device_id], [customer_id]}}`. — `Payment.js:567-581`, `ReceiptItemOperations.js:1236-1238`
- İstemci "tutar > kalan" kontrolü YAPMAZ; fazla ödeme/üst sınır doğrulaması sunucuya bırakılmış. — `Payment.js:541-581` (kontrol yok)
- Başarılı yanıtta: adisyon store'a yazılır, seçim temizlenir; `payment_status === 'success'` ve `auto_close` ise masa otomatik kapanır (WiFi zil açıksa önce zil modalı); değilse "Ödeme Başarılı" toast. — `ReceiptItemOperations.js:1239-1256`
- Gönderim sonrası tutar alanı temizlenir ve süren bölme bir sonraki payı yazar. — `Payment.js:583-586`
- Her işlem `partial_payment` bayrağı taşır; liste satırında "Kısmi ödeme" rozeti çıkar (bayrağı sunucu koyar). — `TransactionItem.js:250-258`

### 1.5 Hızlı ödeme (payAllWithPm)
- Restoran `fast_payment_enabled` ise adisyon özetinde "Ödeme Al" yerine `is_fast_payment_method` işaretli yöntemlerin butonları çıkar; tıklanınca `/payment/...?payAllWithPm=<id>` açılır. — `ReceiptSummary.js:24-26`, `:56-82`, `:146-163`
- Ödeme ekranı adisyon yüklenmeden ateşlemez (yoksa `amount=undefined` gidip sunucuda 0 TL hatası oluşuyordu), ref ile tek sefer garanti edilir. Yöntem bulunamazsa yalnız yükleme perdesi kapanır. — `Payment.js:242-267`
- F1–F12 kısayolu: yöntemin `shortcut` alanı "F5" gibi; yalnız `draft_count <= 0` ve `remaining > 0` iken tetiklenir. — `Payment.js:269-292`

### 1.6 Onay diyaloğu ve yöntem tipine göre dallanma
`MakePayment` — `Payment.js:371-428`:
- Loyalty kuralı ihlali (bkz. §7) varsa ödeme başlamadan uyarı.
- `pos_pay_type` var, `skip_pos_validation != 1`, `pos_device_id` yok ve terminalde POS cihazı listesi varsa: tek cihaz → otomatik seçilir; birden çok → "Pos Cihazı Seçin" modalı. — `Payment.js:377-387`, `:1426-1453`
- `has_calculator` → nakit hesap makinesi modalı (para üstü).
- `running_account` → cari müşteri seçme modalı.
- Diğerleri → "Emin misiniz? <yöntem> ile ödeme" onayı; `restaurant.disable_payment_confirmation` ise onay atlanır.

### 1.7 Para üstü (nakit hesap makinesi)
- Alanlar: Alınan tutar (girilebilir, virgül kabul), Para üstü (salt okunur), Ödenecek tutar (alan ya da kalan). Hızlı butonlar 100 / 150 / 200. — `Payment.js:726-865`
- Formül: `change = alınan − (amountRef || remaining)`; > 0 ise sayı, değilse kırmızı "(X Eksik)". — `Payment.js:335-348`
- Para üstü YALNIZ GÖSTERİMDİR: sunucuya alınan nakit veya para üstü gönderilmez; eksik nakitte de "Ödemeyi Tamamla" engellenmez. — `Payment.js:450-457`, `:567-575`

### 1.8 Bahşiş, servis ücreti/kuver
- **Bahşiş**: web istemcide bahşiş alanı, akışı ya da API alanı YOK (soketteki `tip` aksiyonu bir bilgi mesajıdır, bahşiş değil). — `socket/SocketConnection.js:171-172`
- **Servis ücreti**: `restaurant.service_fee_configuration.{fee_type, amount}`. `fee_type === 'each_customer'` ise kişi sayısı modalı açılır ("kişi başı X"); diğer tiplerde doğrudan eklenir. Ekleme `POST receipts/:id/service_fees {customer_count?}`, kaldırma `DELETE receipts/:id/service_fees/1`. — `components/Receipt/Toolbar.js:236-242`, `ReceiptItemOperations.js:1596-1624`
- Gösterim tipleri: `percentage` (`%değer (tutar)`), `fixed` (tutar), diğer (`N Kişi / tutar` — kuver mantığı). — `components/Receipt/ReceiptItems.js:53-61`
- Adisyon indirimi (`receipt_discounts`) ve loyalty indirimi aynı "has_one" slotunu paylaşır; biri varken diğeri gizlenir (sunucu 422). POS entegrasyonu açıkken adisyon indirimi yalnız `receipt_discount_enabled` ile açılır. — `Toolbar.js:254-262`

### 1.9 Bekleyen (pending) ödemeler: kart POS'u ve QR
- **Uzak cihazda asenkron ödeme** (`has_async_on_remote_device`): "POS cihazına bağlanılıyor" modalı; sonuç soket `transaction_result` ile gelir. 10. saniyede "Kontrol Et" butonu (GET ile durum sorgusu, en sık 2 sn'de bir), 90. saniyede "Kapat" butonu açılır. "Kapat" iptal DEĞİLDİR, işlem pending kalır. — `Payment.js:632-664`, `:464-510`, `:350-358`, `socket/SocketConnection.js:165-167`
- Sonuç geldiğinde: `success` → tüm modallar kapanır, `auto_close` ise masa kapanır; `failure` → `last_payment_error_msg`/`app_error_msg` gösterilir. — `Payment.js:170-212`
- **Halkbank QR**: yanıtta `shopping_request.uuid` varsa QR modalı (256 px, H hata düzeltme). Özel kurulumda (`custom_instance`) `halkbank_timeout` saniye sonra 500 ms'de bir `POST .../restaurant_transactions/:id/halkbank_qr_status` sorgulanır; ağ hatası "pending" sayılır (sunucu 60 sn'de failure üretir). "İptal" → işlem iptal isteği. — `Payment.js:512-539`, `:588-631`
- Anında `failure` dönerse hata mesajı modalı. — `Payment.js:665-675`
- Durum sorgusu: `GET receipts/:id/restaurant_transactions/:tid` → `{status, transaction}`. — `ReceiptItemOperations.js:1285-1297`
- Not: kod yorumu "40 sn: Kapat" der, gerçek zamanlayıcı 90 sn — tutarsız yorum. — `Payment.js:646` vs `:650-652`

### 1.10 İade / ödeme silme
- Ödeme satırı sola kaydırılınca (TinyGesture, 50 px açılma) sil butonu çıkar. — `pages/Payment/TransactionItem.js:121-221`, `:275-293`
- Görünürlük: yetki `pos_roles.can_remove_payment` varsa "direct"; yoksa `payment_removal` onay türü restoranda açıksa "Onay iste" (yalnız başarılı ödemede); ikisi de yoksa buton yok. Pavo "ön izni" varsa herkes doğrudan siler. — `TransactionItem.js:54-61`, `helpers/posActionRequests.js:21-25`
- İstek: `PUT receipts/:id/restaurant_transactions/:tid {restaurant_transaction: {removed: true, payment_status: 'failure'}, [reason], [request_approval]}`. — `ReceiptItemOperations.js:1301-1341`
- Yanıtlar: `202 {pending_approval}` → "Onaya gönderildi"; `status: 'pending_cancel'` → cihaz iadesi bekleniyor modalı, sonuç sokette (`transaction.removed` true → "İade Başarılı", değilse "İade işlemi başarısız"); aksi halde adisyon güncellenir. — `TransactionItem.js:26-90`, `ReceiptItemOperations.js:1319-1330`
- Onay kapısında açıklama (reason) zorunlu; sunucu `error_key=reason_required` dönerse istemci açıklamayı sorup bir kez tekrar gönderir. — `ReceiptItemOperations.js:257-288`
- Ayrı bir "iade (refund)" ekranı/akışı web istemcide yok; iade = başarılı ödeme kaydını silmek (+ cihaz iptali). — gözlem

---

## 2. Ödeme yöntemi türleri ve alanları

- Sistem tipleri (`system_type`): `cash`, `credit_card`, `wont_paid` (ödenmez/ikram hesabı), `mobile`, `running_account` (cari); diğerleri "other" ikonu. Eski kayıtlar için Türkçe ada göre yedek eşleme. — `pages/Payment/PaymentIcons/index.js:182-201`
- Yöntem alanları (istemcinin okuduğu): `id, name, translations, system_type, shortcut, has_calculator, running_account, wont_paid_account, loyalty_account, loyalty_allowed, pos_pay_type, skip_pos_validation, pos_device_id, is_fast_payment_method, pos_print_payment`. — `Payment.js:231-240`, `:377-399`, `ReceiptSummary.js:24-26`, `helpers/utils.js:4-6`
- Filtreler: `loyalty_account` yöntemleri hiç gösterilmez (eski loyalty ödeme ucu kaldırıldı); `wont_paid_account` yalnız `pos_roles.can_give_free_items` ile görünür. — `Payment.js:231-240`
- Yerleşim: ≤4 yöntem doğrudan; >4 ise ilk 3 + "Diğer Ödemeler" modalı. — `Payment.js:1354-1418`
- Paket serviste ödeme yöntemi sipariş onayında seçilir (`delivery_payment_method`), ayrıca "POS cihazına gönder" (Beko TSM) ve "Cihazda öde" (TSM listeleme) seçenekleri. — `components/Receipt/Receipt.js:134-215`
- Online / QR: Halkbank QR (yukarıda) ve kapıda ödeme web istemcide ayrı tip olarak yok; teslimat platformu siparişleri `orders` modülünde. — gözlem
- Cari bakiye yükleme yöntemleri (ayrı liste): `cash, credit_card, eft, paid_to_account, other`. — `components/AddBalance.js:60-79`

---

## 3. Yuvarlama, kuruş, para formatı, KDV

- Bölme ve seçili toplam: `Math.round(x * 100) / 100` (2 hane, half-up benzeri JS yuvarlaması). — `splitPayment.js:24`, `Payment.js:162`
- Para formatı: `Intl.NumberFormat(locale, {style:'currency', currency, min/max 2 hane})`, varsayılan `tr` / `TRY`. — `helpers/utils.js:136-151`
- Sayı formatı: `tr-TR`, 0–2 ondalık; yüzde formatı 2 ondalık. — `utils.js:153-175`
- Çoklu para birimi: Kardo abonelik faturalarında toplam para birimine göre ayrı tutulur (varsayılan EUR). — `helpers/unpaidInvoices.js:22-27`
- KDV: ödeme/adisyon tarafında istemci KDV hesaplamaz. Tek KDV yüzeyi ÖKC fişi modalıdır: seçenekler %10, %20, %1; kalem oranı `item_vat_rates[remoteId]`, yoksa %10 varsayılan. — `pages/Orders/details/shared/OkcModal.js:10-35`
- Kenar: tutar alanı `parseFloat` ile okunur; virgül yalnız nakit modalında `.` ye çevrilir, ana alanda tuş takımı zaten `.` yazar. — `Payment.js:337`, `:298-301`

---

## 4. Fatura (e-Arşiv/e-Fatura müşteri), vergi dairesi, ÖKC ve TSM

### 4.1 Fatura müşteri bilgisi (yalnız Pavo)
- Kapı: `ingenico_v2` açık VE varsayılan cihaz ya da cihaz listesinden biri `brand === 'pavo'`. Kapalıysa panel/modal hiç yok. — `helpers/pavo.js:6-11`
- Alanlar: `customer_type (individual|corporate), first_name, middle_name, last_name, company_name, tax_office_code, tax_number, invoice_merchant (e-Fatura mükellefi), phone, email, city, district, country ('Türkiye'), address`. — `Payment.js:40-55`
- Doğrulama: tüm string alanlar trim; `tax_number` yalnız rakam. Bireysel: ad + soyad zorunlu. Kurumsal: firma adı + vergi dairesi kodu zorunlu. E-posta isteğe bağlı, basit regex. VKN/TCKN için en çok 11 karakter, sağlama (checksum) doğrulaması YOK. — `Payment.js:1070-1074`, `:1120-1141`, `InvoiceCustomerModal.js:79-84`
- VKN ile arama: en az 10 rakam; `GET receipts/check_invoice_customer?tax_number=` → bulunursa form doldurulur. — `Payment.js:1090-1118`, `ReceiptItemOperations.js:1862-1865`
- Kaydet / kaldır: `POST receipts/:id/save_invoice_customer {invoice_customer}`, `DELETE receipts/:id/remove_invoice_customer`; ardından masa yeniden yüklenir. — `ReceiptItemOperations.js:1867-1887`
- Telefon maskesi: `0(5XX) XXX XX XX` ya da `(5XX) XXX XX XX`. — `Payment.js:1048-1068`
- Şehir varsayılanı restoranın şehri (TR büyük harf); şehir değişince vergi dairesi sıfırlanır; vergi dairesi listesi şehre göre süzülür, etiket `ad (kod)`. — `InvoiceCustomerModal.js:14-43`
- "Müşteri Nüshası Yazdır" anahtarı: `PUT receipts/:id {print_customer_invoice}`. — `Payment.js:1179-1182`, `ReceiptItemOperations.js:212-224`
- Vergi dairesi verisi: `helpers/tax_offices.js` sabit dizi, ~859 kayıt, her biri `{code: 5 haneli string (il plaka + sıra), city: büyük harf il, name}`. — `helpers/tax_offices.js:1`

### 4.2 ÖKC (yazar kasa) ve Ingenico
- Ingenico v2 + `pos_status ∈ {ticket_started, ticket_printed}` iken ödeme ekranında "Fiş İptal" butonu: onaydan sonra `DELETE receipts/:id/void_ticket {with_draft}`. — `Payment.js:867-888`, `:1183-1187`, `ReceiptItemOperations.js:1792-1797`
- Cihaz komutları: `POST receipts/pair_device`, `receipts/x_report`, `receipts/z_report`, `receipts/print_last_ticket` (gövdesiz, sonuç gösterilmiyor). — `ReceiptItemOperations.js:1799-1821`
- Teslimat platformu siparişi için ÖKC fişi: modal kalem başına KDV oranı seçtirir, `POST orders/:id/print_okc_ticket {vat_rates: {id_<remoteId>: oran}}` (bulut hedefli, kuyruğa alınmaz; internet yoksa uyarı). Başarı ölçütü `success && data.sent !== false`. — `OkcModal.js:15-37`, `ReceiptItemOperations.js:1823-1831`
- Entegrasyon kapısı: `delivery_service_okc_enabled` ve en az bir yöntemde `pos_print_payment`. — `helpers/utils.js:4-6`

### 4.3 Beko TSM (gönderme, kilit, iptal, fiş kontrolü)
- Masa adisyonu: `beko_cloud_enabled || beko_tsm_enabled` ve masa paket/gel-al değilse özet panelinde "POS cihazına gönder": `POST receipts/:id/send_to_tsm`; başarı → "cihazda devam edin" + bölümlere dönüş; hata → `response.description`. — `ReceiptSummary.js:84-99`, `:133-145`, `ReceiptItemOperations.js:1899-1908`
- Paket servis: önce siparişi `send_to_tsm: true` ile onaylar (`POST receipts/:id/approvals`), sonra TSM'e gönderir; TSM başarısızsa sipariş onaylı ve açık kalır, Siparişler detayından tekrar denenir. Teslimat adresi zorunlu. — `Receipt.js:134-169`, `ReceiptItemOperations.js:951-953`
- Siparişten tekrar gönderme koşulu: entegrasyon açık, iptal nedeni yok, adisyon aktif, `tsm_locked_by === 'none'`, daha önce gönderilmemiş. — `pages/Orders/details/PosOrder.js:21-26`
- Kilit: masa `tsm_locked_by !== 'none'` ise masa kartında kilit ikonu; bu masada yazma isteği 423 `tsm_lock` döner, istemci "İşlem Yapılamaz" uyarısı verir. — `components/Pos/Table.js:140`, `hooks/useTableLock.js:44-52`
- `DELETE receipts/:id/remove_from_tsm` (TSM'den geri çekme) ve `POST receipts/:id/check_beko_receipt` (fiş kontrolü) operasyonları tanımlı ama web arayüzünde çağıran yer bulunamadı. — `ReceiptItemOperations.js:1910-1924`

---

## 5. Adisyon kapanması ve silme/iptal

- Kapatma = `DELETE receipts/:id {from_summary}`. Başarı: "Ödeme alındı ve masa kapatıldı" / "Masa kapatıldı"; gel-al masada aynı masaya, diğerlerinde bölüm ekranına dönülür. Başarısızlık: "Ödeme alındı fakat masa kapatılamadı". — `ReceiptItemOperations.js:226-240`
- Otomatik kapanma sunucunun `auto_close` bayrağıyla (ödeme, loyalty uygulama ve ödül sonrası); WiFi zil açıksa önce zil modalı. — `ReceiptItemOperations.js:1245-1251`, `:1980-1985`, `Payment.js:183-193`
- Manuel kapatma: kalan 0 ve draft yokken; bekletilen kurs kontrolü önce. — `ReceiptSummary.js:101-104`, `:179-186`
- Kalem silme: `DELETE receipts/:id/removals/:id {ids, filter_by_order_status, from_payment, [reason], [request_approval]}`. `ids` boşsa TÜM kalemler (adisyon iptali). `from_payment` = ödeme ekranındayken ya da adisyon kapanmışsa (`closed_at` geçerli). — `ReceiptItemOperations.js:467-553`
- İptal notu: `note_required_on_cancel` açıksa ve adisyon notu yoksa, gönderilmiş (approved) kalemlerin her birinde not şart. — `ReceiptItemOperations.js:470-498`
- Onay kapısı türleri: `item_cancel, receipt_cancel, treat, price_change, payment_removal, waste, discount`. İptal kapısı yalnız gönderilmiş kalemlere uygulanır; draft silme serbest. 202 → işlem uygulanmaz, "onaya gönderildi". — `helpers/posActionRequests.js:6-44`
- Ödenmiş kalem: arayüzde seçilemez (silme/ikram/indirim seçimine giremez); ödenmiş adisyondaki kalemi silmek için önce ödeme kaydı silinmeli (bkz. §1.10). — `ReceiptItem.js:40,77`, `ReceiptItemOperations.js:575`

---

## 6. Kasa açılışı/kapanışı ve giderler

- Ekran: solda giderler, sağda kapanış formu; `can_see_pos_reports` yetkisiyle "Yazdır" → `POST reports {}`. — `pages/RegisterClosings/RegisterClosings.js:12-57`
- Veri: `GET register_closings` → `{register_closing: {id, credit_card_amount, cash_amount, mobile_amount, coins_and_cash: {register_start: {count}, <küpür>: {count}}}, coins_and_cash, banks[], occupied_tables[]}`. — `RegisterClosing.js:24-48`
- Küpürler: `[1, 50, 5, 100, 10, 200, 20]` TL (iki sütunlu düzen için karışık sıra). Bozuk para (0,10/0,25/0,50) eski listede vardı, kaldırılmış; 500 TL küpürü YOK. — `pages/RegisterClosings/RegisterClosing.js:18-19`
- Alanlar: Açılış tutarı (`register_start.count` — adet alanına tutar yazılıyor), Nakit (küpür adet × değer toplamı), Kredi kartı (banka satırı varsa banka başına tutar toplamı, yoksa tek alan), Mobil. — `RegisterClosing.js:80-100`, `:153-405`
- Gönderim: `POST /register_closings` ya da kayıt varsa `PUT /register_closings/:id` `{register_closing: {coins_and_cash: {register_start: {count}, "<küpür>": {count, amount}}, cash_amount, credit_card_amount, mobile_amount, register_closing_card_amounts_attributes: [{register_closing_bank_id, amount}]}}`. Başarıda personel oturumu kapatılır (logout). — `RegisterClosing.js:102-151`, `ReceiptItemOperations.js:1416-1472`
- Açık masa kontrolü: `occupied_tables` doluysa kırmızı uyarı ve masa adları; kapanış ENGELLENMEZ ("raporları etkileyebilir"). — `RegisterClosing.js:425-440`
- Beklenen–sayılan farkı istemcide hesaplanmaz/gösterilmez; kör sayım gibi çalışır, karşılaştırma sunucuda/raporda. — gözlem (`RegisterClosing.js` tamamı)
- Özel kurulum (`custom_instance`): nakit tek alandan girilir, `coins_and_cash["1"] = {count: nakit, amount: nakit}` olarak gönderilir. Hata: `CardTotal()` bu modda da `cash_amount` döndürüyor (kart toplamı nakde eşit görünür). — `RegisterClosing.js:80-100`, `:126-135`
- Giderler: `GET/POST/PUT/DELETE expenses`, gövde `{register_closing_expense: {description, amount}}`; listede açıklama, tutar, personel, saat. İstemci doğrulaması yok (hata mesajlarını sunucu verir); silme ONAYSIZ. — `pages/Expenses/ExpenseScreen.js:39-107`, `ReceiptItemOperations.js:1374-1402`
- X/Z raporu cihaz komutları için bkz. §4.2.

---

## 7. Cari hesap, ödenmemiş faturalar, bakiye yükleme, sadakat

### 7.1 Cari hesap
- Cari ile ödeme: müşteri modalı (harf filtresi + arama), seçilen müşteri `customer_id` ile işleme eklenir. İstemcide müşteri seçilmeden "Tamamla" engeli, limit veya bakiye kontrolü YOK. — `Payment.js:445-448`, `:579-581`, `:1455-1529`
- Cari listesi: `GET customers?page&query` (sayfalı); detay: `GET customers/:id` → `transactions[]` (tür: `payment` Ödeme / `spending` Harcama; yöntem). — `pages/CurrentAccounts/CurrentAccountPage.js:22-41`, `CurrentAccountDetailsPage.js:26-37`, `ReceiptItemOperations.js:1838-1853`
- Bakiye ekleme (tahsilat): `POST customers/:id/add_balance {amount, payment_method, discount, finalAmount}`; tutar zorunlu, ≥ 0, 0.01 adım. İndirim alanı arayüzde kapalı → `finalAmount = amount`. — `components/AddBalance.js:8-39`
- i18n'de `paid_to_acount` yazım hatalı anahtar da tutuluyor (geriye uyum). — `i18n/locales/tr.js:413`

### 7.2 Kasa bakiye yükleme (QR)
- `CashInstallationModal`: tutar > 0; hızlı 100/250/500; `POST transactions {amount}` → `uuid` QR olarak gösterilir; "İptal" → `DELETE transactions/:uuid`. Bileşeni kullanan bir ekran bulunamadı (ölü/yarım özellik olabilir). — `components/Receipt/Modals/CashInstallationModal.js:13-57`, `ReceiptItemOperations.js:1889-1897`

### 7.3 Ödenmemiş faturalar (Kardo abonelik faturaları — restoranın müşteri alacağı DEĞİL)
- Yalnız `show_unpaid_invoices_on_pos === true` ve personel oturumu varken; liste 10 dk'da bir tazelenir, kalıcı saklanmaz. — `helpers/unpaidInvoices.js:7-14`, `components/UnpaidInvoices/UnpaidInvoicesSync.js:10-27`, `store/slices/unpaidInvoiceSlice.js:3-16`
- API (bulut): `GET unpaid_invoices`, `POST unpaid_invoices/:id/checkout {payment_method: ideal|card}` (iDEAL → hosted URL QR; kart → Stripe embedded), `GET unpaid_invoices/:id/checkout_status?session_id` her 3 sn; `paid|expired|not_found` kesin sonuç. `already_paid` hatasında satır listeden düşer. — `operations/UnpaidInvoiceOperations.js:9-25`, `UnpaidInvoicesModal.js:53-92`
- Fatura bilgisi eksikse (`invoiceable: false`) eksik alan etiketleri gösterilir. — `UnpaidInvoicesModal.js:134-140`

### 7.4 Sadakat (loyalty)
- API: `POST loyalty/scan {barkod, receipt_id}`, `GET loyalty/card?receipt_id` (adisyona bağlı kart), `GET loyalty/products` (ödül kataloğu), `POST loyalty/discount {barkod, receipt_id, [apply_receipt_discount]}` (kartı bağla + kazanım, istenirse indirim), `POST loyalty/redeem {barkod, receipt_id, receipt_item}` (ödül ürününü ekle + indirim, tek işlem), `DELETE loyalty/discount {receipt_id, keep_card: true}` (yalnız indirimi geri al), `DELETE loyalty/discount {receipt_id}` (kartı tamamen çöz). — `ReceiptItemOperations.js:1926-2108`
- Modlar: `product_points` (puan), `stamp` (damga), `cashback` (para puan), `percentage_discount` (yüzde). Bakiye alanı: puan/damga `earned_point`, cashback `earned_balance`, yüzdede yok. — `helpers/loyalty.js:4-16`
- Harcanabilir bakiye ≠ kazanılmış: açık adisyonlardaki ödüller kapanana kadar rezerv tutar; uygunluk `available_point` / `available_balance` ile ölçülür (eski hatada tek ödüle yeten damgayla birden çok ödül eklenebiliyordu). Rezerv çapraz adisyondur. — `loyalty.js:18-31`, `:216-226`, `:318-323`
- Harcama varyantları: ödül (puan/damga → katalogdan ürün; damgada her ödül sabit damga eşiği), cashback (adisyona `min(bakiye, kalan)` indirim, AYRI butonla opt-in), yüzde (günde/haftada/ayda bir, min tutar koşulu, dry-run `discount_preview` sunucudan; opt-in). Tanınmayan kombinasyon "RECEIPT"e düşer ve yalnız o varyant Onayla ile indirim uygular. — `loyalty.js:33-130`, `:235-280`
- Kazanma: kalem rozeti `loyalty_eligible && loyalty_point > 0`; cashback'te değer tutardır; yüzde modunda kalem rozeti yok, adisyon notu (`loyalty_earn.pending / threshold_met / percentage_rate`). Min tutar notu ("X için Y kaldı") yalnız kart bağlıyken. — `helpers/loyaltyEarn.js:22-98`
- Ödeme yöntemi kuralı: adisyon loyalty kullanıyorsa (`loyalty_card` bağlı ya da loyalty indirimi var) `loyalty_allowed === false` yöntemler pasif; sunucu 422 `error_code: loyalty_payment_method_not_allowed` döner. Alan yoksa izinli sayılır. — `loyalty.js:389-410`, `Payment.js:360-369`, `ReceiptItemOperations.js:1257-1271`
- Manuel indirim varsa loyalty indirimi uygulanamaz (kazanım serbest). — `loyalty.js:339-374`
- Kademe (rank): `bronze, silver, gold, platinum, diamond`; yalnız indirim modlarında; "bir sonraki kademeye ₺X kaldı". — `loyalty.js:500-554`
- Barkod: yalnız harf/rakam (sunucu da A-Z0-9 dışını siler), uzunluk bilinçli olarak kısıtlanmaz; mobilde kamera köprüsü. — `components/Loyalty/LoyaltyBarcodeInput.js:10-12`
- Çift dokunuş koruması: `loyalty/redeem` için in-flight ref. — `ReceiptItemOperations.js:2042-2080`

---

## 8. Adisyon geçmişi

- Liste: `GET receipts?page=N` (yalnız sayfalama; tarih/masa/personel/yöntem FİLTRESİ YOK, yenile butonu var). Sütunlar: adisyon no, masa, ürünler, ürün adedi, toplam, ödenen, kapanış zamanı, işlemler. — `pages/ReceiptHistory/ReceiptHistory.js:28-41`, `:119-214`
- Detay: açan/kapatan personel satırı, fiyat değişikliği geçmişi (eski → yeni · personel · saat · neden), ödemeler (yöntem, durum, tutar), kalan. — `ReceiptHistory.js:54-77`, `:226-302`
- Tekrar yazdır: `POST receipts/:id/prints {print_type: 'receipt', items: []}`. — `ReceiptHistory.js:203`, `ReceiptItemOperations.js:241-253`
- Yeniden açma: "Adisyonu düzenle" → `PUT receipts/:id/activate`, ardından masaya gidilir. İstemcide yetki veya onay kontrolü yok (sunucuya bırakılmış). — `ReceiptHistory.js:44-48`
- Geçmişten iade: ayrı akış yok; yeniden açıp ödeme kaydını silmek ve kalem silmek (`from_payment` bayrağı kapanmış adisyonda true olur) gerekir. — `ReceiptItemOperations.js:531`

---

## Bizim için öneri

1. **Ödeme isteğini üç net modla kur**: `full` (kalan, kalem id yok), `items` (kalem id'leri), `amount` (serbest tutar). Kardo'nun "kalem id gönderince indirimli adisyon kısmi sayılıyor" hatasını baştan önlemek için tam ödemede kalem id göndermeyelim ve kısmiliği sunucu `paid >= total` ile belirlesin.
2. **Süren bölme mantığını kopyalayalım**: kalan / kalan kişi, her ödemede kişi sayısını azalt; kuruş farkı son kişide kalsın. 1/n için 2–999 sınırı ve "kasiyer elle tutar yazarsa bölme biter" kuralı iyi.
3. **Para üstünü kayda geçirelim**: Kardo'da yalnız ekranda. Biz `tendered_amount` ve `change_amount` alanlarını işleme yazalım; kasa kapanışında nakit mutabakatı ve "eksik nakitle tamamlama" uyarısı bundan beslensin.
4. **Fazla ödeme ve tutar sınırını istemcide de doğrulayalım** (amount ≤ remaining, ödenmez/cari hariç). Kardo bunu tamamen sunucuya bırakıyor; kasiyere erken uyarı veriyoruz.
5. **Kasa kapanışında beklenen–sayılan farkını gösterelim** (yetkiye bağlı, istenirse kör sayım). 500 TL küpürü ve bozuk paraları ekleyelim, açılış tutarını adet değil tutar alanı olarak tutalım, açık masa varken kapanışı en az onaylı bir adım yapalım.
6. **Pending ödeme UX'ini alalım**: 10 sn "Kontrol Et", 90 sn "Kapat (iptal değil)" kalıbı ve soket + manuel sorgu ikilisi doğru. Asılı kalan işlemleri listeleyen bir "bekleyen ödemeler" ekranı ekleyelim.
7. **Onay kapısını (approval) tek yardımcıyla kuralım**: türler listesi, `reason` zorunluluğu, 202 = "onaya gönderildi", sunucu `reason_required` derse bir kez tekrar sor. Ödeme silme, adisyon iptali ve yeniden açma (`activate`) bu kapıdan geçsin; Kardo'da yeniden açma kapısız.
8. **VKN/TCKN için sağlama algoritması ekleyelim** (TCKN 11 hane algoritması, VKN 10 hane mod-10). Vergi dairesi listesini sabit dosya yerine sürümlü bir tabloda tutalım.
9. **Gider silmeye onay ve log** koyalım; gider tutarı > 0 ve açıklama zorunlu olsun.
10. **Adisyon geçmişine filtre** ekleyelim (tarih aralığı, masa, personel, ödeme yöntemi, tutar), "iade" ve "yeniden aç" ayrı ve yetkili eylemler olsun.

## POS eşlemesi

| Bizim iş | Kardo karşılığı (bu rapordaki bölüm) | Not |
|---|---|---|
| **POS-5 Ödeme** | §1 ödeme akışı, §2 yöntemler, §3 yuvarlama/format, §5 kapanış, §7.4 loyalty–yöntem kuralı | `POST receipts/:id/restaurant_transactions`, pending/QR/cihaz akışı, ödeme silme `PUT ... {removed:true}`, `auto_close` |
| **POS-8 Kasa** | §6 kapanış + giderler, §7.1 cari, §7.2 bakiye yükleme, §8 geçmiş | `GET/POST/PUT register_closings`, küpürler `[1,5,10,20,50,100,200]`, banka satırları, `occupied_tables` uyarısı, `expenses` CRUD |
| **POS-9 ÖKC/TSM/mali belge** | §4 fatura müşteri, ÖKC, Beko TSM; §3 KDV | Pavo kapısı, `save_invoice_customer`, `check_invoice_customer`, `void_ticket`, `x_report/z_report`, `send_to_tsm`, `print_okc_ticket` (KDV %1/%10/%20), `tsm_locked_by` kilidi |

---

## Alıntı kaydı

Rapordaki alıntılar kısa formül/sabit niteliğindedir (çoğu metin içinde satır içi özet olarak verildi). Doğrudan alıntılanan ya da birebir aktarılan parçalar:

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
