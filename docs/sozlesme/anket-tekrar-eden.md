# Günlük ankette tekrar eden sorunlar

`GET /inspection-surveys/issues?formId=&branchId=` (ikisi de isteğe bağlı). İzin ve şube kapsamı `summary` ile aynıdır. Son 35 güne bakar; ekrandaki tarih seçimi değiştirmez. Adres yoksa sunucu eskidir: ekran bölümü hiç çizmez.

Satır, bir formun bir sorusu ve bir şubedir. Yalnız formda hâlâ sorulan sorular gelir. **Yanıtlanmayan gün sayılmaz**: ne zinciri uzatır ne bozar.

| Alan | Anlamı |
|---|---|
| `streak`, `since` | Son yanıttan geriye, içinde "Hayır" olan ardışık yanıtlanmış gün ve ilki |
| `noDays`, `answeredDays` | 35 günde "Hayır" denen ve yanıtlanan gün |
| `lastDay`, `lastNo`, `lastYes` | Son yanıtlanan gün ve o günün yanıtları |
| `onlyPerson` | Ardışık günlerde yalnız bu kişi "Hayır", başkası "Evet" dedi; değilse `null` |
| `reasons[]` | En yeni üç farklı gerekçe |
| `task` | Bu soru için açılan görev: açık olan, hepsi bittiyse son bitirilen; yoksa `null` |
| `after` | Görev bittikten **sonraki** yanıtlar: gün ve "Hayır" denen gün |
| `canTask` | Kişi bu şubeye görev verebilir |

`state`, liste sırasıyla:

| Durum | Ne zaman |
|---|---|
| `RETURNED` | Görev bitti, sonraki son yanıtlanan günde yine "Hayır" |
| `REPEATING` | Açık görev yok; ardışık en az 2 gün ya da son gün "Hayır" ve 14 günde en az 2 gün |
| `TASKED` | Görev açık, son gün "Hayır" |
| `CLEARED` | Görev açık ama son gün hep "Evet": görev kapatılabilir |
| `CHECKING` | Görev bitti, sonrasında yanıt yok; yanıt gelene kadar listede kalır |
| `FIXED` | Görev bitti, sonraki son gün "Evet"; 14 gün sonra listeden düşer |

## Görev açma

`POST /inspection-surveys/tasks` gövdesi `{ formId, questionId, task }`; `task`, `POST /tasks` gövdesidir, şube `task.branchId`tir. Yanıt da `POST /tasks` ile aynıdır.

| Durum | Anlamı |
|---|---|
| `403` | Şubenin anketini görme ya da şubeye görev verme yetkisi yok |
| `404` | Anket ya da soru bulunamadı, soru artık sorulmuyor |
| `409 TASK_EXISTS` | Bu sorunun açık görevi var; aynı anda iki istekten biri de bunu alır |

Görev silinirse bağı da silinir.
