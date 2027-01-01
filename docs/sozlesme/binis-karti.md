# Biniş kartı

Havalimanındaki satışta adisyona uçuş yazılır. Kasa ayarı `boardingPass`: `OFF` (hazır), `OPTIONAL`, `REQUIRED`. Öteki kasa ayarları gibi işletme, profil ve cihaz düzeyinde verilir; kapıdaki kasada açık, şehirdekinde kapalı olabilir.

- Kart satış ekranında ya da pencerede okutulur (IATA 792, "M1…"), ya da uçuş numarası yazılır. Aktarmalı kartta uçuşu kasiyer seçer.
- Kart cihazda okunur. Sunucuya yalnız uçuş, kalkış, varış, gün ve koltuk gider: `SET_INFO { boardingPass: { flight, from?, to?, date?, seat? } | null }`. Yolcunun adı ve rezervasyon kodu gönderilmez; bilinmeyen alan 400.
- `REQUIRED` iken kasadan ödeme uçuş yazılmadan alınmaz: 400 `POS_BOARDING_PASS_REQUIRED`. Kesintide alınan ödeme ve paket, QR menü, kiosk adisyonu muaftır.
- Uçuş adisyonun yanıtında `boardingPass`, fişte "Uçuş:" satırı olarak çıkar; işlem kaydına da yazılır.

Yapılmayan: uçuşa göre rapor, gümrüksüz satışın vergi muafiyeti, kesintide uçuş yazma.
