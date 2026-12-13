# 57. aşama: cila 5 (küçük kısmi satırlar)

Dördüncü dalganın küçük paketi. Site şeması eşleştirmesinde "kısmi" kalan
dokuz satırı "var" yapar. Yeni tablo, göç, modül, izin ya da npm bağımlılığı
yoktur; var olan uçlar genişletildi, iki yeni okuma ucu ve bir dışa aktarma
ucu eklendi.

| Eşleşme satırı | Ne yapıldı |
| --- | --- |
| Günlük özet, fire maliyeti (29, 305) | Gider raporlarındaki günlük özete "Fire maliyeti" kutusu, sütunu ve gün ayrıntısında zayi listesi |
| Adisyonlar sütunları (159) | Fiş listesinde masa, kişi sayısı, açılış ve kapanış saati, açık kalma süresi; sunucu tarafında sıralama; CSV ve Excel |
| Günler yan yana, kategori satırları (250) | Raporda "Kırılım: Toplam / Kategori / Ürün", satış türü süzgeci, "Son 4 aynı gün" ve "Son 7 gün" hazır seçimleri |
| Take Away / Masasız (254) | Masa raporunda "Masalar / Masasız" sekmeleri; masasız satışlar satış türü ve kanala göre |
| Çoklu ürün süzgeci (263) | Personel matrisi ve ürün raporlarında "Ürünler" çoklu seçimi |
| Kişinin vardiya sekmesi (130) | Liste ve ay takvimi görünümü, "Yeni mesai", vardiyaya tıklayınca düzenleme, şubelere göre saat |
| Sabit gider ayrıntısı (187) | Yeni sayfa: tutarlar, ödeme planı, belgeler, geçmiş, düzenle, arşivle |
| Modül kategori süzgeci (288) | Ek paketler sayfasında kategori çipleri ve kartta kategori adı |
| Ödeme yöntemleri arşiv görünümü (86) | Gider ayarlarında sekme, işletme ve arşiv görünümü adreste; arşivledikten sonra "Geri al" |

Satır 86 kasa (POS-1) gelene kadar kısmi kalır: ödeme yöntemlerinin kasadaki
karşılığı o pakette bağlanır. Buradaki iş, arşiv görünümünün adreste durması
ve geri alınabilmesidir.

## Yetkiler

Yeni izin yok.

- Fire maliyeti `FINANCE_VIEW` ile görünür (günlük özet zaten bu izinle
  açılır). Zayi kayıtlarına giden bağlantı yalnız stok zayi kayıtlarını
  görebilene çıkar.
- Fiş listesi, dışa aktarması ve satış raporları `SALES_VIEW` ve şube
  kapsamıyla çalışır; dışa aktarma `report.exported` denetim kaydı yazar.
- Sabit gider ayrıntısı gider okuyucularına açıktır; düzenleme, ödeme ve
  arşiv var olan gider yazma izinleriyle.
- Kişinin vardiya sekmesinde "Yeni mesai" ve düzenleme `SHIFT_MANAGE` ister;
  kişinin mesaisi kapalıysa ya da hesabı etkin değilse yazma kapalıdır ve
  nedeni söylenir. Sunucudaki vardiya denetimleri (çakışma, müsaitlik,
  dinlenme, haftalık süre) Vardiya planı sayfasındakiyle aynı pencereden
  geçer.

## Uçlar

| Uç | Açıklama |
| --- | --- |
| `GET /finance/reports/daily` | Günlere, şubelere ve toplama `wasteCost`, `wasteCount`, `wasteUnpriced`; yanıtta `wasteIncluded`. Dışa aktarmada "Fire maliyeti (TL)" ve "Zayi kaydı" sütunları |
| `GET /finance/reports/daily/day` | `waste { total, unpriced, items[] }`; stok modülü kapalıysa `null` |
| `GET /sales` (fiş listesi) | Satırda `tableSection`, `orderType`, `openedAt`, `closedAt`, `openMinutes`; `sort` ve `dir` parametreleri; toplamda `guests` |
| `GET /sales/receipts/export` | Aynı süzgeçlerle CSV ya da Excel (`format=csv|xlsx`), en çok 20.000 satır; kesilirse `X-Truncated` |
| `GET /sales-reports/days-side` | `groupBy=category|product` ile kategori ve ürün satırları |
| `GET /sales-reports/tables-none` | Masasız satışlar (gizli rapor, masa sekmesinden açılır) |
| `GET /sales-reports/:slug` (staff-matrix, ürün raporları) | `products` parametresi: virgülle ayrılmış ürün anahtarları, en çok 100 |
| `GET /finance/recurring-costs/:id` | Sabit gider ayrıntısı: tanım, ödenen yer, tutarlar, ödeme planı, geçmiş |
| `GET /modules` | Her modülde `category` ve `categoryLabel` |

## Ekranlar

- **Gider raporları > Günlük özet:** "Fire maliyeti" kutusu, şube ve gün
  satırlarında fire sütunu, gün ayrıntısında zayi listesi ve "Zayi kayıtlarını
  aç". Stok modülü kapalıysa sütun yerine "Fire maliyeti gösterilmiyor: stok
  modülü kapalı." notu.
- **Fişler:** yeni sütunlar, sütun başlığından sıralama (`?sirala=tutar&yon=artan`),
  CSV ve Excel düğmeleri; masası olmayan fişte masa hücresi satış türünü yazar.
- **Satış raporları:** günler yan yana raporunda kırılım seçimi ve hazır gün
  seçimleri; masa raporunda "Masalar / Masasız" sekmeleri; ürün süzgeci
  olan raporlarda "Ürünler" çoklu seçimi.
