# Standart abonelik ve ek modüller

Satış ekranı ve kasa standart aboneliğin parçasıdır, ayrıca ücretlenmez.
Kardo ve Simpra'nın ayrı sattığı işler bizde de ek modüldür.

| | İçinde ne var |
|---|---|
| **Standart abonelik** (`SALES`, `POS`) | Satış ekranı, masa ve adisyon, ödeme, kasa ve gün sonu, mutfak ekranı, yazıcılar, internetsiz satış, kendi paket servisi, satış raporları, personel, vardiya, puantaj |
| **Ek modüller** | Stok, Gider ve kasa, Sadakat, Yapay zekâ, Veri API'si, Prim ve hedef, Kasa bağlantı merkezi, QR menü ve kiosk (`QR`), Yemek platformları (`CHANNELS`), Rezervasyon (`RESERVATION`) |

- Standart modüller `standard: true` ile işaretlidir (`src/modules/modules.ts`). Fiyatı 0'dır, HQ › Market'te fiyatlanamaz ve kapatılamaz. Abonelikteki modül listesinde yer almaz (`paidModules`).
- `QR`, `CHANNELS`, `RESERVATION` eskiden satış ekranının içindeydi. Göç (`20270301281500_ek_moduller`) satış ekranı açık olan hesaplarda üçünü de açar ve sürmekte olan aboneliklere yazar: kimse bir şey kaybetmez.
- `CHANNELS` ve `RESERVATION` yeni satışa **kapalı** başlar: platform bağlantıları canlıda doğrulanmadı, rezervasyonun ekranı yok. Hazır olunca HQ › Market'ten açılır.

## Ücretsiz süre

HQ › müşteri sayfası › **Ücretsiz süre**: yönetici istediği şubeye ya da bütün
şubelere, standart abonelik veya tek bir ek modül için gün, ay ya da yıl tanımlar
(`src/platform/free-grants.controller.ts`, kurallar `src/billing/free-grants.ts`).

- Süre eldeki hakkı yemez: süren deneme, ödenmiş dönem ya da önceki tanım bitince başlar; hiçbiri yoksa hemen.
- Hak her istekte tarihe göre hesaplanır; bitişte hesap ya da modül kendiliğinden kilitlenir, veri silinmez.
- Tek şubeye verilen standart süre yalnız o şubede satış açar. Modüle bağlı olmayan ekranlar (vardiya gibi) hesabın öteki şubelerinde de çalışır.
- Ödeyen hesapta süreye denk gelen bölüm yenileme tutarından düşer; dönemin tamamı ücretsizse karttan çekim yapılmaz. İlk ödeme, süresi süren ek modül için indirim yapmaz.
- Tanım ve kaldırma gerekçe ister, platform ve hesap işlem kaydına yazılır. Süre bitmeden bildirim gönderilmez.

## Kim neyi kullanabilir

| Hesap durumu | Kullanılabilen modüller |
|---|---|
| Deneme (abonelik yok) | Hepsi denenebilir; sahip açıp kapatır |
| Abonelikli | Standart modüller ve satın alınanlar |
| Ücretsiz süreli | Süre tanımlanan üyelik, tanımlanan şubelerde |
| Aboneliksiz, elle etkinleştirilmiş hesap | Hepsi (eski davranış) |

- Modül **çalışır** = sahip açmış **ve** hesabın hakkı var (`activeModules`).
- Satın alınmamış modülün anahtarı sunucuda 402 `MODULE_NOT_PURCHASED` ile reddedilir. Kapatmak her zaman serbesttir.
- Sahibin açık bıraktığı ama satın alınmamış modül **saklı** kalır; satın alınınca kaldığı yerden açılır.
- Satın alınan modül ödeme alınınca kendiliğinden açılır.
- `requires` yalnız ücretli modüllerde satın almayı bağlar; standart modül zaten hesaptadır.

## Abonelik akışı

- **Abone ol:** `POST /billing/checkout { branches, period, modules }`. Abonelik ekranı denemede açık olanları ve menüden istenen modülü (`?modul=`) seçili getirir; seçilmeyenlerin kilitleneceği önceden söylenir.
- **Modül ekle:** `POST /billing/modules { modules }`. Eklenen modül hemen açılır, dönemin kalanı için fark (UPGRADE ödemesi) kayıtlı karttan çekilir.
- **Modül çıkar:** aynı uç; çıkarma dönem sonuna planlanır (`nextModules`), modül o tarihe kadar çalışır. Yenilemede yeni liste geçerli olur.
- **Fiyat:** `GET /billing/quote?branches=&period=&modules=STOCK,BONUS` temel tutarı ve modül satırlarını ayrı döner. `GET /billing/plans` modül fiyat listesini verir.

## Mevcut abonelikler

Göç (`20270112000000_paid_modules`) mevcut aboneliklere o an açık olan
modülleri yazar: kimse hiçbir şey kaybetmez.

## Fiyatlar

Varsayılan modül fiyatları **öneridir** (şube başına aylık, KDV hariç):
Prim ve hedef ₺190, Kasa bağlantı merkezi ₺390,
Gider ve kasa ₺340, Stok ₺360, Veri API'si ve dış bağlantılar ₺190,
Sadakat ₺290, Yapay zekâ asistanı ₺240, QR menü ve kiosk ₺190, Yemek
platformları ₺190, Rezervasyon ₺190. Standart abonelik tek şubede ₺990.
Tutarlar **geçicidir**; HQ › Market'ten kod değişmeden değiştirilir.
Gerçek fiyatlar `BILLING_PRICING_JSON` içinde `modulePricesKurus` ile verilir,
ör. `{"modulePricesKurus":{"STOCK":34900}}` (verilmeyenler varsayılanda kalır).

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
