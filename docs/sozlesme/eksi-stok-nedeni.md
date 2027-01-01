# Stok neden eksiye düştü

Kayıtta sıfırın altında görünen malzemelerin olası nedeni ve düzeltilecek yeri. Yalnız okur, stoğa dokunmaz.

`GET /stock/levels/negative?businessId=&branchId=&warehouseId=` · `STOCK_VIEW` ister. İşletme verilmezse stok durumundaki gibi ilk işletme.

| Alan | Anlamı |
|---|---|
| `count` | Eksi görünen depo ve malzeme çifti sayısı. `items` en çok 30 satırdır; son alış fiyatıyla tutarı büyük olan önce gelir. |
| `items[].quantity`, `value` | Eksi miktar (stok biriminde) ve son alış fiyatıyla tutarı (kuruş, artı sayı). Fiyatı yoksa `value: null`. |
| `since` | Eksiye düşüren hareketin iş günü. |
| `lastIn`, `lastCount` | Depoya son giren (alış, transfer, üretim, açılış) ve son onaylı sayım. Elle düzeltme ve iptal edilmiş giriş sayılmaz. |
| `countId` | Malzemeyi içeren süren sayım. |
| `reasons[]` | Olası nedenler, en olası olanı başta. Boşsa kayıtlarda neden bulunamamıştır. |

**`reasons[].kind`**

- `recipe`: bir menü reçetesinin tek porsiyonu, malzemenin son 180 gündeki ortanca alış miktarının en az yarısı kadar. Birim yanlış yazılmış olabilir (200 g yerine 200 kg). Tane ile sayılan malda bakılmaz. Her zaman başta gelir: reçete düzelmeden yazılan giriş yine erir.
- `production`: kendi reçetesi olan, satın alınmayan ürünün eksiye düştüğünden beri bu depoya üretimi yazılmamış. Yalnız bu depoya son giriş üretimse ya da ürünün hiçbir yerde üretimi yoksa; merkezde yapılıp gönderilen üründe söylenmez.
- `order`: bu depoya verilmiş, beklenen günü gelmiş (gün yazılmadıysa sipariş günü geçmiş), teslim alınmamış sipariş. Stok eksiye düştükten sonra verilen sipariş sayılmaz. Aynı tedarikçiden siparişten sonra faturayla giren miktar düşülür; kalanı yoksa sipariş söylenmez. Her girişin kalanı ayrı izlenir; iki siparişin malı da geldiyse ikisi de söylenmez, iade gelen malı geri almaz. Düşülen yalnız faturadan oluşan giriştir: elle giriş, tedarikçinin adı serbest yazılsa da siparişe bağlanamaz. Faturası siparişe bağlı mal teslim alınınca o giriş kullanılmış sayılır, siparişin kalanından bir daha düşülmez; teslim yalnız kendinden önceki girişi, faturası bağlıysa yalnız o faturayı kullanmış sayılır. Bilinen sınır: malı önce siparişe bağlanmamış faturayla girip sonra siparişten de teslim alan işletmede o miktar iki kez düşülür.
- `transfer`: bu depoya yola çıkmış, teslim alınmamış sevkiyat.
- `warehouse`: aynı şubenin malı duran öteki deposu.
- `neverIn`: depoya hiç giriş yazılmamış. Yalnız başka neden yoksa.

`order`, `transfer` ve `warehouse` içinde `covers`: eksiği kapatmaya yeter mi; yetenler öne alınır, yetmeyende ekran bunu söyler. `more`: aynı türden kaç kayıt daha var.

**Panel:** Stok durumu sayfasında, eksi malzeme varsa kutucukların altında "Eksiye düşen {n} malzeme" bölümü. Kategori, arama ya da kritik süzgeci açıkken gizlenir. Her satırda düzeltilecek yere giden düğme ve yalnız o malzemeyle sayım açan "Bunu say" vardır; düğmeler kişinin iznine göre çıkar.

Göç yok.
