/**
 * Kasanın kendi ürettiği cümleler (kesinti, çakışma, kuyruk). Kayda ve denetim izine Türkçe
 * yazılırlar; ekranda terminalin dilinde gösterilirler. Eski sürümde saklanmış kayıtlar da
 * aynı kalıpla tanınır. Tanınmayan metin (sunucunun iletisi, ürün adı) olduğu gibi kalır.
 * Sıra önemlidir: özel kalıp genel kalıptan önce gelir.
 */
export const POS_PHRASES: Record<string, string> = {
  // Eşitlenen kalemden ayıklanan hazır not
  '"{not}" notu {urun} için geçerli değil, çıkarıldı.': 'The note "{not}" does not apply to {urun} and was removed.',
  '"{notlar}" notları {urun} için geçerli değil, çıkarıldı.': 'The notes "{notlar}" do not apply to {urun} and were removed.',
  // Kuyruktaki işlemin adı
  'işlem': 'operation',
  'ürün ekleme': 'add item',
  'barkod {kod} ekleme': 'add barcode {kod}',
  '{urun} ekleme': 'add {urun}',
  'mutfağa gönderme (kasadan basıldı)': 'send to kitchen (printed at the till)',
  'adet {n}': 'quantity {n}',
  'kalem seçimi': 'item options',
  'kalem notu': 'item note',
  'kalem çıkarma': 'remove item',
  'ikram': 'complimentary',
  'ikram {tutar}': 'complimentary {tutar}',
  'kalem iptali': 'void item',
  'kalem iptali {tutar}': 'void item {tutar}',
  'zayi': 'waste',
  'zayi {tutar}': 'waste {tutar}',
  'indirim': 'discount',
  'indirim {tutar}': 'discount {tutar}',
  'müşteri': 'customer',
  'kişi sayısı / müşteri adı': 'guests / customer name',
  'hesap isteği': 'bill request',
  'masa durumu': 'table status',
  'garson değişikliği': 'waiter change',
  'adisyon notu': 'ticket note',
  'boş adisyonu kapatma': 'close empty ticket',
  'kart ödemesi (sonra eşle) {tutar}': 'card payment (match later) {tutar}',
  'nakit ödeme {tutar} (alınan {alinan})': 'cash payment {tutar} (received {alinan})',
  'nakit ödeme {tutar}': 'cash payment {tutar}',
  '{masa} masasını açma': 'open table {masa}',
  'adisyon açma': 'open ticket',
  '{masa} · yeni adisyon': '{masa} · new ticket',
  'yeni adisyon': 'new ticket',
  'Adisyon': 'Ticket',
  // Çakışmanın nedeni
  'Ödeme sonucu belirsiz. Tekrar para almayın veya iade yapmayın.': 'Payment result unknown. Do not collect again or refund.',
  'İşlem kapatılmış. Yeniden tahsil etmeyin. Kasa farkını kontrol edin.': 'This payment attempt was closed. Do not collect again. Check the cash difference.',
  'Bu ödeme adisyona işlenmiş. Tekrar ödeme almayın veya iade yapmayın.': 'This payment is already on the ticket. Do not collect again or refund.',
  'Kasa farkı için daha önce karar verilmiş. Tekrar ödeme almayın veya iade yapmayın.': 'The cash difference was already decided. Do not collect again or refund.',
  'Bir sorun oluştu.': 'Something went wrong.',
  'Sunucuya ulaşılamadı.': 'The server could not be reached.',
  'İnternet bağlantınızı kontrol edip tekrar deneyin.': 'Check your internet connection and try again.',
  'Lütfen tekrar deneyin.': 'Please try again.',
  'İnternet bağlantınızı kontrol edin.': 'Check your internet connection.',
  'Bir sorun oluştu. Lütfen tekrar deneyin.': 'Something went wrong. Please try again.',
  'Adisyonu Başka bir personel ({cihaz} cihazında) düzenliyor.': 'Another staff member is editing the ticket on {cihaz}.',
  'Adisyonu Başka bir personel düzenliyor.': 'Another staff member is editing the ticket.',
  'Adisyonu {kim} ({cihaz} cihazında) düzenliyor.': '{kim} is editing the ticket on {cihaz}.',
  'Adisyonu {kim} düzenliyor.': '{kim} is editing the ticket.',
  'Adisyon başka cihazda kapandı ya da iptal edildi.': 'The ticket was closed or voided on another device.',
  'Masa başka cihazda açıldı.': 'The table was opened on another device.',
  'Masa başka cihazda açıldı (#{n}).': 'The table was opened on another device (#{n}).',
  'İş günü kapandı (gün sonu alındı): kuyruktaki işlem bu adisyona yazılamaz.': 'The business day is closed: the queued operation cannot be added to this ticket.',
  'Adisyon notu başka kasada değişti.': 'The ticket note was changed on another till.',
  'Kalem başka cihazda silindi ya da taşındı.': 'The item was deleted or moved on another device.',
  'Kalem notu başka kasada değişti.': 'The item note was changed on another till.',
  'Kalem başka cihazda kayda geçti.': 'The item was saved on another device.',
  'Kalem başka cihazda değişti.': 'The item was changed on another device.',
  'Adisyon sunucuda bulunamadı.': 'The ticket was not found on the server.',
  'Sunucu şu an bu işlemi kabul etmiyor.': 'The server is not accepting this operation right now.',
  'Sunucu bu işlemi kabul etmedi.': 'The server rejected this operation.',
  'Adisyon başka cihazlarda art arda değişti. Alınan ödemeyi yeniden tahsil etmeyin.': 'The ticket kept changing on other devices. Do not collect the received payment again.',
  'Adisyon başka cihazlarda art arda değişiyor; işlem uygulanamadı.': 'The ticket keeps changing on other devices; the operation could not be applied.',
  'Bu işlemin kalemi artık kuyrukta değil (ekleme vazgeçildi).': 'The item of this operation is no longer in the queue (adding it was cancelled).',
  'Kasa farkı onaylandı. Kaydı tekrar gönderirken müşteriye ikinci kez para vermeyin.': 'Cash difference approved. Do not pay the customer a second time when sending the record again.',
  // Ödeme çakışması
  'Ödeme işlenemedi: Alınan tutar adisyonun kalanından fazla.': 'Payment not applied: the amount received is more than the balance due.',
  'Ödeme işlenemedi: sunucuda kalan {kalan}, bu cihazda {beklenen} görünüyordu.': 'Payment not applied: {kalan} is due on the server, this device showed {beklenen}.',
  'Ödeme işlenemedi: adisyonu başka bir personel düzenliyor.': 'Payment not applied: another staff member is editing the ticket.',
  'Ödeme işlenemedi: adisyonu {kim} düzenliyor.': 'Payment not applied: {kim} is editing the ticket.',
  'Kasanın süresi doldu. Gün sonunu tamamlayıp yeni kasa açın. Müşteriden tekrar para almayın.': 'The till session expired. Complete the day end and open a new till. Do not collect from the customer again.',
  'Ödeme işlenemedi: şubede kasa başlatılmamış. Kasayı başlatın (⋮ › Kasa ve vardiya), sonra "Yeniden dene"ye dokunun.': 'Payment not applied: no till is open at this branch. Open the till (⋮ › Till and shift), then try again.',
  'Ödeme işlenemedi: bu iş günü kapandı (gün sonu alındı). Alınan nakit kasa farkı olarak yazılır.': 'Payment not applied: this business day is closed. The cash received is recorded as a cash difference.',
  'Ödeme işlenemedi: adisyonda bekleyen marş var. Marşı gönderin ya da atlayın, sonra yeniden deneyin.': 'Payment not applied: a course is waiting. Fire or skip it, then try again.',
  'Sunucu şu an ödemeyi kabul etmiyor.': 'The server is not accepting payments right now.',
  'Ödeme işlenemedi: adisyon bu arada başka cihazda kapandı ya da iptal edildi.': 'Payment not applied: the ticket was closed or voided on another device.',
  'Ödeme işlenemedi: adisyon sunucuda bulunamadı.': 'Payment not applied: the ticket was not found on the server.',
  'Ödeme işlenemedi: adisyonun kalanı bu arada başka cihazda ödendi.': 'Payment not applied: the balance was paid on another device.',
  'Ödeme işlenemedi: sunucu kabul etmedi.': 'Payment not applied: the server rejected it.',
  'Ödeme işlenemedi: {neden}': 'Payment not applied: {neden}',
  // Uyarılar, kesinti bildirimleri ve kasanın geri çevirdiği işlemler
  'Çevrimdışı: satış sürüyor, işlemler kuyruğa yazılıyor. Tükendi bilgisi eski olabilir.': 'Offline: sales continue and operations are queued. Sold-out information may be out of date.',
  'Bağlantı geldi: kuyruktaki {n} işlem gönderiliyor.': 'Back online: sending {n} queued operations.',
  'Bağlantı geldi.': 'Back online.',
  'Garson değiştirilmedi.': 'The waiter was not changed.',
  'Masa taşınmadı.': 'The table was not moved.',
  'Yapılmadı: {islem}. {neden}': 'Not done: {islem}. {neden}',
  '{gecici} → #{n}: çevrimdışı açılan adisyon sunucuya ulaştı.': '{gecici} → #{n}: the ticket opened offline reached the server.',
  'Kuyruk dolmak üzere: {n}/{sinir} işlem. Bağlantı gelene kadar yeni işlemleri azaltın.': 'The queue is almost full: {n}/{sinir} operations. Keep new operations to a minimum until the connection is back.',
  'Kuyruktaki ürünler yeni adisyona aktarıldı: {gecici}.': 'Queued items were moved to a new ticket: {gecici}.',
  'Ana kasa ödemeyi almadı ({neden}). {islem} bu cihazda kayıtlı; internet gelince buluta gider. Parayı yeniden tahsil etmeyin.': 'The main till did not accept the payment ({neden}). {islem} is saved on this device and goes to the cloud when the internet is back. Do not collect again.',
  '{kim} · {tutar} için iade kayıtlı. İkinci kez para vermeyin.': '{kim} · a refund of {tutar} is recorded. Do not pay out a second time.',
  '{kim}: {islem} — {islenen} adisyona işlendi, {fark} kasa farkına yazıldı ({neden}). Para almadan veya iade yapmadan önce kasa hareketlerini kontrol edin.': '{kim}: {islem} — {islenen} applied to the ticket, {fark} recorded as a cash difference ({neden}). Check the till movements before collecting or refunding.',
  '{kim}: {islem} — {fark} kasa farkına yazıldı ({neden}). Para almadan veya iade yapmadan önce kasa hareketlerini kontrol edin.': '{kim}: {islem} — {fark} recorded as a cash difference ({neden}). Check the till movements before collecting or refunding.',
  '{kim}: hesap değişmişti, ödeme {tutar} ile işlendi (güncel kalan {kalan}, para üstü {ustu}).': '{kim}: the bill had changed; {tutar} was applied (balance {kalan}, change {ustu}).',
  '{kim}: hesap değişmişti, ödeme {tutar} ile işlendi (güncel kalan {kalan}).': '{kim}: the bill had changed; {tutar} was applied (balance {kalan}).',
  'fazla tahsilat': 'overpayment',
  'adisyon kapanmıştı': 'the ticket was closed',
  'iş günü kapanmıştı': 'the business day was closed',
  'personelin ödeme alma yetkisi yok': 'the staff member may not take payments',
  'kasa oturumu kapalıydı': 'the till session was closed',
  '{hesap} · {fazla} fazla tahsilat. {kasa} üzerinden {tutar} alındı. İki kasayı kontrol edin. Tekrar para almayın.': '{hesap} · {fazla} overpaid. {tutar} was received on {kasa}. Check both tills. Do not collect again.',
  '{odeme} · İşlem kaydı bulundu. Yeniden tahsil etmeyin. Ödeme durumunu kontrol edin.': '{odeme} · A record of this payment was found. Do not collect again. Check the payment status.',
  '{odeme} · İşlem sunucuda alınmadı olarak kapatıldı.': '{odeme} · The server closed this payment as not received.',
  '{hesap} · Ödeme adisyona daha önce işlenmiş. Kasa farkı yazılmadı. Yeniden para almayın veya iade yapmayın.': '{hesap} · The payment was already on the ticket. No cash difference was recorded. Do not collect again or refund.',
  '{hesap} · İade kaydı doğrulandı. Müşteriye ikinci kez para vermeyin.': '{hesap} · Refund record confirmed. Do not pay the customer a second time.',
  '{hesap} · Ödeme iptal edilmiş. Güncel adisyonu ve kasa hareketlerini kontrol edin.': '{hesap} · The payment was cancelled. Check the current ticket and the till movements.',
  '{hesap} · Tutar kasa farkına kaydedilmiş. Yeniden para almayın.': '{hesap} · The amount was recorded as a cash difference. Do not collect again.',
  '{hesap} · Ödemenin bir kısmı adisyona, kalanı kasa farkına kaydedilmiş. Yeniden para almayın.': '{hesap} · Part of the payment is on the ticket, the rest is a cash difference. Do not collect again.',
  '{hesap} · Ödemenin bir kısmı adisyona kaydedilmiş, kalanı iade edilmiş. Tekrar iade yapmayın.': '{hesap} · Part of the payment is on the ticket and the rest was refunded. Do not refund again.',
  'Teslim belirsiz. Çıktıyı kontrol edin.': 'Delivery is uncertain. Check the printout.',
  'Otomatik baskı denemesi bekleniyor. Tekrar göndermeyin.': 'An automatic print retry is pending. Do not send it again.',
  'Baskı durumu doğrulanamadı. Çıktıyı ve yazıcı kuyruğunu kontrol edin.': 'The print status could not be verified. Check the printout and the printer queue.',
  'Baskı durumu değişti. Güncel fişi kontrol edin.': 'The print status changed. Check the current receipt.',
  'Bu işletmede çevrimdışı satış kapalı. Bağlantı gelince yeniden deneyin.': 'Offline sales are turned off for this business. Try again when the connection is back.',
  'Çevrimdışı süre sınırı ({n} dk) doldu: bağlantı gelene kadar yeni adisyon açılamaz. Açık adisyonlara ekleme sürer; kuyruk korunuyor.': 'The offline time limit ({n} min) has passed: no new tickets until the connection is back. You can still add to open tickets; the queue is kept.',
  'Oturum düştü. PIN ile yeniden giriş yapın.': 'Your session ended. Sign in again with your PIN.',
  'Kasa veya personel değişti. İşlemi yeniden başlatın.': 'The till or staff member changed. Start again.',
  'Önceki ödemenin sonucu bilinmiyor. Yeniden tahsil etmeyin. Bağlantıyı ve ödeme geçmişini kontrol edin.': 'The result of the previous payment is unknown. Do not collect again. Check the connection and the payment history.',
  'Ödemenin sonucu bilinmiyor. Yeniden tahsil etmeyin. Bağlantıyı ve ödeme geçmişini kontrol edin.': 'The payment result is unknown. Do not collect again. Check the connection and the payment history.',
  'Önceki işlem sorgulandı. Yeni tahsilat yapılmadı. Adisyonu ve ödeme geçmişini kontrol edin.': 'The previous payment was checked. Nothing new was collected. Check the ticket and the payment history.',
  'İnternet gerekli: mutfağa gönderme bağlantı gelince yapılır.': 'Internet required: items are sent to the kitchen when the connection is back.',
  '{kim} için PIN gerekli.': 'PIN required for {kim}.',
  'Kontrol için sunucu bağlantısı gerekiyor. Ödeme bekliyor.': 'A server connection is needed to check. The payment is pending.',
  'Sonuç doğrulanamadı. Para almayın veya iade yapmayın. Yöneticiyle kasa hareketlerini kontrol edin.': 'The result could not be verified. Do not collect or refund. Check the till movements with a manager.',
  'İnternet gerekli: kasa farkı bağlantı gelince kaydedilir.': 'Internet required: the cash difference is recorded when the connection is back.',
  'Ödeme başka bir ekranda değişti. Güncel kaydı kontrol edin.': 'The payment changed on another screen. Check the current record.',
  'Ödeme değişti. Güncel kaydı kontrol edin.': 'The payment changed. Check the current record.',
  'Önce onaylanan kasa farkı kaydını tamamlayın.': 'Complete the approved cash difference first.',
  'Ana kasadan fiş sonucu bekleniyor. Çift baskıyı önlemek için sonuç geldikten sonra taşıyın.': 'Waiting for the print result from the main till. Move it after the result arrives to avoid a double print.',
  'Bekleyen işlemler değişti. Listeyi yeniden kontrol edin.': 'The queue changed. Review the list again.',
  'Not değişti. Güncel adisyonu kontrol edin.': 'The note changed. Check the current ticket.',
  'Bu ödeme güncel kalana işlenemez; kasa farkı seçin.': 'This payment cannot be applied to the current balance; choose cash difference.',
  'Bu ödemede iade edilecek fazla yok.': 'There is no excess to refund on this payment.',
  'Masadaki adisyon bulunamadı; masa planını yenileyip yeniden deneyin.': 'The table’s ticket was not found; refresh the floor plan and try again.',
  'Kartı yeniden çekmeyin. Cihaz kaydını ve eşitleme çakışmasını kontrol edin.': 'Do not charge the card again. Check the terminal record and the sync conflict.',
  'Yeniden tahsil etmeyin. Eşitleme çakışmasını kontrol edin.': 'Do not collect again. Check the sync conflict.',
  'Deneme sınırı aşıldı.': 'The retry limit was exceeded.',
  'İndirim türünü ve değerini girin.': 'Enter the discount type and value.',
  'Yalnız tanımlı indirimler uygulanabilir.': 'Only predefined discounts can be applied.',
  'Bu indirim artık kullanılmıyor.': 'This discount is no longer in use.',
  'Bu indirim türü rolünüze kapalı: yönetici onayı gerekir.': 'Your role cannot use this discount: manager approval is required.',
  'Bu indirim burada kullanılamaz.': 'This discount cannot be used here.',
  'Adisyon kapalı.': 'The ticket is closed.',
  'Önce bu adisyonun eşitleme sorununu çözün.': 'Resolve this ticket’s sync problem first.',
  'Bu adisyonda ödeme var ya da alınıyor. İşlem internet gelince yapılır.': 'This ticket has a payment or one is in progress. Do this when the internet is back.',
  'Hesap tutarı bu kasada kesin değil. İşlem internet gelince yapılır.': 'The bill total is not certain on this till. Do this when the internet is back.',
  'Kalem bulunamadı. Adisyonu yeniden açın.': 'The item was not found. Reopen the ticket.',
  'Paketten düşülen üründe bu işlem internet ister.': 'This needs internet for an item taken from a package.',
  'Kampanyalı hesapta elle indirim internet ister.': 'A manual discount on a bill with a promotion needs internet.',
  'İkram kaleme indirim yapılamaz.': 'A complimentary item cannot be discounted.',
  'Var olan indirim internet gelince değiştirilir.': 'An existing discount can be changed when the internet is back.',
  'İndirim tutarı toplamı aşamaz.': 'The discount cannot exceed the total.',
  'İndirim tutarı sıfır.': 'The discount amount is zero.',
  'Adet geçersiz.': 'The quantity is not valid.',
  'Bu ürün henüz gönderilmedi. "Çıkar" ile kaldırın.': 'This item has not been sent yet. Use Remove.',
  'Ürünün bir kısmı için önce mutfağa gönderin ya da tamamını seçin.': 'For part of the item, send it to the kitchen first or select all of it.',
  'İndirimli ürünün bir kısmı bölünemez. Tamamını seçin.': 'A discounted item cannot be split. Select all of it.',
  'Bu işlem internet ister.': 'This needs internet.',
  'Günlük kullanım doğrulanamadı.': 'Daily usage could not be verified.',
  'Günlük sınır aşılıyor: yönetici onayı gerekir.': 'This exceeds the daily limit: manager approval is required.',
  'Kesintide yönetici onayı alınamaz.': 'Manager approval is not available offline.',
  'İşlemden sonraki tutar bu kasada kesin hesaplanamıyor. İşlem internet gelince yapılır.': 'The total after this cannot be calculated for certain on this till. Do this when the internet is back.',
  'Bu ikram henüz gönderilmedi. Değişiklik bağlantı gelince yapılır.': 'This complimentary item has not been sent yet. Change it when the connection is back.',
  'İnternet gerekli: bu işlem sunucu kararı ister. Bağlantı gelince yeniden deneyin.': 'Internet required: the server must decide this. Try again when the connection is back.',
  'Bu adisyon henüz sunucuya ulaşmadı; bağlantı gelince yeniden deneyin.': 'This ticket has not reached the server yet; try again when the connection is back.',
  'Adisyon veya kasiyer değişti. İşlem gönderilmedi.': 'The ticket or cashier changed. Nothing was sent.',
  'Adisyon veya kasiyer değişti. Ödeme gönderilmedi.': 'The ticket or cashier changed. The payment was not sent.',
  'Adisyon veya kasiyer değişti. Ödeme geçmişini kontrol edin.': 'The ticket or cashier changed. Check the payment history.',
  'Kuyruktaki işlemler henüz gönderilmedi; gönderilince yeniden deneyin.': 'Queued operations have not been sent yet; try again once they are sent.',
  'Mutfak fişi basılıyor. Lütfen bekleyin.': 'The kitchen slip is printing. Please wait.',
  'Adisyon değişti. Paket haklarını yeniden kontrol edin.': 'The ticket changed. Check the package allowances again.',
  'Bu işletmede çevrimdışı satış kapalı: işlem kuyruğa alınmadı. Bağlantı gelince yeniden deneyin.': 'Offline sales are turned off: the operation was not queued. Try again when the connection is back.',
  'Bu işletmede çevrimdışı satış kapalı: ödeme bağlantı gelince alınır.': 'Offline sales are turned off: take the payment when the connection is back.',
  'Adisyonu ve bekleyen ödemeleri kontrol edin.': 'Check the ticket and the pending payments.',
  'Bu adisyonun ödemesi alındı ve kapandı. Yeni satış açın.': 'This ticket was paid and closed. Start a new sale.',
  'Bu değişiklik uygulanmadı. {tutar} fazla ödeme kalır. Önce adisyonun ödemelerini kontrol edin.': 'This change was not applied. It would leave {tutar} overpaid. Check the ticket’s payments first.',
  'Bu değişiklik uygulanmadı. Önce adisyonun ödemelerini kontrol edin.': 'This change was not applied. Check the ticket’s payments first.',
  'Adisyon boş.': 'The ticket is empty.',
  'Net tutar doğrulanamadı. Ana kasadan kontrol etmeden ödeme almayın.': 'The net amount could not be verified. Do not take payment before checking the main till.',
  'Hesap değişti. Para almadan tutarı yeniden girin.': 'The bill changed. Enter the amount again before collecting.',
  'Kasa yeniden açıldı.': 'The till was reopened.',
  'Ana kasada kalan tutarı doğrulamadan para almayın. Bağlantıyı kontrol edin.': 'Do not collect until the main till confirms the balance. Check the connection.',
  'Ödeme koşulları değişti. Para almadan önce hesabı kontrol edin.': 'The payment terms changed. Check the bill before collecting.',
  'Ana kasa yanıt vermedi. Para almadan önce bağlantıyı kontrol edin.': 'The main till did not respond. Check the connection before collecting.',
  'Tutar doğrulanamadı. Para almayın. Ana kasada menüyü yenileyip ödeme geçmişini kontrol edin.': 'The amount could not be verified. Do not collect. Refresh the menu on the main till and check the payment history.',
  'Hesap değişmiş. Tutar doğrulanamadı. Para almayın. Ana kasada menüyü ve ödeme geçmişini kontrol edin.': 'The bill changed and the amount could not be verified. Do not collect. Check the menu and payment history on the main till.',
  'Başka kasada ödeme alınıyor olabilir. Önce oraya sorun.': 'Another till may be taking a payment. Ask there first.',
  'Bu adisyon ana kasada kapanmış ya da hesabı ödenmiş. Para almayın.': 'This ticket is closed or paid on the main till. Do not collect.',
  'Hesap ana kasada değişmiş. Para almadan tutarı yeniden girin.': 'The bill changed on the main till. Enter the amount again before collecting.',
  'Ana kasada ödeme işlemi sürüyor ({kasa}). İşlem bitene kadar para almayın.': 'A payment is in progress on the main till ({kasa}). Do not collect until it is finished.',
  'Ana kasada ödeme işlemi sürüyor. İşlem bitene kadar para almayın.': 'A payment is in progress on the main till. Do not collect until it is finished.',
  '{kasa} · Ödeme belirsiz. Tekrar para almayın.': '{kasa} · Payment uncertain. Do not collect again.',
  'Önceki ödeme ana kasaya iletiliyor. Bu payı henüz almayın. Bağlantıyı kontrol edip tekrar deneyin.': 'The previous payment is being sent to the main till. Do not collect this share yet. Check the connection and try again.',
  'Önceki ödeme tutarı doğrulanamadı. Bu cihaz kapanış fişi basmadı. Adisyonu ana kasadan kontrol edin.': 'The previous payment amount could not be verified. This device did not print the closing receipt. Check the ticket on the main till.',
  'Fiş sonucu belirsiz. Tekrar basmadan önce yazıcıyı ve çekmeceyi kontrol edin.': 'The receipt result is uncertain. Check the printer and drawer before printing again.',
  'Çekmecenin açıldığı doğrulanamadı. Tekrar açmadan önce kontrol edin.': 'It could not be verified that the drawer opened. Check before opening it again.',
  'Mutfak fişinin sonucu belirsiz. Mutfakta kontrol edin.': 'The kitchen slip result is uncertain. Check in the kitchen.',
  'Ana kasaya iletildikten sonra belirsiz işlem otomatik tekrarlanmaz.': 'After it reaches the main till, an uncertain operation is not repeated automatically.',
  'Fiş bu cihazda basılamadı. Ana kasayı kontrol edin.': 'The receipt could not be printed on this device. Check the main till.',
  'Fiş bağlantı gelince basılacak.': 'The receipt will print when the connection is back.',
  'Fiş kasadan basılamadı ({neden}). Bağlantı gelince basılacak.': 'The receipt could not be printed at the till ({neden}). It will print when the connection is back.',
  '{tutar} ödeme kaydedildi. Toplamı ve iki kasanın kayıtlarını kontrol edin. Tekrar para almayın.': '{tutar} payment saved. Check the total and the records of both tills. Do not collect again.',
  '{tutar} ödeme bu kasaya kaydedilmedi. Çıkan fiş geçersiz. Kart cihazındaki işlemi kontrol edin. Tekrar çekim yapmayın. Tekrar para almayın. Adisyonu ve kasaları kontrol edin.': '{tutar} payment was not saved on this till. The printed receipt is not valid. Check the card terminal. Do not charge or collect again. Check the ticket and the tills.',
  '{tutar} ödeme bu kasaya kaydedilmedi. Çıkan fiş geçersiz. Bu işlem için nakit aldıysanız geri verin. Tekrar para almayın. Adisyonu ve kasaları kontrol edin.': '{tutar} payment was not saved on this till. The printed receipt is not valid. If you took cash for it, return it. Do not collect again. Check the ticket and the tills.',
  'Ödeme yalnızca bellekte. Eşitleme bitene kadar bu sayfayı kapatmayın veya yenilemeyin.': 'The payment is only in memory. Do not close or refresh this page until sync is finished.',
  'Adisyonu yeniden açın.': 'Reopen the ticket.',
  'Mutfağa gönderilecek yeni ürün yok ya da bu ürünler için yazıcı tanımlı değil.': 'There are no new items for the kitchen, or no printer is set for them.',
  'Mutfak fişi basılamadı ({neden}). Yazıcıyı kontrol edip yeniden deneyin.': 'The kitchen slip could not be printed ({neden}). Check the printer and try again.',
  'kasa yanıt vermedi': 'the till did not respond',
  'Mutfak fişinin sonucu kaydedilemedi. Tekrar göndermeden önce mutfağı kontrol edin.': 'The kitchen slip result could not be saved. Check the kitchen before sending again.',
  'Yazıcıdan yanıt gelmedi. Fişi tekrar göndermeden önce mutfağı kontrol edin.': 'The printer did not respond. Check the kitchen before sending the slip again.',
  'Bir yazıcı basamadı ({neden}). O fiş bağlantı gelince basılacak.': 'One printer could not print ({neden}). That slip prints when the connection is back.',
  'Bu hesapta ana kasanın bekleyen işlemi var. Kart çekmeyin. Ana kasayı bağlayıp ödeme geçmişini kontrol edin.': 'The main till has a pending operation on this bill. Do not charge the card. Connect the main till and check the payment history.',
  'Bu hesapta ana kasanın bekleyen işlemi var. Ödeme almayın. Ana kasayı bağlayıp ödeme geçmişini kontrol edin.': 'The main till has a pending operation on this bill. Do not take payment. Connect the main till and check the payment history.',
  'Ana kasa ayırmaya hazır değil. Kart çekmeyin.': 'The main till is not ready to reserve the bill. Do not charge the card.',
  'Hesap değişti. Kart çekmeyin.': 'The bill changed. Do not charge the card.',
  'Hesap değişti. Kartı yeniden çekmeyin.': 'The bill changed. Do not charge the card again.',
  'Hesap ayrılamadı. Kart çekmeyin.': 'The bill could not be reserved. Do not charge the card.',
  'Ödeme geçmişini kontrol edin. Yeni tahsilat yapılmadı.': 'Check the payment history. Nothing new was collected.',
  'Ödeme kaydedilmedi. Bağlantı gelince tekrar deneyin.': 'The payment was not saved. Try again when the connection is back.',
  'Döviz için bağlantıyı kontrol edin.': 'Check the connection to take foreign currency.',
  'Ana kasa bağlantısı değişti. Tutarı yeniden kontrol edin.': 'The main till connection changed. Check the amount again.',
  'Ana kasada ödeme doğrulanamadı. Yeniden tahsil etmeyin. Ödeme geçmişini kontrol edin.': 'The payment could not be verified on the main till. Do not collect again. Check the payment history.',
  'Bağlantı ya da yetki değişti. Adisyonu yeniden açın.': 'The connection or permission changed. Reopen the ticket.',
  'Masada açık adisyon var. Boş masa seçin.': 'The table has an open ticket. Choose a free table.',
  'Masa ya da adisyon değişti. Planı yeniden kontrol edin.': 'The table or ticket changed. Check the floor plan again.',
  'Kasa değişti. Masa seçimini yenileyin.': 'The till changed. Choose the table again.',
  'Servis bedeli için kişi sayısını girin.': 'Enter the number of guests for the service charge.',
  // Yazıcı ve köprü durumu (sunucunun iletileri)
  'Sunucu bağlı': 'Server connected',
  'Köprü bağlı': 'Print bridge connected',
  'Köprü gerekmiyor': 'No print bridge needed',
  'Köprü yok': 'No print bridge',
  'Bazı yazıcılar köprüde yok': 'Some printers are not on the print bridge',
  'Yazıcı hatası': 'Printer error',
  'Yazıcı uyarısı': 'Printer warning',
  'Yazıcılar hazır': 'Printers ready',
  'Yazıcı yok': 'No printer',
  '{n} fiş mutfağa gitmedi: köprü bağlı değil.': '{n} receipts did not reach the kitchen: the print bridge is not connected.',
  '{yazici}: Teslim belirsiz. Çıktıyı kontrol edin.': '{yazici}: Delivery unknown. Check the printout.',
  '{yazici}: {n} fiş basılamadı ({neden}).': '{yazici}: {n} receipts could not be printed ({neden}).',
  'Teslim belirsiz. Çıktıyı kontrol edin. Otomatik tekrar durduruldu.': 'Delivery unknown. Check the printout. Automatic retry was stopped.',
  'Yazıcıda kağıt bitti.': 'The printer is out of paper.',
  'Yazıcıya ulaşılamıyor.': 'The printer cannot be reached.',
  'Yazıcı zamanında yanıt vermedi.': 'The printer did not respond in time.',
  'Yazıcının kapağı açık.': 'The printer cover is open.',
  'Yazdırma köprüsü bağlı değil.': 'The print bridge is not connected.',
  'Yazıcı bulunamadı.': 'Printer not found.',
  'Bu yazıcı bu işi desteklemiyor.': 'This printer does not support this job.',
  'Yazıcı sürücüsü hata verdi.': 'The printer driver reported an error.',
  'Fiş çok bekledi; kendiliğinden basılmadı. Gerekirse yeniden bastırın.': 'The receipt waited too long and was not printed automatically. Print it again if needed.',
  // Kesintide PIN ile giriş
  'Bu tarayıcı güvenli çevrimdışı girişi desteklemiyor.': 'This browser does not support secure offline sign-in.',
  'Bu cihazdaki çevrimdışı giriş kaydının süresi doldu (son çevrimiçi girişten 7 gün). İnternet gelince PIN ile bir kez giriş yapın.': 'Offline sign-in on this device has expired (7 days since the last online sign-in). Sign in once with your PIN when the internet is back.',
  'Çok fazla hatalı deneme: bu cihazda çevrimdışı giriş {saat}\'e kadar kilitli.': 'Too many wrong attempts: offline sign-in on this device is locked until {saat}.',
  'Bu cihazda çevrimdışı giriş için önce internet varken bir kez PIN ile giriş yapılmalı.': 'To sign in offline on this device, first sign in once with your PIN while online.',
};

