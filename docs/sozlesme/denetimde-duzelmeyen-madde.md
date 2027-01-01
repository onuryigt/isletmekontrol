# Denetimde düzelmeyen madde: ekran sözleşmesi

`GET /inspections/repeat-fails?branchId=…&formId=…`: yetki denetim raporuyla aynı, yalnız okur. Bir şubede **son denetimlerde üst üste uygunsuz çıkan** maddeleri verir. Rapordaki "en çok uygunsuz çıkan sorular" dönem oranıdır; burada sorulan, maddenin hâlâ bozuk olup olmadığı ve "düzeltildi" denen görevin işe yarayıp yaramadığıdır.

Yanıt `{ days, items }` (`days`: geriye bakılan gün, 365); satırda:

- `questionId`, `text`, `sectionName`, `critical`, `branchId`, `branchName`, `formName`
- `streak`, `since`: üst üste kaldığı denetim sayısı (en az 2) ve dizinin ilk denetim günü.
- `last: { inspectionId, day, note }`: son denetim ve denetçinin notu.
- `state`: `NONE` görevi yok; `OPEN` görev sürüyor; `CHECKING` görev son denetimden sonra bitti, sonuç sonraki denetimde belli olur; `RETURNED` görev bitti ama madde yine kaldı.
- `failedFixes`: dizide bitirildiği hâlde sonraki denetimde maddeyi düzeltmemiş görev sayısı. Aynı görev iki denetime bağlıysa bir kez sayılır. Son denetimin kendi görevi sayılmaz: denetim yeniden açılıp bitirilse de o görev henüz sınanmamıştır.
- `nextDay`: aynı formla o şubede planlanmış ilk denetim.

Sıra: önce kritik madde, sonra işe yaramayan görevi çok olan, sonra en uzun süren.

## Kural

- Yalnız tamamlanmış, arşivde olmayan denetimler sayılır. Uygulanamaz denen ve puansız yanıt diziyi ne uzatır ne keser; geçen yanıt keser.
- Formdan çıkarılan soru ve arşivdeki form listeye girmez: bir daha sorulmayacağı için düzeldiği görülemez.
- Aynı soru başka bir formda sorulduysa o denetim de sayılır. `formId` verilirse yalnız o formun denetimlerine bakılır.
- Kişi yalnız sonucunu görebildiği şubeleri görür; kapalı şube gelmez.

## Bilinen sınırlar

- Soru bankasında bağı kalmamış yanıtlar sayılmaz.
- En yeni 5.000 denetime bakılır.
