# Kardo üstünlük turu: qr (QR menü ve geri bildirim)

Dal: `kardo/u-qr` · Göç: `20270301104000_pos_complaints` · Test kapısı: 54404

## İnceleme notu

- Kardo'nun dört QR sayfası (`/pos-settings/qr-menu`, `/feedback`, `/settings`, `/reports`) bu hesapta **"QR Menü aboneliği gerekli" kilit ekranı** gösteriyor; içerikleri görünmüyor. Alanları ve davranışı, sayfanın kendi yüklediği rota parçalarındaki alan ve çeviri anahtarlarından salt okunur çıkardım (kod ya da metin kopyalanmadı, hiçbir şey kaydedilmedi).
- `/complaints` sayfası açık; sekmeler, sütunlar, boş durum, arama ve rehber incelendi. Kayıt olmadığından satır ayrıntısı ekranı görülemedi; durum/sınıf/kaynak/izin seçenekleri rota parçasından çıkarıldı.
- Kişisel ya da ticari veri not edilmedi.

## Karşılaştırma

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Şikâyetler | Şikâyet yönetimi: durum akışı (açıklama bekleyen → görev ve müşteriye dönüş → kapatma onayı), sınıf (gıda güvenliği, ürün, hizmet, bekleme, hesap, diğer), kaynak (telefon, WhatsApp, e-posta, uygulama, Google), kritik işareti, 24 saatte açıklanmayanın genel merkeze geçmesi, cevap süresi, KVKK izin dayanağı, zaman çizelgesi, memnuniyet | **Yoktu** | `apps/api/src/pos/complaints/*`, göç `20270301104000_pos_complaints`, `apps/web/src/pages/panel/pos/complaints/ComplaintsPage.tsx`, menü satırı `posNav.tsx`, `PosPanelMenu.tsx`, rota `pages/pos/routes.tsx` | **Biz**: aynı akış + yorumlu olumsuz QR görüşü kendiliğinden şikâyet olur (masa bilgisiyle), görüş tek tıkla çevrilir, iletişim bilgisi mühürlü saklanır ve zaman çizelgesine yazılmaz, izin dayanağı olmadan telefon/WhatsApp/e-posta dönüşü kaydedilemez, gıda güvenliği kendiliğinden kritik, görevli atama, yeniden açma nedeni zorunlu, temizlik sınıfı |
| Şikâyetler | Sekmeler ve arama | — | Sekmelerde sayı rozetleri, numara ya da özetle arama, "Kritik" ve "Süresi geçen" sekmeleri | Biz |
| Şikâyetler | 24 saat sonra genel merkeze devir | — | 24 saat açıklama süresi, "Süresi geçen" sekmesi, listede kalan süre, geç açıklama zaman çizelgesinde işaretlenir | Eşit (ayrı bir "genel merkez" rolü yok; şube yetkisi olan yönetici görür) |
| QR Raporları | Tarih aralığı, toplam tıklama, menü görüntüleme, kategori toplamı, saatlik dağılımda pay, menü/ürün süzgeci | Tarih süzgeci yoktu, tüm zamanlar; toplam kartı, kategori kırılımı, saatlik pay yoktu | `apps/api/src/pos/delivery/reports.ts` (`qrReport`), `delivery.controller.ts`, `apps/web/src/pages/pos/delivery/DeliveryPanel.tsx` (`Reports`), `types.ts` | **Biz**: tarih aralığı (varsayılan son 30 gün), açılış/tıklama/tekil oturum, ortalama puan, tavsiye oranı, ruh hali dağılımı, şikâyete dönen sayısı, kategori payı, saatlik pay; ayrıca bakıp almama oranı, açılıştaki masa doluluğu ve çağrı yanıt süresi zaten bizde vardı |
| Geri Bildirimler | Görüş listesi, etkin form, yanıt sayısı | Son 100 görüş, süzgeç ve dışa aktarma yok | `Reports`: Tümü/Olumsuz/Yorumlu süzgeci, masa adı, CSV (Excel uyumlu, ayırıcı kaçışlı), "Şikâyete çevir", şikâyet bağlantısı; `qr.service.ts` görüşe masa kaydı | Biz (süzgeç, dışa aktarma, şikâyet bağı) |
| Geri Bildirimler | Birden çok özel geri bildirim formu (form adı, karşılama metni, sürükle-sırala sorular, etkin/pasif) | Sabit form: yıldız, ruh hali, tavsiye, yorum | Yapılmadı (aşağıda) | Kardo |
| QR Ayarları | Masadan sipariş, ürün seçeneklerini gösterme, siparişte ad zorunluluğu, konumla sipariş + azami mesafe, garson çağırma, Wi-Fi, adres/vergi bilgisi, Google yorum bağlantısı, logo, sosyal bağlantılar, toplu masa QR üretimi, masa QR önizleme/indirme/bağlantı kopyalama, özel menü adresi (slug) | Masadan sipariş, garson onayı ya da doğrudan mutfak, kiosk, garson/su/hesap çağırma, şube konumu doğrulama (şube yarıçapı), fiyat gizleme, göndermeden doğrulatma, mutfak saatleri, tema ve renk, logo, kapak, kiosk slaytları, Instagram/Facebook/web, Wi-Fi, Google yorum bağlantısı, masa QR PDF (tümü ya da tek masa), satış ekranı bildirimi | Dokunulmadı | **Biz** çoğunda (kiosk, doğrudan mutfak, tema, slayt, doğrulatma, fiyat gizleme); Kardo'da olup bizde olmayanlar: siparişte ad zorunluluğu, özel menü adresi, ayrı Wi-Fi şifresi alanı (bizde tek metin) |
| Menüler | Birden çok QR menü kartı (etkin/pasif, ürün/kategori sayısı, güncelleme tarihi), Excel/örnek/mevcut üründen oluşturma, ağaç düzenleyici, ürün başına saat aralığı, besin değeri, etiket, hazırlama süresi, geniş görsel, menü PDF'i, yayınla/eşitle | Tek menü: satış kataloğundan canlı okunur; ürün başına gizleme, sıra, etiket, açıklama, alerjen, kalori; işletme bağlantısı birden çok şubeyi listeler | Dokunulmadı | Kısmen Kardo (çoklu menü, saat aralığı, menü PDF'i); bizde tek kaynak olduğu için katalog ile QR menü arasında fiyat/stok ayrışması olmuyor |

