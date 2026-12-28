# Yalnız kendi adisyonlarını görme: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. İzin bugünkü bütün satış rollerinde açıktır; kapatılmadıkça hiçbir şey değişmez.

- İzin: `POS_VIEW_ALL_TICKETS`. Rolden kaldırılır ya da kişiye özel kapatılır (`PUT /members/:id/permission-overrides/POS_VIEW_ALL_TICKETS`, `effect: "REVOKE"`). Kasada `GET /pos/terminal/ops` yanıtında `can.viewAllTickets`.
- Kendi adisyonu: garsonu kendisi olan; garson yoksa kendisinin açtığı. Misafirin telefonundan gelen sahipsiz adisyon ve paket adisyonu herkese açıktır.
- `GET /pos/floor`: başkasının masası dolu görünür. Adisyon özetinde `hidden: true` gelir; `total` ve `itemCount` 0, müşteri alanları boştur. Ekran bu kartta tutar yerine garson adını göstermeli, dokununca adisyonu açmamalıdır. Başkasının masasız adisyonu hiç gelmez.
- `ownerMembershipId`: `GET /pos/floor` özetinde (`hidden` olanda da) ve kasaya dönen her tam adisyonda gelir. Yukarıdaki kuralın sonucudur: garson, yoksa açan. `null` ise adisyon herkese açıktır (sahipsiz ya da paket). Alan **hiç yoksa** sunucu eskidir; `null` ile karıştırılmaz. Ekran kopyayı süzerken kuralı yeniden yazmaz: alan boşsa, kişinin kendisiyse ya da `can.viewAllTickets` açıksa gösterir.
- `GET /pos/tickets`, `GET /pos/receipts` ve bekleyen ödemeler yalnız kendisininkini verir; özet toplam da öyledir.
- Başkasının adisyonunu açma, kilitleme, değiştirme, yazdırma, onay isteme, ona ürün taşıma ve birleştirme: 403 `POS_TICKET_NOT_YOURS`.
- Dolu masa uyarısında (409 `TABLE_OCCUPIED`, `POS_TARGET_AMBIGUOUS`) kapalı adisyon `{ id, number, hidden: true }` gelir.
- Kasa durumundaki açık adisyonlar (`control.open`) ve başkasının bekleyen onay talebi de kapalıysa `hidden: true` ile gelir: tutar 0, talep özeti boştur.
- Rezervasyonu başkasının adisyonuna oturtma ve onun hesap fişini yeniden bastırma da 403 alır; mutfak fişini herkes yeniden bastırır.
- Kesintide yapılıp sonra gönderilen işlem (`/pos/replay` ya da `offline: true` ile tek komut) bu izne takılmaz; alınmış para kaybolmaz.
- **İzin rol ve kişi sayfasına eklenmeden önce yapılmalı:** kesinti kuyruğu (`offline/sync.ts`: sürüm okuma ve "masadaki adisyona ekle") adisyonu `GET /pos/tickets/:id?offline=1` ile okumalıdır. Yoksa adisyon bu arada başkasına geçtiyse 403 alır ve bekleyen işlem çakışmada kalır. Kuyruk bu yanıtı yalnız sürüm ve eşleme için kullanır, ekranda açmaz.
- **İzin kapatılmadan önce yapılmalı:** yanıtı kaybolan ödeme, `GET /pos/ops/:clientOpId` yanıtında `ticket: null, hidden: true` gelse de `ticketId` ve `payment` ile sonuçlandırılmalıdır (bkz. `uygulanan-islemler.md`). Yoksa adisyon bu arada devredildiyse kasa "sonuç belirsiz" durumunda kalır.
- Yemek kartı sorgusu (`POST /pos/corporate/lookup`) başkasının adisyonuyla gelirse 403 `POS_TICKET_NOT_YOURS` döner.
- Hazır rol seçenekleri (Barista, Şef, Garson, Kasiyer) bu izinle gelir. İzin role kendiliğinden eklenmez; elle kurulan rolde kapalıysa kişi yalnız kendi adisyonlarını görür.
- Kesinti sırasında masa listesi cihazdaki son kopyadan gelir. Ekran, kopyadaki `hidden` kartı yine açmamalıdır; başka kişi giriş yapınca kopyayı kendi izniyle süzmelidir.
- Müşteri kartındaki sipariş geçmişi bu izinle süzülmez.

## Kapanan adisyonlar

Sunucu hazır, ekran yapılmadı. İki izin de bugünkü bütün satış rollerinde açıktır; kapatılmadıkça hiçbir şey değişmez.

- `POS_VIEW_CLOSED_TICKETS`: ödenmiş ve iptal adisyonların geçmişi. Kasada `can.viewClosedTickets`. Kapalıysa `GET /pos/receipts` ve `GET /pos/tickets?view=RECENT` boş gelir; ekran geçmiş sekmesini hiç göstermemelidir.
- `POS_VIEW_PAST_TICKETS`: önceki kasaların adisyonları. Kasada `can.viewPastTickets`. Kapalıysa yalnız açık kasanın açılışından sonra kapananlar gelir; açık kasa yoksa süren iş gününde kapananlar. Özet toplam da yalnız onlarındır; ekran tarih seçimini gizlemelidir. Şubede birden çok kasa açıksa en eski açılış geçerlidir.
- `GET /pos/receipts/:id`: gizli adisyonda 403 `POS_TICKET_CLOSED_HIDDEN`.
- `POS_VIEW_ALL_TICKETS` ile birlikte geçerlidir: ikisi de kapalıysa kişi kendi kapattıklarını da görmez; yalnız `POS_VIEW_ALL_TICKETS` kapalıysa geçmişte kendi adisyonlarını görür.
- Açık adisyonlar, ödeme alma ve kimliğiyle okuma (`GET /pos/tickets/:id`) etkilenmez: kasa az önce kapattığı adisyonun sonucunu okuyup fişini basar. Fişi yeniden basma, iade ve yeniden açma kendi izinleriyle sınırlanır.
- Kasada saklanan geçmiş kopyası varsa kişi değişince bu iki izinle süzülmelidir.
