# İki kez yazılmış olabilecek gider: ekran sözleşmesi

Faturası onaylanan gider kendiliğinden yazılır; biri aynı ödemeyi elle de yazarsa gider iki kat, kâr eksik görünür. Burası aynı
tutarın iki kaydını yan yana gösterir; hiçbir şeyi kendisi silmez. Göç: `20270301289600_cift_gider` (`expenses.not_double_at`).

`GET /finance/expenses/doubles?businessId=…&branchId=…` (ikisi de isteğe bağlı). Yetki `FINANCE_VIEW` ya da `FINANCE_MANAGE`; kişi
yalnız gördüğü şubeleri alır. Uç yoksa bölüm görünmez. Yanıt `{ items }`, tutarı büyük olan önce: `branchId`, `branchName`,
`currency`, `amount`, `canManage` ve iki kayıtlık `expenses` (`id`, `day`, `categoryName`, `supplierName`, `description`, `source`,
`sourceLabel`, `invoiceId`, `createdByName`, `createdAt`, `canRemove`).

- Fazlası `DELETE /finance/expenses/:id` ile silinir. Faturadan, kasadan ve sabit ödemeden doğan gider buradan silinmez
  (`canRemove: false`); kendi yerinden geri alınır.
- `POST /finance/expenses/doubles/keep` `{ ids: [iki gider] }`, yetki `FINANCE_MANAGE`: ikisi de doğru, bir daha sorulmaz. Aynı
  tutarda üçüncü bir kayıt yazılırsa yeniden sorulur. Çift artık geçerli değilse 409.

## Kural

- Aynı şube ve aynı tutar, en az 100 (TL). Yenisi son 60 günde yazılmış olmalı.
- Biri fatura ya da sabit ödeme, öteki elle, kasadan ya da kapanıştan yazılmışsa araları en çok 10 gün; ikisi de elle, kasadan ya da
  kapanıştan yazılmışsa en çok 1 gün; iki fatura aynı günse. İki sabit ödeme ayrı tanımdır, sorulmaz.
- Tedarikçileri ayrıysa sorulmaz ("Metro" ile "METRO GROSMARKET A.Ş." aynı sayılır). Ne kategori ne tedarikçi tutuyorsa tutar 50'nin
  katı olmamalı: yuvarlak tutarlar rastlantıyla eşit çıkar. Tedarikçisiz iki kayıt da elle, kasadan ya da kapanıştan yazılmış ve
  açıklamaları ayrıysa ("Fırın ödemesi", "Manav ödemesi") aynı koşul aranır.
- Düzenli yazılan gider sorulmaz (her gün aynı tutarda ekmek); günde bir yazılan, bir gün iki kez yazılırsa sorulur. Düzen her
  kaynağın kendi içinde aranır: her ay hem sabit maliyetten hem elle yazılan kira her ay sorulur.
- Bir kayıt tek çiftte çıkar. Silinen gider sayılmaz.

Bilinen sınırlar: tutarı farklı yazılmış çift (KDV'siz, yuvarlanmış) bulunmaz. İki ayrı şubeye yazılan aynı gider sorulmaz.

Ekran: Giderler sayfasında toplamların altında.
