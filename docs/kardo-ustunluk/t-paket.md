# İkinci tur: paket

Kaynak: `denetim-a.md` 1. bölüm (Paket Siparişler, WEGS Ayarları, anlaşmalı şirketler, İşletme Ayarları ▸ Ödeme, İşletme Ayarları ▸ Genel, İşletme Bilgileri, Abonelik) ve 4. bölümdeki WEGS hükmü. Bu turda Kardo'ya girilmedi. Göç aralığı 20270301130000–130999; kullanılan numaralar: 130100, 130200, 130300.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Entegrasyonlar ▸ Paket Siparişler | Tüm zamanlar, kaynak, durum ve kurye durumu süzgeçli geçmiş sipariş listesi; istatistik; ödeme atama | Yalnız "bugün ve açık" sekmeleri ve tarih aralıklı kanal raporu | Sunucu sayfalamalı geçmiş liste: dönem ya da tüm zamanlar; kanal, durum, kurye, ödeme süzgeçleri (çoklu); sipariş no, platform no, ad ve telefonun son haneleriyle arama. Aynı süzgeçlerle istatistik (adet, ciro, ortalama sepet, iptal oranı, kanal/durum/ödeme dağılımı) ve Excel. Satırdan ayrıntı. Ödeme atama: yetkili (`POS_PAYMENT_EDIT`), kilitli satırla, onaylı kasa kapanışı / iade / kapanmış kurye vardiyası varken engelli; tahsilat, satış ödemesi, kurye nakdi ve siparişi birlikte günceller; denetim kaydı. Dar ekranda kart görünümü. `api/src/pos/delivery/order-history.ts`, `delivery.controller.ts`, `web/src/pages/pos/delivery/OrderHistory.tsx`, `DeliveryPanel.tsx` | Biz. Telefon araması şifreli veriyi şubede açıp süzer; ödeme düzeltmesi kilit kurallarına bağlı ve denetim kayıtlı |
| Entegrasyonlar ▸ WEGS Ayarları | Anahtar + bağlantı testi, saatte bir kapalı adisyon aktarımı, ödeme yöntemi → aktarım tipi → kasa/banka eşleme tablosu | E-belge sayfasında serbest metinli eski bir "Muhasebe" sekmesi vardı; anahtar, test, yapılandırılmış eşleme, önizleme ve denetim kaydı yoktu. Denetimin "ayar ekranı yok" hükmü kısmen yanlıştı | Şube başına aktarım ayarı: sağlayıcı (WEGS, Paraşüt, WeFact, deneme), mühürlü anahtar (geri gösterilmez), bağlantı testi. Eşleme tablosu (yöntem → aktarım tipi → kasa/banka kartı kodu), eksik eşleme uyarısı. Otomatik aktarım yalnız eşleme tam ve son test başarılıysa açılır. Saatlik iş: her adisyon bir kez (tekil kayıt), başarısızı en çok 24 kez yeniden dener, iade ayrı belge. Önizleme, "şimdi aktar", aktarım günlüğü, 5 denetim eylemi. Göç `20270301130100_pos_accounting_transfer`. `api/src/pos/accounting/*`, `web/src/pages/panel/pos/accounting/AccountingTransferPage.tsx` | Ekran, eşleme, zamanlama ve güvenlikte biz. Gerçek gönderim Kardo'da var, bizde yok (aşağıda) |
| Menü dışı: anlaşmalı şirketler | Kurumsal yemek / anlaşmalı firma hesabı | Yok | Cari hesap üstüne şirket kartı (sözleşme tarihleri, aylık şirket ve kişi başı limit, günlük öğün sınırı, şirket payı) ve çalışan kartı (benzersiz kod, kişisel limit). Satış ekranı cari ödemesinde çalışan koduyla harcama; limit aşımında ret ya da yetkili PIN onayı (`pos_approvals`). Kullanım cari hareketlerinden türetilir, iade ve silmede kendiliğinden düşer. Aylık kullanım tablosu, şirkete Excel/CSV/PDF ekstre. Denetim kayıtlarında çalışan adı ve kodu yok. Göç `20270301130200_corporate_meals`. `api/src/pos/corporate/*`, `api/src/pos/accounts.ts`, `web/src/pages/panel/finance/CorporatePage.tsx` | Biz (limit, onay, sübvansiyon, ekstre). Satış ekranında kod girme alanı henüz yok (aşağıda) |
| İşletme Ayarları ▸ Ödeme | "Cari ödemeler ve ikramlar ortalamaya katılmasın" | Yok | İşletme katmanına özel anahtar: açıkken anasayfadaki ortalama sepet cari hesaba yazılan ve tamamı ikram edilen adisyonlar olmadan hesaplanır; ciro ve adisyon sayısı değişmez. `api/src/pos/settings.ts`, `api/src/overview/overview.service.ts`, `web/src/lib/posFloor.ts` | Eşit; ciro ve sayının bozulmadığı açıkça yazıyor |
| İşletme Ayarları ▸ Ödeme | İşletme düzeyinde "POS entegrasyon tipi" | Bizde entegrasyon kaynağı satış kaynağı ve terminal düzeyinde | Dokunulmadı | Biz (kaynak başına, daha ince) |
| İşletme Ayarları ▸ Genel | Satışta stok düşümünü aç/kapa | Vardı: `stockSettings.saleDeduction`, eksi stoka izin, iadede stoka dönüş, başlangıç tarihi ve denetim kaydıyla | Ayar sayfasına yönlendirme notu (`PosSettingsPage.tsx`, `CoveredElsewhere`) | Biz |
| İşletme Ayarları ▸ Genel | POS cihazı kontrolü | Vardı: eşlenmemiş cihaz 401 `POS_TERMINAL_NOT_PAIRED` alır, kapatılamaz | Gerekçe notu | Biz (kapatılamaz) |
| İşletme Ayarları ▸ Genel | Personel ücretsiz ekstra alamaz | Ayrı anahtar yok. Ücretsiz ekstra ancak ikram (`POS_TREAT`), indirim (`POS_DISCOUNT`) ya da fiyat düşürmeyle (`POS_PRICE_OVERRIDE`) olur; üçü de rol yetkisi, onay ve açıklama kurallarına bağlı | Gerekçe notu | Biz (rol bazlı, daha ince) |
| İşletme Ayarları ▸ Genel | Mutfak ekranında ürünleri ayrı göster | Kalemler zaten birleştirilmeden gösteriliyordu; çok adetli kalem tek satırdı | Mutfak ekranında cihaz başına "Adetleri ayrı göster": 3 × ürün, numaralı üç satır olur (1/3, 2/3, 3/3); tercih cihazda saklanır. `web/src/pages/pos/kds/KdsPage.tsx` | Eşit ya da biz (ekran başına seçilir) |
| Ayarlar ▸ İşletme Bilgileri | Vergi levhası dosyası | Yok | PDF, PNG, JPEG ya da WebP, en çok 5 MB. Tür dosyanın ilk baytlarından denetlenir; dosya güvenli başlıklarla (sandbox, no-store) sunulur. Görmek `BUSINESS_VIEW`, değiştirmek `BUSINESS_UPDATE` ister. Eski dosya diskten silinir; yükleme ve kaldırma denetim kaydına düşer. Göç `20270301130300_business_tax_certificate`. `api/src/settings/*`, `api/src/account/account-files.ts`, `web/src/pages/panel/settings/TaxCertificate.tsx`, `BusinessesPage.tsx` | Biz (yetki, tür denetimi, denetim kaydı) |
| Ayarlar ▸ Abonelik | Taksit, ödeme önizlemesi | Ödeme sayfası `enabledInstallments: [1]` ile taksiti kapatıyordu | Yıllık ödemede ve en az 1.000 TL'de, `BILLING_INSTALLMENTS` ile yapılandırılan taksitler (2, 3, 6, 9, 12) ödeme sayfasına geçer. Teklif kutusunda taksit başına vade farksız yaklaşık tutar ve "vade farkını bankanız belirler" notu görünür. `api/src/billing/installments.ts`, `iyzico.ts`, `billing.service.ts`, `web/src/pages/panel/BillingPage.tsx` | Eşit. Gerçek vade farkı sağlayıcı sayfasında |
| Denetim 4. bölüm: "WEGS e-belge aktarım sürücüsü var" | (ai ekibinin hükmü, yanıltıcı bulunmuştu) | Sürücü yalnız deneme verisi üretiyordu | Muhasebe aktarımı ekranında ve sürücüde gerçek gönderimin olmadığı açıkça yazılıyor; gerçek sağlayıcı seçilince otomatik aktarım açılamıyor (`liveDrivers: []`) | Hüküm düzeltildi |

