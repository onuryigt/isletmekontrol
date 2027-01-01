# Birikmiş yıllık izin: ekran sözleşmesi

`GET /leave-balances/backlog?branchId=…` (isteğe bağlı). Yetki `LEAVE_APPROVE` ya da `LEAVE_MANAGE`; kişi yalnız
kapsadığı çalışanları alır. Yalnız okur. Uç yoksa bölüm görünmez.

Yanıt: `today`, `maxCarryDays` (devir sınırı, yoksa null), `debt`, `unknown`, `rows` (önce yanacak, sonra eski yıldan kalanı çok,
sonra hakkı yakında yenilenecek olan).

| Alan | Anlamı |
|---|---|
| `kind` | `LOST`: devir sınırı yüzünden 180 gün içinde yanacak gün var. `OLD`: önceki izin yıllarından en az bir gün duruyor. `SOON`: 90 gün içinde yeni hak doğacak, en az 5 gün duruyor |
| `left`, `old`, `lost` | Kalan gün, bunun önceki yıllardan kalan ve yanacak bölümü. Onaylı ve bekleyen izinler düşülmüştür |
| `renewsOn` | Yeni hakkın doğduğu gün |
| `cost` | Kalan izninin işverene yaklaşık maliyeti (kuruş; ücret kaydı primler dahil tutulduğu için çıkışta ödenecek brüt tutar değildir): aylık ücretin otuzda biri ya da saatlik ücret çarpı günlük çalışma. Kişiyi kapsayan `PAYROLL_VIEW` yoksa ya da ücret girilmemişse null |
| `window` | Önerilen tarih: `from`, `to`, `workDays`, `away` (o günlerde aynı şubede en çok kaç kişi izinli), `awaySameRole`, `sales` (geçen yılın aynı günlerinde ciro, dönem ortalamasının kaç katı; bilinmiyorsa null). Yer yoksa null |
| `canAssign` | Bu kişiye izin atayabilir mi |
| `debt` | Ücreti görülen herkesin kullanılmayan izni: `amount`, `people`, ücreti girilmemiş `noRate`. Kimsenin ücreti görülmüyorsa null |
| `unknown` | Uygulamadan önce kullandığı izin bilinmeyenler (`membershipId`, `personName`): eklenmeden 30 günden önce hakkı doğmuş bir izin yılı var; ne düzeltme ne de eklenmeden önceki güne ait izin yazılmış. Eklendikten sonra alınan izin öncesini anlatmaz. Birikimi hesaplanmaz, `rows` ve `debt` içine girmez |

Bilinmeyen kişi, açılış bakiyesi (`POST /leave-balances/:id/adjustments`, `kind: OPENING`) yazılınca hesaba girer. Hiç izin
kullanmamışsa 0 yazılır; 0 yalnız açılışta geçer (göç `20270301288900`, eski sürümle uyumlu).

## Tarih nasıl seçilir

- 14 gün sonrasından başlayarak 120 gün içindeki haftalara bakılır; yanacak izinde 3 gün sonrasından yeni izin yılına kadar.
- Uzunluk 10 iş günüdür (İş Kanunu 56: bölünen iznin bir bölümü 10 günden az olamaz); kalan azsa kalan kadar, yanacak gün
  çoksa onun kadar, en çok 24. Hafta tatili ve resmi tatil iş günü sayılmaz.
- Kişinin kendi izniyle çakışan hafta atlanır. Kalanlardan önce aynı görevden, sonra aynı şubeden en az kişinin izinli
  olduğu, sonra geçen yıl daha sakin geçen, sonra en yakın hafta seçilir. Bekleyen talepler de izinli sayılır; saatlik izin sayılmaz.
- Bir kişiye önerilen tarih, listede sonra gelenler için dolu sayılır.
- Geçen yılın yoğunluğu yalnız şubenin satışını görebilen kişiye yazılır; o dönemde günlerin beşte birinden çoğu satışsızsa bilinmiyor sayılır.

Bilinen sınır: öneri vardiya planındaki en az kişi kuralına bakmaz; izin atanırken o günlerdeki vardiyalar ayrıca sorulur.
Bayram haftası geçen yıl başka tarihe düştüğünden oran o haftalarda yanıltabilir.

Ekran: İzinler, İzin bakiyeleri sekmesi. "Bu tarihe izin ata" izin penceresini dolu açar; kaydı kişi yapar.
