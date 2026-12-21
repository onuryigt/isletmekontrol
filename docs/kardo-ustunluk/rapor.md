# Kardo üstünlük turu: rapor ekibi (raporlar, gösterge paneli, ciro)

Kardo tarafındaki ayrıntılı yapı incelemesi: `docs/kardo-ustunluk/rapor-inceleme.md` (27 sayfa; veri yazılmadı, hiçbir şey kaydedilmedi).

Kural notu: İnceleme, "Kardo'da hiçbir seçeneğe tıklanmaz" sıkılaştırmasından önce yapıldı. O sırada rapor sayfalarında tarih süzgeci, sekme ve süzgeç paneli yalnız görüntüleme amacıyla açılıp değiştirildi. Kaydetme, anahtar çevirme ya da dışa aktarma yapılmadı. Sıkılaştırmadan sonra Kardo'da hiçbir gezinti yapılmadı.

Kararlar (ürün sahibi "sormadan yap" dedi):
- Ana sayfada Kardo'nun dağılım kartlarını **yeni sunucu sorgusuyla değil, derin raporların kendi uçlarıyla** besledim. Böylece pano ile kartın açtığı rapor hiçbir zaman farklı sayı göstermez; Kardo'da bu bağ yok.
- Kardo'nun "Son 2 ay / Son 3 ay" kısayollarını "Son 60 gün / Son 90 gün" adıyla ekledim (takvim ayı ile kayan pencere karışmasın). Sayfanın gün sınırını aşan kısayol listede hiç görünmez; eskiden soluk ve açıklamasız duruyordu.
- Menüye satır eklemedim: rapor sayfalarımız menüde zaten var, gruplama kabuk ekibinde.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Anasayfa `/` | Dönem kısayollarında "Son 7 gün", "Son 30 gün" | Pano: Bugün, Dün, Bu/Geçen hafta, Bu/Geçen ay, özel aralık | `apps/api/src/overview/period-range.ts` (last7, last30; önceki eş pencere, bugünü içerdiği için aynı saate kadar kıyas), `apps/web/src/lib/pano.ts`, `apps/web/src/pages/panel/pano/PanoSection.tsx` | Biz (kayan dönemde de önceki döneme göre % değişim var; Kardo'da yok) |
| Anasayfa `/` | Kanal dağılımı kartı + "Raporu gör" | Yok (kanal kırılımı yalnız Kasa özeti raporunda) | `apps/web/src/pages/panel/pano/PanoBreakdowns.tsx` (oran şeridi, ilk 5 + Diğer, pay %, tutar; rapora aynı dönem ve şubeyle bağlantı) | Biz (rakam raporla birebir; şube süzgeci; erişilebilir şerit adı) |
| Anasayfa `/` | Ödeme dağılımı kartı + "Raporu gör" | Yok | `PanoBreakdowns.tsx` (Kasa özeti `groupBy=payment`) | Biz |
| Anasayfa `/` | En çok satan 5 ürün kartı | Yok | `PanoBreakdowns.tsx` (Satış sayıları, adede göre ilk 5, adet + tutar) | Eşit / biz (şube ve özel dönemle) |
| Anasayfa `/` | Açık masa sayısı + açık tutar | Pano'da yok (Açık adisyonlar raporunda var) | `PanoBreakdowns.tsx` (açık adisyon sayısı, bekleyen tutar, "ciroya katılmaz" notu, rapora bağlantı) | Biz |
| Anasayfa `/` | Dört KPI kartı | Pano: net satış, fiş, ortalama sepet, önceki döneme göre % ve aynı saate kadar kıyas, günlere göre grafik, şube tablosu, personel maliyeti, haftalık eğilim | — | Biz (Kardo KPI'larında karşılaştırma yok) |
| Anasayfa `/` | Stok nabzı | Pano'da "Stok nabzı" kartı (stok değeri, kritik ürün, haftalık zayi, eksik reçete) | — | Eşit (satış/fire/ikram/personel ayrımı stok ekibinin alanı) |
| Anasayfa `/` | Canlı rozeti, tazelik | Kasa verisi tazelik kartı + canlı şerit (PulseStrip) | — | Biz |
| Tüm raporlar | Tarih kısayolları: Son 2 ay, Son 3 ay | Kısayollar Son 30 güne kadar | `apps/web/src/lib/dateRange.ts` (last60, last90), `apps/web/src/components/table/DateRangeField.tsx` (`fittingPresets`: sınırı aşan kısayol gizlenir) | Biz |
| Tüm raporlar | Süzgeç durumunun adreste tutulması | Var (`FILTER_PARAMS`, `useUrlFilters`) | — | Eşit |
| Tüm raporlar | Dışa aktarma | Excel + CSV + PDF + Yazdır, anında | — | Biz (Kardo yalnız Excel, arka planda) |
| Tüm raporlar | Rapor Dosyaları (arka plan XLSX listesi) | Dosya anında iniyor; kuyruğa gerek yok | — | Biz (bekleme yok); büyük dosyada kuyruk ileride gerekebilir |
| Tüm raporlar | Sayfa rehber turu "Rehber · N dk" | `data-tour` işaretleri ve kabuk turları var | — | Eşit (tur içeriği kabuk ekibinde) |
| Satış Grafikleri, Gelir-Gider | Çubuk/çizgi geçişi, gün/hafta/ay/yıl gruplama | `ReportComparison` çubuk/çizgi; Zaman kırılımı saat…yıl; Finans raporları gün/hafta/ay/yıl | — | Eşit / biz (yıllık görünüm 5 yıl geriye) |
| Kategorilere Göre Satış | Aralık / iki aralık karşılaştırma / 10 gün | `category-compare`, `days-side` (10 gün), `day-compare` | — | Eşit |
| Ödeme Yöntemi Karşılaştırma | "Aynı saate kadar" | `day-compare` `until` | — | Eşit |
| Saatlik Satış | Yoğun saat, günlük ortalama, iş günü ekseni | Zaman kırılımı saat sütunu + "Yoğun saat" kartı; iş günü kuralı (`DayRulePage`) | — | Eşit (eksen 05:00 başlangıcı açık madde, aşağıda) |
| Satış Adetleri | Menü içi adet, ek ücret, ikram, atık, KDV hariç | Satış sayıları raporunda hepsi + indirim, ortalama fiyat, fiş, pay, fişle karşılaştırma | — | Biz |
| Masa Raporları | Bölüme göre gruplar, masa geçmişi | Masa raporu + Masa geçmişi + Masasız satışlar, oturma süresi ve devir | — | Biz |
| Kuver | Kuver, kuver başı ürün, kişi başı fiyat | Kuver raporu (gün/hafta/ay/yıl) | — | Eşit |
| Kanal Raporu | Delivery pazaryeri/komisyonsuz ayrımı | Kasa özeti kanal kırılımı; paket platformu ayrımı paket servis raporlarında | — | Eşit |
| İndirim, Fiyat değişiklikleri | Sebebe göre, ayrıntıya inme | İndirimler (ad/sebep/garson), Fiyat değişiklikleri + 7 günlük adet etkisi | — | Biz |
| Personel Satış | Ortalama adisyon, ikram, zayi | Personel satış tablosu (kategori/ürün × garson) | — | Eşit (aşağıdaki açık madde hariç) |
| Şube Gelir Raporu (Ciro) | Şubeler yan yana, tazelik rozeti | Şube ciroları + önceki döneme göre değişim; pano şube tablosu | — | Biz |

Kapanan madde: 6 (Son 7/30 gün dönemi, kanal dağılımı, ödeme dağılımı, en çok satanlar, açık adisyon kartı, Son 60/90 gün kısayolları). Açık madde: 4 (aşağıda).

## Yapılmayanlar

- **İkram ve personel tüketiminde reçete maliyeti ve "N/M kalemin maliyeti biliniyor" göstergesi**: İkramlar raporu liste fiyatıyla çalışıyor; maliyet bilerek stok aşamasına bırakılmış. Reçete/maliyet verisi stok ekibinin alanı; o ekibin maliyet ucu hazır olunca bu rapora eklenmeli.
- **Silinen ürünlerde personel × gün matrisi**: Bizde Silinen ürünler raporu kim, ne zaman, neden ve atık bilgisiyle var, Zaman kırılımı da garson × gün verebiliyor ama silinen kalemler için ayrı matris yok. Sunucuda yeni bir kırılım gerektiriyor; bu turda pano işine öncelik verdim.
- **Saatlik grafikte iş günü ekseni (ör. 05:00 → 04:00)**: iş günü kuralı hesapta var, ama saat sütunları 00:00'dan başlıyor. Grafik ekseninin iş günü saatinden başlaması ayrı bir değişiklik.
- **Grafik görselini indirme**: Kardo'da grafik indirme simgesi var; bizde tablo dışa aktarma var, grafik görseli indirilmiyor.

## Sınama

- `npx vitest run src/pages/panel/pano/panoBreakdowns.test.tsx src/pages/panel/phase51.test.tsx src/pages/panel/overview.test.tsx src/components/table/table.test.tsx` (apps/web): 4 dosya, 45 test geçti
- `npx jest --selectProjects unit --runTestsByPath src/overview/period-range.spec.ts` (apps/api): 7 test geçti (yeni: kayan son 7 / son 30 gün)
- `npx tsc --noEmit -p tsconfig.json` (apps/web): temiz
- `npx tsc --noEmit -p tsconfig.json` (apps/api): temiz
- `npx vitest run src/pages/panel/sales-reports src/pages/panel/reports.test.tsx` (apps/web, tarih seçici değişikliğinin etkisi): 5 dosya, 78 test geçti
- Göç yok, veritabanlı test gerekmedi.

## Bizde zaten daha iyi olanlar

- Ana sayfa KPI'larında önceki döneme göre % değişim ve "aynı saate kadar" adil kıyas; ciro hedefi ve bu saatte beklenen.
- Personel maliyetinin ciroya oranı, haftalık eğilim cümlesi, kasa verisi tazeliği, durum akışı.
- Dışa aktarmada Excel, CSV, PDF ve yazdırma; Kardo'da yalnız Excel.
- Gün defteri, Kalem dökümü, Ödemeler (banka künyesiyle), Kasa özeti (8 kırılım), Açık adisyonlar, fiş düzeyine inme.
- Fiyat değişikliğinin 7 günlük adet etkisi; satış sayılarında fişle karşılaştırma (tutarlılık denetimi).
- Rapor grupları (muhasebe kodu) ve iş günü kuralı ayarı.