## Yapılmayanlar

- **Gerçek WEGS, Paraşüt, WeFact gönderimi ve bağlantı testi:** sağlayıcı hesabı ve API sözleşmesi gerekiyor (dış hesap). Sürücü bunu açık bir hatayla döndürüyor, ekran da açıkça söylüyor.
- **Muhasebe eşlemesinde yerel kasa/banka hesap kartına yabancı anahtar:** bu dalda kasa/banka hesap modeli yok. Eşleme şimdilik muhasebe programındaki kart koduna yapılıyor. Banka ekibinin kartları birleşince bağlanabilir.
- **Eski e-belge "Muhasebe" sekmesi ve `SalesDocuments.tick`:** kaldırılmadı; yeni sayfaya yönlendiriyor. Eski yol üretimde zaten kapalı. Birleştirme kararı yöneticinin.
- **Anlaşmalı şirketler, satış ekranı:** cari ödeme penceresinde çalışan kodu alanı ve şirket payı / çalışan payı bölme arayüzü yok. API hazır: `employeeCode` ve `POST /pos/corporate/lookup`. Satış ekranı ödeme bileşenleri başka ekiplerin alanında olduğu için dokunulmadı.
- **Paket geçmişi:**
  - "Boş ödeme yöntemi" durumu modelde oluşmuyor (`paymentChannel` zorunlu); yalnız yanlış yöntem düzeltiliyor.
  - Ay sonu dönem kilidi (kapanis ekibi) bu dalda yok. Düzeltme şimdilik günlük kasa kapanışı onayına uyuyor; dönem kilidi gelince `paymentFixBlocker` içine eklenmeli.
  - Düzeltme adisyon olay geçmişine yazılmıyor, yalnız denetim kaydına yazılıyor.
  - Kurye çağırma bu kapsamda değildi.
