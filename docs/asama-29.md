# 29. aşama: mola takibi

Bu aşamada personelin molaları kayda geçiyor. Personel girişini yaptıktan
sonra telefondan ya da web'den mola başlatıp bitiriyor. Ücretsiz molalar
çalışma süresinden düşülüyor; raporlar ve personel maliyeti artık bu **net
süreyle** hesaplanıyor. Yönetici günün molalarını ve sürelerini görüyor,
çok uzun molalar işaretleniyor.

## Personel

Web'de **Giriş-çıkış** (`/m/giris-cikis`) sayfasında, telefonda ise
**Giriş-çıkış** ekranında, içerideyken iki düğme görünür:

- **Mola başlat:** işletmede mola türü tanımlıysa önce tür seçilir
  (örneğin Yemek, Çay). Tür seçilmezse **genel mola** başlar.
- **Molayı bitir:** mola sürerken görünür. Ekranda molanın başladığı saat
  ve geçen süre yazar; sınır aşıldıysa uyarı rengine döner.

Kurallar:

- Mola yalnızca açık bir girişin içinde başlatılabilir. Giriş yapmadan mola
  başlatılamaz.
- Aynı anda tek bir açık mola olabilir. İkincisi reddedilir (veritabanında
  da kişi başına tek açık mola kuralı var).
- Molada iken **Çıkış yap**'a basılırsa ya da kioskun QR koduyla çıkış
  yapılırsa mola o anda biter, sonra çıkış yapılır.
- Son 14 günlük listede her kaydın mola süresi ve net süresi görünür.

## Mola türleri

Mola türleri işletme bazındadır. İşletmeyi düzenleme yetkisi olan kişi
**İşletmeler** sayfasında işletme kartındaki fincan simgesinden türleri
yönetir:

- **Ad:** en fazla 40 karakter, işletmede tekrar edemez (büyük-küçük harf
  fark etmez). Bir işletmede en fazla 20 tür olur.
- **Ücretli / ücretsiz:** ücretli mola çalışma süresinden düşülmez,
  ücretsiz mola düşülür. Genel mola ücretsizdir.
- **Uzun mola sınırı (dk):** 1–600 dk. Boş bırakılırsa 30 dk sayılır.
  Genel mola için de sınır 30 dk'dır.
- Kaldırılan tür yeni molalarda seçilemez; geçmiş molalar adını ve
  ücretli/ücretsiz bilgisini korur (bilgi mola başladığında molaya
  kopyalanır).

## Yönetici

**Giriş-çıkış** panelinde (`/panel/giris-cikis`):

- Listede **Mola** sütunu (toplam mola süresi), **Molada** ve **Uzun mola**
  etiketleri, **Net süre** sütunu var. "Şu an molada" satırı o an molada
  olanları gösterir. Kişi bazında toplam artık net çalışma süresidir.
- Alttaki **Molalar** bölümü seçili aralıkta kişi başına mola sayısını,
  toplam ve ücretsiz mola süresini gösterir; sınırı aşan molalar ayrıca
  **Uzun molalar** tablosunda, sınırla birlikte listelenir.
- Kaydı düzeltebilen yönetici satırdaki fincan simgesiyle o kaydın
  molalarını açar: mola ekler (tür seçerek), başlangıç-bitiş saatini
  düzeltir ya da siler. Kurallar giriş-çıkış düzeltmesiyle aynıdır:
  `ATTENDANCE_MANAGE` gerekir ve yönetici kendi kaydını düzeltemez (hesap
  sahibi hariç).
- Mola girişin içinde kalmalıdır ve aynı kişinin molaları çakışamaz.
  Giriş-çıkış saati düzeltilince dışarıda kalan molalar silinir, taşan
  molalar kırpılır.

## Net süre nerelerde kullanılıyor

Net çalışma = giriş-çıkış süresi − ücretsiz molalar (çakışan molalar bir
kez sayılır). Şunlar net süreyle hesaplanır:

- Mesai raporu: **Ücretsiz mola** ve **Net çalışılan** sütunları; CSV'de
  giriş-çıkış süresi, ücretsiz mola ve net çalışılan saat ayrı sütunlar.
- Personel maliyeti raporu ve günlük özet kartlarındaki personel maliyeti
  (saatlik ücretliler net saatle ödenir).
- Giriş-çıkış panelindeki toplamlar.

## API

| Yöntem | Yol | Yetki | Açıklama |
| --- | --- | --- | --- |
| POST | `/attendance/break/start` | `ATTENDANCE_SELF` | `{ breakTypeId? }` ile mola başlatır |
| POST | `/attendance/break/end` | `ATTENDANCE_SELF` | açık molayı bitirir |
| GET | `/attendance/breaks?from&to&branchId&membershipId` | `ATTENDANCE_VIEW` | molalar + kişi özeti |
| POST | `/attendance/:id/breaks` | `ATTENDANCE_MANAGE` | kayda mola ekler |
| PATCH | `/attendance/breaks/:id` | `ATTENDANCE_MANAGE` | molayı düzeltir |
| DELETE | `/attendance/breaks/:id` | `ATTENDANCE_MANAGE` | molayı siler |
| GET | `/break-types?businessId` | `ATTENDANCE_VIEW` | mola türleri |
| POST/PATCH/DELETE | `/break-types(/:id)` | `BUSINESS_UPDATE` | tür ekler, düzenler, kaldırır |

`GET /attendance/me` artık açık kayıttaki `openBreak`'i ve kişinin
şubelerindeki `breakTypes`'ı da döner. Giriş-çıkış kayıtlarında
`grossMinutes`, `breakMinutes`, `unpaidBreakMinutes`, `netMinutes`,
`breaks` ve `longBreaks` alanları var.

## Veri

- `break_types` ve `attendance_breaks` tabloları, iki tabloda da hesap
  bazlı RLS (`tenant_isolation`).
- Molalar ve türler hesabın KVKK dışa aktarımına, kişinin molaları kişisel
  dışa aktarıma eklendi. Her ekleme, düzeltme ve silme denetim kaydına
  yazılır.

## Kapsam dışı

- Uzun mola için yöneticiye anlık bildirim gönderilmiyor; uzun molalar
  listede ve raporda işaretleniyor.
- Vardiyaya planlı mola eklenmiyor; mola süresi vardiya planından
  düşülmüyor.
- Kiosk/QR ile mola başlatma yok (28. aşamanın QR girişi yalnızca giriş-çıkış
  içindir).
