# 08 · Adisyonlar, hesaplar, tutar hatalı adisyonlar, kasa kapanışı, cari, paket servis adresleri

Kaynak: `/accounting/receipts`, `/accounting/daily-summary`, `/accounting/receipt-amount-mismatches`, `/accounting/register-closings` ("Yeni Kapanış" diyaloğu açılıp kaydetmeden kapatıldı), `/customers`, `/delivery-addresses`, `/staff/register-opening-logs` (yetki yok). Hesap yeni olduğu için listeler boş; alan adları başlık ve filtrelerden alındı. Yalnız Chrome ile incelendi.

## Adisyonlar
Açık ve kapalı adisyonlar, kalemleri ve ödemeleri listeleniyor. Filtreler: tarih aralığı, durum (tüm / açık / kapalı).

## Hesaplar (günlük özet)
Tarih aralığı, "Açık adisyonlar" ve Excel/PDF'e aktarma.

## Tutar hatalı adisyonlar
Tanım: adisyon toplamı (onaylı kalemler − indirim + servis) ile başarılı ödemelerin toplamı arasında **0,20 ₺'den fazla fark** olan adisyonlar. Açık adisyonlar eksik ödenmiş sayılmıyor. Panelde bir denetim ekranı ve düzeltme rehberi var. Buradan çıkan adisyon toplamı formülü: onaylı kalemler − indirim + servis ücreti.

## Kasa kapanışı (gün sonu mutabakatı)
- Alanlar: tarih; **kasa para sayımı** (açılış tutarı ve kupür bazında adet/tutar: 0,05 ₺'den 200 ₺'ye); nakit; mobil uygulama; kredi kartı; **giderler** (kasadan gider ekleme).
- Kapanışların onaylanması, düzenlenmesi ve silinmesi ayrı yetkiler. Kasa açma geçmişi ayrı bir sayfa.
- POS tarafındaki X/Z raporu, nakit giriş-çıkış ve gün sonu düğmeleri panelde görünmüyor (bkz. 09).

## Cari hesap / müşteriler
Ad, telefon ve bakiye. "Cari hesap aktif" ayarı ve POS'ta cari yönetme yetkisi var (bkz. 06, 07).

## Paket servis adresleri
Müşteri adres defteri: "Yeni Müşteri" ve XLSX dışa aktarma. Telefondan sipariş ve kurye atama ayarlarıyla birlikte, arayan numarayla müşteri bulma için temel veri olduğu düşünülüyor (çıkarım; arayan numara entegrasyonu panelde görülmedi).

## Zayıf yanlar
- Kasa kapanışı panelde "Yeni Kapanış" ile elle de giriliyor. POS'taki gün sonu ile ilişkisi (otomatik mi, elle mi) belirsiz.
- Kör sayım (beklenen tutarı göstermeden sayım) belirtisi yok.

## Biz nasıl daha iyi yaparız
- **Kör sayım ve fark nedeni:** sayım sonra beklenen tutarla karşılaştırılır; fark için zorunlu açıklama ve onay.
- Vardiya ve kasiyer bazlı kasa oturumu: açılış, ara para çekme (drop), nakit giriş-çıkış, X raporu, Z kapanışı, hepsi aynı zaman çizelgesinde.
- Tutar hatası oluşmadan engellemek: adisyon kapatılırken toplam ve ödeme eşitliği zorunlu, istisna yalnız yetkiyle.
- Cari hesapta limit, vade, ekstre ve tahsilat; POS'tan "cariye at" ile panelden tahsilat.
