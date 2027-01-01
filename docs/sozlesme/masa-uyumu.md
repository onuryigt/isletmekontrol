# Masalar misafire uyuyor mu: ekran sözleşmesi

Şubenin masaları doluyken sandalyelerin ne kadarı boş kalıyor, hangi boy masaya kaç kişi oturuyor, kaç masayı ikiye bölmek yer açar?
Yalnız okur, göç yok; masa planına dokunmaz.

`GET /pos/tables/fit?branchId=…`. Yetki `SALES_VIEW` ve açık satış ekranı modülü; şubeyi göremeyen 403, başka hesap 404. Uç yoksa bölüm
görünmez. Son 56 gün, bugün hariç.

| Alan | Anlamı |
|---|---|
| `status` | `OK`; `FEW_TABLES` beşten az masa kullanılıyor; `FEW_TICKETS` 50'den az masa adisyonu; `NO_GUESTS` adisyonların %70'inden azında kişi sayısı var; `SAME_GUESTS` kişi sayısının %90'ı aynı; `NOT_FULL` dörtten az gün doldu; `PLAN_CHANGED` masa planı son iki haftada değişti |
| `from`, `to`, `planChanged` | Okunan günler. Masa eklendi, kaldırıldı ya da kişi sayısı değiştiyse yalnız sonrası okunur |
| `sameSeats` | Bütün masalar aynı kişilikse o sayı: planın hiç düzeltilmemiş olabileceği söylenir |
| `fullDays`, `fullMinutes` | Masaların en az 30 dakika dolu kaldığı gün ve o günlerin ortalama süresi |
| `peakHour`, `weekdays` | En çok dolu kalınan saat (şube saati) ve en sık dolan en çok üç gün |
| `emptySeatPct` | Masalar doluyken, kişi sayısı bilinen masalarda boş kalan sandalye |
| `sizes[]` | Masa boyu, masa sayısı, doluyken ortalama kişi, masanın yarısına sığan grupların payı ve bölünecek masa (`split`) |

## Hesap (`apps/api/src/pos/table-fit.ts`)

1. Ödenmiş masa adisyonları açılıştan kapanışa beşer dakikalık dilimlere yazılır; aynı masadaki adisyonların kişileri toplanır. Altı
   saatten uzun açık kalan adisyon unutulmuş sayılır. İptal, gel-al ve birleştirilip kapanan adisyon girmez.
2. Son haftalarda hiç kullanılmayan masa ve sandalye sayısı 0 olan masa sayılmaz. Bölüm, masalarının en az üçte biri o gün kullanıldıysa
   açıktır: kışın kapalı bahçe boş masa değildir.
   Bir bölümde 90 dakika öncesine ve sonrasına kadar kimse oturmuyorsa o saatte kapalıdır (yalnız öğlen açılan teras); açık kalan masalar
   günün masalarının yarısından azsa o saat sayılmaz.
   Yan yana konan masalar doludur: rezervasyonla ayrılanların hepsi; kapıdan gelen grupta kişi sayısı masanın bir buçuk katıysa ve en az iki kişi taşıyorsa aynı
   bölümdeki boş masalardan gereken kadarı.
3. Açık bölümlerdeki masaların en az %90'ı doluysa şube doludur. Şube dolmuyorsa boş sandalye kayıp değildir, öneri çıkmaz.
4. Yarısına sığan iki grup, ikiye bölünen tek masaya oturur; bir masa yer açılır. Günün sayısı dolu dilimlerin ortancasıdır. O anda boş
   duran küçük masalar düşülür: grup oraya otururdu. Önerilen sayı, dolu günlerin en az dörtte üçünde tutan sayıdır.
5. Dört kişilikten küçük masa bölünmez. Kişi sayısı girilmemiş masa küçük grup sayılmaz.

**Sınır:** herkes bahçede otururken boş kalan salon ile kapalı salon ayırt edilemez: bahçe masaların en az yarısıysa salon kapalı sayılır. Yer bulamayıp dönen misafir bilinmez; ekran bunu söyler ve para yazmaz. Masası değiştirilen adisyon son masasında sayılır.
Masanın biçimi ve salonun ölçüsü hesapta yoktur.

`pos.layout_saved` işlem kaydına, kişi sayısı değişen masa adedi (`seats`) eklendi.

**Ekran:** Masa raporunda süzgeçlerin altında; raporda seçilen şube, seçilmediyse bölümün kendi şube seçimi. Yazdırılmaz.
