# Ücretli modüller

Modüller (Satış ve kasa, Prim ve hedef, Kasa bağlantı merkezi) artık abonelikte
ayrı ücretlendirilir. Temel paket (personel, vardiya, puantaj, izin, görev,
bildirim) şube sayısına göre ücretlenir; seçilen her modül şube başına ayrıca
eklenir.

## Kim neyi kullanabilir

| Hesap durumu | Kullanılabilen modüller |
|---|---|
| Deneme (abonelik yok) | Hepsi denenebilir; sahip açıp kapatır |
| Abonelikli | Yalnızca satın alınanlar |
| Aboneliksiz, elle etkinleştirilmiş hesap | Hepsi (eski davranış) |

- Modül **çalışır** = sahip açmış **ve** hesabın hakkı var (`activeModules`).
- Satın alınmamış modülün anahtarı sunucuda 402 `MODULE_NOT_PURCHASED` ile reddedilir. Kapatmak her zaman serbesttir.
- Sahibin açık bıraktığı ama satın alınmamış modül **saklı** kalır; satın alınınca kaldığı yerden açılır.
- Satın alınan modül ödeme alınınca kendiliğinden açılır.
- Kasa bağlantı merkezi, Satış ve kasa modülü olmadan alınamaz (`requires`).

## Abonelik akışı

- **Abone ol:** `POST /billing/checkout { branches, period, modules }`. Abonelik ekranı denemede açık olanları ve menüden istenen modülü (`?modul=`) seçili getirir; seçilmeyenlerin kilitleneceği önceden söylenir.
- **Modül ekle:** `POST /billing/modules { modules }`. Eklenen modül hemen açılır, dönemin kalanı için fark (UPGRADE ödemesi) kayıtlı karttan çekilir.
- **Modül çıkar:** aynı uç; çıkarma dönem sonuna planlanır (`nextModules`), modül o tarihe kadar çalışır. Yenilemede yeni liste geçerli olur.
- **Fiyat:** `GET /billing/quote?branches=&period=&modules=SALES,BONUS` temel tutarı ve modül satırlarını ayrı döner. `GET /billing/plans` modül fiyat listesini verir.

## Mevcut abonelikler

Göç (`20270112000000_paid_modules`) mevcut aboneliklere o an açık olan
modülleri yazar: kimse hiçbir şey kaybetmez.

## Fiyatlar

Varsayılan modül fiyatları **öneridir** (şube başına aylık, KDV hariç):
Satış ve kasa ₺290, Prim ve hedef ₺190, Kasa bağlantı merkezi ₺390.
Gerçek fiyatlar `BILLING_PRICING_JSON` içinde `modulePricesKurus` ile verilir,
ör. `{"modulePricesKurus":{"SALES":34900}}` (verilmeyenler varsayılanda kalır).
