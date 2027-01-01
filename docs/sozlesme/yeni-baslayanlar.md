# Yeni başlayanlar: ekran sözleşmesi

`GET /personnel/starters?branchId=…` (isteğe bağlı). Yetki `PERSONNEL_VIEW`; kişi yalnız kapsadığı çalışanları alır, kendini
ve hesap sahibini görmez. Yalnız okur, puan ya da karar üretmez. Uç yoksa bölüm görünmez.

Yanıt: `today`, `rows` (önce deneme süresi, sonra birinci yıl; her biri kalan güne göre), `noDate` (işe giriş tarihi boş, son 60
günde eklenmiş kişiler).

| Alan | Anlamı |
|---|---|
| `kind`, `day`, `daysLeft` | `PROBATION`: iki aylık deneme süresinin son günü, son 14 günde listelenir. `YEAR`: birinci yılın dolduğu gün, 30 gün kala. Son gün `daysLeft` 0'dır, ertesi gün satır düşer |
| `attendance` | İşe girişten bugüne `shifts`, `late`, `absent`. İzinli günler ve henüz gelinmeyip süren vardiya sayılmaz; 5 dakikaya kadar gecikme geç değildir. Vardiyanın bir hafta öncesi ve sonrasında şubede kimse giriş yapmadıysa giriş çıkış kullanılmıyordur: gelinmeyen vardiya sayılmaz, sayılacak vardiya kalmazsa null. Kişinin kendi ilk girişinden önceki ve bir hafta öncesi ile sonrasında kendisinin hiç giriş yapmadığı vardiya da "gelmedi" sayılmaz; bu yüzden uzun süre gelmeyen kişinin yalnız son girişinden sonraki ilk haftası görünür. Kişiyi kapsayan `ATTENDANCE_VIEW` yoksa da null |
| `tasks` | Süresi dolan görevler: `due`, `onTime`. Onay bekleyen görev sayılmaz. `TASK_VIEW` yoksa null |
| `warnings`, `commendations` | Son işe girişinden beri özlükteki uyarı ve ihtarlar; teşekkürler |
| `rehired` | Daha önce ayrılıp sonra yeni bir işe giriş tarihiyle alınmış (geri alınan yanlış ayrılış sayılmaz): eski çalışması izin (4857 m. 54) ve kıdem (1475 m. 14) hesabına eklenebilir, yıl satırı hakkın doğduğu günü kesin söylemez |
| `canDepart` | İşten ayrılışını kaydedebilir mi |

## Dayanak

4857 sayılı İş Kanunu madde 15: deneme süresi sözleşmeye yazılmışsa vardır ve en çok iki aydır (toplu iş sözleşmesiyle dört aya
çıkabilir); bu sürede iki taraf da ihbar süresi beklemeden ayrılabilir. Madde 53: yıllık izin hakkı bir yıl dolunca doğar. Bitiş,
iki ay sonra aynı günün bir öncesidir; o gün ayda yoksa ayın son günü.

Bilinen sınır: sözleşmede deneme süresi olup olmadığı ya da daha kısa yazıldığı uygulamada tutulmaz; ekran bunu yazar, hesap
kanundaki üst sınırdır. Yeniden işe alınanda yeni deneme süresinin geçerliliği kesin söylenmez, muhasebeciye yönlendirilir.

## Bildirim

Deneme süresinin bitmesine 7 gün ya da daha az kalınca kişinin özlük dosyasını gören yöneticilere bir kez `PERSONNEL_PROBATION_ENDING` gider;
kişinin kendisine gitmez. İşe giriş tarihi düzeltilirse yeni son gün için bir kez daha gider
(`memberships.probation_notified_for`, göç `20270301289000`). Belge bitiş zamanlayıcısıyla aynı turda çalışır
(`PERSONNEL_DOCUMENT_CHECK_INTERVAL_MINUTES`). İzni `scripts/apply-app-role.js` verir.

Ekran: Kişiler, Ekip sekmesinin başında. Ayrılış kişinin Hesap sekmesinden kaydedilir.