## Yapılmayanlar

- **Özel geri bildirim formları ve soruları**: veri modeli (form, soru, yanıt), misafir menüsü ve panel düzenleyicisi birlikte değişmeli; bu turda şikâyet akışı ve rapora öncelik verdim. Sonraki adım: `MenuDto` içine en çok 5 yıldızlı soru, `pos_qr_feedback.answers` JSON sütunu.
- **Çoklu QR menü, Excel/örnek içe aktarma, ürün başına saat aralığı, basılı menü PDF'i**: katalog ve fiyat kaynağını ikiye bölen büyük iş; menü ekibinin alanıyla çakışır. Bilinçli olarak dokunulmadı.
- **Şikâyete dosya/fotoğraf eki**: Kardo açıklamaya fotoğraf/PDF eklemeye izin veriyor. Bizde dosya depolama düzeni var ama şikâyete bağlanmadı; şimdilik açıklama metni ve not.
- **Gerçek müşteriye ileti gönderme (SMS/WhatsApp/e-posta)**: dış hesap gerekir. Yalnız dönüşün hangi kanaldan yapıldığı kaydedilir.
- **Siparişte ad zorunluluğu, özel menü adresi (slug)**: küçük ama misafir menüsü ve bağlantı imzası değişikliği gerektirir; yapılmadı.
- **Genel merkeze devir**: ayrı bir genel merkez rolü yok; "Süresi geçen" sekmesi yöneticiye öne çıkarır.

## Sınama

- `apps/api`: `npx tsc --noEmit -p tsconfig.json` → temiz.
- `apps/web`: `npx tsc --noEmit -p tsconfig.json` → temiz.
- Veritabanlı (PG_PORT=54404): `test/pos-complaints.e2e-spec.ts` (yeni, 4 test) + `test/pos-misafir.e2e-spec.ts` (mevcut, 6 test) → 10/10 geçti.
- Birim + veritabanlı: `src/db/tenant-filter.spec.ts`, `test/rls-coverage.e2e-spec.ts` → 15/15 geçti. (Ortak sıra günlüğüne başka ekibin `pos-adisyon-reports.e2e-spec.ts` çıktısı karıştı; o dosya bu dalda koşturulmadı ve bu değişiklikle ilgisi yok.)
- Web vitest: `complaints/ComplaintsPage.test.tsx` (yeni, 4), `delivery/QrReports.test.tsx` (yeni, 3), `delivery/Guest.test.tsx` (mevcut, 17) → 24/24; `pos6.test.tsx`, `PosPanelMenu.test.tsx` → 27/27.

## Bizde zaten daha iyi olanlar

- Masadan sipariş: garson onayı ya da doğrudan mutfak, sipariş takibi (hazırlanıyor/hazır/servis), tekrar gönderime karşı istek kimliği, en az sepet tutarı, promosyonlu fiyat, bahşiş önerisi.
- Kiosk modu, slaytlar, numaratör ve mutfak ekranıyla tek numara.
- Garson, su ve hesap çağrısı; çağrı yanıt süresi raporu; kablosuz zil eşleme.
- Ürün ilgisinde "baktı ama almadı" oranı ve açılıştaki masa doluluğu.
- QR menü satış kataloğundan canlı okunur; tükenen ürün ve şube fiyatı ayrıca senkron gerektirmez.
- Konum doğrulama, tek oturum tek görüş, hesaplar arası yalıtım (RLS) testli.
