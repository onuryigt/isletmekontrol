# Yığın 1 · Birleşim sonrası satış raporları

## Uygulama planı

1. D·S2 ve D·S3 için gün defteri ve şube kıyasındaki cari ödemeyi gerçek sorgu yanıtlarıyla karşılaştır.
2. D2-5 (B·R267–270) ve X-R00/23 için seçeneklerin, satış sayılarının ve normal raporların gün sınırlarını ayrı doğrula.
3. D·S2 ve X-R01/14–15,28 için fişte KDV varsa kaydı, yoksa geçmiş raporun oran toplamını koru. Matrahı, iadeyi, servis farkını ve fiş toplamını sına.
4. X-R03/08–11 ve X-R04/07–09 için karşılaştırma grafiğinde ve indirilen dosyada tema belirteçlerini kullan.
5. Birim ve bileşen testlerini, ardından iki uygulamanın tür denetimini çalıştır. Veritabanı testlerinin komutunu yöneticiye bırak.

## Ne yapıldı

- **Cari ödeme** — `kiyas.spec.ts` her sorguya aynı ödeme satırını veriyordu. Oysa KDV sorgusu kalem yokken bile boş bir `rates` dizisi döndürüyor. Sahte yanıtlar ayrıldı. Gün ve şube için 5.000 kuruş cari ödeme hem satırda hem toplamda aranıyor. Gün defterinde fiş ile ödeme farkı sıfır olmalı.
- **Gün sınırları** — D2-5 seçeneklerde iki uç dahil 730 günü koruyor. E14 ile satış sayılarında “Son 2 yıl” seçilebildiği için 2024 ve 2025'in tamamı 731 gün olarak kabul ediliyor. Önceden geçerli kısa aralıklar geçerli kaldı. Bu yüzden genel 366 gün denetimi kalem dökümüne taşındı. Satış sayılarında 700 ve 731 gün kabulü ile 732 gün reddi ayrıca sınanıyor. Web'de dört seçenek raporunun tarih düğmesi 366 günde duruyordu, artık API ile aynı sınırı uyguluyor.
- **Gün defteri** — Ana daldaki KDV beklentileri korundu. Fişte vergi tutarı yoksa satış ve iadelerin aynı gün ve orandaki işaretli tutarları toplanır. KDV bu toplamdan bir kez ayrılır. Örnekte 16.000 ve 13.000 kuruşu ayrı yuvarlamak 1.455 + 1.182 = 2.637 kuruş veriyordu. %10 dahil 29.000 kuruşun vergisi eski kuralla 2.636, matrahı 26.364 kuruş. Oranı bilinmeyen 15.000 ve dağıtılmayan 1.000 kuruş ile toplam 45.000 kuruş değişmedi. Gün ayrıntısı da aynı hesabı kullanıyor.
- **Grafik** — İlk iki seri, metin, zemin ve kılavuz çizgileri temadan geliyor. Ek serilerin renkleri tema kipine göre üretiliyor. Lejantın yazısı metin renginde, işareti seri renginde. SVG kendi zeminini taşıyor. Sabit renk koruması değişmedi.

## Varsayımlar ve sonraki aşamalar

- Sıfır KDV de kayıtlı bir tutardır. KDV gönderen kasalarda E14'ün kalem hesabı, servis payları ve fiş KDV farkı korunur. Satış sayıları ürün bazında yuvarlanır. Gün defterinden doğabilecek kuruş farkının nedeni hem özette hem ayrıntıda yazılıdır. Satış kaydı, fiyatlama ve ödeme işlemleri değişmedi.
- Yeni uç, sorgu, yetki veya göç yok. Mevcut hesap ve şube kapsamı kullanılıyor. Göç bandı gerekmedi. Birleşim kontrolünde `sales-depth.e2e-spec.ts` içindeki hesap ve şube yalıtımı ile `pos-report-integrity.e2e-spec.ts` içindeki kayıtlı KDV ve servis örneği birlikte koşulmalı.

## Kardo'ya göre fazlamız

`kardo-inceleme/pos/08` günlük özetinde tarih, açık adisyon ve dışa aktarma var. Bizde günün fişlerine inildiğinde oran, matrah, kaynak farkı ve dağıtılamayan tutar ayrı görülebiliyor. Bu düzeltmeyle yuvarlama kuralı da ekranda açıklanıyor. B·R267–270 için uzun dönem seçimiyle birlikte seçeneklerin ek cirosu ve grup içi payı korunuyor.

## Doğrulama

- `apps/api` içinde `npx jest --watchman=false --runInBand --selectProjects unit --testPathPattern=src/sales/` ile 7 dosyada 96 test geçti.
- `apps/web` içinde `npx vitest run src/design/design.test.tsx src/pages/panel/sales-reports/ src/pages/panel/finance/finance.test.tsx` ile 5 dosyada 78 test geçti. Finans testinde mevcut `BANK_TRANSFER` seçim uyarısı görüldü.
- Dökümün sonundaki `RemoteApproval.test.tsx` yinelenen canlı karar testi tek başına geçti. Onay akışına dokunulmadı.
- `TZ=UTC` ile `kiyas.spec.ts` ve `receipt-integrity.spec.ts` içindeki 22 test, `design.test.tsx` ve `reportIntegrity.test.tsx` içindeki 41 test tekrar geçti.
- Kökten `npm run typecheck` hem API hem web için geçti.

## Yapılmayanlar

Veritabanı ve port gerektiren uç testleri bu ortamda çalıştırılmadı. Tam birleşim koşusu yöneticiye ait. Yerel PostgreSQL kurulu yönetici ortamında şu komutla üç dosya birlikte doğrulanabilir.

```bash
(cd apps/api && npm run test:local -- --watchman=false --selectProjects db --runTestsByPath test/pos-options-d1c.e2e-spec.ts test/sales-depth.e2e-spec.ts test/pos-report-integrity.e2e-spec.ts)
```

Görev dışında bırakılan `bonus` ve `task-recurrence-photos` testleri değiştirilmedi.