- **Ek paketler:** "Kategoriler" çipleri (`?kategori=finans`), kartta kategori
  adı, boş kategoride "Bütün modülleri göster".
- **Sabit giderler > ayrıntı** (`/panel/finans/sabit-maliyetler/:id`):
  Ödenen, Bekleyen, Geciken, Aylık karşılığı kutuları; tanım, ödenen yer
  (cariye bağlantı), belgeler; durum süzgeçli ödeme planı
  (`?durum=geciken`), satırdan öde ya da atla; geçmiş; düzenle, arşivle
  (onaylı), arşivden çıkar.
- **Gider ayarları:** `?sekme=kalemler&isletme=…&arsiv=1`; "Kullanımda / Arşiv"
  sekmeleri, arşivledikten sonra "Geri al".
- **Personel kartı > Vardiyalar:** "Liste / Takvim" (`?gorunum=takvim&ay=2026-12`),
  önceki ve sonraki ay, "Bu ay", gün hücresinden mesai ekleme, vardiyaya
  tıklayınca düzenleme, birden çok şubede çalışan kişide "Yeni mesainin
  şubesi" seçimi, şubelere göre saat özeti.

## Kararlar ve varsayımlar

- **Fire maliyeti** yalnız stok modülü açıkken girer; onaylı (etkin) zayi
  kayıtlarının kaydedildiği andaki maliyetiyle hesaplanır, iptal edilen kayıt
  sayılmaz. Alış zaten gider olarak sayıldığı için fire "ciro − gider"
  sonucundan ayrıca düşülmez; bilgi olarak gösterilir. Maliyeti olmayan zayi
  kaydı tutarsız sayılır ve "maliyeti olmayan n kayıt" diye ayrıca belirtilir.
- **Fiş sıralaması** sunucuda yapılır, boş değerler sonda kalır. Masa ve fiş
  numarası ilk tıklamada artan, diğer sütunlar azalan sıralanır; aynı sütuna
  yeniden tıklamak yönü çevirir.
- **Fiş dışa aktarması** en çok 20.000 satırdır; saatler şubenin saat
  diliminde yazılır.
- **Günler yan yana** ekranda en çok 40 ürün ve 60 kategori satırı gösterir,
  kalanı "Diğer" satırında toplanır; dışa aktarmada hepsi vardır. Kırılım
  "Toplam" iken adreste parametre tutulmaz.
- **Masasız** ayrı bir gizli rapordur, masa raporunun yanında sekme olarak
  açılır; tarih ve şube süzgeci sekmeler arasında korunur.
- **Ürün süzgeci** ürün anahtarlarını virgülle birleştirir (her biri ayrı
  kodlanır); 100'den fazlası 400 döner.
- **Modül kategorileri:** "Satış ve müşteri" (`satis`), "Personel"
  (`personel`), "Finans ve stok" (`finans`), "Bağlantılar ve yapay zekâ"
  (`baglantilar`). `category` alanı modül tanımında zorunludur; bu pakette
  SALES, POS_HUB, BONUS, FINANCE ve STOCK atandı. Aynı dalgada modül ekleyen
  paketler (52, 55, 56) kendi modüllerine kategori verir. Hiç modülü olmayan
  kategori çipi gösterilmez; tek kategori varsa çip satırı gizlenir.
- **Sabit gider ayrıntısı:** "Ödenen" planlanan tutar değil, silinmemiş
  giderin gerçek tutarıdır. Geçmiş denetim günlüğünden gelir ve okunur
  adlarla yazılır. Arşivleme onay ister; arşivden çıkarma doğrudan yapılır
  (geri alınabilir bir iş). Ödeme planı 60'ar satır açılır.
- **Gider ayarları:** varsayılan görünüm yalnız kullanımdakileri gösterir;
  arşiv görünümünde ekleme düğmeleri gizlenir.
- **Kişinin vardiya sekmesi:** varsayılan görünüm eskisi gibi liste; takvim
  pazartesiden başlar ve ayın bütün haftalarını gösterir. Yeni mesai takvimde
  bakılan ay bu ay değilse o ayın ilk gününe, değilse bugüne açılır. Kişinin
  bütün şubelerde çalıştığı durumda şube seçimi hesabın arşivde olmayan
  şubelerinden yapılır. Vardiya penceresi Vardiya planı sayfasından olduğu
  gibi alındı (silme davranışı dahil); denetimler sunucuda aynı kalır.
- Göç, yeni modül, yeni izin ve yeni bağımlılık gerekmedi; plandaki
  `20270127000600` öneki kullanılmadı. Örnek veri klasörüne dokunulmadı.

## Testler

- API: `apps/api/test/cila-5.e2e-spec.ts` (13 test: fiş listesi, sıralama,
  dışa aktarma, şube kapsamı ve hesap ayrımı; günler yan yana kırılımları;
  ürün süzgeci ve sınırı; masasız raporu; stok kapalı ve açıkken fire, iptal
  edilen zayi, hesap ayrımı; sabit gider ayrıntısı, 403, 404, 400 ve arşiv;
  modül kategorileri), `src/modules/modules.spec.ts` içinde kategori testi.
- Web: `finance.test.tsx` (fire), `receipts.test.tsx` (sütunlar, sıralama,
  dışa aktarma), `salesReports.test.tsx` (kırılım, masasız sekmesi, ürün
  süzgeci), `modules.test.tsx` (kategori çipleri), `recurringDetail.test.tsx`,
  `financeSettings.test.tsx`, `person/personShifts.test.tsx` (takvim, yeni
  mesai, ay değişimi, mesaisi kapalı kişi).
