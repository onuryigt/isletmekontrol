# Kadro ihtiyacı önerisi

Planlama ayarları › Kadro kuralları sekmesinde "Satışa göre öner": hangi gün ve saatte en az kaç kişi gerektiği, şubenin kendi geçmişinden hesaplanır. Öneri kendiliğinden kaydedilmez; yönetici satır çıkarır, sayıyı değiştirir, seçilenleri ekler.

| Uç | Ne yapar |
|---|---|
| `GET /planning/staffing-rules/suggestions?branchId=` | `SHIFT_MANAGE`. `status`, `weeks`, `currency`, `perPersonHour` (kuruş), `items[]` |
| `POST /planning/staffing-rules/bulk` | `SHIFT_MANAGE`. `{ branchId, items: [{ weekday?, startMinute, endMinute, minPeople }] }`, en çok 100. Hepsi birlikte yazılır; biri geçersizse hiçbiri yazılmaz. Aynı gün, saat ve sayıda yürürlükte kural varsa atlanır. Yanıt `{ created, skipped }` |

`items[]`: `weekdays` (1 Pazartesi … 7 Pazar), `startMinute`, `endMinute`, `minPeople`, `hourlyNet` (o saatlerde saat başına ortalama net ciro), `plannedPeople` (o saatlerde planda ortalama kişi).

**Hesap** (`apps/api/src/workforce/staffing-suggest.ts`)
1. Son 8 haftanın biten ve satışı olan günleri alınır; bugün girmez. Ciro işletmenin ana birimindedir, iade düşülür.
2. Satış olan ve planda kişi bulunan saatlerin cirosu, aynı saatlerin kişi saatine bölünür: `perPersonHour`.
3. Haftanın günündeki her saatin ortalama cirosu bu ölçüye bölünüp en yakın tam sayıya yuvarlanır.
4. En az iki kişi isteyen ve en az iki saat süren aralık önerilir. İhtiyaç arttıkça iç içe aralıklar çıkar (11:00–20:00 en az 2, içinde 12:00–15:00 en az 4).
5. Aynı sayıyı isteyen ve saatleri en çok bir saat kayan günler tek satırda toplanır, ortak saatler önerilir; yedi günün hepsiyse "Her gün" kuralı olur.
6. Yürürlükteki bir kuralın karşıladığı aralık önerilmez. Kural ortak saatlerle yazıldığı için iki uçta en çok bir saat eksik kalan kural da karşılamış sayılır.
7. `plannedPeople` yalnız planı yazılmış günlerin ortalamasıdır.

`status`: `OK`, `NO_SALES_ACCESS` (kişi şubenin cirosunu göremez; sayı dönmez), `NO_SALES`, `FEW_DAYS` (haftanın hiçbir gününden üç satışlı gün yok), `NO_SHIFTS` (satış olan saatte plan yok). Haftanın gününden üçten az satışlı gün varsa o gün için öneri çıkmaz.

**Sınır:** ölçü görecelidir; şube hep az ya da hep çok kişiyle çalıştıysa öneri de öyle çıkar. Görev ayrımı, hazırlık ve kapanış işi hesapta yoktur; ekranda yazar. Eklenen kurallar "uyar" kipindedir.
