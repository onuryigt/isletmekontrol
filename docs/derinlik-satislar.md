# Derinlik turu: Satışlar ekranı

Satışlar ekranı ciro tablolarından öte, işletmecinin "ne zaman, ne, kim,
hangi fiş" sorularını tek yerde yanıtlar. Kardo'da bu bilgiler sekiz ayrı
rapor sayfasına dağılmıştı (Satış Sayıları, Saatlik Satış, Satış Grafikleri,
Kategori Satış, Personel Ürün/Kategori Satış, İndirim, Masa Geçmişi); burada
aynı filtreyle (tarih, işletme, şube) sekmeler arasında geçilir.

## Ekran

- **Üst kutular:** net ciro, fiş, ortalama sepet, indirim (indirimsiz tutara
  oranıyla), iptal ve iade.
- **Saatler ve yoğunluk:** haftanın günü × saat yoğunluk haritası (o günlerin
  ortalama net cirosu; tek renk, koyu = yoğun), en yoğun üç saat ve
  ortalamada en iyi gün, haftanın günleri tablosu (günlük ortalama ciro ve
  fiş), saat tablosu. Vardiya planlarken bakılacak yer.
- **Ürünler:** ad/kod araması, kategori süzgeci, ciro ya da adede göre
  sıralama, ciro payı. Ürüne tıklayınca **ürün ayrıntısı** açılır: adet ve
  ciro (önceki dönemle), ortalama fiyat, fişlerin yüzde kaçında geçtiği,
  günlere göre adet grafiği, en çok satıldığı saatler, şubeler, en çok satan
  personel.
- **Kategoriler:** pay ve çubuk; kategoriye tıklayınca o kategorinin ürünleri.
- **Personel:** garsona göre net ciro, pay, fiş, ortalama sepet, fiş başına
  ürün, indirim. Kasadaki ad bir kişiye eşlenmemişse "Eşlenmedi" yazar ve
  kasa bağlantı merkezine yönlendirir (eşlenmeyen satış prime yazılmaz).
- **KDV:** oranlara göre KDV dahil, KDV hariç ve KDV; oranı gelmeyen
  satırlar ayrıca gösterilir. Resmi beyan için muhasebe kayıtları esastır.
- **Fişler:** bütün fişler, iptaller ya da iadeler; fiş no araması, 50'şer
  sayfa, garson ve indirim/iptal/iade işareti. Fişe tıklayınca **fiş
  ayrıntısı**: garson, indirim, KDV, ürünler (oranıyla), ödemeler.
- CSV: şubeler, günler, saatler, ödeme tipleri, ürünler, kategoriler,
  personel ve KDV.

## API

- `GET /sales/breakdown?from&to&businessId|branchId` → `heatmap` (gün × saat,
  `avgNet` gün başına ortalama), `weekdays`, `staff`, `tax`, `taxTotals`,
  `discount`.
- `GET /sales/product?name=…&from&to&…` → ürünün toplamı, önceki dönem ve
  değişim, `revenueShare`, `receiptShare`, `days`, `hours`, `branches`,
  `staff`.
- `GET /sales?q=…` fiş no / kasa fiş kimliğinde arar; satırlarda `staffName`.
- `GET /sales/:id` → `staffName`, `staffMapped`, satırlarda `taxRateBp` ve
  satır garsonu.
- `GET /sales/export?table=staff|tax`.

Hepsi `SALES_VIEW` ister ve yetkilinin şube kapsamıyla sınırlıdır.

## Testler

- `apps/api/test/sales-breakdown.e2e-spec.ts`: yoğunluk, garson (eşlenen,
  eşlenmeyen, bilgisiz), KDV ve indirim hesapları, ürün ayrıntısı ve önceki
  dönem, fiş arama, CSV, şube müdürü kapsamı, hesaplar arası ayrım.
- `apps/web/src/pages/panel/sales.test.tsx`: sekmeler, yoğunluk haritası,
  personel ve KDV, ürün arama/süzgeç ve ayrıntı penceresi, fiş listesi,
  sayfalama ve fiş ayrıntısı.
