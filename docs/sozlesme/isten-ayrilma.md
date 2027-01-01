# İşten ayrılma oranı ve nedenleri

`GET /personnel/turnover?branchId=` Kişiler sayfasının Ayrılanlar sekmesinde gösterilir. `PERSONNEL_VIEW` ister ve yalnız
yetkilinin özlük dosyasını gördüğü kişileri sayar. Kişi adı dönmez, puan üretmez, hiçbir şey yazmaz. Uç yoksa bölüm görünmez.

| Alan | Anlamı |
|---|---|
| `from`, `to`, `months` | Dönem: bugün dahil son 365 gün. Kayıt daha yeniyse hesap sahibi dışındaki ilk kişinin eklendiği günden başlar |
| `left`, `hired` | Dönemde ayrılan ve işe giren kişi |
| `average` | Döneme eşit aralıkla yayılmış 13 günde çalışan kişi sayısının ortalaması |
| `rate` | `left` / `average`, yüzde. Ortalama 5 kişiden ya da dönem 180 günden azsa null: bir kişi bile oranı çok oynatır |
| `reasons` | Ayrılış nedeni başına kişi, çoktan aza |
| `stay` | `early`: 90 günden az çalışıp ayrılan; `firstYear`: bir yıldan az; `longer`; `unknown`: işe giriş tarihi boş. "En az yarısı ilk üç ayında" cümlesi bütün ayrılanlara göredir |
| `previous` | Ondan önceki 365 gün: `left`, `rate`. Hesap sahibi dışındaki ilk kişi o yıl başlamadan eklenmemişse null |
| `branches` | Yetkilinin gördüğü şubeler: `left`, `average`, `rate`, `early` |

Kim sayılır:

- Hesap sahibi ve ayrılışı kaydedilmeden pasife alınan kişi sayılmaz.
- İşe giriş tarihi boşsa kişi sisteme eklendiği günden beri çalışıyor sayılır.
- İki şubede çalışan her iki şubenin satırında da sayılır; toplamda bir kez. Bütün hesapta çalışan şube satırına yazılmaz.
- Kişinin şubesi bugünkü şubesidir; ayrıldıktan ya da taşındıktan önceki şubesi tutulmaz.

Bilinen sınır: ayrılıp yeniden işe alınan kişinin eski ayrılışı sayılmaz (kaydı yeniden çalışan kişiye döner). Silinen kişi de
sayılmaz; bu yüzden ayrılan kişiyi silmek yerine ayrılışını kaydetmek gerekir.
