# Bu kez yüksek gelen fatura: ekran sözleşmesi

Elektrik, su, internet, muhasebeci gibi ayda bir yazılan gider olağanından belirgin yüksekse söylenir: tutar yanlış yazılmış, sayaç
yanlış okunmuş ya da iki dönem birden gelmiş olabilir. Hiçbir şeyi kendisi değiştirmez. Göç: `20270301289800_yuksek_fatura`
(`expenses.checked_amount`).

`GET /finance/expenses/jumps?businessId=…&branchId=…` (ikisi de isteğe bağlı). Yetki `FINANCE_VIEW` ya da `FINANCE_MANAGE`; kişi
yalnız gördüğü şubeleri alır. Uç yoksa bölüm görünmez. Yanıt `{ items }`, farkı büyük olan önce: `id`, `branchId`, `branchName`,
`currency`, `categoryId`, `categoryName`, `supplierName`, `description`, `day`, `amount`, `usual`, `reason`, `gapDays`, `previous`
(en yenisi önce), `lastYear`, `sourceLabel`, `invoiceId`, `createdByName`, `canManage`, `canEdit`.

- `POST /finance/expenses/jumps/ok` `{ id, amount }`, yetki `FINANCE_MANAGE`: "Baktım, doğru". Ekranda görülen tutar onaylanır; bu
  arada değiştiyse 409. Tutar sonradan değiştirilirse gider yeniden sorulabilir.
- Düzeltme giderin kendi penceresinden yapılır. Faturadan ve satış ekranından doğan gider kendi yerinden düzeltilir (`canEdit: false`).

## Kural

- Aynı şube ve kategoride aynı tedarikçinin giderleri bir dizidir. Tedarikçi yazılmamışsa açıklamadaki iş aranır: "Aralık elektrik
  faturası" ile "Elektrik" aynıdır.
- Dizi 20-70 günde bir yazılmalı ve en az dört önceki kaydı olmalı. Her gün ya da düzensiz yazılan gidere bakılmaz.
- Olağan, önceki en çok altı kaydın ortancasıdır. Tutar olağanın %30, öncekilerin en yükseğinin %10 ve olağan oynamanın dört katı kadar
  üstünde, fark en az 100 (TL) olmalı. Öncekiler arasındaki açık yanlış (olağanın beş katından fazlası) en yüksek sayılmaz.
- Geçen yılın aynı zamanındaki tutar biliniyorsa doğrudan onunla da kıyaslanır: ondan en çok %15 fazlaysa, geçen yılki kaydın
  öncesinde yaklaşık yarım yıllık (165 gün) kayıt yoksa en çok %50 fazlaysa sorulmaz. Tutar geçen yılınkinin üç katını aşmadıkça fazladan sıfır denmez.
- Geçen yıl aynı zamanın 40 gün önü ve arkasında kendi olağanına göre benzer oranda yükseldiyse sorulmaz. Geçen yıl bilinmiyorsa adım
  adım yükselen gider (kışa girerken doğal gaz) mevsimden sayılır; yine de sorulanda geçen yılın bilinmediği yazar.
- Neden: `ZERO` tutar olağanın ya da bir öncekinin 10 ya da 100 katına yakın; `LONG` önceki kayıttan bu yana olağan aralığın en az 1,6
  katı geçmiş ve tutar o kadar fazla; öteki durumda `HIGH`. Birkaç gün geç kesildiği için o kadar fazla gelen fatura sorulmaz.
- Son 45 günde yazılanlara bakılır. Sabit ödemeden doğan gider, mal alışı, personel, vergi, reklam ve iskonto girmez.

Bilinen sınırlar: bir tedarikçinin iki aboneliği (iki sayaç, internet ve telefon) tek dizi olur; ikisi de ayda bir yazılıyorsa bakılmaz.
Bir yılı dolmamış işletmede mevsimlik artış ara sıra sorulur. Yavaş yavaş artan gider burada değil bütçede görünür.

Ekran: Giderler sayfasında, iki kez yazılmış olabilecek giderlerin altında.
