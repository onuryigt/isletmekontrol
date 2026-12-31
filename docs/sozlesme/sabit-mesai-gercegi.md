# Sabit program gerçekle uyuşuyor mu

`GET /fixed-shifts/drift?branchId=&membershipId=` (ikisi de isteğe bağlı). Son 8 haftaya bakar, hiçbir şey değiştirmez. `SHIFT_MANAGE` ister; satır yalnız o şubede `ATTENDANCE_VIEW` de olan kişiye gelir, çünkü giriş çıkış saatini söyler. Adres yoksa sunucu eskidir: ekran bölümü hiç çizmez.

Karşılaştırılan, programın **yazdığı** geçmiş vardiyalardır. O günün gerçeği sırayla:

1. `WORKED`: kişinin giriş çıkışı. Kayıt, kişinin en çok düştüğü vardiyasına sayılır; parçalı kayıtta ilk giriş ve son çıkış alınır. Unutulan çıkış yalnız başlangıcı kanıtlar.
2. `ABSENT`: giriş çıkış yapan kişinin o gün kaydı yok ya da vardiya silinmiş.
3. `MOVED`: kişi giriş çıkış yapmıyor ama yönetici vardiyanın saatini değiştirmiş.

Sayılmayan haftalar: onaylı izin, haftalık izin günü, yazılmamış vardiya, programın şimdiki saatinden farklı saatle yazılmış hafta (program sonradan düzeltilmiş demektir), giriş çıkış yapmayan kişinin değişmemiş vardiyası.

## Ne zaman söylenir

En az **3** hafta ve haftaların en az **dörtte üçü** aynı yönde; son hafta da aynı olmalı.

| `kind` | Koşul | `suggest` |
|---|---|---|
| `HOURS` | Başlangıç ya da bitiş en az 15 dakika kaymış, ortanca kayma en az 20 dakika | Çeyrek saate yuvarlanmış `start`, `end` ve sürenin farkı `minutesDelta` |
| `ABSENT` | Gelinmemiş ya da vardiya silinmiş | `null` |

`weeks` karşılaştırılan, `offWeeks` uymayan haftadır. `facts` haftaları yeniden eskiye verir; saatler şubenin yerel saatiyledir.

Öneri bir karar değildir: kişi geç kalıyorsa program doğrudur. Süreyi kısaltan öneride ekran bunu yazar.

## Düzeltme

`PATCH /fixed-shifts/:id`: `HOURS` için `{ start, end, applyToUpcoming: true }`, `ABSENT` için `{ paused: true, applyToUpcoming: true }`. Görev açan satırda `TASK_MANAGE` de gerekir; `canManage` bunu söyler.

`expectedStart` ve `expectedEnd` (isteğe bağlı) kişinin gördüğü saatlerdir. Satır bu arada değiştiyse `409 FIXED_SHIFT_CHANGED` döner, bir şey yazılmaz.
