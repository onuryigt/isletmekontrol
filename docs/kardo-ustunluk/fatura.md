# Kardo üstünlük turu: fatura (faturalar, tedarikçiler, giderler)

Kardo'nun 11 muhasebe sayfası yalnız okunarak incelendi (2026-12-21): Tedarikçiler, Müşteri İşletmeler, Faturalar (ekleme penceresi ve açılır listeleri dahil), Etiketler, Satış Faturaları, Alış Faturaları, WEGS Gelen Faturalar, Sabit Maliyetler (ekleme penceresi dahil), Personel Ödemeleri, Fatura Kalemleri, Birim Maliyetler. Hiçbir kayıt değiştirilmedi; pencereler Esc ile kapatıldı. Notlarda kişisel ya da ticari veri yok. Not: fatura ekleme penceresindeki üç açılır liste (fatura türü, ödeme yöntemi, tedarikçi tipi) seçenekleri okumak için açıldı ve seçim yapılmadan Esc ile kapatıldı. Bu, sonradan sıkılaştırılan "pencere aç/Esc dışında etkileşim yok" kuralından önce yapıldı; kural geldikten sonra Kardo'da hiçbir işlem yapılmadı.

Genel tablo: bizim fatura alanımız bu turdan önce de Kardo'nun neredeyse tüm alanlarını ve akışlarını karşılıyordu (beş belge türü, şubeler arası belge, ÖTV/iskonto/iade, onay akışı, vade takibi, cari ekstre, dışa aktarma, e-fatura gelen kutusu, sözleşme ekleri, maliyet geçmişi). Kalan farklar liste görünümlerindeydi; hepsi kapatıldı.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Satış Faturaları / Alış Faturaları | Türe göre ayrı, doğrudan açılabilen sayfalar ("Satış faturası ekle" düğmesiyle) | Tek liste; tür süzgeci vardı ama bağlantıda tutulmuyordu, sayfa yenilenince ve paylaşılınca kayboluyordu | Fatura listesi `?tur=alis/satis/odeme/tahsilat/irsaliye` (ya da anahtar) ile açılır; başlık, açıklama ve ekleme düğmesi türe uyar; tür, durum, etiket ve cari süzgeci bağlantıya yazılır (`apps/web/src/pages/panel/finance/InvoicesPage.tsx`, `listViews.ts`) | Biz: aynı hazır görünüm, üstüne bütün süzgeçler bağlantıda ve birleştirilebilir (ör. "alış + onaylı + Hammadde + bir tedarikçi") |
| Etiketler | Ad araması ve yön (gelir/gider) süzgeci | Yalnız arşiv seçeneği vardı | Türkçe harf duyarsız arama, yön süzgeci (iki yönlü etiket her iki yönde de çıkar), boş sonuçta "Süzgeçleri temizle", kullanılan etiketten "Belgeler" bağlantısı (`LedgerTagsPage.tsx`, `listViews.ts`) | Biz: Kardo'da etiketten belgelere geçiş yok |
| Etiketler / Faturalar | Etiket kalem düzeyinde kullanılıyor ("fatura satırlarına takılan") | Fatura listesinde etiket süzgeci yalnız belgeye takılan etiketi arıyordu; yalnız kalemine etiket takılan belge listede çıkmıyordu | Süzgeç belgeyi ya da herhangi bir kalemini kapsar (`apps/api/src/finance/ledger-common.ts` `invoicesWithTag`, `invoices.service.ts`) | Biz: belge ve kalem etiketi birlikte, hesap ayrımı korunarak |
| Tedarikçiler / Müşteri İşletmeler | "Güncel Borç" sütununa göre sıralama; listeden "KDV Raporu" düğmesi | Sıralama yoktu; KDV raporuna yalnız menüden gidiliyordu | Firma, bakiye, vadesi geçen ve son belge sütunlarında sıralama (belgesiz kart sonda kalır); başlıkta "KDV raporu" düğmesi doğru sekmeye gider; satırda "Belgeler" bağlantısı carinin belgelerini açar (`PartiesPage.tsx`, `listViews.ts`) | Biz: dört sütunda sıralama, vadesi geçen tutar, carinin belgelerine tek tık |
| Birim Maliyetler | "Maliyet üzerine kâr" (markup) sütunu | Değer API'de ve dışa aktarmada vardı, ekranda gösterilmiyordu | Sıralanabilir "Maliyet üzerine kâr" sütunu; dar ekranda gizlenir (`apps/web/src/pages/panel/stock/CostsPage.tsx`) | Biz: ek olarak marj rozeti, düşük marj/eksik fiyat özetleri, maliyet ve brüt kâr geçmişi grafiği |
| Faturalar (ekleme penceresi) | Karşı taraf satıcı/alıcı; tür: satış, alış, ödeme, irsaliye, tahsilat; iade; karşı taraf "Şube"; ÖTV, iskonto, KDV, genel toplam; ek dosya; stoklu ürün kalemi | Hepsi vardı (`LedgerInvoiceKind`, `LedgerPartyType.BRANCH`, `otvTotal`, `isReturn`, belge ekleri, stok kartı eşleşmesi) | Değişiklik yok | Biz: ayrıca onay akışı, kalem iskontosu, nakliye, yuvarlama, fiyat geçmişi ve fiyat ipuçları |
| Faturalar (liste) | Tümü / Onaysız / Onaylı sekmeleri, hızlı arama, tür ve tarih süzgeci, XLSX | Daha geniş vardı: altı durum sekmesi (sayılarla), vade süzgeci, cari ve etiket süzgeci, borç/alacak/vadesi yaklaşan özet kartları, CSV/Excel | Değişiklik yok (yalnız bağlantıda saklama, yukarıda) | Biz |
| Tedarikçi ekleme | Ad, ilgili kişi, telefon, faks, e-posta, adres, il, vergi dairesi, vergi no, etiketler | Hepsi vardı; ayrıca VKN/TCKN denetimi, IBAN, vade günü, POS cari hesabı ve borç limiti | Değişiklik yok | Biz |
| WEGS Gelen Faturalar | Aktarılmamış süzgeci, tedarikçi eşleşme süzgeci, entegratör ayarı | Gelen e-faturalar sayfası: aktarılmayı bekleyen/aktarılan, eşlenmedi, önerilen stok kartı eşleşmeleri, ödeme şekli eşlemesi, XML indirme, sahte sağlayıcı deseni | Değişiklik yok | Biz (gerçek entegratör bağlantısı ikisinde de dış hesap ister) |
| Sabit Maliyetler | Tedarikçi, periyot, sabit/değişken tutar, ayın günleri, sözleşme eki | Hepsi vardı; ayrıca ödeme takvimi, geciken/7 gün içinde özetleri, ödenen/atlandı durumu, ayrıntı sayfası | Değişiklik yok | Biz |
| Personel Ödemeleri | Borç ekle / ödeme ekle, tarih, personel, işlem türü süzgeci | Hak ediş ve ödeme defteri, kişi bakiyeleri, hazır aralıklar, belge ekleri, PDF ve dışa aktarma, tahmini maaş | Değişiklik yok | Biz |
| Fatura Kalemleri | Tarih aralığı (varsayılan bu ay), fatura türü, arama, Excel'e aktar | Hepsi vardı; ayrıca KDV oranı, cari ve etiket süzgeci, ürün fiyat geçmişi penceresi | Değişiklik yok | Biz |

