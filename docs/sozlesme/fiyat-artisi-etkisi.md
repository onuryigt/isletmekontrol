# Fiyatı artan ürünün satışı: ekran sözleşmesi

Zamdan sonra ürün daha az mı satıyor, öyleyse bu kazancı azalttı mı? Yalnız okur, göç yok. Fiyatı kendisi değiştirmez.

`GET /pos/menu/price-effects?businessId=…`. Yetki `SALES_VIEW`; kişi yalnız satışını gördüğü şubelerden hesap alır, hiç şubesi
yoksa 403. Uç yoksa bölüm görünmez. Yanıt `{ currency, costKnown, items }`, en çok 50 satır; kazancı azalan önce.

| Alan | Anlamı |
|---|---|
| `day`, `oldPrice`, `newPrice` | Zammın günü (şube saatiyle) ve fiyatlar, kuruş. Aynı günün değişiklikleri tek sayılır |
| `branchNames` | Aynı zammı gören şubeler; kişinin gördüğü bütün şubelerse boş |
| `verdict` | `WORSE` satış ve kazanç düştü, `SAME` satış düştü kazanç aynı (%3'ten az fark), `BETTER` satış düştü kazanç arttı, `HELD` belirgin düşüş yok |
| `change` | Beklenene göre adet değişimi, yüzde |
| `expectedPerDay`, `perDay` | Günde beklenen ve satılan adet (`saleUnit` `KG` ise kilogram) |
| `monthly`, `basis` | 30 günlük fark, kuruş. `PROFIT`: KDV hariç kâr. `REVENUE`: ciro; stok kapalı, kişi maliyeti göremiyor ya da reçete eksik |

## Kural

- Zamdan önceki ve sonraki en çok 28 gün. Zam günü sayılmaz; araya başka fiyat değişikliği girerse orada durulur. İki yanda da en
  az 14 sayılan gün, öncesinde en az 20 satır satış gerekir. Yeni zammın sonucu henüz okunamıyorsa bir önceki zam söylenir. 120
  günden eski zam yazılmaz.
- Beklenen satış: adisyon başına eski adet × sonraki adisyon sayısı. Böylece bütün şubenin işi azaldıysa ya da arttıysa bu zamma
  yazılmaz.
- Şubede satış olmayan gün ve ürünün bir süre bile tükendi işaretli kaldığı gün sayılmaz.
- Düşüş, en az %10 ise ve satılan satır sayısına göre rastlantı payını aşıyorsa söylenir.
- Para gerçekten alınan tutardan hesaplanır. İndirimle eski fiyattan satılmaya devam eden ürün yazılmaz. İkram ve menü (set) içindeki
  kalem sayılmaz. Maliyet, iki yan için de bugünkü reçete maliyetidir.

Bilinen sınırlar: mevsimin, kampanyanın ve yeni rakip ürünün etkisi ayrılamaz. Müşteri başka ürününüze geçtiyse gerçek kayıp daha
azdır. Seçenekli üründe varsayılan seçeneğin maliyeti alınır.

Ekran: satış kataloğunda Toplu fiyat sekmesinin üstünde.
