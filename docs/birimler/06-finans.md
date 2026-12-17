# 06 · Finans ve Uyum Direktörlüğü

Direktörlük iki ayrı hesabın doğruluğundan sorumludur. Şirketin yazılım aboneliğinden kazandığı gelir ile restoranın müşteriden aldığı para ayrı izlenir. Restoranın cirosu şirket gelirine yazılmaz. Direktör aylık kapanışta genel müdüre tahsilat, dönem geliri, açık farklar ve uyum risklerini ayrı sunar.

## Bugün kodda doğrulanabilenler

- [Fiyat hesabı](../../apps/api/src/billing/pricing.ts) ve [şube erişim politikası](../../apps/api/src/modules/branch-policy.ts) ayrı çalışır. [Kupon hesabı](../../apps/api/src/billing/coupons.ts) ilk abonelik ödemesine uygulanır. Önizleme kodu tüketmez. [Tahsilat servisi](../../apps/api/src/billing/billing.service.ts) ödeme başlatırken indirimli toplamı yeniden kontrol eder.
- [iyzico bağlantısı](../../apps/api/src/billing/iyzico.ts) ve [işletme kapanışı](../../apps/api/src/finance/closings.service.ts) bulunur. Bunlar banka ekstresiyle mutabakatın tamamlandığını kanıtlamaz. [Abonelik faturası sağlayıcısının](../../apps/api/src/billing/invoice-provider.ts) varsayılanı elle kesim bekleyen kayıt üretir. Sahte belge numarası resmî belge yerine geçmez.
- [Gizlilik servisi](../../apps/api/src/privacy/privacy.service.ts) kişisel veri dışa aktarımı, hesap kapatma ve anonimleştirme sunar. Bu işlevler tek başına KVKK uyumunu kanıtlamaz.

## Önerilen görev dağılımı ve yetki sınırları

Aşağıdaki ekipler, ikinci onay kuralları, ekranlar ve hedefler pilot önerisidir.

| Ekip | Teslim edeceği iş | Yetki sınırı |
|---|---|---|
| Abonelik ve gelir | Sözleşme, ücretli şube sayısı, modül, kupon ve yenileme dökümü. Peşin yıllık tahsilatı hizmet dönemlerine dağıtan gelir çizelgesi. | Satış indirim önerir, finans bütçeyi onaylar, ayrı yetkili kodu açar. Kodu açan kendi teklifini onaylayamaz. |
| Hazine ve mutabakat | Sağlayıcı hareketi, banka valörü, komisyon, iade ve ters ibrazı uzlaştırır. İşletmeye kendi hesabı için aynı araçları sunar. | İade hazırlayan ödemeyi serbest bırakamaz. Restoran adına para transferi yapamaz. Destek kart numarası veya banka parolası istemez. |
| Muhasebe ve vergi | Abonelik faturalarını ve açık belgeleri izler. Restoran satışları için KDV, e-Fatura, e-Arşiv ve ödeme kaydedici cihaz senaryolarını ilgili mali müşavirle sınar. | Her mükellef kendi belgesinden sorumludur. Vergi ayarı yazılı doğrulama gerektirir. Kapanmış dönemde düzeltme önceki kayda bağlanır. |
| KVKK ve iç kontrol | Veri sorumlusu ve veri işleyen rollerini işlem bazında belirler. Erişim, aktarım, saklama ve silme kararlarını denetler. | Denetçi salt okunur çalışır. Kimlik ve yetki doğrulanmadan dışa aktarım yapılamaz. Yasal saklama gerektiren kayıtları hukuk incelemeden silmez. |

## Örnek kararlar ve ürün tasarımı

**30 şubeli zincir.** Her seçili modül 30 birim üzerinden ücretlenir. Bir modülü yalnız bir şubede açmak bedeli düşürmez. Örnek aylık birim fiyat 200 TL ise ilgili modülün net tutarı 6.000 TL olur. Tek şubelik %25 kupon ilk ay 50 TL düşürür. İlk ödeme satırı 5.950 TL, yenileme 6.000 TL olur. Temel ücret ve KDV ayrıca gösterilir. Teklif ekranında ücretli adet, erişime açık adet ve yenileme tutarı yan yana görünür.

**Bağımsız franchise.** Ayrı tüzel kişiye ayrı hesap, sözleşme, fatura ve banka eşlemesi açılır. Merkeze kendiliğinden erişim verilmez. [Franchise kararlarına](../urun-franchise.md) göre yalnız yetkilendirilen toplu göstergeler paylaşılır. Eski POS aktarımında önce örnek veriyle toplamlar uzlaştırılır. Geçmiş satış yeniden tahsil edilmez veya faturalanmaz. Müşteri telefonları için işleme dayanağı ve saklama süresi belgelenir.

**Günlük kapanış.** İşletme finans sorumlusu 10.000 TL kart satışından 500 TL iade ve 200 TL komisyon çıkarır. Beklenen 9.300 TL yerine valör günü 9.250 TL yatmışsa ekran 50 TL farkı açar. Sorumlu işlem referansı ve maskeli dekont ekler. İkinci kişi kanıtı doğrular. Açıklanmayan fark otomatik giderle kapatılmaz.

## Kriz ve itiraz

Çifte çekim veya hesaplar arası veri sızıntısı şüphesinde [P0 akışı](../kriz-ve-destek.md) başlar. Nöbetçi yalnız etkilenen tahsilatı veya aktarımı durdurur. İşlem kimliğini, zamanı ve erişim izini korur. Hazine sağlayıcı sonucunu teyit etmeden tekrar çekim yapmaz. Hukuk bildirim yükümlülüğünü ve süresini değerlendirir. Finans ve teknik sorumlu birlikte doğruladıktan sonra işlem yeniden açılır.

Şube veya çalışan karar numarasıyla itiraz eder. İlk karara katılmayan denetçi bir iş günü içinde incelemeyi başlatır. Uyuşmazlık sürerse genel müdür ve ilgili uzman gerekçeli kararı kaydeder. Riskli işlem bekler, yasal süreler işlemeye devam eder.

## İlk 90 gün

- **30 gün** — 30 şubelik örnek hesap ve iki bağımsız işletmede 20 fiyat, kupon ve yenileme senaryosunun 20’si kuruşuna kadar tutmalı. Yetkisiz veri paylaşımı sıfır olmalı.
- **60 gün** — 100 örnek banka hareketinin en az 98’i doğru otomatik eşleşmeli. Yanlış eşleşme sıfır olmalı. Kalan her farkın sorumlusu ve son tarihi bulunmalı.
- **90 gün** — İki dönem kapanışı ve bir kriz tatbikatı tamamlanmalı. Belgesiz tahsilatlar tüm tahsilatlara oranlanmalı. Süresi geçen belge, açıklamasız fark ve açık kritik olay sıfırlanmadan kapsam genişletilmemeli.
