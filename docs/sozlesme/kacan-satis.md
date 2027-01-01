# Tükendiği için kaçan satış: ekran sözleşmesi

`GET /pos/stock-outs/lost-sales?branchId=…`: ürün satışa kapalıyken, aynı saatlerdeki olağan satışına göre yaklaşık ne kadar
satılamadı. Yetki şubeyi kapsayan `SALES_VIEW`; yalnız okur, yeni tablo yoktur. Uç yoksa bölüm görünmez.

Yanıt `{ from, to, currency, amount, count, items }`: bugün dahil son 28 gün; `items` tutarı çok olandan en çok 30 ürün.

| Alan | Anlamı |
|---|---|
| `days` | Satış kaçan gün sayısı |
| `quantity`, `amount` | Satılamayan adet (ya da kg) ve ortalama satış fiyatıyla tutarı (kuruş; seçenek farkları hariç) |
| `perDay` | Tükendiği gün başına kaçan: o kadar daha hazırlansa yeterdi. Cihaz arızası ya da gelmeyen mal da varsa 0, cümle yazılmaz |
| `usualStart` | Genelde bittiği saat ("15:30", yarım saate yuvarlı). En az üç kapanış ve çoğu bir saat içinde değilse null |

## Kural

- Kapalı saatler tükendi işaretinin işlem kaydından okunur. Kalan adet sayacıyla işaretlenen ürün, o kadar satıldığı anda
  kapanmış sayılır.
- Gün sonunda "tükendi işaretlerini kaldır" ayarı açıksa gün sonu, biten ürünün açıldığı andır. İşaretleri topluca kaldıran bütün
  işlemler artık işlem kaydına `pos.stock_back` yazar; daha eski kayıtlar için gün sonunun saati okunur.
- Gün, şubenin iş günüdür (kesim saati ya da gece yarısını geçen kapanış): gece ikiye dek açık şubede bir gece tek gün sayılır.
- Olağan satış: haftanın aynı gününde, aynı saatlerde, son sekiz haftada ürün açıkken satılan ortalama; en yüksek gün ikinciye
  indirilir, tek büyük sipariş ortalamayı şişirmez. Üç örnek gün yoksa (ürün
  o gün hep tükeniyorsa) hafta içi hafta içiyle, hafta sonu hafta sonuyla kıyaslanır. Yine yoksa o gün sayılmaz.
- Şubenin satış yapmadığı gün sayılmaz; gece gibi zaten satılmayan saatler kayıp değildir. Kapalıyken satılan düşülür.
- "Menü birleştirildi" ve "kalıcı kapatıldı" sebepleri sayılmaz. Yedi günden uzun kapalı kalan ürünün yalnız ilk yedi günü sayılır.
- Bir adetten (kg ile satılanda yarım kilodan) az kaçan ürün yazılmaz.

## Bilinen sınırlar

- Müşteri yerine başka ürün almış olabilir; ekran gerçek kaybın daha az olabileceğini yazar.
- Her gün aynı saatte tükenen ürünün o saatlerdeki olağan satışı bilinmez, yazılmaz.
- Seçenekler, menü (set) içindeki ürünler ve günlük satış sınırıyla kapananlar sayılmaz.

Ekran: Tükenen ürünler sayfasında, şube görünümünün başında.
