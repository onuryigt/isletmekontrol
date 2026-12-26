# Stok biriminin değişmesi

Ekran değişikliği gerekmez: istek ve yanıt alanları aynıdır, yalnız iki yeni ret cümlesi vardır.

`PATCH /stock/products/:id` `{ "unitId": "…" }` ve `POST /stock/products/import` (birim sütunu).

Hareketi ve fiyatı olmayan kartın birimi değişince sunucu aynı işlemde:

- kartın geçtiği bütün reçete satırlarının (seçenekler dahil) stoktan düşülen miktarını yeni birime çevirir; girilen miktar, birim ve fire değişmez,
- kart yarı mamulse reçetesinin verimini yeni birime çevirir (5.000 g → 5 kg),
- onay bekleyen reçete sürümlerinin miktar ve verimini çevirir.

Yeni birim başka ailedense (lt → kg) çevrim bilinemez: değişiklik kabul edilir, satır olduğu gibi kalır ve ana sayfada `RECIPE_UNIT` / `FAMILY` uyarısı çıkar.

| Durum | Yanıt | Cümle |
|---|---|---|
| Hareketi ya da fiyatı var | 409 | (bugünkü cümleler) |
| Açık üretim emrinde | 409 | "Un açık bir üretim emrinde (No: 12). Stok birimini değiştirmeden önce emri tamamlayın ya da iptal edin." |
| Bir reçetede miktar 0 kalıyor | 409 | "Safran bu birime geçirilemez: Pilav reçetesindeki miktar 0 kalır. Daha küçük bir birim seçin." |
| Birim bu sırada değişti | 409 | "Ürünün stok birimi bu sırada değişti. Sayfayı yenileyip yeniden deneyin." |

Dosyadan aktarmada aynı cümleler satırın `messages` alanında gelir (`action: "ERROR"`); diğer satırlar yazılır.

## Seviye, koli ve liste fiyatı

- İstekte (dosyada: satırda) **gelmeyen** kritik seviye, azami seviye, talep kolisi ve liste fiyatı yeni birime çevrilir (5.000 g → 5 kg; ₺0,30/g → ₺300/kg). Şubelerin kendi kritik ve azami seviyeleri her zaman çevrilir.
- **Gelen** değer yeni birimle yazılmış sayılır, çevrilmez. Bugünkü kart formu kritik seviyeyi, azami seviyeyi ve liste fiyatını hep gönderir; bu yüzden formda ne görünüyorsa o yazılır.
- Kuruşa yuvarlanınca yüzde birden çok sapan liste fiyatı boşalır (₺2,50/kg → g). Yeni birim başka ailedense seviye ve fiyat olduğu gibi kalır.

Ekranda yapılacak: birim seçilince, aynı ailedeki eski birimden yeni birime formdaki kritik seviye, azami seviye ve liste fiyatını çevirip alanlara yazın ya da kullanıcı dokunmadıysa bu üç alanı gönderimden çıkarın. Bugünkü formda "5.000" kritik seviyesi olan karta kg seçilince alan "5.000 kg" okur.
