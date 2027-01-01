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
| `category` | Aynı kategoride fiyatı değişmeyen ürünlerin adisyon başına değişimi, yüzde. Kıyaslanacak satış yoksa `null`: düşüş mevsimden de olabilir, ekran "fiyatı yeniden düşünün" demez |
| `excused` | Ürünün kendi düşüşünün bir bölümü kategoriye sayıldı; ekran "o kadarı zamdan sayılmadı" cümlesini yalnız o zaman yazar |
| `tickets` | Günlük adisyon sayısının değişimi, yüzde; hesaptan ayrılmıştır, ekran ayrıca söyler |
| `monthly`, `basis` | 30 günlük fark, kuruş. `PROFIT`: KDV hariç kâr. `REVENUE`: ciro; stok kapalı, kişi maliyeti göremiyor ya da reçete eksik |

## Kural

- Zamdan önceki ve sonraki en çok dört tam hafta. Zam günü sayılmaz; öncesi bir önceki fiyat değişikliğinde durur. İki yanda da en
  az 14 sayılan gün, öncesinde en az 20 satır satış gerekir. 120 günden eski zam yazılmaz.
- Yalnız şubedeki son değişiklik zamsa yazılır. Zam geri alındıysa ya da üstüne yenisi geldiyse eskisi söylenmez.
- Beklenen satış: adisyon başına eski adet × sonraki adisyon sayısı. Böylece bütün şubenin işi azaldıysa ya da arttıysa bu zamma
  yazılmaz.
- Aynı kategorideki, karşılaştırılan haftalarda fiyatı değişmeyen ürünler de düştüyse beklenen satış o oranda indirilir (Ramazan,
  mevsim). Yükseldiyse beklenti artırılmaz. Yalnız yaşanmış düşüş açıklanır: satışı düşmeyen
  üründe beklenti inmez, kâr farkı şişmez. Kıyas için ötekiler öncesinde birlikte günde en az 8 satır satmış olmalı.
- Şubede satış olmayan gün ve ürünün bir süre bile tükendi işaretli, şubede "Satışta" kapalı, pasif ya da arşivde kaldığı gün sayılmaz.
- Her hafta günü iki yanda aynı oranda sayılır: zamdan sonra her hafta sonu tükenen ürünün önceki hafta sonları da sayılmaz.
- Düşüş, en az %10 ise ve satılan satır sayısına göre rastlantı payını aşıyorsa söylenir.
- Para gerçekten alınan tutardan hesaplanır. İndirimle eski fiyattan satılmaya devam eden ürün yazılmaz. İkram ve menü (set) içindeki
  kalem sayılmaz. Maliyet, iki yan için de bugünkü reçete maliyetidir.

Bilinen sınırlar: yalnız bu ürünü etkileyen mevsim, kampanya ve yeni rakip ürün ayrılamaz. Müşteri başka ürününüze geçtiyse gerçek kayıp daha
azdır. Seçenekli üründe varsayılan seçeneğin maliyeti alınır.

Ekran: satış kataloğunda Toplu fiyat sekmesinin üstünde.