## Yapılmayanlar

- Kardo'daki ayrı "Satış Faturaları" ve "Alış Faturaları" menü satırları eklenmedi. Neden: menü dosyası kabuk ekibinin; kurallar ekip başına en çok bir satıra izin veriyor ve gruplamayı kabuk yapıyor. Aynı görünümler `/panel/finans/faturalar?tur=satis` ve `?tur=alis` bağlantılarıyla açılıyor; kabuk ekibi Muhasebe grubuna bu iki bağlantıyı ekleyebilir.
- Gerçek WEGS/e-fatura entegratörüne bağlanma yapılmadı. Neden: dış hesap gerekir; bizde mevcut sahte sağlayıcı deseni korunuyor.
- Kardo'nun sayfa başındaki "Rehber · 2 dk" yardımları bu alanda eklenmedi. Neden: rehber altyapısı kabuk ekibinin alanında.

## Sınama

- `apps/api`: `npx tsc --noEmit -p tsconfig.json` temiz.
- `apps/web`: `npx tsc --noEmit -p tsconfig.json` temiz.
- `apps/web`: `npx vitest run src/pages/panel/finance/listViews.test.tsx src/pages/panel/finance/ledger.test.tsx src/pages/panel/stock/stock2.test.tsx src/pages/panel/pos/posCatalogE09.test.tsx src/pages/panel/finance/ebelge.test.tsx` → 5 dosya, 62 test geçti (yeni `listViews.test.tsx`: 9 test).
- `apps/api` veritabanlı (PG_PORT=54408): `--runTestsByPath test/ledger-tag-filter.e2e-spec.ts test/ledger.e2e-spec.ts` → 2 paket, 29 test geçti (yeni `ledger-tag-filter.e2e-spec.ts`: kalem etiketli ve belge etiketli belge listede, etiketsiz belge ve başka hesap dışarıda).
- İlk koşuda eski birim maliyet testleri `markup` alanı olmayan veride çöktü; yüzde biçimleyici eksik değere dayanıklı yapıldı, hepsi yeniden koşturuldu ve geçti.
- Göç yok; veritabanı şeması ve yetki betiği değişmedi.

## Bizde zaten daha iyi olanlar

Onay akışı (taslak, onay bekleyen, reddedilen, iptal) ve onayın cari bakiye, gider ve stok etkisinin önizlemesi; vade takibi ve vadesi geçen uyarısı; cari ekstre ve devreden bakiye; şube yetki kapsamı; POS cari hesabı ve borç limiti; VKN/TCKN denetimi; kalem fiyat geçmişi; e-fatura satırı ile stok kartı eşleşmesinin öğrenilmesi; sabit maliyet ödeme takvimi; personel hak ediş defteri; maliyet geçmişi ve brüt kâr grafiği; her listede CSV/Excel dışa aktarma.