- **Taksit:** gerçek sağlayıcının test kipinde canlı çağrı yapılmadı. İstek gövdesi birim testiyle sınandı. Taksit, sağlayıcının barındırılan ödeme sayfasında seçilir; kayıtlı kartla otomatik yenileme tek çekimdir.
- **"Personel ücretsiz ekstra" ve "POS cihazı kontrolü":** ayrı anahtar eklenmedi, gerekçeleri yukarıda.
- **Tarayıcıda görsel kontrol yapılmadı.** Dar ekran düzenleri yalnız CSS ve testlerle doğrulandı.

## Sınama

Hepsi bu dalda, ortak sırayla (`agir.sh`) koşuldu.

- **API `tsc --noEmit`:** temiz (çıkış 0). Son kod değişikliğinden sonra yeniden koşuldu.
- **Web `tsc --noEmit`:** temiz (çıkış 0).
- **Web vitest:** 24 dosya, 390 test, hepsi geçti. Kapsanan yerler:
  - `src/pages/pos/kds`, `src/pages/panel/settings`, `billingInstallments.test.tsx`, `billing.test.tsx`, `pos/posSettings.test.tsx`
  - `src/pages/pos/delivery`, `panel/pos/accounting`, `finance/corporate.test.tsx`, `finance/ledger.test.tsx`, `businessesDepth.test.tsx`
- **API birim (jest unit):** 8 paket, 88 test, hepsi geçti. Dosyalar:
  - `overview/basket-basis.spec.ts`, `billing/installments.spec.ts`, `billing/iyzico.spec.ts`, `billing/billing.spec.ts`
  - `pos/settings-e15.spec.ts`, `pos/delivery/order-history.spec.ts`, `pos/accounting/transfer-logic.spec.ts`, `pos/corporate/corporate.spec.ts`
- **Veritabanlı testler (PG_PORT 54431):**
  - İlk koşu, 9 dosya: 50/51 geçti. `overview.e2e-spec.ts` düştü, çünkü ortalama tabanı alanları yanıta sızıyordu. Taban yanıt dışına (WeakMap) alındı.
  - İkinci koşu: `overview.e2e-spec.ts` ve `overview-today.e2e-spec.ts` geçti. Yeni `overview-average-setting.e2e-spec.ts` 403 ile düştü: POS modülü kapalıydı. Testte modül açıldı, yeniden koşuldu ve geçti.
  - Geçen dosyalar: `business-tax-certificate`, `settings-hub`, `rls-coverage`, `pos-delivery-history`, `pos-accounting-transfer`, `corporate-meals`, `pos-account-limit`, `overview`, `overview-today`, `overview-average-setting`.
- **Bu dalda koşulmayanlar:**
  - Alt ekibin bildirdiğine göre, tüm birim paketi koşulduğunda `src/finance/e-belge/ai-invoice-reader.spec.ts` düşüyor. Bu ekibin alanı değil.
  - Yine alt ekibe göre `PosPanelMenu.test.tsx` "her yönetim bağlantısı bir gruptadır" testi (37 ≠ 38) düşüyor. Bu dalda dokunulmayan `posNav.tsx` ve `PosPanelMenu.tsx` dosyalarına bağlı; tabandan geldiği düşünülüyor ama doğrulanmadı.

## Bizde zaten daha iyi olanlar

- Satışta stok düşümü: eksi stok, iadede stoka dönüş, başlangıç tarihi ve denetim kaydıyla.
- Cihaz kontrolü: kapatılamayan eşleme zorunluluğu.
- Ücretsiz ekstra: ayrı bir anahtar yerine ayrı rol yetkileri (ikram, indirim, fiyat düşürme) ve not ve onay kuralları.
- Entegrasyon tipi: işletme düzeyinde değil, satış kaynağı başına.
- Cari hesapta kredi limiti, kalan limit ve vade.
