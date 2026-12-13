# Sadakat ve QR menü: Kardo'ya göre açıklar (55. faz sonrası)

Hazırlanış: 13 Aralık 2026, 51–57. fazlar `origin/main` üzerindeyken. Yalnızca plan; kod yazılmadı.

Karşılaştırılan:
- **Kardo:** `canli-envanter/yeni-panel/12-loyalty.md` (8 sayfa ve ödeme yöntemleri alt sayfası, abonelik sonrası), `12-loyalty-c-sihirbaz.md` (kurulum 2–4. adım, Para Puan ve Yüzdelik İndirim alanları), `13-qr-menu.md` (QR menü kilitli; içerik Kardo'nun tanıtım sitesinden).
- **Bizim:** `docs/asama-55.md`, `apps/api/src/loyalty/*`, `apps/web/src/pages/panel/loyalty/*`, `pages/staff/LoyaltyStaffPage.tsx`, Prisma `LoyaltyProgram`, `LoyaltyMember`, `LoyaltyTransaction`, `LoyaltyRedeemCode`. QR menüye ait kod yok.
- Eşleşme satırları: `site-semasi-eslesme.md` 2.10 (Loyalty, 9 satır) ve 2.5 (QR Menü, 4 satır).

"POS'a bağlı" = yalnızca kendi satış ekranımızla (POS-1…10) kapanır. "Sağlayıcıya bağlı" = dış hesap ya da sertifika ister; 47–56. fazlardaki gibi arayüz + `none` / `fake` sürücüsüyle kurulur.

## Sadakatte bizim daha iyi olduğumuz yerler (açık değil)

Panelden ve personel ekranından üye kaydı (Kardo'da panelden kart açılmıyor); zorunlu açık rıza ve silmede anonimleştirme; gerekçeli bakiye düzeltmesi; SMS koduyla ya da kart koduyla ödül doğrulaması; süre dolumu; fiş iptalinde kazanımın geri alınması; müşteri cari kartında Sadakat sekmesi; geri gelme oranı ve bekleyen bakiyeli rapor; dört hareket türü (Kardo'da üç); damga eşiği 2–100 (Kardo'da en çok 16); kurgu değişince bakiyeler sessizce sıfırlanmaz.

## Sadakat açıkları

| # | Kardo'daki yetenek | bizde durum | POS'a bağlı mı | öneri grubu |
|---|---|---|---|---|
| S1 | Kazanım ürünleri: damga yalnız seçilen ürün ve kategorilerin satışında, "tüm ürünleri ekle" | yok; damga her uygun alışverişte bir tane, ürüne bakmaz | hayır: satış alımındaki kalem ve kategori adlarıyla (kasa eşlemesi) kurulur | A |
| S2 | Ödül ürünleri listesi (ödül olarak verilebilecek ürün ve kategoriler) | yok; ödül yalnızca bir ad ("Ücretsiz ürün") | tanım hayır; ödülün adisyona ücretsiz satır olarak düşmesi evet | A (tanım) / POS-1 |
| S3 | Dört adımlı kurulum sihirbazı, canlı "örnek" kutusu, "Kurulumu tamamla" boş durumu, kurulumu sıfırla | tek form | hayır | A |
| S4 | Ödeme yöntemine göre sadakat geçerliliği (yemek kartıyla ödenen fişe puan yok) | yok | puan vermeme kuralı hayır (satış alımındaki ödeme tipinden); sadakatli adisyonun o yöntemle ödenmesini engellemek evet | A / POS-1 |
| S5 | Sadakat fişleri listesi: fiş no, tarih, müşteri, mod, fişe geçiş | hareket fişe bağlı (`saleId`) ama ayrı liste ve fiş bağlantısı yok | hayır (indirim sütunu evet) | A |
| S6 | Hareketlerde müşteri adı ya da telefonla arama; süzgeçler adreste | yok | hayır | A |
| S7 | Üyeler: Excel'e aktarma, kayıt tarihi aralığı süzgeci | yok | hayır | A |
| S8 | Üyede e-posta, e-posta doğrulaması, kampanya izni (yok / verdi / geri çekti) ve bunlara göre süzgeç; "e-posta doğrulaması zorunlu" ayarı | yok (yalnız telefon ve açık rıza) | hayır | A (izin yalnız kayıt; pazarlama gönderimi ayrı karar, İYS onayı gerekir) |
| S9 | Kart kodunun QR ya da barkod (Code 128) olarak çizilmesi; kasada okutma | biçim ayarı var ama kod hiçbir yerde çizilmiyor, personel kodu elle yazıyor | çizim ve personel ekranında kamerayla okutma hayır; kasada okutma evet | B / POS-2 |
| S10 | Kart görünümü: marka adı, 7 tema, damga simgesi, logo, işletme konumu, canlı önizleme | yalnız "Kart başlığı" | hayır | B |
| S11 | Müşterinin telefonundaki web kartı (bakiye ya da damga ızgarası, kod, işlem geçmişi) | yok | hayır | B |
| S12 | İşletme kayıt QR'ı (indirilebilir) ve müşterinin kendi kendine katılması | yok; üye yalnız panelden ya da personel ekranından açılır | hayır (rıza ve telefon doğrulaması bizde zorunlu kalmalı) | B |
| S13 | Apple Wallet ve Samsung Wallet kartı, anlık güncelleme, konuma yaklaşınca bildirim | yok | hayır; sağlayıcıya bağlı (Apple ve Samsung geliştirici hesabı, sertifika) | B (arayüz + `none` sürücüsü) |
| S14 | Ürün bazında sadakat indirimi raporu (Loyalty Ürünleri) | yok | evet: indirimin adisyon satırlarına dağıtılması satış ekranında olur | POS-1 / POS-6 |
| S15 | Kasada kart okutup damga, puan ya da indirimi adisyona uygulama | satış alımındaki `customer` alanı ve personel ekranı ("Puan ver", "Ödül kullan") ile karşılanıyor | evet | POS-2 / POS-9 |
| S16 | Hareket durumu Beklemede / Onaylandı / Reddedildi | yok; hareket anında yazılır, iptalde geri alınır | evet (Kardo'da satış ekranı onay akışına bağlı görünüyor) | POS-4 ile değerlendirilir |
| S17 | Personel puanıyla alım raporu (Raporlar › Puan ile Satışlar) | yok | evet | POS-9 (P48, R17) |

## QR menü açıkları

Kardo'da QR menü bu hesapta kilitli (ayrı aylık ek paket); aşağıdakiler Kardo'nun tanıtım sitesinden. Bizde QR menüye ait hiçbir şey yok.

| # | yetenek | POS'a bağlı mı | öneri grubu |
|---|---|---|---|
| Q1 | Misafir geri bildirim formu (yıldız, emoji, evet / hayır, yazılı yanıt), yanıt listesi ve raporu, düşük puanda şube müdürüne bildirim ve "ilgilenildi" kapatması | hayır: şube QR'ı ile çalışır, denetim formu altyapısı (Faz 44) kullanılabilir; yanıtın masaya ve adisyona bağlanması evet | C |
| Q2 | Google işletme bilgisi girilince misafiri yorum sayfasına yönlendirme; sosyal hesap ve Wi-Fi bilgisi | hayır (geri bildirim sayfasında) | C |
| Q3 | QR menü: menüyü yayınlama, tema, logo, kapak, ürün görseli, açıklama, alerjen, sıralama ve gizleme, satış menüsünden eşitleme | evet (kendi menü tanımı, K1) | POS-9 |
| Q4 | Çoklu dil | evet (K12; arayüz dili N14 ayrı) | POS-9 |
| Q5 | Masa başına QR, işletme tek QR'ı, toplu indirme; menü değişince kod aynı kalır | evet (masa tanımı, K3) | POS-9 |
| Q6 | Masadan sipariş, sipariş notu ve opsiyon, mutfağa ya da mutfak ekranına düşme, tükenen ürün, happy hour fiyatı | evet (K4, K7, K8, N8) | POS-9 |
| Q7 | Garson çağırma ve çağrıyı alacak cihazlar | evet (K9 cihazlar) | POS-9 |
| Q8 | Konum koruması (metre yarıçapı), mutfak açık saatleri | evet (siparişe bağlı) | POS-9 |
| Q9 | QR raporları (tıklama, saatlik; bakılıp alınmayan ürünler) | evet | POS-9 |
| Q10 | QR'dan ödeme | evet; ayrıca ödeme sağlayıcısına bağlı | POS-9 sonrası |

## Önerilen gruplama

- **A. Sadakat 2: kurallar ve listeler** (POS dışı, tek faz): S1, S2 (tanım), S3, S4 (puan vermeme kuralı), S5, S6, S7, S8. Göç: ürün ve kategori kural tablosu, ödeme tipi hariç tutma, üye e-posta ve izin alanları. Eşleşmede Kurulum, Program Kurgusu, Hareketler, Müşteriler, Loyalty Adisyonları "var"a, Ödeme yöntemleri "kısmi"ye geçer.
- **B. Dijital sadakat kartı ve kendi kendine kayıt** (POS dışı, tek faz): S9 (çizim ve personel ekranında kamerayla okutma), S10, S11, S12, S13 (arayüz + `none` sürücüsü; gerçek Apple ve Samsung bağlantısı hesap açılınca). Herkese açık kayıt ve kart sayfası olduğu için hız sınırı, telefon doğrulaması ve rıza metni bu fazın içinde. Eşleşmede Cüzdan Ayarları "var" olur (cüzdan sürücüsü gelene kadar notla).
- **C. Misafir geri bildirimi** (POS dışı, küçük faz ya da A'ya eklenebilir): Q1, Q2. Eşleşmede Geri Bildirimler "kısmi" olur (masa bağı POS'ta).
- **POS fazları:** S2 (adisyona uygulama), S4 (ödemeyi engelleme), S9 (kasada okutma), S14, S15, S16, S17 ve Q3–Q10. QR menü POS-9 (K11) ile, kendi menü (POS-1) ve masa (POS-2) tanımından sonra gelir.

A, B ve C birbirinden bağımsızdır; B, A'nın üye e-posta alanlarını kullanırsa A önce iner. Hiçbiri satış ekranını beklemez.
