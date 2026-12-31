# Başabaş ciro

`GET /finance/reports/break-even?businessId=…&branchId=…` · `FINANCE_VIEW` · yalnız okur. Hep içinde bulunulan ayı anlatır; tarih alınmaz. Tutarlar kuruştur. Para birimi ve personel maliyeti yetkisi `GET /finance/reports/profit` ile aynıdır.

**Hesap:** gereken ciro = bu ayın sabit yükü ÷ (1 − ciroyla artan giderin ciroya oranı).

| Alan | Anlamı |
|---|---|
| `status` | `OK`; `NO_REVENUE`: örnek alınacak ayda ciro yok; `NO_FULL_MONTH`: satış önceki bir ayın ortasında başladı, tam ay henüz yok; `NO_EXPENSES`: ciro var, ciroyla artan gider girilmemiş; `NO_FIXED`: bu ayın sabit yükü yok; `NO_MARGIN`: o gider cirodan çok, masraf hiçbir ciroda çıkmaz. `OK` dışında `result` boştur, sayı uydurulmaz |
| `basis` | Oranın alındığı aylar: son üç tam aydan cirosu ve ciroyla artan gideri olanlar. İlk satışı ayın 5'inden sonra olan ay tam sayılmaz. Hiçbiri yoksa ve bu ay satışın başladığı günden beri 14 gün dolduysa bu ayın kendisi (`partial`); personel maliyeti o günlere bölünüp ay sonuna tamamlanır |
| `fixed.recurring` | Bu ay vadesi gelen ve gelecek sabit maliyetler; ödendiyse ödenen, bekliyorsa beklenen (`pending`) |
| `fixed.expenses` | "Her ay aynı" sayılan giderlerin aylık ortalaması; bu ay daha çoksa bu ayınki |
| `fixed.moved` | Ortalamadan (ve orandan) düşülen aylık tutar: bu ay vadesi olan sabit maliyetin ilk ayından önce aynı şube ve türe elle yazılan gider, en çok o maliyet kadar. Kirayı elle yazmaktan sabit maliyete geçen işletmede kira iki kez sayılmaz |
| `fixed.staff` | Örnek ayların sonuncusunun personel maliyeti; bu ay daha çoksa bu ayınki. Okunamıyorsa boş |
| `staffStatus` | `OK`, `INCOMPLETE` (ücreti ya da şubesi eksik), `EXCLUDED` (hiç yok), `NONE` (hiç personel maliyeti girilmemiş) |
| `result.perDay`, `daysLeft` | Bugün dahil kalan günlerde günde gereken ciro; bugünün satışı düşülmez |
| `result.pace` | Son 28 günün günlük ortalaması (bugün hariç); yeni açılmışsa ilk satıştan beri |
| `result.day`, `reached` | Masrafın çıktığı gün; `reached` değilse tahmin. Her günün beklentisi son dört haftanın aynı günüdür. Bu ay çıkmıyorsa boş |
| `result.projected` | Bu gidişle ay sonu cirosu ve kârı |
| `categories[].behavior` | `VARIABLE` ciroyla artar, `FIXED` her ay aynı, `IGNORE` hesaba girmez |

**Gider türünün davranışı:** kira, elektrik, internet, personel, bakım, reklam ve muhasebe türleri `FIXED`, ötekiler ve işletmenin kendi türleri `VARIABLE` başlar. `PATCH /finance/categories/:id { costBehavior }` ile değişir (`FINANCE_MANAGE`), işlem kaydına yazılır; işletmenin bütün şubelerinde geçerlidir ve kâr raporunu değiştirmez.

**Ekran:** Gider ve kasa raporları, Tahmini kâr sekmesi. "Nasıl hesaplandı?" dökümü ve tür seçimini açar. Ana sayfada, bugün seçiliyken, "Bu ayın masrafı" satırı aynı yanıtı gösterir (yarım saatte bir istenir, `OK` dışında görünmez) ve `?sekme=kar` ile bu sekmeyi açar.

**Sınır:** tahmindir. Bütün şubeler birlikte sorulduğunda açılış günü ilk açılan şubenindir; ay ortasında açılan ikinci şubenin yarım ayı ayrıca tamamlanmaz. Arşivdeki şubenin satışı ve gideri girmez. Girilmeyen gider hesapta yoktur; diğer ödeme ve tahsilatlar, vergi ve amortisman girmez.

**Asistan:** "Masrafı çıkarmak için ne kadar satmam lazım?", "Ne zaman kâra geçeriz?" gibi sorular (`break_even`) aynı hesapla, kredi harcamadan yanıtlanır. Yalnız bu ay sorulabilir; eski yanıt yorumlatılırsa hesap o yanıtın verildiği güne göre yeniden kurulur. Personel grubu verilmemiş dış bağlantıda personel maliyeti hiç okunmaz.

## Masrafım değişirse?

Kartın altındaki deneme alanı yalnız ekranda hesaplar (`apps/web/src/lib/breakEven.ts`), sunucuya bir şey yazmaz: `gereken = (fixed.total ± aylık tutar) / (1 - oran)`. Oran elle değiştirilmediyse `basis.variable / basis.revenue` kullanılır; böylece değişiklik yokken sonuç `result.breakEven` ile aynıdır. Günlük fark ayın gün sayısına bölünür; "son dört haftanın hızı" `pace` × ayın gün sayısıdır.
