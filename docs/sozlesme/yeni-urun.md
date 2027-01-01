# Yeni ürün tuttu mu: ekran sözleşmesi

Menüye son aylarda eklenen ürünün sonucu: günde kaç satıyor, kategorisinde nerede, ilk ilgi söndü mü, satışı aynı kategorideki
ürünlerden mi geldi. Yalnız okur, göç yok.

`GET /pos/menu/new-items?businessId=…`. Yetki `SALES_VIEW`; kişi yalnız satışını gördüğü şubelerden hesap alır, hiç şubesi yoksa
403. Uç yoksa bölüm görünmez. Yanıt `{ currency, items }`, en çok 50 satır; önce ilgisi azalan, sonra az satan, sonra tutan.

| Alan | Anlamı |
|---|---|
| `start` | İlk satış günü; birden çok şubede en eskisi |
| `verdict` | `FADING` ilk iki haftaya göre belirgin düştü (en az %30), `SLOW` kategorisindeki ortancanın yarısına ulaşamıyor, `GOOD` ortancada ya da üstünde, `OK` arada ya da kıyaslanamıyor |
| `perDay` | Son iki haftada günde satılan, şubelerin toplamı |
| `firstPerDay`, `sameShopsPerDay` | İlk ve son iki haftada günde satılan; ikisi de ürünün en az dört haftadır satıldığı aynı şubelerden. Böyle şube yoksa `change` ile birlikte `null` |
| `change` | Adisyon başına satışın değişimi, yüzde |
| `tickets` | Aynı şubelerde günlük adisyon sayısının değişimi, yüzde; `FADING` iken artmışsa ekran söyler |
| `monthly` | Son iki haftanın cirosu, 30 güne çevrilmiş, kuruş |
| `rank`, `of` | Kategorisinde son iki haftanın adedine göre sıra; kategoride üçten az öteki ürün satılıyorsa `rank` `null` |
| `taken` | Kategorideki öteki ürünler, çıkıştan sonraki ilk dört haftada önceki dört haftaya göre en az %10 düşmüş ve düşüş yeni ürünün satışının en az yarısı. Mevsimden ayrılamaz: ekran "bir bölümü onlardan gelmiş olabilir" der |

## Kural

- Ürün: kartı yeni (ilk satıştan en çok 30 gün önce açılmış) ve ilk satışı son 90 günde. En az iki haftadır satılıyor olmalı.
- Şube: üründen önce en az dört hafta satış yapmış olmalı; yeni açılan şubede her ürün yenidir.
- Düşüşler adisyon başınadır (şubenin genel işi ayrılır) ve satılan satır sayısına göre rastlantı payını aşmalıdır.
- İlk ve son iki hafta arasında kategorideki öteki ürünler de düştüyse (Ramazan) `FADING` o kadarını saymaz; ötekiler ilk iki haftada
  birlikte günde en az 8 satır satmış olmalı. Her hafta günü iki yanda aynı oranda sayılır.
- Satış olmayan gün ve ürünün bir süre bile satışa kapalı kaldığı gün sayılmaz; öteki ürünlerin kapalı günleri de onlardan alınmış satış sayılmaz.
- Kategori kıyası aynı satış birimindeki (adet ya da kilogram) ürünlerledir. İkram ve menü (set) içindeki kalem sayılmaz.

Bilinen sınırlar: mevsim ve kampanya ayrılamaz. Aynı dönemde çıkan iki yeni ürün birbirinin kıyasına girer.

Ekran: satış kataloğunda Ürünler sekmesinde, listenin üstünde; ilk bakışta bir ürün, istenince hepsi.
