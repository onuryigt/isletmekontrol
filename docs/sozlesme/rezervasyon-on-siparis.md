# Rezervasyonda önceden yemek seçme

Misafir kendi rezervasyon sayfasında QR menüden yemeğini seçer; masaya oturtulunca seçtikleri adisyona **gönderilmemiş** satır olarak eklenir, mutfağa garson gönderir. Ödeme alınmaz.

- Açma: rezervasyon sayfası ayarında `preorder` (kapalı gelir). `preorderReady: false`: şubenin QR menüsü yayında değil ya da siparişe kapalı; misafire sorulmaz.
- Misafir (rezervasyon bağlantısıyla, giriş yok): görünümde `preorder: []` yalnız seçim açıkken gelir.
  - `GET /public/rezervasyon/istek/:ref/menu` → `{ menu, lines }`. Menü rezervasyon gününe ve saatine göredir; başka günün rezervasyonunda bugünün tükendi işareti sayılmaz.
  - `POST …/on-siparis/hesap { lines }` → hesap, kayıt yok.
  - `POST …/on-siparis { lines }` → misafirin görünümü. Boş liste seçimi siler.
  - 403 `RESERVATION_PREORDER_CLOSED`: kapalı; 409 `RESERVATION_STATE`: rezervasyon artık değiştirilemez.
- Personel görünümü ve kasadaki `seat` yanıtı: `preorder: { items: [{ name, quantity, kg?, detail?, note? }], missing? } | null`. Oturduğu anda satılamayan ürün oturtmayı durdurmaz, adı `missing` içinde döner; kasa adisyona geçmeden söyler. Erken oturanda rezervasyon saati de geçerli sayılır; günlük sınırı dolan ürün yalnız kendisi düşer.
- Fiyat oturulduğu andaki fiyattır. Misafir kartı silinince seçim de silinir.
- Panelde rezervasyonun altında seçilenler, günün başında onaylı rezervasyonların ürün toplamı yazar.
- Misafirin sayfası internetten alınan rezervasyonda ve kapı sırasında vardır. Telefonla alınan rezervasyonun bağlantısı yoktur, bu yüzden ön seçim de sunulmaz.
