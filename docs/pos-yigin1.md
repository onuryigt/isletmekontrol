# Yığın 1 · Birleşim sonrası satış raporları ve POS testleri

## Uygulama planı

### İkinci koşu · Sadakat, personel alımı ve çevrimdışı deneme

1. D·P2, D·E9 ve A·P-129 için E13 iade ve ödeme silme komutlarını hazır sebep listeleriyle karşılaştır. X-L01–05 ve X-M02 senaryolarının tutar, puan ve günlük hak beklentilerini koru.
2. X-L03 için kartın yedi temasını, Samsung varsayılanını ve yazı rengini tasarım belirteçlerine bağla. Kayıtlı tema adlarını ve özel renk seçimini koru.
3. E·S-09 ve Y-10 için deneme anahtarının ne zaman göründüğünü incele. Yük altında da kuyruk ve rapor denetimlerini çalıştır.
4. İlgili birim ve bileşen testleri ile iki uygulamanın tür denetimini çalıştır. E13 veritabanı koşusunu yöneticiye bırak.

### İlk koşu · Satış raporları

1. D·S2 ve D·S3 için gün defteri ve şube kıyasındaki cari ödemeyi gerçek sorgu yanıtlarıyla karşılaştır.
2. D2-5 (B·R267–270) ve X-R00/23 için seçeneklerin, satış sayılarının ve normal raporların gün sınırlarını ayrı doğrula.
3. D·S2 ve X-R01/14–15,28 için fişte KDV varsa kaydı, yoksa geçmiş raporun oran toplamını koru. Matrahı, iadeyi, servis farkını ve fiş toplamını sına.
4. X-R03/08–11 ve X-R04/07–09 için karşılaştırma grafiğinde ve indirilen dosyada tema belirteçlerini kullan.
5. Birim ve bileşen testlerini, ardından iki uygulamanın tür denetimini çalıştır. Veritabanı testlerinin komutunu yöneticiye bırak.

## Ne yapıldı

### İkinci koşu

- **E13** — Dökümdeki üç hata da `POS_REASON_INVALID`. İlk hatanın ardından çalışmayan kısmi iade ile kalan iade de aynı şekilde serbest metin gönderiyordu. Beş komutta açıklama `reasonNote` alanına taşındı. İadelerde “Müşteri iade etti”, personel ödemesini silerken açıklamalı “Diğer” seçildi. `tickets-payment.spec.ts` iki işlemde de serbest sebebin reddini ve listeden seçilen sebebin notla kabulünü sınar. Karma ödeme testinde 2.000 kuruş ödül iadesinin nakde dokunmadığı ayrıca denetlenir.
- **Kart önizlemesi** — Sabit renk denetimi yalnız `PosLoyaltyProgramPage.tsx` içinde dört satır buldu. Yedi tema adı ve zemin değeri korundu. Samsung varsayılanı “Gece Yarısı” belirtecinden gelir. Yazı rengi artık özel zeminlerde de en az 4,5:1 karşıtlık sağlayacak şekilde seçilir. Test, yedi temayı ve yazı renginin değiştiği sınırdaki iki gri tonu kapsar. Kaynak taraması ve istisnaları değişmedi.
- **Deneme kipi** — `TerminalApp.tsx` işlem ayarlarını cihazdan okurken Bağlantı paneli açılabiliyor. Okumayı panel açılana kadar geciktirince eski test aynı etiketi bulamadı. Aynı denemede `findByLabelText` anahtar görünene kadar bekledi ve test geçti. Geçici gecikme kaldırıldı. Yetki, kuyruk, rapor ve zaman aşımı değişmedi.

### İlk koşu

- **Cari ödeme** — `kiyas.spec.ts` her sorguya aynı ödeme satırını veriyordu. Oysa KDV sorgusu kalem yokken bile boş bir `rates` dizisi döndürüyor. Sahte yanıtlar ayrıldı. Gün ve şube için 5.000 kuruş cari ödeme hem satırda hem toplamda aranıyor. Gün defterinde fiş ile ödeme farkı sıfır olmalı.
- **Gün sınırları** — D2-5 seçeneklerde iki uç dahil 730 günü koruyor. E14 ile satış sayılarında “Son 2 yıl” seçilebildiği için 2024 ve 2025'in tamamı 731 gün olarak kabul ediliyor. Önceden geçerli kısa aralıklar geçerli kaldı. Bu yüzden genel 366 gün denetimi kalem dökümüne taşındı. Satış sayılarında 700 ve 731 gün kabulü ile 732 gün reddi ayrıca sınanıyor. Web'de dört seçenek raporunun tarih düğmesi 366 günde duruyordu, artık API ile aynı sınırı uyguluyor.
- **Gün defteri** — Ana daldaki KDV beklentileri korundu. Fişte vergi tutarı yoksa satış ve iadelerin aynı gün ve orandaki işaretli tutarları toplanır. KDV bu toplamdan bir kez ayrılır. Örnekte 16.000 ve 13.000 kuruşu ayrı yuvarlamak 1.455 + 1.182 = 2.637 kuruş veriyordu. %10 dahil 29.000 kuruşun vergisi eski kuralla 2.636, matrahı 26.364 kuruş. Oranı bilinmeyen 15.000 ve dağıtılmayan 1.000 kuruş ile toplam 45.000 kuruş değişmedi. Gün ayrıntısı da aynı hesabı kullanıyor.
- **Grafik** — İlk iki seri, metin, zemin ve kılavuz çizgileri temadan geliyor. Ek serilerin renkleri tema kipine göre üretiliyor. Lejantın yazısı metin renginde, işareti seri renginde. SVG kendi zeminini taşıyor. Sabit renk koruması değişmedi.

