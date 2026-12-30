# Fişteki karekodla dijital fiş: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Varsayılan kapalıdır. Seçenek şablon düzenleyicide kendiliğinden görünür; müşteri sayfası yapılmadan yayına çıkarsa karekod yalnız sipariş takibini açar. Bu yüzden müşteri sayfasıyla aynı yayında çıkmalıdır.

- Ayar: fiş şablonunda QR Kod bölümünün `digitalReceipt` seçeneği. Açıkken basılan hesap ve kapanış fişindeki karekod 30 gün geçerlidir ve `/siparis-takip#<kod>` adresini açar. Karekodun üstünde "Fişinizi telefonunuzda açın" yazar. `url` ve `caption` bu seçenekte kullanılmaz; düzenleyicide gizlenir (`orderTracking` gibi).
- Fişi okuma: `POST /pos/qr/receipt`, gövde `{ "token": "<# sonrası>" }`. Oturum gerekmez.
  - `status`: `OPEN` (hesap daha ödenmedi) ya da `PAID`.
  - `business`, `branchName`, `ticketNumber`, `tableName`, `openedAt`, `closedAt`, `timezone`, `currency`
  - `lines[]`: `name`, `quantity`, `unit` (boşsa adet; tartılanda `kg`), `unitPrice`, `total`, `discount`, `treat`, `detail[]`
  - `subtotal`, `discountTotal`, `treatTotal`, `serviceCharge`, `total`, `taxes[]` (`rateBp`, `base`, `tax`), `payments[]` (`name`, `amount`, `tip`: ödemeye eklenen bahşiş, `amount` ve `paidTotal` içinde değil), `paidTotal`, `refundedTotal`, `footer`
  - Tutarlar kuruştur ve adisyonun güncel hâlidir: iade ya da düzeltme sonradan görünür.
  - `fiscal: false`: sayfada "Mali değeri yoktur" yazılmalıdır.
- Müşteri ve personel adı, notlar ve kablosuz ağ şifresi yanıtta yoktur.
- 404: kod bozuk, süresi dolmuş, adisyon iptal edilmiş ya da birleştirilmiş. Yalnız sipariş takibi için basılmış (6 saatlik) kod da 404 alır; ekran önce bu ucu dener, 404 gelirse bugünkü takip görünümünü (`/pos/qr/receipt-status`) gösterir. Dijital fiş kodu takip ucunda da geçerlidir.
- İndirme: sayfa tarayıcının yazdır ya da PDF kaydet seçeneğiyle iner; ayrı uç yoktur.
