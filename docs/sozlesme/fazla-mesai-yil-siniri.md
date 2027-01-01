# Yıllık fazla mesai sınırı (270 saat)

`GET /overtime/year?year=&branchId=&membershipId=` (hepsi isteğe bağlı). Hiçbir şey değiştirmez. `ATTENDANCE_VIEW` ister; kişi, çalıştığı şubelerden biri kapsamdaysa gelir. Yalnız bu yıl ve geçen yıl sorulabilir. Adres yoksa sunucu eskidir: ekran bölümü hiç çizmez.

Sınır kişiye aittir, işyerine değil (İş Kanunu 41 ve fazla çalışma yönetmeliği). Bu yüzden kişinin bütün şubelerdeki süresi toplanır; bakan kişinin görmediği bir şube varsa `otherPlaces` bunu söyler, şubeyi ve payını söylemez.

## Ne sayılır

Haftada 45 saati ya da günde 11 saati aşan net süre. Puantaj ayarındaki sınırlar kullanılmaz: 40 saat seçen işletmede 40 ile 45 arası bu sınıra girmez. Ücretsiz mola düşülür. Hafta tatili ve resmi tatil çalışması girmez. Hafta tatili günü (planda işaretliyse o gün) çalışıp aynı hafta başka gün dinlenen kişinin tatili dinlendiği gün sayılır (izinli, resmi tatil olan ya da çıkışı eksik gün dinlenme değildir). Süre, aşmanın olduğu günün yılına yazılır.

- Açık kayıt beklenir; çıkışı unutulan kayıt sıfırdır ve `missingClockOuts` içinde sayılır.
- Giriş çıkışta görünmeyen onaylı fazla mesai (elle eklenen ya da çıkışı eksik kayda bağlı) aynı haftanın giriş çıkışıyla toplanmaz, **büyük olanı** sayılır. Aynı süre iki kez yazılmış olabilir.
- Onay bekleyen ve reddedilen bildirim sayılmaz.
- Yönetmelikteki yarım saate yuvarlama uygulanmaz; toplam dakikayla tutulur.

## Kim listelenir

| `level` | Koşul |
|---|---|
| `OVER` | 270 saat aşılmış. `crossedWeek` dolduğu haftanın pazartesisi |
| `NEAR` | En az 216 saat (yüzde 80) |
| `PACE` | En az 90 saat ve son haftaların hızıyla yıl içinde doluyor |

Hız son **8** tam haftanın ortalamasıdır, en az 4 hafta ister; yılın başında geçen yılın son haftaları da okunur. `reachesOn` bu hızla dolacağı gün, `weeklyAllowance` yıl sonuna kadar sınırı aşmadan yapılabilecek haftalık süredir. Geçen yıl için yalnız `OVER` döner.

## Nerede görünür

Fazla mesai sayfasında liste; onaylama, toplu onay ve elle ekleme pencerelerinde `OVER` ve `NEAR` için uyarı; onay kutusunda aynı uyarı `warning` alanıyla. Uyarı kararı engellemez. Onay sayacı bu hesabı yapmaz.