## Varsayımlar ve sonraki aşamalar

- E13 test işletmesi özel sebep listesi tanımlamıyor. `ops-policy.ts` içindeki hazır seçenekler ve `ticket-ops.ts` içindeki liste denetimi geçerli. Bu kural POS-4 ve POS-5 ile uyumlu. İkinci koşuda API davranışı, para, puan ve rapor hesapları değişmedi. Yeni sorgu veya göç yok.
- Sıfır KDV de kayıtlı bir tutardır. KDV gönderen kasalarda E14'ün kalem hesabı, servis payları ve fiş KDV farkı korunur. Satış sayıları ürün bazında yuvarlanır. Gün defterinden doğabilecek kuruş farkının nedeni hem özette hem ayrıntıda yazılıdır. Satış kaydı, fiyatlama ve ödeme işlemleri değişmedi.
- Yeni uç, sorgu, yetki veya göç yok. Mevcut hesap ve şube kapsamı kullanılıyor. Göç bandı gerekmedi. Birleşim kontrolünde `sales-depth.e2e-spec.ts` içindeki hesap ve şube yalıtımı ile `pos-report-integrity.e2e-spec.ts` içindeki kayıtlı KDV ve servis örneği birlikte koşulmalı.

## Kardo'ya göre fazlamız

D·P2 ve D·E9 için iade belgesi ile ödeme silme ayrı tutulur. E·S-09 ve Y-10 için denemede kuyruğa alınan ve gönderilen işlem sayıları raporda görünür. X-L03 kart önizlemesinde işletme özel renk seçtiğinde de yazı karşıtlığı korunur.

`kardo-inceleme/pos/08` günlük özetinde tarih, açık adisyon ve dışa aktarma var. Bizde günün fişlerine inildiğinde oran, matrah, kaynak farkı ve dağıtılamayan tutar ayrı görülebiliyor. Bu düzeltmeyle yuvarlama kuralı da ekranda açıklanıyor. B·R267–270 için uzun dönem seçimiyle birlikte seçeneklerin ek cirosu ve grup içi payı korunuyor.

## Doğrulama

### İkinci koşu

API'de 6 dosyada 73 birim testi, web'de 14 dosyada 166 test geçti. UTC tekrarında 3 dosyada 34 test geçti. API ve web tür denetimleri ile fark denetimi geçti.

```bash
(cd apps/api && npm_config_offline=true npx jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/pos/tickets-payment.spec.ts src/pos/ops-policy.spec.ts src/pos/loyalty-products.spec.ts src/pos/pos5-kinds.spec.ts src/pos/split.spec.ts src/db/tenant-filter.spec.ts)
(cd apps/web && npm_config_offline=true npx vitest run src/design/design.test.tsx src/pages/panel/pos/posLoyalty.test.tsx src/pages/pos/PosOffline.test.tsx src/pages/pos/PosOfflinePayment.test.tsx src/pages/pos/ApprovalExtra.test.tsx src/pages/pos/RemoteApproval.test.tsx src/pages/pos/delivery/Guest.test.tsx src/pages/pos/offline/ --maxWorkers=4)
(cd apps/web && TZ=UTC npm_config_offline=true npx vitest run src/design/design.test.tsx src/pages/panel/pos/posLoyalty.test.tsx src/pages/pos/PosOffline.test.tsx)
npm_config_offline=true npm run typecheck
git diff --check
```

### İlk koşu

- `apps/api` içinde `npx jest --watchman=false --runInBand --selectProjects unit --testPathPattern=src/sales/` ile 7 dosyada 96 test geçti.
- `apps/web` içinde `npx vitest run src/design/design.test.tsx src/pages/panel/sales-reports/ src/pages/panel/finance/finance.test.tsx` ile 5 dosyada 78 test geçti. Finans testinde mevcut `BANK_TRANSFER` seçim uyarısı görüldü.
- Dökümün sonundaki `RemoteApproval.test.tsx` yinelenen canlı karar testi tek başına geçti. Onay akışına dokunulmadı.
- `TZ=UTC` ile `kiyas.spec.ts` ve `receipt-integrity.spec.ts` içindeki 22 test, `design.test.tsx` ve `reportIntegrity.test.tsx` içindeki 41 test tekrar geçti.
- Kökten `npm run typecheck` hem API hem web için geçti.

## Yapılmayanlar

İkinci koşuda E13, PostgreSQL ve port gerektirdiği için çalıştırılmadı. Yöneticinin tam koşudan önce doğrulayacağı dosya aşağıdadır.

```bash
(cd apps/api && npm run test:local -- --watchman=false --selectProjects db --runTestsByPath test/pos-e13.e2e-spec.ts)
```

### İlk koşu

Veritabanı ve port gerektiren uç testleri bu ortamda çalıştırılmadı. Tam birleşim koşusu yöneticiye ait. Yerel PostgreSQL kurulu yönetici ortamında şu komutla üç dosya birlikte doğrulanabilir.

```bash
(cd apps/api && npm run test:local -- --watchman=false --selectProjects db --runTestsByPath test/pos-options-d1c.e2e-spec.ts test/sales-depth.e2e-spec.ts test/pos-report-integrity.e2e-spec.ts)
```

Görev dışında bırakılan `bonus` ve `task-recurrence-photos` testleri değiştirilmedi.