type Tr = (tr: string, en: string, vars?: Record<string, string | number>) => string;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
let patterns: { tr: string; en: string; names: string[]; re: RegExp }[] | undefined;
const templates = () => (patterns ??= Object.entries(POS_PHRASES).filter(([tr]) => tr.includes('{')).map(([tr, en]) => ({
  tr, en, names: [...tr.matchAll(/\{(\w+)\}/g)].map(m => m[1]),
  re: new RegExp(`^${tr.split(/\{\w+\}/).map(escape).join('(.+?)')}$`, 'su'),
})));

/** Cümlelere böler. Geriye bakan ifade kullanılmaz: eski Safari dosyayı hiç yükleyemez. */
function sentences(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (const m of text.matchAll(/[.!?] (?=\S)/gu)) {
    out.push(text.slice(from, m.index + 1));
    from = m.index + 2;
  }
  out.push(text.slice(from));
  return out;
}
/** İçinde kasanın kendi sözü geçen değerler. Kişi, masa ve ürün adı çevrilmez. */
const NESTED = new Set(['islem', 'neden']);

function known(text: string, t: Tr): string | undefined {
  if (Object.hasOwn(POS_PHRASES, text)) return t(text, POS_PHRASES[text]);
  for (const p of templates()) {
    const m = p.re.exec(text);
    // Baştaki ad, birleşik uyarının önceki cümlesini yutmasın.
    if (!m || (p.tr.startsWith('{') && sentences(m[1]).some((part) => /[.!?]$/u.test(part) && Object.hasOwn(POS_PHRASES, part)))) continue;
    return t(p.tr, p.en, Object.fromEntries(p.names.map((n, i) => [n, NESTED.has(n) ? posPhrase(m[i + 1], t) : m[i + 1]])));
  }
  return undefined;
}

/** Bilinen cümleyi terminalin dilinde verir; birleşik uyarıyı cümle cümle çevirir, bilinmeyeni değiştirmez. */
export function posPhrase(text: string, t: Tr): string {
  // Eski sürümün kaydında ileti bulunmayabilir.
  if (!text) return text;
  const whole = known(text, t);
  if (whole !== undefined) return whole;
  const parts = sentences(text);
  const out: string[] = [];
  for (let i = 0; i < parts.length;) {
    let end = parts.length;
    let found: string | undefined;
    for (; end > i && found === undefined; end--) if (i || end < parts.length) found = known(parts.slice(i, end).join(' '), t);
    if (found === undefined) out.push(parts[i++]);
    else { out.push(found); i = end + 1; }
  }
  return out.join(' ');
}
