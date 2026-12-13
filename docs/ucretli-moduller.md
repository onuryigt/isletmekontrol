# Ücretli modüller

Modüller (Satış ve kasa, Prim ve hedef, Kasa bağlantı merkezi, Gider ve kasa, Stok, Veri API'si ve dış bağlantılar) artık abonelikte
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
Satış ve kasa ₺290, Prim ve hedef ₺190, Kasa bağlantı merkezi ₺390,
Gider ve kasa ₺340, Stok ₺360, Veri API'si ve dış bağlantılar ₺190,
Sadakat ₺290, Yapay zekâ asistanı ₺240.
Gerçek fiyatlar `BILLING_PRICING_JSON` içinde `modulePricesKurus` ile verilir,
ör. `{"modulePricesKurus":{"SALES":34900}}` (verilmeyenler varsayılanda kalır).

## Gider ve kasa modülü (47. aşama)

`FINANCE` anahtarlı **Gider ve kasa** modülü (gider, sabit maliyet, kasa
kapanışı, elle günlük ciro ve raporları; `docs/asama-47.md`) diğer modüllerle
aynı kurallara uyar: varsayılan kapalıdır, denemede denenebilir, abonelikte
satın alınmadıysa kilitlidir. Başka bir modül gerektirmez; Satış ve kasa
modülü yoksa yalnızca elle girilen ciroyla çalışır.

Fiyatı **yer tutucudur**: şube başına aylık ₺340 (KDV hariç). Gerçek fiyat
belirlenince `BILLING_PRICING_JSON` içinde
`{"modulePricesKurus":{"FINANCE":…}}` ile verilir.

48. aşamada aynı modüle cari kartlar, faturalar, etiketler ve KDV raporları
eklendi (`docs/asama-48.md`); ayrı bir modül ya da ayrı bir fiyat yoktur.

## Stok modülü (49. aşama)

`STOCK` anahtarlı **Stok** modülü (depo, ürün kartı, stok girişi, stok
durumu, hareket defteri, zayi; `docs/asama-49.md`) diğer modüllerle aynı
kurallara uyar: varsayılan kapalıdır, denemede denenebilir, abonelikte satın
alınmadıysa kilitlidir. Başka bir modül gerektirmez.

Fiyatı **yer tutucudur**: şube başına aylık ₺360 (KDV hariç). Gerçek fiyatı
hesap sahibi belirler; belirlenince `BILLING_PRICING_JSON` içinde
`{"modulePricesKurus":{"STOCK":…}}` ile verilir.

50. aşamada reçete, birim maliyet, satıştan düşüm, envanter sayımı, depo
transferi ve tüketim raporu aynı modülün içine eklendi (`docs/asama-50.md`);
ayrı bir modül ya da ayrı bir fiyat yoktur. Transferin irsaliye ve faturaları
yalnızca Gider ve kasa modülü de açıksa oluşur.

## Veri API'si ve dış bağlantılar modülü (52. aşama)

`API_ACCESS` anahtarlı **Veri API'si ve dış bağlantılar** modülü (hesap
düzeyinde API anahtarları, `/v1` okuma ve yazma uçları, kullanım ve yazma
kayıtları; `docs/asama-52.md`) diğer modüllerle aynı kurallara uyar:
varsayılan kapalıdır, denemede denenebilir, abonelikte satın alınmadıysa
kilitlidir. Başka bir modül gerektirmez; satış uçları Satış ve kasa, stok ucu
Stok modülü açıksa çalışır. Kapalıyken `/v1` istekleri `403 MODULE_DISABLED`
döner; anahtarlar ve kayıtlar silinmez.

Kasa anahtarlarıyla satış gönderme, yerel kasa ajanı ve olay günlüğü bu
modüle bağlı değildir (Satış ve kasa ile Kasa bağlantı merkezi modüllerinin
parçasıdır).

Fiyatı **yer tutucudur**: şube başına aylık ₺190 (KDV hariç). Gerçek fiyat
belirlenince `BILLING_PRICING_JSON` içinde
`{"modulePricesKurus":{"API_ACCESS":…}}` ile verilir.

## Yapay zekâ asistanı modülü (56. aşama)

`AI` anahtarlı **Yapay zekâ asistanı** modülü (asistan, yapay zekâ ayarları,
kredi ve kullanım geçmişi, dış asistan bağlantısı; `docs/asama-56.md`) diğer
modüllerle aynı kurallara uyar: varsayılan kapalıdır, denemede denenebilir,
abonelikte satın alınmadıysa kilitlidir. Başka bir modül gerektirmez; hazır
soruların bir kısmı ilgili modül (satış, gider, stok) açık değilse görünmez.
Modüller sayfasında "Bağlantılar ve yapay zekâ" kategorisindedir.

Fiyatı **yer tutucudur**: şube başına aylık ₺240 (KDV hariç). Modül açık
hesaba her ay 500 ücretsiz yapay zekâ kredisi verilir; sayı
`BILLING_PRICING_JSON` içinde `aiMonthlyCredits` ile, fiyat
`{"modulePricesKurus":{"AI":…}}` ile değişir. Hazır sorular kredi harcamaz;
serbest soru ve belge okuma bir yapay zekâ sağlayıcısı ister
(`docs/yapay-zeka-saglayici.md`).

Kural tabanlı vardiya önerisi ve kişi/rol planlama sınırları bu modülün
parçası değildir; çekirdekte, herkeste açıktır.

## Sadakat modülü (55. aşama)

`LOYALTY` anahtarlı **Sadakat** modülü (damga kartı, para puan ya da yüzde
indirim programı, üyeler, puan verme ve ödül kullandırma, hareketler, rapor;
`docs/asama-55.md`) diğer modüllerle aynı kurallara uyar: varsayılan
kapalıdır, denemede denenebilir, abonelikte satın alınmadıysa kilitlidir.
Başka bir modül gerektirmez. Satış alımından kendiliğinden puan yazmak için
Satış ve kasa, müşteri cari kartındaki sadakat sekmesi için Gider ve kasa
modülü de açık olmalıdır; bunlar yoksa puan kasada personel ekranından
verilir.

Fiyatı **öneridir**: şube başına aylık ₺290 (KDV hariç). Gerçek fiyat
belirlenince `BILLING_PRICING_JSON` içinde
`{"modulePricesKurus":{"LOYALTY":…}}` ile verilir.

55. aşamanın e-Belge, fatura satırı eşleşmeleri ve belgeden okuma
özellikleri Gider ve kasa modülünün içindedir; ayrı bir modül ya da ayrı bir
fiyat yoktur. Satır eşleşmeleri ayrıca Stok modülünü ister.

Satış ekranı modülü (`POS`, POS-1; terminal, PIN, satış kataloğu, ödeme
yöntemleri, hızlı satış; `docs/pos-1.md`) diğer modüllerle aynı kurallara
uyar: varsayılan kapalıdır, denemede denenebilir, abonelikte satın
alınmadıysa kilitlidir. Satış ve kasa modülünü gerektirir; terminal iki
modülden biri kapalıysa satış yapmaz (403 `MODULE_DISABLED`). Fiyatı
**öneridir**: şube başına aylık ₺490 (KDV hariç);
`{"modulePricesKurus":{"POS":…}}` ile değişir.
