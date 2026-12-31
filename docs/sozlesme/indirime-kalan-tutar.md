# Sepette indirime kalan tutar

Sepet otomatik bir kampanyanın alt sınırına yakınsa misafire "₺50,00 daha ekleyin, en az ₺10,00 indirim kazanın" yazılır. QR menü, kiosk ve üye uygulaması (gel-al ve eve servis).

- Sepet hesabı (`POST /pos/qr/quote`, `/pos/qr/kiosk/quote`, `/mobile-app/pickup/:branchId/quote`) `nextOffer: { missing, gain? }` döner. Yoksa alan hiç gelmez; eski ekran alanı bilmeden çalışır.
- `missing`: sepete eklenmesi gereken tutar (indirimsiz fiyatla). En yakın sınır söylenir; sepetin iki katını isteyen sınır söylenmez.
- `gain`: şimdiki indirimin üstüne en az bu kadar. Kampanyalardan biri ücretsiz ürün, X al Y öde ya da koşullu ise ucuz bir ürün eklemek indirimi düşürebilir; o zaman `gain` yazılmaz. Daha yüksek sınırdaki ya da yeni bir ürünle devreye girecek başka bir kampanya onun yerine geçip daha az verebiliyorsa da yazılmaz; hiç indirim bırakmıyorsa teklif edilmez.
- Kampanyanın öteki koşulları (şube, sipariş türü, gün ve saat, müşteri, kullanım hakkı) satıştaki motorla sınanır; tutmayan söylenmez. Elle ve kuponla uygulanan kampanya söylenmez.
- Müşteriye gizlenen kampanyanın sınırı ve kampanyanın adı yazılmaz.
- Masanın adisyonunda başka kalem varken yazılmaz: eksik tutar öteki kişilerin hesabını ele verirdi. İndirimin kendisi yine uygulanır.
- "Ürün önerilerini göster" kapalıysa ya da fiyat gösterilmiyorsa yazılmaz.
