# Gider kalemine aylık bütçe: ekran sözleşmesi

Ciro bütçesi (`/sales/budgets`) ne kadar satılacağını söyler; burası her gider kaleminde ayda en çok ne harcanacağını ve bu
gidişle aşılıp aşılmayacağını söyler. Göç: `20270301289100_gider_butcesi` (yeni tablo `expense_budgets`).

`GET /finance/expense-budgets?businessId=…&branchId=…` (ikisi de isteğe bağlı). Yetki `FINANCE_VIEW` ya da `FINANCE_MANAGE`;
kişi yalnız gördüğü şubeleri alır. Uç yoksa bölüm görünmez. Yanıt `{ branches }`; şubede `branchId`, `branchName`, `currency`,
`month` (ayın ilk günü), `daysLeft`, `canManage` ve kalem başına `items`:

| Alan | Anlamı |
|---|---|
| `amount` | Aylık bütçe (kuruş); bütçesi yoksa null |
| `spent` | Bu ay yazılmış giderlerin toplamı |
| `planned` | Bu ay günü olan, ödenmemiş sabit ödemeler |
| `usual` | Son üç tam ayın ortancası; şubede iki aydan az gider varsa null |
| `expected` | Ay sonunda beklenen: harcanan, günü gelecek ve alışılan kalan |
| `left`, `state` | Kalan; `OVER` aşıldı, `WILL` aşılacak, `OK`. Bütçesi yoksa null |
| `sure` | `WILL` yalnız günü ve tutarı belli ödemelerle aşılıyorsa true, tahminse false |

`PUT /finance/expense-budgets` `{ branchId, items: [{ categoryId, amount }] }`, yetki `FINANCE_MANAGE`. Tutar içinde bulunulan
aydan başlar ve değişene kadar her ay geçerlidir; `null` bütçeyi kaldırır. Geçmiş ayların bütçesi değişmez.

## Kurallar

- Alışılan kalan, önceki aylarda ayın bu gününden sonra yazılan giderin ortancasıdır. Ayda sekizden az
  ayrı güne yazılan kalemde (faturalar, kira, maaşlar) yazılan gün sayısı geçmişle kıyaslanır: geçmişte bugüne kadar yazılan kadarsa yine
  bu ortanca; ayın bütün ödemeleri yazıldıysa 0; erken yazılan varsa kalan ödeme sayısı kadar olağan tutar, en çok ay toplamının eksiği;
  eksik varsa (geciken maaş) ay toplamının eksiği beklenir. Bu ay sabit ödemesi geçmiştekinden fazlaysa fark düşülür: sabit
  maliyete taşınan kira ikinci kez beklenmez. İlk gideri ayın 7'sinden sonra olan ay sayılmaz.
- Sabit maliyetten gelen gider alışılana katılmaz; o zaten `planned` içindedir.
- Tahmin bütçeyi yüzde 5'ten az geçiyorsa söylenmez.
- Bildirim `FINANCE_EXPENSE_BUDGET`: aşılacak ve aşıldı basamakları kalem başına ayda birer kez, şubenin kalemleri tek
  bildirimde. Yalnız tahmine dayanıyorsa bütçenin yarısı harcanmadan gitmez. Bütçe değişirse yeniden gidebilir.

Bilinen sınırlar: onay bekleyen fatura giderlere yazılmadığı için sayılmaz. Bütçe şube başınadır, işletme toplamına konmaz.

Ekran: Giderler sayfasında toplamların altında. Şube seçiliyken bütün bütçeler ve giriş, birden çok şubede yalnız aşan ve
aşacak kalemler.
