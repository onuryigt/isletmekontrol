# POS: Kardo ile sayfa sayfa karşılaştırma çizelgesi

Tarih: 13 Aralık 2026. Dal: `pos/00d-kardo-cizelge`. Yalnız belge; ürün kodu
değişmedi.

**Neden:** Onur (13 Ara): "Kardodan fazlasını yapacağız … en son iş bittiğinde
her modül her sayfayı oylayacağız kazanan hep biz olmamız lazım." Bu çizelge o
oylamanın bugünkü hâlidir. Kardo'da olan her şeyin bizde olması ve üstüne
görünür bir fazlanın bulunması gerekir. Kalıcı kural: hiçbir sayfa ya da madde
atlanmaz. Yapılamayan her şey §5 "Yapılmayanlar"da nedeniyle yazılıdır.

> **Güncelleme (14 Aralık): Kardo kaynak kodu incelemesi.** `origin/kardo-canli-inceleme`
> dalına satış ekranının kaynak kodu incelemesi eklendi (`46bbdb4`: `pos/14`, `kod/A…D`). Kod
> incelemesi canlı gözlemlerle çeliştiğinde **kod incelemesi esastır**. Düzeltmeler, yeni
> Kardo maddeleri, Kardo'nun kod düzeyindeki zayıflıkları, iş listelerine etkisi ve güncel
> oylama sayıları §6'da. 1.A…1.E blokları ve §2–§4 ilk hâliyle duruyor; bir blok §6.1 ya da
> §6.5'te geçiyorsa oradaki hâl geçerlidir. Güncel dağılım: main **8 / 1 / 148**,
> açık POS PR'ları birleşince **21 / 1 / 135** (biz / berabere / Kardo).
>
> **Güncelleme 2 (14 Aralık): canlı yakalama ve mobil uygulamalar.** `pos/15`, `pos/16`,
> `kod/E` (mobil POS), `kod/F` (Boss, HR) §7'de işlendi: 4 yeni blok (F·…), 71 yeni madde,
> 33 plan eksiği, 20 yeni iş. POS-1b/2b/3 (#108) ve POS-4 (#111) artık main'de. #108 sonrası
> taban 161 blokta **21 / 1 / 139**. POS-4'ün etkisi henüz sayılmadı (§7.7).
>
> **Güncelleme 3 (14 Aralık): POS-4 ve POS-4b.** POS-4 (#111) ve POS-4b
> (`pos/04b-islem-ekleri`) birleşik hâliyle POS-4'ün 23 bloğu yeniden oylandı
> (§8). 14 blok bize geçti, 9'u Kardo'da kaldı; Kardo'da kalanların hepsinde
> POS-5/6/8/9/10'a bağlı ya da aşamasız (D3-7) bir madde var. 161 blokta yeni
> dağılım **35 / 1 / 125**. §1.0'ın ilgili satırları güncellendi.
>
> **Güncelleme 4 (14 Aralık): POS-5 (`pos/05-odeme`).** POS-5 blokları koda bakılarak
> yeniden oylandı; 13 blok Kardo'dan bize geçti. Yalnız bu dalın dağılımı **34 / 1 / 126**
> (biz / berabere / Kardo). Ayrıntı ve Kardo'da kalan 8 POS-5 bloğu §9'da.

> **Ana dal birleşimi.** §8 ve §9 farklı kod sürümlerinin oylamalarıdır.
> Ortak bloklar var, kazanımlar toplanmaz. D·E7'de bekleyen marş F7'yi,
> hızlı ödemeyi ve sunucuda kısmi ödemeyi de durduruyor. A·P-87'de çekmece
> başarılı ödemeye, E·S-02'de karekod bekleyen ödemeye bağlandı. Kanıtlar
> `PaymentScreen.test.tsx`, `pos-kitchen-isolation.e2e-spec.ts` ve
> `pos-display.e2e-spec.ts` dosyalarında. Veritabanı testleri henüz koşulmadı.
> Birleşik sürüm için yeni oy verilmedi.

## 0. Okuma kılavuzu

### Kaynaklar

- **Kardo canlı inceleme:** `origin/kardo-canli-inceleme:docs/kardo-inceleme/`.
  Atıf biçimi `K pos/12:110` (dosya:satır). İçerik: `00-site-semasi.md`,
  `ozet-pos-asamalari.md`, `pos/01…13`. `10` PIN kabuğu, `11` iç ekranlar,
  `12` canlı denenen adisyon ve ödeme, `13` REA incelemesi.
- **Kardo kayıtları:** `origin/kardo-kayitlari:docs/kardo-kayitlari/`. Atıf
  biçimi `KK yeni-panel/01-pos-menu.md:45` ya da kısaca `KK 01:45`. Eşleşme
  tablosu `site-semasi-eslesme.md` için kısaltma `ESL:58`; satır numaraları o
  dosyanınkidir.
- **Kod, dal dal:**

  | Dal | İçerik | Durum |
  | --- | --- | --- |
  | `origin/main` (`ef220f0`) | POS-1 (#101), POS-2 (#104) | birleşti |
  | `origin/pos/01b-katalog-ekleri` | POS-1b | PR #105, açık |
  | `origin/pos/02b-secenek-ekleri` | POS-2b, 1b'yi de içerir | PR #107, açık |
  | `origin/pos/03-masalar` | POS-3; 1b ve 2b'yi içermez | PR #106, açık |

  Üç açık dal da `4e71056` üstüne açılmış.
  Alt bloklarda geçen `wt-01b…`, `wt-02b…` ve `wt-03…` kısaltmaları
  sırasıyla bu üç açık dalın çalışma kopyalarıdır; `W/` ve `A/` önekleri 1.C'nin
  başında açıklanmıştır. `pos/03b-birlesim` ve
  `pos/04-islemler` uzakta yoktu (§5).
- **Bizim belgeler:** `docs/pos-plan.md`, `docs/pos-1.md` ve `docs/pos-2.md`
  (main); `docs/pos-1b.md` ve `docs/pos-2b.md` (kendi dallarında);
  `docs/pos-3.md` (POS-3 dalında).

### Yöntem

İnceleme beş bağımsız kod okumasına bölündü (1.A…1.E). "VAR" yalnız kodda
görülen kanıta verildi: API ucu, ekran bileşeni ve varsa testin adı. Belgede
yazıp kodda bulunmayan madde VAR sayılmadı; bunlar ilgili bölümün
"belgede yazıp kodda bulunamayanlar" listesine yazıldı.

Kullanılabilirlik değerlendirmesi bileşen kodu ve bileşen testlerinden
çıkarıldı. **Ekranlara gerçek tarayıcıda bakılmadı**, testler bu iş için
koşulmadı. Kardo'nun kodu kopyalanmadı, canlı sitesine girilmedi; yalnız
kayıtlara atıf yapıldı.

### Durum etiketleri (her Kardo maddesi için)

| Etiket | Anlamı |
| --- | --- |
| **VAR** | Kodda doğrulandı. |
| **KISMİ** | Bir kısmı var; eksik kalan yazılı. |
| **EKSİK** | Kodda yok, planda da yok ya da belirsiz. |
| **PLANLI (POS-n)** | Kodda yok, `docs/pos-plan.md`'de o aşamaya yazılı. |

### Oylama kuralı (her sayfa için "bugün kazanan")

| Sonuç | Koşul |
| --- | --- |
| **biz** | Sayfanın bütün Kardo maddeleri VAR ve kodda görünür en az bir fazlamız var. |
| **berabere** | Bütün maddeler VAR ama görünür fazlamız yok. |
| **Kardo** | En az bir Kardo maddesi KISMİ, EKSİK ya da PLANLI. |

Kural bilerek katıdır. Fazlamız ne kadar çok olursa olsun, tek bir eksik madde
sayfayı Kardo'ya verir. Bir bloğun durumu açık bir dala dayanıyorsa blokta
yazılıdır. 1.A ve 1.B açık PR'ları birleşmiş sayar ve main'e göre durumu ayrıca
verir. 1.C'nin tamamı PR #106'ya dayanır.

### Kapsam

Kapsamda olanlar:

- Kardo'nun satış ekranına bağlı her panel sayfası, satış ekranı ekranı,
  penceresi, ayar grubu, yetki grubu ve raporu.
- ESL'nin "[POS'a bağlı]" işaretli 64 açık satırının hepsi.
- ESL'de "var" sayılmış ama satış ekranının veri ürettiği ★ sayfalar (19 ESL
  satırı; 1.D bölüm B ve R).
- ESL'de satırı olmayan sayfalar ve ekranlar: kasa açma geçmişi, istasyonlar,
  teslimat ayarları, paket siparişler, POS cihazları, TSM ve satış ekranının
  iç ekranları.

Kapsam dışı: ESL'nin geri kalan **148 satırı**. Bunların 137'si "var", 10'u
POS'a bağlı olmayan açık satır, 1'i kapsam dışıdır. Hesap: 231 − 64 − 19.
Liste için `ESL` "Sayılar" bölümüne bakın (`site-semasi-eslesme.md:483-503`).

## 1. Sayfa ve modül çizelgesi

### 1.0 Özet tablo

Tabloda her Kardo sayfası, ekranı, penceresi ve ayar grubu bir satırdır.
Ayrıntı 1.A…1.E bloklarında. Her blokta aynı başlıklar var:

- Kardo kaynağı (dosya:satır);
- Kardo özellikleri, madde madde ve her biri için durum (VAR / KISMİ / EKSİK /
  PLANLI);
- bizdeki karşılık (ekran ya da uç yolu, dal);
- bizdeki fazlası, kodda doğrulanmış;
- bugün kim kazanır ve neden;
- kazanmak için gereken somut işler;
- kullanılabilirlik notları.

Kimliğin harfi incelemeyi gösterir:

| Harf | İnceleme | Dayandığı kod |
| --- | --- | --- |
| A | POS-1/1b | main + #105 |
| B | POS-2/2b | main + #107 |
| C | POS-3 | #106 |
| D | POS-4/5/8 sayfaları | bugünkü main |
| E | POS-6/7/9/10 sayfaları | bugünkü main |

"Aşama" sütunu, sayfanın kapandığı ya da kapanacağı aşamadır.

> **POS-5 güncellemesi (pos/05-odeme):** POS-5 bloklarının satırları koda bakılarak
> yeniden oylandı; değişen satırlarda "(POS-5 ile güncellendi)" yazar. Öteki satırlar
> ilk hâliyle duruyor; dal sonuçları §8 ve §9’da.

| # | Kimlik | Kardo sayfası / ekranı | Aşama | Bugün kazanan |
| --- | --- | --- | --- | --- |
| 1 | A·P-45 | Satış Ekranına Git | POS-1/1b | biz |
| 2 | A·P-54 | Menü Yönetimi (kategori ağacı, liste görünümü) | POS-1/1b | Kardo |
| 3 | A·P-54F | Kategori Ekle / Düzenle formu | POS-1/1b | Kardo |
| 4 | A·P-55 | Menü Yönetimi — POS görünümü (ızgara) | POS-1/1b | biz (D1b) |
| 5 | A·P-56 | Menü Yönetimi — arşiv dahil | POS-1/1b | biz (D1b) |
| 6 | A·P-57 | Kategori detayı | POS-1/1b | biz (D1b) |
| 7 | A·P-58 | Ürün detayı (kartlar) | POS-1/1b | Kardo |
| 8 | A·P-58F | Ürün düzenleme formu | POS-1/1b | Kardo |
| 9 | A·P-60 | Toplu Fiyat Düzenle | POS-1/1b | biz (+D1b-3 geri alma) |
| 10 | A·P-61 | Excel ile Toplu Fiyat Güncelleme | POS-1/1b | biz |
| 11 | A·P-87 | Ödeme Yöntemleri | POS-1/1b | Kardo (POS-5 sonrası da; §9) |
| 12 | A·P-88 | Ödeme Yöntemleri — arşiv dahil | POS-1/1b | biz |
| 13 | A·P-97 | Tanımlı Cihazlar | POS-1/1b | biz |
| 14 | A·P-129 | Personel detayı › Hesap ayarları (satış ekranı PIN'i) | POS-1/1b | Kardo |
| 15 | A·P-169 | Ürün KDV oranları (ÖKC sırası) — bugünkü durum | POS-1/1b | Kardo |
| 16 | A·S-01 | PIN ekranı | POS-1/1b | Kardo |
| 17 | A·S-02 | Kabuk (üst/alt çubuk, sekmeler, sürüm, bağlantı, yenileme) | POS-1/1b | Kardo |
| 18 | A·S-03 | ⋮ menü (PIN öncesi 5, PIN sonrası 8 öğe) | POS-1/1b | Kardo |
| 19 | A·S-04 | Terminal Ayarları (POS-1'deki terminal) | POS-1/1b | Kardo |
| 20 | A·S-05 | Hızlı satış (masasız) ekranı | POS-1/1b | biz |
| 21 | A·S-06 | Adisyon ekranı: ürün ızgarası, kategori, arama, ekran klavyesi | POS-1/1b | Kardo |
| 22 | A·S-07 | Adisyon başlığı (kişi, açılış, masa süresi, son sipariş, ürün adedi) | POS-1/1b | Kardo |
| 23 | A·S-08 | Ürün detay penceresi (not, ön tanımlı not, adet) | POS-1/1b | biz (D1a) |
| 24 | A·S-09 | Toplu giriş (Kardo 25 sınırı) | POS-1/1b | biz |
| 25 | A·S-10 | Kg / tartı | POS-1/1b | Kardo |
| 26 | A·S-11 | Önceki Adisyonlar (`/receipt_history`) | POS-1/1b | biz (D1a, POS-5 ve POS-6) |
| 27 | A·S-12 | Tek dokunuşla tam ödeme (payAllWithPm) | POS-1/1b | biz (D1a ve POS-5) |
| 28 | A·S-13 | Ödeme penceresi (POS-1 bugünkü hâli; asıl ödeme POS-5) | POS-1/1b | biz (POS-5 ile güncellendi) |
| 29 | A·S-14 | Otomatik kilit / sipariş sonrası yönlendirme / paroladan sonra açılacak sayfa | POS-1/1b | Kardo |
| 30 | A·S-15 | Tercihler (diller) | POS-1/1b | Kardo |
| 31 | B·P59 | Ürün detayı — Menü ürünü (set menü) hâli | POS-2/2b | biz (d1c) |
| 32 | B·P59b | Ürün detayında opsiyon kartları (ürüne özel opsiyon, zorunlu/isteğe bağlı bağlama) | POS-2/2b | biz |
| 33 | B·P65 | Ürün Opsiyonları (liste) | POS-2/2b | biz (d1c) |
| 34 | B·P66 | Ürün Opsiyonları — sekme/arşiv görünümü | POS-2/2b | biz (d1c) |
| 35 | B·P67 | Ürün opsiyonu detayı | POS-2/2b | biz (d1c) |
| 36 | B·P68 | Menü Slotları | POS-2/2b | biz (d1c) |
| 37 | B·P69 | Menü Slotları — arşiv dahil | POS-2/2b | biz (d1c) |
| 38 | B·P70 | Menü slotu detayı | POS-2/2b | biz (d1c) |
| 39 | B·P90 | Ön Tanımlı Notlar | POS-2/2b | biz (d1c) |
| 40 | B·P91 | Ön Tanımlı Notlar — arşiv dahil | POS-2/2b | biz (d1c) |
| 41 | B·R267 | Seçim Grubu Satış Raporları | POS-2/2b | biz (d1c) |
| 42 | B·R268 | Ürün Opsiyonu Raporları | POS-2/2b | biz (d1c) |
| 43 | B·R269 | Menü Bileşeni Satış Raporları | POS-2/2b | biz (d1c) |
| 44 | B·R270 | Opsiyon Raporları (tanım envanteri) | POS-2/2b | biz |
| 45 | B·REA | REA'dan çıkan menü yolları | POS-2/2b | Kardo (yolun anlamı doğrulanamadı) |
| 46 | B·A1 | İşletme ayarlarından POS-2'ye düşenler | POS-2/2b | Kardo (POS-6) |
| 47 | B·S1 | Opsiyon / varyant seçim penceresi | POS-2/2b | biz |
| 48 | B·S2 | Menü ürünü (slot) seçim penceresi | POS-2/2b | biz (d1c) |
| 49 | B·S3 | Ürün detay penceresi notu ve ön tanımlı notlar | POS-2/2b | Kardo (mutfak ve bar fişi) |
| 50 | B·S4 | Adisyon notu | POS-2/2b | biz (d1c + POS-4) |
| 51 | B·S5 | Barkodla ürün ve porsiyon ekleme | POS-2/2b | biz (d1c) |
| 52 | B·S6 | Porsiyon kavramı | POS-2/2b | biz |
| 53 | B·S7 | Opsiyon düzeyinde tükendi | POS-2/2b | biz (POS-3) |
| 54 | B·S8 | Marş (kurs) atama | POS-2/2b | Kardo (POS-6) |
| 55 | C·P3-01 | Bölümler / Masalar listesi (`/venue/sections`) | POS-3 | biz (geriye dönük) |
| 56 | C·P3-02 | Bölümler — arşiv dahil (`?show_archive=true`) | POS-3 | biz |
| 57 | C·P3-03 | Bölüm detayı (masalar) (`/venue/sections/:id`) | POS-3 | biz (geriye dönük) |
| 58 | C·P3-04 | Kroki tasarımcısı (`/venue/sections/:id/designer`) | POS-3 | biz (geriye dönük) |
| 59 | C·P3-05 | Masa Renkleri (zamanlayıcılar) (`/pos-settings/table-color-timers`) | POS-3 | biz (geriye dönük) |
| 60 | C·P3-06 | İşletme Ayarları — Genel (masa / akış / adisyon / kilit anahtarları) | POS-3 | Kardo |
| 61 | C·P3-07 | Rol / yetki: masa kilidini devralma, tükendi yönetme (K pos/07) | POS-3 | biz |
| 62 | C·P3-08 | Satış ekranı — Masalar ekranı | POS-3 | biz |
| 63 | C·P3-09 | Masa / adisyon ⋮ menüsü | POS-3 | Kardo (§8: isim verme D3-7 ile tamamlandı, çekmece POS-6/8) |
| 64 | C·P3-10 | Müşteri bilgisi penceresi (masa açılışı) | POS-3 | biz |
| 65 | C·P3-11 | Masa kilidi, zorla devralma, personel kilidi, "masa devralındı" | POS-3 | biz |
| 66 | C·P3-12 | Çoklu adisyon | POS-3 | biz |
| 67 | C·P3-13 | "Benim masalarım" | POS-3 | biz |
| 68 | C·P3-14 | Canlı güncelleme ve bağlantı göstergesi | POS-3 | biz |
| 69 | C·P3-15 | Ürün Satış Durumu (tükendi) ekranı | POS-3 | biz |
| 70 | C·P3-16 | Masa renk zamanlayıcısı (satış ekranında) | POS-3 | Kardo |
| 71 | C·P3-17 | Uzun açık / negatif adisyon işareti | POS-3 | biz |
| 72 | C·P3-18 | Terminal türleri ve köprü terminal ("Terminal Ayarları") | POS-3 | Kardo |
| 73 | C·P3-19 | El terminali / sipariş terminali | POS-3 | biz |
| 74 | D·P1 | POS Onay Talepleri (`/pos-action-requests`) — ESL 32 | POS-4/5/8 | Kardo (§8: bekleyen talep POS-10) |
| 75 | D·P2 | POS Onayları ayarı (`/settings/pos-approvals`) — ESL 296 | POS-4/5/8 | Kardo (POS-5 sonrası da; §9) |
| 76 | D·P3 | Kampanyalar (`/campaigns/pos-campaigns`) — ESL 81 | POS-4/5/8 | biz (§8, POS-4b) |
| 77 | D·P4 | Kampanya detayı (koşullar) — ESL 82 | POS-4/5/8 | biz (§8, POS-4b) |
| 78 | D·P5 | Happy Hour (`/discounts/happy-hours`) — ESL 83 | POS-4/5/8 | biz (§8, POS-4b) |
| 79 | D·P6 | Süreli İndirimler (`/discounts/timed-discounts`) — ESL 84 | POS-4/5/8 | biz (§8, POS-4) |
| 80 | D·P7 | İndirim Türleri (+ arşiv) (`/pos-settings/discount-types`) — ESL 85-86 | POS-4/5/8 | biz (§8, POS-4) |
| 81 | D·P8 | Cari Hesap / Müşteriler (`/customers`) — ESL 36 | POS-4/5/8 | biz (POS-5 ile güncellendi) |
| 82 | D·P9 | POS müşterisi detayı — ESL 37 | POS-4/5/8 | biz (POS-5 ile güncellendi) |
| 83 | D·P10 | Personel İndirimleri (`/staff-discounts`) — ESL 39 | POS-4/5/8 | biz (POS-5 ile güncellendi) |
| 84 | D·P11 | Personel Ürün Puanları (+ kategori süzgeci) (`/products/staff-points`) — ESL 154-155 | POS-4/5/8 | Kardo (POS-5 sonrası da; §9) |
| 85 | D·P12 | İkram ve Personel — Personel sekmesi (`?kind=staff`) — ESL 283 | POS-4/5/8 | biz (POS-5 ile güncellendi) |
| 86 | D·P13 | Puan ile Satışlar (`/reports/point-sales`) — ESL 285 | POS-4/5/8 | biz (POS-5 ile güncellendi) |
| 87 | D·P14 | Adisyon Detayı (panelden ödeme, kapatma, kalem kaldırma) — ESL 163 | POS-4/5/8 | biz (POS-5 ile güncellendi) |
| 88 | D·P15 | Loyalty Ürünleri (`/loyalty/products`) — ESL 240 | POS-4/5/8 | biz (POS-5 ile güncellendi) |
| 89 | D·S1 | Adisyonlar (+ açık süzgeci) (`/accounting/receipts`) — ESL 161-162 | POS-4/5/8 | biz (POS-5 ile güncellendi) |
| 90 | D·S2 | Hesaplar (günlük özet) (`/accounting/daily-summary`) — ESL 164-165 | POS-4/5/8 | biz (POS-5 ile güncellendi) |
| 91 | D·S3 | Ödemeler (`/accounting/transactions`) — ESL 167 | POS-4/5/8 | biz (POS-5 ile güncellendi) |
| 92 | D·S4 | Tutar hatalı adisyonlar (`/accounting/receipt-amount-mismatches`) — ESL 168 | POS-4/5/8 | Kardo (POS-5 sonrası da; §9) |
| 93 | D·S5 | Kasa Kapanışları (+ bankalar, onay/düzenle/sil yetkileri) (`/accounting/register-closings`) — ESL 195-196 | POS-4/5/8 | Kardo |
| 94 | D·S6 | Kasa açma geçmişi (`/staff/register-opening-logs`) — ESL'de satır yok | POS-4/5/8 | Kardo |
| 95 | D·S7 | Roller — POS işlem yetkileri (`/settings/staff-roles`) — ESL 133 | POS-4/5/8 | Kardo (POS-5 sonrası da; §9) |
| 96 | D·S8 | Atık ürünler (`/stock/wasted-products`, + toplu) — ESL 226-227 | POS-4/5/8 | biz (§8, POS-4) |
| 97 | D·R1 | İptal edilen (silinen) ürünler raporu (`/reports/removed-products`) — ESL 271 | POS-4/5/8 | biz (§8, POS-4) |
| 98 | D·R2 | Fiyat değişiklikleri raporu (`/reports/price-changes`) — ESL 272 | POS-4/5/8 | biz (§8, POS-4) |
| 99 | D·R3 | İkramlar raporu (`/reports/complimentary-items`) — ESL 282 | POS-4/5/8 | biz (§8, POS-4) |
| 100 | D·R4 | İndirim özeti (`/reports/discount-summary`) — ESL 281 | POS-4/5/8 | biz (§8, POS-4) |
| 101 | D·R5 | Kuver özeti (`/reports/couvert-summary`) — ESL 262 | POS-4/5/8 | Kardo |
| 102 | D·R6 | Masa özeti (`/reports/table-summary`) — ESL 264 | POS-4/5/8 | Kardo |
| 103 | D·R7 | Personel satış özeti (`/reports/staff-sales-summary`) — ESL 284 | POS-4/5/8 | Kardo |
| 104 | D·R8 | Kasa gider özeti (`/reports/register-expense-summary`) — ESL 280 | POS-4/5/8 | Kardo |
| 105 | D·A1 | İşletme ayarları — "Ödeme" (7) | POS-4/5/8 | Kardo (POS-5 sonrası da; §9) |
| 106 | D·A2 | İşletme ayarları — "Notlar" (5) | POS-4/5/8 | Kardo (§8: `note_visible_on_print` POS-6) |
| 107 | D·A3 | İşletme ayarları — "Servis Ücreti" (3) | POS-4/5/8 | biz (§8, POS-4b) |
| 108 | D·E1 | Kalem menüsü (İkram, İptal, Atık, İndirim Yap, Ürünleri Taşı) | POS-4/5/8 | Kardo (§8: ödenmiş kalem POS-5) |
| 109 | D·E2 | Adisyon menüsü (İsim ver, Masa taşı, Personele ata, Masa birleştir, Çekmece aç, Müşteri sayısı, adisyon notu, Loyalty Kullan—Barkod) | POS-4/5/8 | Kardo (§8: D3-7 tamamlandı, POS-5, POS-6/8, POS-9 kaldı) |
| 110 | D·E3 | Taşıma / birleştirme akışı | POS-4/5/8 | biz (§8, POS-4) |
| 111 | D·E4 | Fiyat değişikliği (satış ekranında) | POS-4/5/8 | biz (§8, POS-4b) |
| 112 | D·E5 | Kampanya seçimi (satış ekranında) | POS-4/5/8 | biz (§8, POS-4b) |
| 113 | D·E6 | Adisyon iptali (çöp kutusu) | POS-4/5/8 | Kardo (§8: kısmi ödeme ve iade POS-5) |
| 114 | D·E7 | Ödeme ekranı (tuş takımı, 1/2…1/n, kalem bazlı bölme, Seçilen/Ödenen/Kalan/Toplam, ödeme geçmişi, kalan 0'da masa kapanır, payAllWithPm) | POS-4/5/8 | Kardo (POS-5 sonrası da; §9) |
| 115 | D·E8 | Nakit penceresi (para üstü, 100/150/200 hızlı) | POS-4/5/8 | biz (POS-5 sonrası da) |
| 116 | D·E9 | Diğer ödeme türleri (kart, ödenmez, mobil, online, kapıda, Halkbank QR, bahşiş, iade) | POS-4/5/8 | Kardo (POS-5 sonrası da; §9) |
| 117 | D·E10 | Cari ekranı (`/running_accounts`) | POS-4/5/8 | biz (POS-5 ile güncellendi) |
| 118 | D·E11 | Kasa kapanışı ekranı (POS içinde) | POS-4/5/8 | Kardo |
| 119 | D·E12 | Giderler ekranı (POS) | POS-4/5/8 | Kardo |
| 120 | D·E13 | Raporlar ekranı (POS) | POS-4/5/8 | Kardo |
| 121 | D·E14 | Kasa başlatma (açılış tutarı) | POS-4/5/8 | Kardo |
| 122 | D·E15 | X / Z raporu | POS-4/5/8 | Kardo |
| 123 | E·P-01 | Barkod Etiketleri (`/products/barcode-labels`) | POS-6/7/9/10 | Kardo |
| 124 | E·P-02 | Yazıcılar (+ arşiv) (`/pos-settings/printers`, `?show_archive=true`) | POS-6/7/9/10 | Kardo |
| 125 | E·P-03 | İstasyonlar (`stations` + `seed_defaults`) | POS-6/7/9/10 | Kardo |
| 126 | E·P-04 | Numaratör Ekranları (`/pos-settings/order-status-boards`) | POS-6/7/9/10 | Kardo |
| 127 | E·P-05 | Numaratör TV ekranı (gizli anahtarlı TV sayfası; ESL 101 ve 11.1 ek satırı 317) | POS-6/7/9/10 | Kardo |
| 128 | E·P-06 | Fiş Şablonları listesi + Rapor fişi editörü (`/pos-settings/receipt-templates`, `/<id>`) | POS-6/7/9/10 | Kardo |
| 129 | E·P-07 | Adisyon fişi ve Mutfak fişi düzenleyicisi (ESL 314-315) | POS-6/7/9/10 | Kardo |
| 130 | E·P-08 | Arka Ekran Slider (+ `kiosk_sliders`) (`/pos-settings/pay-screen-sliders`) | POS-6/7/9/10 | Kardo |
| 131 | E·P-09 | Paket Servis Adresleri (`/delivery-addresses`) | POS-6/7/9/10 | Kardo |
| 132 | E·P-10 | QR Menü › Menüler (`/pos-settings/qr-menu`) | POS-6/7/9/10 | Kardo |
| 133 | E·P-11 | QR Menü › QR Ayarları (`/pos-settings/qr-menu/settings`) | POS-6/7/9/10 | Kardo |
| 134 | E·P-12 | QR Menü › QR Raporları (`/pos-settings/qr-menu/reports`) | POS-6/7/9/10 | Kardo |
| 135 | E·P-13 | Teslimat ayarları (`/integrations/delivery-settings`) | POS-6/7/9/10 | Kardo |
| 136 | E·P-14 | Paket siparişler (`/integrations/delivery-requests`, `delivery_requests` +stats) | POS-6/7/9/10 | Kardo |
| 137 | E·P-15 | POS Cihazları / Terminaller (`/pos-settings/pos-devices`) | POS-6/7/9/10 | Kardo |
| 138 | E·P-16 | TSM Ayarları (`/pos-settings/tsm-configs`) | POS-6/7/9/10 | Kardo |
| 139 | E·P-17 | e-Fatura / muhasebe entegrasyonları (Paraşüt, WeFact, WEGS) — POS satış belgesi açısından | POS-6/7/9/10 | Kardo |
| 140 | E·P-18 | Ürün KDV Oranları — ÖKC sırası (`/accounting/product-pos-types`) | POS-6/7/9/10 | Kardo |
| 141 | E·P-19 | Mobil Menü (`/pos-settings/mobile-menu`) | POS-6/7/9/10 | Kardo |
| 142 | E·A-01 | İşletme ayarları › Yazdırma (14 anahtar + "Hızlı satışta ürün yazdır") | POS-6/7/9/10 | Kardo |
| 143 | E·A-02 | İşletme ayarları › Genel bölümünden POS-6/7/9/10 anahtarları ve Wi-Fi şifreleri | POS-6/7/9/10 | Kardo |
| 144 | E·S-01 | Mutfak Ekranı (`/kitchen-display`) | POS-6/7/9/10 | Kardo |
| 145 | E·S-02 | Müşteri Ekranı (`/customer-display`) | POS-6/7/9/10 | Kardo |
| 146 | E·S-03 | Paket Servis (`/orders`) | POS-6/7/9/10 | Kardo |
| 147 | E·S-04 | Görevler (POS alt menüsü, `/todos`) | POS-6/7/9/10 | Kardo |
| 148 | E·S-05 | QR Mesailer (POS alt menüsü, `/shifts`: Personel, Mesai, Giriş, Çıkış, Mola) | POS-6/7/9/10 | Kardo |
| 149 | E·S-06 | Yazdırma kuyruğu (`print_jobs`, `JoinDevice`, 3 sn yeniden deneme, ana uygulama yoksa beklemede) | POS-6/7/9/10 | Kardo |
| 150 | E·S-07 | ÖKC akışları | POS-6/7/9/10 | Kardo |
| 151 | E·S-08 | Uzaktan onay — satış ekranı tarafı | POS-6/7/9/10 | Kardo |
| 152 | E·S-09 | Çevrimdışı çalışma | POS-6/7/9/10 | biz |
| 153 | E·S-10 | Garson çağırma / Wi-Fi zili | POS-6/7/9/10 | Kardo |
| 154 | E·S-11 | QR ile giriş (PIN ekranında süreli QR) | POS-6/7/9/10 | Kardo |
| 155 | E·S-12 | Sürüm güncelleme uyarısı | POS-6/7/9/10 | Kardo |
| 156 | E·S-13 | El terminali / mobil POS (garson telefonu) | POS-6/7/9/10 | Kardo |
| 157 | E·S-14 | Kiosk (self servis sipariş) | POS-6/7/9/10 | Kardo |

### 1.A POS-1 ve POS-1b (main + #105)


İnceleme A. Yalnız okundu; depo değişmedi. Dallar: **main** = çalışma ağacı (ef220f0, POS-1 + POS-2), **1b** = `origin/pos/01b-katalog-ekleri` (POS-1b; 2b dalı da 1b'yi içerir). Kod atıfları main için `apps/...:satır`, 1b için `(1b) apps/...:satır`. Kardo atıfları: `K pos/NN:satır` (kardo-canli-inceleme), `KK yeni-panel/NN:satır`, `KK ESL:satır` (= `site-semasi-eslesme.md` satırı).

Durum ölçütü: VAR = uç + ekran (testi varsa adı). "1b'de VAR" maddeleri **main'de yoktur**; 1b henüz birleşmedi (main 4e71056 üstüne açık dal).

Ortak not (dokunuş): Kardo'nun **masasız hızlı satışı canlı görülmedi** (yalnız ayarı var: K pos/06:11). Kardo sayıları masalı akıştan (K pos/12:23-52) ve paket çözümlemesinden (K pos/13:40) çıkarıldı.

---

#### Panel sayfaları

##### A·P-45 Satış Ekranına Git
- Kaynak: KK ESL:45; KK yeni-panel/03-pos-cihaz-qr-satis-ekrani.md:52-57; K pos/09:4-6
- Kardo özellikleri ve bizdeki durum:
  - Kenar çubuğunda satış ekranına geçiş düğmesi — **VAR** — main `apps/web/src/pages/panel/pos/posNav.tsx:17` ("Satış ekranını aç" → `/satis`), `PosMyPinPage.tsx:53`; test `posPanel.test.tsx` "menü izne ve modüle göre görünür"
  - Geçişte ikinci kez e-posta/şifre istenmez — **VAR** — `/satis` aynı alan adında, panel kabuğu dışında (`apps/web/src/pages/pos/routes.tsx:45`); cihaz anahtarı + PIN (`PosScreenPage.tsx:80-209`); panelden "Bu cihazı terminal yap" kodsuz eşler (`PosTerminalsPage.tsx:78,156,188`, `POST /pos/terminals/pair-here`); test `posPanel.test.tsx` "\"Bu cihazı terminal yap\" cihaz anahtarını saklar ve satış ekranını açar", e2e `pos-terminal` "bu cihazı terminal yap: anahtar yanıtta bir kez döner"
- Bizdeki fazlası: Kardo eski alan adına ve ayrı girişe atıyor (KK 03:54); bizde aynı uygulama, aynı oturum, modül kapalıysa menü gizli (`posNav.tsx:1-4`).
- Bugün kazanan: **biz** — Kardo'nun tek maddesi var, üstüne tek alan adı ve kodsuz eşleme.
- Kazanmak için iş: yok.
- Kullanılabilirlik: menüde tek satır; eşlenmemiş cihazda `/satis` önce eşleme ekranı açar (1 ek adım). Erişilebilir ad ve arama anahtar sözcükleri var (`posNav.tsx:17`).

##### A·P-54 Menü Yönetimi (kategori ağacı, liste görünümü)
- Kaynak: KK ESL:54; KK yeni-panel/01-pos-menu.md:8-30; K pos/01:5-8
- Kardo özellikleri ve bizdeki durum:
  - İki seviyeli kategori ağacı (ana › alt), girintili — **VAR (1b)** — (1b) `apps/web/src/pages/panel/pos/PosCatalogPage.tsx:278-404` (`categoryTree`, `↳`), API `parentId` tek seviye (1b `docs/pos-1b.md:20-25`); test (1b) `posCatalogExtras.test.tsx` "alt kategoriler girintili, gizliler işaretli; alt kategori eklenir", e2e `pos-catalog-extras` "alt kategori tek seviye…". main: düz liste.
  - Sürükle-bırak sıralama (klavyeyle Boşluk) — **VAR (D1-7)** — kategoriler kökler arasında ve üstün içinde sürükle + klavye (`apps/web/src/pages/panel/pos/PosCatalogPage.tsx` `CategoriesCard`/`ChildCategories`, `useSortable`); test `posCatalogExtras.test.tsx` "…kardeşler arasında sıralanır", `posPanel.test.tsx` "kategorileri sıralar". Eski durum: **KISMİ** — ürünlerde sürükle + klavye (main `PosCatalogPage.tsx:412` `useSortable`; `Sortable.tsx`), kategorilerde yalnız yukarı/aşağı okları ((1b) `PosCatalogPage.tsx:336-340`; main `:261`); `PUT /pos/menu/categories/order`, test `posPanel.test.tsx` "kategorileri sıralar" — kategori sürüklemesi yok
  - Satırda göz simgesi (POS'ta göster/gizle ya da ürünleri görüntüle) — **VAR (D1-7)** — kategori satırında "satış ekranında göster", ürün satırında "Satışta" anahtarı (`PosCatalogPage.tsx` `CategoryRow`, `ItemList`); test `posCatalogD1b.test.tsx` "satırda \"Satışta\" anahtarı…", "kategori: satırda …". Eski durum: **KISMİ** — "Satış ekranında göster" yalnız kategori penceresinde ((1b) `PosCatalogPage.tsx:464`), listede "satış ekranında gizli" yazısı; ürünün "Satışta" anahtarı ürün penceresinde ((1b) `:1011`). Satırda tek dokunuşla aç/kapa yok
  - "Kategori veya ürün ara" — **VAR (D1-7)** — arama kategori ve üst kategori adına, ek barkodlara genişler (`apps/web/src/lib/posD1b.ts` `matchesCatalogSearch`); test `posCatalogD1b.test.tsx` "arama kategori adına genişler". Eski durum: **KISMİ** — ürün araması ad/kod/barkod ((1b) `PosCatalogPage.tsx:210`, main `:~160`); kategori adında arama yok
  - Arşivi göster anahtarı — **VAR** — main `PosCatalogPage.tsx:168` ("Arşivdekileri göster"), arşivdeki kategoriler kartın altında ((1b) `:374-390`)
  - Satır ⋯: Düzenle / Kopyala / Arşivle (onaylı) — **VAR (D1-5, D1-7)** — ⋯ menüsü (`CatalogD1b.tsx` `RowMenu`), kopya `POST /pos/menu/items/:id/copy`, `POST /pos/menu/categories/:id/copy` (`apps/api/src/pos/catalog-d1b.service.ts`), arşivde 5 sn "Geri al" (`useArchiveUndo`); e2e `pos-catalog-d1b` "ürün kopyası…", "kategori kopyası…", test `posCatalogD1b.test.tsx`. Eski durum: **KISMİ** — Düzenle ve Arşivle var (kategori: pencerede `:487-492`; ürün: satırda `:579`), **Kopyala yok** (kategori ve ürün); arşivlemede onay penceresi yok (yerine "Geri al")
  - İşlemler › Değişiklikleri POS'a Aktar — **VAR** (bilinçli farklı) — elle yayın yok; satış paketi ETag ile 60 sn'de bir ve odakta tazelenir (`apps/web/src/pages/pos/hooks.ts:55-107`, `GET /pos/menu/terminal`); e2e `pos-quick-sale` "…ETag ile 304"; plan `docs/pos-plan.md:1178`
  - İşlemler › Excele Aktar — **VAR (1b)** — fiyat listesi xlsx/csv `GET /pos/menu/price-list` ((1b) `ExcelPriceDialog.tsx`); tam menü ağacı dökümü değil
  - İşlemler › Toplu Fiyat Düzenle — **VAR (1b)** — bkz. P-60
  - İşlemler › Excel ile Toplu Fiyat — **VAR (1b)** — bkz. P-61
  - İşlemler › Barkod Etiketleri (A4 / 60×40 PDF) — **PLANLI (POS-6)** — `docs/pos-plan.md:281, 689, 1004`
  - İşlemler › Tekrarlanan Barkodlar — **VAR (1b)** (önleyici) — aynı barkod iki üründe olamaz `409 BARCODE_TAKEN` (asıl + ek + porsiyon tek ad alanı); e2e `pos-catalog-extras` "ek barkod: … aynı barkod iki üründe olamaz (409 BARCODE_TAKEN)". Ayrı rapor ekranı gerekmiyor
  - İşlemler › Ürün Rapor Grupları — **VAR** — rapor kategorisi (kategori ve ürün formunda) ((1b) `PosCatalogPage.tsx:470-482, 1000`); plan KP-84 (a)
  - "Kategori Ekle" çekmecesi + "Kategori oluşturuldu" — **VAR** — bkz. P-54F
  - Başlıkta toplam sayı "(N)" — **VAR** — "Satıştaki ürün" ve kategori sayısı kutucukları ((1b) `PosCatalogPage.tsx:194`)
  - "Rehber · 2 dk" — **VAR (D1b)** — `CatalogGuide` altı adımda kurulumu anlatır. `posCatalogD1b.test.tsx` rehberden kategori açmayı ve kayıt bildirimini sınar.
- Bizdeki fazlası: ortalama kâr marjı ve "reçetesi olmayan" sayaçları ((1b) `:194-200`, main aynı), satırda maliyet/marj rozeti, "Kasadan gelen ürünleri içe al" (`POST /pos/menu/import`, e2e `pos-catalog` "kasadan gelmiş ürünler kataloğa içe alınır"), şube fiyatı düğmesi (`:569`).
- Bugün kazanan: **Kardo** (yalnız PLANLI barkod etiketi, POS-6) — diğer bütün maddeler D1b'de VAR; fazla: 30 gün adet/pay sütunu, arşivde Geri al, kopyada şube fiyatları ve ileri tarihli fiyatlar. POS-6 birleşince **biz**.
- Kalan iş KP-75 barkod etiketi (POS-6). D1-5 ve D1-7 için `posPanel.test.tsx` hem okları hem klavye sıralamasını, `posCatalogD1b.test.tsx` satır işlemlerini sınar.
- Kullanılabilirlik: 1b'de üç sekme (Ürünler / Toplu fiyat / Satış ekranı görünümü; URL `?gorunum=`) — ekran yoğun ama kartlı. Yükleniyor `Loading`, hata `ErrorAlert`, boş `EmptyState` ("Katalogda ürün yok" + içe al düğmesi). Kategori sıralama okları `size="small"` IconButton (~30 px): dokunmatik için küçük. Sürükle tutamağı klavyeyle Boşluk/oklar (yardım metni `:229`). aria-label'lar her düğmede ("X yukarı taşı", "X ürününü arşivle").

##### A·P-54F Kategori Ekle / Düzenle formu
- Kaynak: KK yeni-panel/01-pos-menu.md:32-44, 234
- Kardo özellikleri ve bizdeki durum:
  - Kategori adı ve dil seçici — **VAR (1b, D1b-5)** — Türkçe ad ve yedi ek dil. `I18nFields`, `LANGS`, `catalog-d1b.spec.ts` ve `posCatalogD1b.test.tsx` Hollandacayı da kapsar.
  - Yazıcılar (çoklu) — **PLANLI (POS-6)** — `docs/pos-plan.md:205-207` (ürün ve kategori başına yazıcı)
  - Üst Kategori (yalnız kökler, en çok 2 seviye) — **VAR (1b)** — (1b) `:448-462`; alt kategorisi olan kategori alta inemez (`POS_CATEGORY_INVALID`); test (1b) "alt kategorisi olan kategori başka kategorinin altına alınamaz…"
  - Kategori Tipi (Ana Ürünler / Ekstralar / Dahil Edilmeyecekler) — **VAR (D1b-1)** — `PosMenuCategory.kind` MAIN/EXTRA/EXCLUDED (göç `20270301000820_pos_d1b_katalog`), ciro dışı satış `sales.non_revenue_total` ile ciro raporundan düşer (`apps/api/src/sales/sales-reports.service.ts` `REVENUE`), form `CategoryKindField`; e2e `pos-catalog-d1b` "ciro dışı kategori satışı ciro raporuna girmez…". Eski durum: **EKSİK** — şemada alan yok ((1b) `schema.prisma:7072-7098`); plan KP-48/KP-13'te POS-1b'ye yazılı (`docs/pos-plan.md:170, 246, 977`) ama 1b belgesi ve kodu kapsamamış
  - Etiket Yazdır — **PLANLI (POS-6)** — KP-75, `docs/pos-plan.md:1004`
  - Rapor Grubu — **VAR** — "Rapor kategorisi" ((1b) `:470-482`; main aynı)
  - POS Ekranında Göster — **VAR (1b)** — (1b) `:464-468`, pakette `showOnPos`; e2e "…satış ekranında gizli kategori pakette işaretli, ürünü barkodla satılır"
  - Kategori Fotoğrafı — **VAR (D1b-1)** — `POST/DELETE /pos/menu/categories/:id/image` (ürün görseli altyapısı), pakette `imageUrl`; e2e `pos-catalog-d1b` "kategori görseli…", test `posCatalogD1b.test.tsx` "kategori: … tip ve görsel". Eski durum: **EKSİK** — yalnız ürün görseli var; KP-48 "kategori görseli" POS-1b'ye yazılı ama yapılmamış
  - Doğrulama: ad zorunlu — **VAR** — Kaydet düğmesi ad boşken kapalı (`:497`)
- Bizdeki fazlası: renk seçimi (`ColorField`, satış ekranı şeridi), arşivdeki üstün altını geri almayı engelleyen kurallar.
- Bugün kazanan: **Kardo** (yalnız PLANLI yazıcı ve etiket, POS-6) — tip ve fotoğraf D1b'de VAR; POS-6 birleşince biz (fazla: ciro dışı satışın raporda ayrı gösterimi, kategori kopyası).
- Kalan işler yazıcılar ve etiket (POS-6). Üst kategori ciro dışıysa altındaki ürünler de bu kurala uyar. Menü bileşeni ve seçeneği için `catalog-d1b.spec.ts`, satış ve rapor için `pos-catalog-d1b.e2e-spec.ts` var.
- Kullanılabilirlik: tek pencere, `autoFocus` ad alanında; ipucu metni `aria-describedby` ile bağlı (`:464`). Diller katlanır bölümde (dolu dil sayısı gösterilir, `CatalogExtras.tsx:283-300`).

##### A·P-55 Menü Yönetimi — POS görünümü (ızgara)
- Kaynak: KK ESL:55; KK yeni-panel/01-pos-menu.md:236-244; K pos/01:6
- Kardo özellikleri ve bizdeki durum:
  - Liste | POS sekmesi, satış ekranındaki gibi ızgara — **VAR (1b)** — (1b) `PosPreviewTab.tsx:1-128` satış ekranının kendi `CategoryRail` / `CatalogPane` parçalarıyla; sekme `PosCatalogPage.tsx:85-89`; test (1b) `posCatalogExtras.test.tsx` "satış ekranı görünümü: şubeye göre fiyat ve satışa kapalılık; gizli kategori listelenmez; alt kategori çipleri; kutucuklar salt okunur"
  - Kategori sekmeleri renkli + alt kategori satırı — **VAR (1b)** — `SubcategoryChips` ((1b) `CatalogPane.tsx:82-128`)
  - "Bu kategoride ara" — **VAR (1b)** — aynı arama kutusu ((1b) `CatalogPane.tsx:421`)
  - Ürün kutucuğu: görsel ya da kısaltma, ad, "Menü" rozeti, fiyat — **VAR (1b)** — (1b) `CatalogPane.tsx:313-410` (görsel yoksa renkli şerit, "Menü"/"Seçenekli"/"Kg" rozetleri)
  - Görünümden düzenleme: + Yeni Kategori, + Yeni Alt Kategori, ⋯ Düzenle/Kopyala/Taşı/Arşivle, + Yeni Ürün kutucuğu — **VAR (D1b-2)** — düzenleme kipi (`PosPreviewTab.tsx` `EditGrid`), kutucuk ⋯ menüsü, "+ Kategori", "düzenle ya da taşı"; test `posCatalogD1b.test.tsx` "düzenleme kipi hatırlanır; \"+ Ürün\" ile eklenen ürün listede görünür…". Eski durum: **EKSİK** — ön izleme salt okunur (`PosPreviewTab.tsx:63` "Burada değişiklik yapılmaz", `readOnly`)
  - Kategoriyi Taşı penceresi — **VAR (D1b-2)** — ön izlemeden "<kategori>: düzenle ya da taşı" (üst kategori alanı). Eski durum: **KISMİ** — kategori penceresindeki "Üst kategori" alanıyla taşınır ((1b) `:448`); görünümde yok
  - Boş durum "Bu kategoride ürün yok" — **VAR (1b)** — (1b) `CatalogPane.tsx:277, 307-311`
  - Son seçilen görünümü hatırlama — **VAR (D1b-2)** — sekme ve düzenleme kipi tarayıcıda hatırlanır (`posD1b.ts` `readCatalogPref`). Eski durum: **KISMİ** — görünüm adreste (`?gorunum=onizleme`), menüden yeniden girişte hatırlanmaz
  - (ESL hedefi) Ön izlemede sürükleyerek sıralama — **VAR (D1b-2)** — sürükle + klavye, `PUT /pos/menu/items/order`
- Bizdeki fazlası: şube seçici; şube fiyatı ve "bu şubede satışa kapalı" uygulanmış hâli (`PosPreviewTab.tsx:15-30, 65-72`); gizli kategori sayısı açıklaması.
- Bugün kazanan: **biz** (D1b dalı) — bütün maddeler VAR; fazla: şube seçici ve şube fiyatlı görünüm, klavyeyle sıralama, kutucukta Kopyala.
- D1b-2 kanıtı olarak `posCatalogD1b.test.tsx` ön izlemede kategori taşıma, kopyalama ve arşivleme menüsünü, ürün eklemeyi ve klavye sıralamasını sınar.
- Kasiyer ön izlemesi salt okunur. Yetkili kişi düzenlemeyi açabilir. Görünüm tercihi kullanıcı ve hesaba göre saklanır. Adresteki kategori veya arşiv önceliklidir (`useCatalogPrefKey`, `PosCatalogPage.tsx`).

##### A·P-56 Menü Yönetimi — arşiv dahil
- Kaynak: KK ESL:56; KK yeni-panel/01-pos-menu.md:24, 51
- Kardo özellikleri ve bizdeki durum:
  - "Arşivi Göster" anahtarı, arşivlenmiş kategori/ürün listelenir — **VAR** — main `PosCatalogPage.tsx:168`; arşivli kategoriler ayrı bölüm (1b `:374-390`)
  - Arşivden geri getirme — **VAR** — ürün "Geri al" ((1b) `:573-577`), kategori "Geri al" (`:384`); test `posPanel.test.tsx` "arşivdeki aynı ürün için \"Arşivden geri al\" sunar"; e2e `pos-catalog` "arşivlenen ürün aynı anahtarla yeniden açılmaz, geri alınır"
  - Anahtarın adreste kalması (`show_archive=true`) — **VAR (D1-7)** — `?arsiv=1`, sayaçlı `ArchiveToggle`; test `posCatalogD1b.test.tsx` "arşiv görünümü adreste…". Eski durum: **EKSİK** — onay kutusu durumu yalnız bileşende; ödeme yöntemleri ise `ArchiveToggle` kullanıyor (tutarsız)
- Bizdeki fazlası: aynı adla yeni ürün açılınca arşivdekini önerme (`POS_ITEM_ARCHIVED_EXISTS`, `PosCatalogPage.tsx:~1020`); açık alt kategorisi olan kategori arşivlenemez (1b).
- Bugün kazanan: **biz** (D1b dalı) — bütün maddeler VAR + sayaçlı anahtar ve 5 sn Geri al.
- D1-7 tamamlandı. `posCatalogD1b.test.tsx` doğrudan arşiv adresinden açıp ürünü geri getirir.
- Arşivleme sonrasında beş saniyelik geri alma bildirimi çıkar. Süresi geçerse sayaçlı arşiv anahtarıyla geri alınabilir.

##### A·P-57 Kategori detayı
- Kaynak: KK ESL:57; KK yeni-panel/01-pos-menu.md:46-55
- Kardo özellikleri ve bizdeki durum:
  - Ayrı sayfa `/products/categories/<id>`, başlık "<Kategori> - Ürünler (N)", geri oku — **VAR (D1-6)** — adresli kategori görünümü `?kategori=<id>`, başlık "<Kategori> · N ürün", geri oku (`CatalogD1b.tsx` `CategoryHeader`); test `posCatalogD1b.test.tsx` "kategori süzgeci ve arşiv görünümü adreste…". Eski durum: **KISMİ** — ayrı sayfa/adres yok; kategoriye dokununca sağdaki ürün listesi süzülür ((1b) `PosCatalogPage.tsx:347`, `categoryFilter` durumu, adrese yazılmaz)
  - "Yeni Ürün" (kategori ön seçili) — **VAR** — `defaultCategory` ((1b) `:270`)
  - Alt Kategoriler kutusu + "Yeni Alt Kategori" — **VAR (1b)** — "Alt kategori ekle" seçili köke ((1b) `:307-311`)
  - Ürün adı araması + Arşivi göster — **VAR** — aynı süzgeç satırı
  - Ürün sürükle-sırala — **VAR** — kategori seçiliyken (`sortable = canEdit && !showArchived && !!categoryFilter`, (1b) `:117`)
  - Satırda fiyat, göz (detay), ⋯ Düzenle/Kopyala/Arşivle — **VAR (D1-5, D1-6)** — ad ürün sayfasına bağlantı, ⋯ Ayrıntılar/Kopyala/Arşivle. Eski durum: **KISMİ** — fiyat, Düzenle, Arşivle var; Kopyala yok; ayrı detay sayfası yok
  - Boş durum "Bu kategoride henüz ürün yok" + Yeni Ürün — **VAR (D1-6)** — test `posCatalogD1b.test.tsx` "boş kategori \"Yeni ürün\" sunar…". Eski durum: **KISMİ** — "Bu süzgece uyan ürün yok." metni; düğme yok (`:236-240`)
  - Değişiklikleri POS'a Aktar — **VAR** (otomatik, bkz. P-54)
- Bizdeki fazlası: kategori seçiliyken ürünlerde maliyet/marj/KDV/durum sütunları.
- Bugün kazanan: **biz** (D1b dalı) — bütün maddeler VAR; fazla (ESL hedefi): son 30 gün adet ve ciro payı sütunu (`GET /pos/menu/sales`), kategori tipi rozeti.
- D1-6 tamamlandı. `catalog-d1b.service.ts` satışları hesabın yetkili şubeleri ve işletme gününe göre toplar. `posCatalogD1b.test.tsx` arama sırasında kategori payının değişmediğini ve ürün bağlantısının işletmeyi koruduğunu sınar.
- Kullanılabilirlik: aynı sayfada iki sütun (md: 4/8) — dar ekranda kategoriler üstte, ürünler kart listesi (`useNarrow`).

##### A·P-58 Ürün detayı (kartlar)
- Kaynak: KK ESL:58; KK yeni-panel/01-pos-menu.md:75-115, 207-210; K pos/01:10-18
- Kardo özellikleri ve bizdeki durum:
  - Ayrı detay sayfası (başlık, kategori, tip rozeti, fiyat) — **VAR (D1-6)** — `/panel/satis-ekrani/katalog/urun/:id` (`apps/web/src/pages/panel/pos/PosItemDetailPage.tsx`), doğrudan adresle ve yenilemede açılır; test `posCatalogD1b.test.tsx` "doğrudan adresle açılır; her kartın boş durumu söylenir". Eski durum: **KISMİ** — ayrı sayfa yok; tüm kartlar ürün penceresinde ((1b) `PosCatalogPage.tsx:706-1048`)
  - Maliyet ve brüt kâr (reçeteden) — **VAR** — net fiyat, maliyet, kâr marjı rozetleri (`:930-950`; main aynı); e2e `pos-catalog` "reçete maliyeti ve kâr marjı ürün kartında görünür"
  - Fiyat geçmişi kartı ("İlk fiyat" rozetli) — **VAR (1b)** — `PriceHistory` ((1b) `CatalogExtras.tsx:415-454`, `GET /pos/menu/items/:id/price-history`, `:1013`); test (1b) "…fiyat geçmişi açılınca yüklenir", "fiyat geçmişi boşsa söylenir". main'de yalnız "Fiyat değişiklikleri" raporu
  - Opsiyonlar (ürüne özel ek seçenek: ad, ek fiyat, varsayılan, stok kalemi + miktar + birim) — **KISMİ** — ürüne özel opsiyon kavramı yok; yalnız işletme geneli seçim grupları bağlanır (`ItemLinks.tsx` `OptionGroupLinks`, POS-2 main); grup öğesinin stok bağı `Seçenekler` sayfasında (POS-2)
  - Ham maddeler (reçete) kartı: ekle/düzenle/sil — **VAR (D1-6)** — Reçete kartı satırları gösterir, "Reçete yaz / Satırları düzenle" stok reçete penceresini üründen açar (`RecipeCard`); test `posCatalogD1b.test.tsx` "dolu kartlar…". Eski durum: **KISMİ** — ürün bir reçeteye bağlanır (`productKey`, (1b) `:962-997`); reçete satırları ürün penceresinde değil `Stok › Reçeteler` sayfasında (bağlantı `:998-1001`)
  - Ek barkodlar + iç barkod üretici (Ctrl+B) — **VAR (1b)** — `BarcodesField` ((1b) `CatalogExtras.tsx:180-280`), Ctrl+B (`PosCatalogPage.tsx:835-842`), `POST /pos/menu/barcodes/generate` (EAN-13 "20" önekli); test (1b) "yeni ürün: kilogram, iç barkod üretimi (düğme ve Ctrl+B), ek barkod…"
  - Görseller kartı — **VAR (1b)** — `ItemImageField` ((1b) `:1009`, `CatalogExtras.tsx:74-178`), `POST/DELETE /pos/menu/items/:id/image`; test (1b) "görsel: seçilince yüklenir, 2 MB üstü yüklenmeden uyarılır, kaldırılır"
  - Zorunlu / İsteğe bağlı opsiyon bağı (Bağlı anahtarı) — **VAR** (main, POS-2) — `OptionGroupLinks` sıralı liste + rozet (Zorunlu/İsteğe bağlı/Porsiyon) (`ItemLinks.tsx:50-112`), `PUT /pos/menu/items/:id/option-groups`; anında değil pencere kaydında gönderilir
  - ⋯ Düzenle / Kopyala / Arşivle — **VAR (D1-5)** — sayfa başlığında; test `posCatalogD1b.test.tsx` "kopyala: kopyanın sayfasına gider…"
  - Maliyet → Birim maliyet detayına geçiş (grafik) — **VAR (D1b)** — Reçete kartında "Birim maliyet ayrıntısı" bağlantısı (`/panel/stok/maliyet?ara=`). Eski durum: **KISMİ** — maliyet panelde ayrı sayfada (`/panel/stok/maliyet`, ESL:58 sütun 3); üründen doğrudan bağlantı yok
- Bizdeki fazlası: ileri tarihli fiyat kartı (`ScheduledPrices`, (1b) `:1012`; Kardo'da yok), şube fiyatları penceresi (`:1051-1140`), son değişiklik kim/ne zaman (`:1014-1019`), fiyat değişikliğinde neden alanı (`:921-928`).
- Bugün kazanan: **Kardo** (tek madde: ürüne özel opsiyon, d1c kapsamı) — diğer bütün maddeler D1b'de VAR; fazla: son 30 gün satış grafiği, İlk fiyat rozetli fiyat geçmişi + ileri tarihli fiyat, şube fiyatları, "Stoğa ekle".
- Ürüne özel opsiyon D1c kapsamındadır. `PosItemDetailPage.tsx` mevcut grup bağlarını, reçeteyi, stok kartını, şube ve paket fiyatını gösterir. Kart testleri `posCatalogD1b.test.tsx` içinde.
- Ürün adresi yenilemede ve kopyaya geçerken işletmeyi korur. Reçete ve barkodlar kendi kartında düzenlenir. Kartların boş durumları ayrıdır.

##### A·P-58F Ürün düzenleme formu
- Kaynak: KK yeni-panel/01-pos-menu.md:57-73; K pos/01:20-21
- Kardo özellikleri ve bizdeki durum:
  - Çok dilli ürün adı — **VAR (1b)** — (1b) `PosCatalogPage.tsx:1010` (`nameI18n`); main yok
  - Yazıcılar (ürün → yazıcı/KDS) — **PLANLI (POS-6)** — `docs/pos-plan.md:205-207`
  - Fiyat (zorunlu) — **VAR** — `:895-905`; doğrulama "Fiyatı TL olarak yazın" (`:776`); test `posPanel.test.tsx` "kataloğu yükler; ürün eklerken fiyatı kuruşa çevirip gönderir"
  - Paket Servis Fiyatı — **VAR (POS-7, D1b)** — `POST /pos/menu/items` ve `PATCH /pos/menu/items/:id` içinde `deliveryPrices` şubeye göre yazılır. Boş değer şube fiyatına döner. `PosCatalogPage.tsx` ve `PosItemDetailPage.tsx`, testler `posCatalogD1b.test.tsx` ile `pos-catalog-d1b.e2e-spec.ts` (kopya ve hesap sınırı dahil).
  - Ürün tipi Adet / Kilogram — **VAR (1b)** — "Satış birimi" ((1b) `:873-889`, `saleUnit` PIECE/KG); e2e "kg ürünü: 0,350 kg kuruşa doğru yuvarlanır…"
  - Ürün tipi Konaklama — **EKSİK** — bilinçli alınmadı (`docs/pos-plan.md:1250` "otel kapsam dışı")
  - KDV grubu (%0/%1/%10/%20/özel, listeden) — **KISMİ** — oran seçimi var (0/1/10/20 + Özel, `:906-918`, `TAX_CHOICES` `lib/posPanel.ts:52`) ama gruba (ÖKC sırasıyla) bağlı değil; `PosTaxGroup` **PLANLI (POS-9)** (`docs/pos-plan.md:1175`)
  - Kategori (ön seçili, taşınabilir) — **VAR** — `:863-871`
  - Etiket Yazdır — **PLANLI (POS-6)** — KP-75
  - Menü Ürünü (bundle; KDV ve stok bileşenlerden) — **VAR** (main, POS-2) — `:851-861` + bilgi kutusu
  - Stoğa Ekle — **VAR (D1b)** — ürün sayfasında "Stoğa ekle (hazır ürün)": stok kartına 1'e 1 bağlar (`PosItemDetailPage.tsx` `StockLinkDialog`, `POST /stock/recipes`). Eski durum: **KISMİ** — stok takibi reçete bağıyla ("Reçeteye ya da satılan ürüne bağla", `:962-997`); ayrı anahtar yok
  - Dinamik Fiyatlandırma (satışta fiyat sorma) — **VAR (POS-4, main #111)** — `PosMenuItem.openPrice` ("açık fiyat"), ürün penceresinde anahtar (`apps/web/src/pages/panel/pos/PosCatalogPage.tsx`), satışta fiyat sorulur; e2e `pos-ticket-ops`. D1b: kopyada da korunur (e2e `pos-catalog-d1b` "ürün kopyası…"). Eski durum: **PLANLI (POS-4)** — `docs/pos-plan.md:571, 984, 1220`
  - Ürün Görseli — **VAR (1b)** — `:1009`
  - Kaydet sonrası "Ürün oluşturuldu" ve listeye ekleme — **VAR (D1b)** — `PosCatalogPage.tsx` bildirimi ve liste yenilemesi. `posCatalogD1b.test.tsx` boş kategoride ve ön izlemede eklemeyi sınar.
- Bizdeki fazlası: kısa kod (satışta kodla arama), asıl barkod + 20 ek barkod, renk, "Satışta" anahtarı, reçete/kasa ürününe bağlama ve fiyatı ondan doldurma (`:969-972`), canlı net fiyat/maliyet/marj, fiyat değişikliği nedeni, ileri tarihli fiyat, şube fiyatı, rapor kategorisi.
- Bugün kazanan: **Kardo** — yazıcı ve etiket (POS-6), KDV grubu (POS-9) bekliyor. Açık fiyat, paket fiyatı ve Stoğa ekle var.
- POS-6 ve POS-9 bağlantıları kaldı. Konaklama plan §12 gereği kapsam dışında.
- Kullanılabilirlik: zorunlu alanlar `required`, hata mesajı form altında tek `Alert`. Ctrl+B kısayolu. KDV `ToggleButtonGroup size="small"` (dokunmatik için dar).

##### A·P-60 Toplu Fiyat Düzenle
- Kaynak: KK ESL:60; KK yeni-panel/01-pos-menu.md:246-255
- Kardo özellikleri ve bizdeki durum:
  - Kategori başına kart, ürün sayısı — **VAR (D1b)** — `BulkPriceTab.tsx` kategori başlığında ürün sayısını gösterir.
  - Sütunlar Ürün (Menü rozeti) / Barkod / Fiyat / KDV — **VAR (D1b)** — `BulkPriceTab.tsx` menü ürününü rozetle işaretler.
  - Kategoriye toplu KDV ("KDV Oranını Güncelle") — **VAR (1b)** — "Kategoriye KDV" + Uygula (`:295-305`)
  - Ad ya da barkod araması + Arşivi göster — **VAR (1b)** — `:154-155`
  - Satır içi anında kayıt (yeşil tik) — **VAR (D1b)** — `BulkPriceTab.tsx` satırdan kaydederken diğer taslakları korur. Toplu kayıt özet ve nedenle yapılabilir. `posCatalogExtras.test.tsx` iki akışı da sınar.
  - Tek sayfada bütün kategoriler — **VAR (1b)**
- Bizdeki fazlası: seçili ürünlere yüzde + yuvarlama (`:165-185`), değişiklik özeti ve neden (fiyat değişikliği raporuna), ileri tarihte uygulama (`:472-476`), satırda ad/barkod da düzenlenir. Testler (1b) "satır düzenlenir, seçililere %10 + 0,50 yuvarlama, kategoriye KDV; tek Kaydet nedenle gönderir", "fiyatlar ileri tarihte uygulanmak üzere gönderilebilir; geçersiz fiyatta Kaydet kapalı"; e2e "toplu fiyat ve KDV: tek istekte…".
- Bugün kazanan: **biz** — bütün maddeler var, üstüne yüzde/yuvarlama, ileri tarih ve (D1b-3) son toplu değişikliği tek adımda geri alma (`POST /pos/menu/price-batches/:id/undo`, `CatalogD1b.tsx` `UndoBatchBar`; e2e `pos-catalog-d1b` "toplu fiyat ve KDV tek adımda geri alınır…", test `posCatalogD1b.test.tsx` "son toplu değişiklik özetlenir…").
- D1b-3 için `pos-catalog-d1b.e2e-spec.ts` sonradan elle değişen fiyatı, aynı anın eski planını ve eşzamanlı iki geri alma isteğini kapsar.
- Kullanılabilirlik: KDV oranı seçimi kategori başlığında; Kaydet özet penceresi kazayla toplu değişikliği önler. Görünüm yalnız `canEditCatalog` olana (`VIEWS edit: true`).

##### A·P-61 Excel ile Toplu Fiyat Güncelleme
- Kaynak: KK ESL:61; KK yeni-panel/01-pos-menu.md:257-262
- Kardo özellikleri ve bizdeki durum:
  - Kategori seçimi — **VAR (1b)** — dışa aktarmada tek kategori + alt kategorileri (`GET /pos/menu/price-list?categoryId`)
  - .xlsx yükleme (sürükle-bırak / Dosya Seç) — **VAR (D1b)** — `ExcelPriceDialog.tsx` xlsx/csv dosyasını tarayıcıda okur. `posCatalogExtras.test.tsx` iki yolla da ilk isteğin ön izleme olduğunu sınar.
  - Devam Et → (Kardo'da görülemeyen) eşleştirme/ön izleme — **VAR (1b)** — `dryRun` ön izleme (değişecek / aynı / hatalı / bulunamadı, satır no) (`:73-135, 185`)
- Bizdeki fazlası: şablon = dışa aktarılan liste (Kardo'da şablon bağlantısı yok, KK 01:261), Türkçe sayı biçimleri ("1.250,00", "%10"), hatalı satır raporu, ileri tarihli uygulama, neden. Test (1b) "dışa aktarır; dosyayı okuyup ön izler, satır no ve mesajı gösterir, Uygula yalnız geçerlileri uygular", "başlıkları tanınmayan dosya gönderilmeden açıklanır"; e2e "Excel ile fiyat: dışa aktarılan liste geri yüklenir…".
- Bugün kazanan: **biz** (1b) — main'de **Kardo**.
- Excel aktarımı da aynı geri alma kaydını üretir. `pos-catalog-d1b.e2e-spec.ts` aynı saatteki eski fiyat planının geri geldiğini sınar.
- Kullanılabilirlik: "Uygula"ya basmadan hiçbir şey değişmez (metin `:185`). 25 MB sınırı yerine dosya sunucuya gitmez.

##### A·P-87 Ödeme Yöntemleri
- Kaynak: KK ESL:87; KK yeni-panel/02-pos-satis-ayarlari.md:168-191; K pos/04:5-14
- Kardo özellikleri ve bizdeki durum:
  - Liste: Ad, Ödeme Türü, İşlemler — **VAR** — main `PosPaymentMethodsPage.tsx`; (1b) `:167-195` (Ad, Tür, Kasadaki karşılık, Ayarlar rozetleri)
  - Ad (zorunlu) — **VAR** — (1b) `:255, 307`
  - POS ödeme tipi: Seçim yok / Nakit / Kredi Kartı / Mobil / Multinet / Sodexo — **VAR** (POS-5 ile güncellendi) — tür + sağlayıcı: `PosPaymentMethod.provider` (Multinet, Pluxee/Sodexo, Edenred, Setcard, Metropol, Tokenflex ya da serbest), `terminalType` MOBILE ve BANK_QR (`apps/api/src/pos/payment-methods.service.ts` `MethodFlags`, `PosPaymentMethodsPage.tsx`); e2e `pos-payments` "yemek kartı sağlayıcısı ve mobil ödeme". Önceki not: `terminalType` NONE/CASH/CARD/MOBILE/MEAL_CARD_APP ((1b) `lib/pos.ts:33-42`, form `:269-282`); Multinet ve Sodexo tek "Yemek kartı uygulaması"; main'de alan yok
  - POS çıktısı alınsın mı — **KISMİ (1b)** (POS-5 sonrası da; davranış POS-6) — alan ve pakete iniş var, davranış **PLANLI (POS-6)** (`:284`, uyarı `:299-301`)
  - Ödemeden sonra çekmeceyi aç — **VAR** — pozitif ve başarılı ödemede `openDrawer` denetlenir. POS-6 sürücüsü sahte (`docs/pos-5.md`).
  - Para üstü hesaplayıcı — **VAR (1b)** — alan + satış ekranında davranış ((1b) `lib/pos.ts:45` `usesChangeCalculator`, `PaymentDialog.tsx:34`, `SaleScreen.tsx:412-416`); test (1b) "para üstü hesaplayıcısı kapalı nakit tam tutarı tek dokunuşla alır". main: nakitte her zaman açık
  - Entegrasyon olmadan kapatılabilsin — **VAR** (POS-5 ile güncellendi) — kart sürücüsü yokken bayrak açıksa elle onayla SUCCESS, kapalıysa 409 `TERMINAL_UNAVAILABLE` (`apps/api/src/pos/payments.ts` `pay`). Gerçek ÖKC entegrasyonu POS-9
  - Sürükle-bırak sıralama — **VAR** (D1-4) — `PUT /pos/payment-methods/order` (`apps/api/src/pos/payment-methods.service.ts` `reorder`, `apps/api/src/pos/d1a.controller.ts`), panelde `useSortable` tutamağı, sürükle + klavye, duyurulur (`apps/web/src/pages/panel/pos/PosPaymentMethodsPage.tsx`); satış ekranı türe göre dizmeyi bıraktı, paket sırasını izler (`apps/web/src/pages/pos/TicketPanel.tsx`); e2e `pos-d1a` "D1-4, D1-10: sıra pakete iner…", web `posPaymentOrder.test.tsx` "klavyeyle taşınır, duyurulur ve sıra kaydedilir…"
  - (6.2) Yöntem başına kısayol tuşu (F1–F12) ve "hızlı ödeme" bayrağı — **VAR** (D1-10) — `fast_payment`, `shortcut` (göç `20270301000800_pos_d1a_satis_ekrani`, işletmede açık yöntemlerde tekil kısmi dizin), aynı tuş ikinci yönteme 409 `POS_SHORTCUT_TAKEN`; panel formunda anahtar + tuş seçimi (dolu tuş "X yönteminde" diye kapalı), listede rozet; e2e `pos-d1a` "…aynı kısayol 409; F2 400; arşivde tuş serbest", web `posPaymentOrder.test.tsx` "hızlı ödeme ve kısayol kaydedilir…"
  - Arşiv — **VAR** — bkz. P-88
  - Varsayılan Nakit / Kredi Kartı / Ödenmez (sistem) / Loyalty Ödeme — **KISMİ** (POS-5 ile güncellendi) — türler var (UNPAID, LOYALTY, ACCOUNT, STAFF_POINTS, MOBILE; `pos.dto.ts` `PAYMENT_KINDS`), panelde eklenir; hazır gelmez (`DEFAULT_METHODS` yalnız Nakit, Kredi kartı, Yemek kartı). Önceki not: hazır: Nakit, Kredi kartı, Yemek kartı ((1b) `payment-methods.service.ts:20-22`); Ödenmez ve sadakat ödemesi **PLANLI (POS-5)** (`docs/pos-plan.md:1166, 1001` KP-66)
  - Sistem yönteminin adı kilitli — **EKSİK** (POS-5 ile güncellendi) — sistem yöntemi kavramı yok; ödenmez yönteminin adı değiştirilebilir (`docs/pos-5.md` "Yapılmayanlar")
- Bizdeki fazlası: her yöntemin gün sonu kasa kapanış kalemine bağı ve ad eşleşmesinin kaleme eklenmesi (`:256-268`; e2e `pos-catalog` "ödeme yöntemleri: hazır üç yöntem, ekleme, tekil ad, kasa kapanış kalemi bağı, en az biri açık"); türe göre önerilen bayraklar (`defaultFlags` `:54-62`); son açık yöntem arşivlenemez; anahtarların açıklamaları (`FlagSwitch`). Test `posPanel.test.tsx` "yöntemleri ve kasadaki karşılığı gösterir…", (1b) "listede bayrak rozetleri; POS ödeme tipi ve anahtarlar kaydedilir; sonraki aşama notu görünür"; e2e (1b) "ödeme yöntemi bayrakları…".
- Bugün kazanan: **Kardo**. Hazır ve adı kilitli sistem yöntemi eksik. Yönteme özel bağımsız çıktı kuralı bekliyor. Sıralama, hızlı ödeme, tekil kısayol, sağlayıcı, sadakat izni, bahşiş ve banka QR türü var. F2/F4/F6/F7 korunur, tuşsuz nakit ve karta boşta kalan F8/F9 atanır.
- Kalan iş, hazır sistem yöntemleri ve yöntem başına çıktı politikası.
- Kullanılabilirlik: dar ekranda kart listesi; düğmeler `size="small"`. Ayarlar rozetlerle tek bakışta görünür. Kasa kalemi yoksa açıklayıcı `Alert` + bağlantı (`:138-143`).

##### A·P-88 Ödeme Yöntemleri — arşiv dahil
- Kaynak: KK ESL:88; KK yeni-panel/02-pos-satis-ayarlari.md:172, 177
- Kardo özellikleri ve bizdeki durum:
  - "Arşivi Göster" ile arşivlenmiş yöntemlerin listelenmesi — **VAR** — main `PosPaymentMethodsPage.tsx:92` `ArchiveToggle` (sayaçlı Açık/Arşiv)
  - Arşivle satır işlemi — **VAR** — `:104-112`
  - Arşivden geri alma — **VAR** — "Geri al" tek tık (`:111`)
- Bizdeki fazlası: sayaçlı sekme, tek tık geri alma (Kardo'da geri alma görülmedi, KK 02:192), son açık yöntem arşivlenemez (e2e "…en az biri açık").
- Bugün kazanan: **biz** — bütün maddeler var + görünür fazlası (sayaç, geri al).
- Kazanmak için iş: ESL hedefi "arşivli kalem geçmiş kapanışlarda görünür, yeni kapanışta seçilemez" ayrıca doğrulanmadı (Doğrulanamayanlar).
- Kullanılabilirlik: arşivde onay sorulmuyor; geri al tek tık olduğu için kabul edilebilir.

##### A·P-97 Tanımlı Cihazlar
- Kaynak: KK ESL:97; KK yeni-panel/03-pos-cihaz-qr-satis-ekrani.md:6-25; K pos/04:27-28
- Kardo özellikleri ve bizdeki durum:
  - Cihaz listesi (sayı) — **VAR** — main `PosTerminalsPage.tsx:100-131` (şube başına kart, durum rozeti)
  - Aktivasyon kodu ile eşleme — **VAR** (yön ters) — panel 8 karakterlik kod üretir, cihaza yazılır (`PairScreen.tsx`, `POST /pos/terminals`, `POST /pos/terminal/pair`); 15 dk; e2e `pos-terminal` "eşleme kodu bir kez ve süresinde geçer; kaldırılan terminalin anahtarı düşer"; test `posPanel.test.tsx` "terminal ekleyince büyük eşleme kodunu ve geri sayımı gösterir", `PosScreen.test.tsx` "hatalı eşleme kodu gösterilir"
  - Cihaz adı — **VAR** — `:206`, ad değiştirme `:123, 271`
  - Boş durum — **VAR** — açıklamalı `EmptyState` (`:104`)
  - (Kardo'da görülemeyen) satır işlemleri: eşlemeyi kaldır — **VAR** — onaylı "Terminali kaldır" (`:129, 165`); test "terminali onayla kaldırır"
- Bizdeki fazlası: "Bu cihazı terminal yap" (kodsuz), son görülme ve son kasiyer (`:116-119`), yeni kod, anahtar yalnız SHA-256 özetiyle saklanır (`docs/pos-1.md:14-19`), şube müdürü yalnız kendi şubesini yönetir (e2e).
- Bugün kazanan: **biz** — Kardo maddeleri var + görünür fazlası (son görülme, son kasiyer, kodsuz eşleme).
- Kazanmak için iş: ESL hedefi "son sinyal ve **sürüm**" — sürüm yok (POS-9 sağlık paneli, `docs/pos-plan.md:843`).
- Kullanılabilirlik: eşleme kodu çok büyük tek aralıklı yazı + geri sayım; kod girişi kendiliğinden "ABCD-EFGH" biçimlenir (`PairScreen.tsx:11-14`). Kart düğmeleri `size="small"`.

##### A·P-129 Personel detayı › Hesap ayarları (satış ekranı PIN'i)
- Kaynak: KK ESL:129; KK yeni-panel/04-personel.md:27, 42
- Kardo özellikleri ve bizdeki durum:
  - Personel kartında "Satış Ekranı PIN Kodu" alanı (ekle/düzenle formunda) — **VAR (D1-9)** — kişi kartı Hesap sekmesinde "Satış ekranı PIN'i" (`apps/web/src/pages/panel/pos/PosPinSection.tsx`, durum ucu `GET /pos/staff/:id/pin-status`); test `personPosPin.test.tsx`, e2e `pos-catalog-d1b` "kişi kartı PIN durumu…". Eski durum: **KISMİ** — PIN var ama kişi kartında değil: yönetici `Terminaller ve PIN'ler` sayfasında (`PosTerminalsPage.tsx:287-410`, `PUT/DELETE /pos/staff/:membershipId/pin`), kişi kendisi `PIN'im` (`PosMyPinPage.tsx`, `PUT /pos/me/pin`); `person/AccountTab.tsx`'te PIN yok
  - (§7.1, K kod/F:90) PIN personel eklenirken atanır — **VAR (D1b)** — davet formunda isteğe bağlı "Satış ekranı PIN'i" (`apps/web/src/pages/panel/pos/PosPinExtras.tsx` `InvitePinField`, `PeopleDialogs.tsx`); yalnız özeti `invitations.pos_pin_hash`'te (göç `20270301000821_pos_d1b_davet_pin`), kabulde kişinin PIN'i olur (`apps/api/src/auth/auth.service.ts`); zayıf PIN ve satış yetkisiz rol reddedilir; e2e `pos-catalog-d1b` "davette satış ekranı PIN'i atanır…", test `posPinExtras.test.tsx`
  - (§7.1, K kod/F:90) Personel kendi profilinden PIN'ini değiştirir — **VAR (D1b)** — Hesabım sayfasında (panel `/panel/hesabim` ve personel ekranı `/m/hesabim`) "Satış ekranı PIN'i" kartı (`PosPinExtras.tsx` `MyPinCard`, `PUT /pos/me/pin`); ayrıca `PIN'im` sayfası; test `posPinExtras.test.tsx` "personel kendi profilinden PIN'ini değiştirir…". Telefon uygulamasında (apps/mobile) yok: bkz. Yapılmayanlar
  - Hesap ayarlarında PIN'in maskeli gösterimi (göz ile göster) — **EKSİK** (bilinçli) — PIN scrypt özetiyle saklanır (`docs/pos-1.md:20`), geri okunamaz; yerine durum (PIN var/yok/kilitli, son değişiklik, son kullanım)
  - Günlük ücretsiz içecek — **PLANLI (POS-5)** — KP-64 (`docs/pos-plan.md:1003` satırı "Personel puanı, ücretsiz içecek | POS-5")
- Bizdeki fazlası: zayıf PIN reddi (tekrar, ardışık), 5 hatada 15 dk kilit ve kilitli rozeti, PIN değişince açık oturumların düşmesi; e2e `pos-terminal` "PIN kuralları…", "PIN ile giriş; 5 hatalı denemede kilit…"; test `posPanel.test.tsx` "PIN kuralını istemcide uygular…", "kişi kendi PIN'ini belirler".
- Bugün kazanan: **Kardo** (yalnız PLANLI ücretsiz içecek, POS-5; maskeli göster bilinçli yok) — PIN kişi kartında, davette ve kişinin Hesabım sayfasında D1b'de VAR (§7.1 maddesi kapandı); fazla: kilit durumu, son kullanım, kim belirledi, zayıf PIN reddi.
- Ücretsiz içecek POS-5 kapsamında. PIN özeti davet kabulünde veya iptalinde davetten silinir. Yönetim yetkisi olmayan kişi PIN durumunu da göremez (`pos-catalog-d1b.e2e-spec.ts`).
- Kullanılabilirlik: PIN penceresi istemcide kuralı anında söyler; kilit bitiş zamanı rozetle.

##### A·P-169 Ürün KDV oranları (ÖKC sırası) — bugünkü durum
- Kaynak: KK ESL:169; KK yeni-panel/05-muhasebe-kayitlar.md:109-125
- Kardo özellikleri ve bizdeki durum:
  - KDV grubu listesi (Ad, Vergi Oranı, Pos Sırası), hazır %10/%20/%1/%0 — **KISMİ** — `VatGroup` (ad, oran, sıra, hazır dört grup) ve tanım ekranı var: `apps/web/src/pages/panel/finance/VatReportsPage.tsx:25, 198-221, 258` (`/panel/finans/kdv-raporlari?sekme=gruplar`); ama yalnız fatura kalemlerinde kullanılıyor
  - Satış ürününde KDV grubunun seçilmesi — **KISMİ** — üründe yalnız oran sayısı `taxRateBp` (`schema.prisma:7110`), gruba bağ yok; **PLANLI (POS-9)** (`PosTaxGroup`, `docs/pos-plan.md:1175`)
  - Pos Sırası = ÖKC departman numarası — **PLANLI (POS-9)** — `VatGroup.sortOrder` görüntü sırası, ÖKC'ye gitmiyor
  - Ekle / Düzenle / Sil — **VAR** — finans sayfasında (sil yerine arşiv)
- Bizdeki fazlası: yok (satış tarafında).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: POS-9; ESL hedefi "kullanımdaki grup silinemez; oran değişimi tarihli".
- Kullanılabilirlik: finans sayfasında sekme; POS kataloğundan bu sayfaya bağlantı yok.

---

#### Satış ekranı (`/satis`)

##### A·S-01 PIN ekranı
- Kaynak: K pos/10:5-10; K pos/13:12
- Kardo özellikleri ve bizdeki durum:
  - "Pin kodunuzu giriniz", 0–9 tuş takımı — **VAR** — main `apps/web/src/pages/pos/PinScreen.tsx:141-275` (72 px tuşlar)
  - "Sil" — **VAR** — geri sil tuşu (`:255` "Son haneyi sil"), klavyede Backspace
  - "Oturum Aç" — **VAR** — "Giriş" (`:271`), Enter; 6 hanede kendiliğinden gönderir (`:191`)
  - Dil seçici — **KISMİ** — POS-10c Türkçe ve İngilizce arasında geçiyor (`terminalLanguage.ts`, `PinScreen.tsx`). §6.1 kaynak incelemesinde sekiz arayüz dili var.
  - Mesai QR’ı — **KISMİ** — `TerminalTools.tsx` mesaiye ve `/m/qr` yoluna erişim veriyor. PIN ekranındaki QR, POS-10c oturum açma kodu. Kardo’nun 15 saniyede yenilenen mesai kodu ayrı bir iş (§6.4.1).
  - Destek telefonu — **VAR** (D1-11) — PIN ekranının altında "Yardım ve destek" (`/panel/yardim`) ve derlemede `VITE_SUPPORT_PHONE` verilirse `tel:` bağlantısı (`apps/web/src/pages/pos/PinScreen.tsx` `HelpFooter`, `apps/web/src/config.ts`); ⋮ menüde de (`PosShell.tsx`); web `PosD1a.test.tsx` "PIN öncesi menü…"
  - Yalnız PIN'le giriş (personel seçmeden) — **VAR** (D1-11) — `POST /pos/session/pin` (`apps/api/src/pos/staff.service.ts` `loginByPin`): tek eşleşme oturum açar, iki kişide aynı PIN 409 `POS_PIN_AMBIGUOUS` ("adınızı seçin"), hatalar kişinin değil terminalin sayacına, 10 hatada doğrudan giriş 15 dk kapanır (adla giriş sürer); PIN ekranında ad ızgarası + "PIN'inizi girin" tuş takımı yan yana; e2e `pos-d1a` "D1-11: PIN'le doğrudan giriş…", web `PosD1a.test.tsx` "ad seçmeden PIN…"
  - (D1-11 metin) Boş listedeki sayfa adı — **VAR** — "Panel › Satış ekranı › Terminaller ve PIN'ler"; web "PIN'li personel yoksa doğru sayfa adı yazılır"
- Bizdeki fazlası: personel kartları ve "PIN kilitli" rozeti (`:121-132`), kalan deneme hakkı ve kilit bitiş saati (`:23-36`), saat ve tarih, fiziksel klavye desteği (`:196-208`), PIN'li personel yoksa yönlendirme (`:88-93`). Testler `PosScreen.test.tsx` "eşleme → PIN → …", "hatalı PIN kalan hakkı, kilitli PIN bitiş saatini söyler"; e2e "PIN ile giriş; 5 hatalı denemede kilit…".
- Bugün kazanan: **Kardo** — kalan diller ve mesai QR’ı eksik. D1a’da PIN uzunluğu ortak ve biliniyorsa son hanede otomatik giriş var.
- D1-11 kanıtı — `PosD1a.test.tsx` doğrudan PIN, son kullanıcı, dil ve QR birlikteliğini sınar. `pos-d1a.e2e-spec.ts` aynı PIN ile iki hesap ve kilit senaryolarını içerir.
- Kullanılabilirlik — dört haneli ortak uzunlukta dört dokunuş. Çakışan PIN’de ad seçilir. Hata ve kalan hak sesli okunur.

##### A·S-02 Kabuk (üst/alt çubuk, sekmeler, sürüm, bağlantı, yenileme)
- Kaynak: K pos/10:8, 10, 78-79; K pos/11:5-8, 76
- Kardo özellikleri ve bizdeki durum:
  - Üstte oturum açan personelin adı + kilit simgesi — **VAR** — `TopBar.tsx:84-100` ("Kasiyer: …", "Kilitle"); test "personel oturumu düşerse PIN ekranına dönülür"
  - Sayfa adı (kırıntı) — **VAR** — "Hızlı satış" (`TopBar.tsx:57`); tek sayfa olduğu için tek ad
  - İşletme + cihaz adı — **VAR** — üstte "Şube · Terminal" (`TopBar.tsx:53-55`); PIN ekranında işletme adı (`PinScreen.tsx:58-63`)
  - Ekranlar — **VAR** — Masalar ve Hızlı satış (`TerminalApp.tsx`), Görevler, Mesai ve Onay talepleri (`TerminalTools.tsx`), Paket servis (`TopBar.tsx`), ⋮ menünün kapsamı S-03’te.
  - Sürüm numarası — **VAR** (D1-3) — ⋮ menünün altında "Sürüm 0.1.0 · derleme günü" (`VITE_APP_VERSION` ya da `vite.config.ts` `__APP_VERSION__`; `apps/web/src/config.ts` `APP_VERSION`), PIN öncesi menüde de; web `PosD1a.test.tsx` "PIN öncesi menü…"
  - Bağlantı göstergesi — **VAR** — D1-15 ile üç parçalı: internet + canlı akış, yazıcı köprüsü (POS-6'da dolar), ödeme cihazı/ÖKC (POS-9'da dolar); sorunsuzken üç küçük simge, sorun varken tek öncelikli uyarı (internet > köprü > cihaz), ⋮ menüde ayrıntı (`apps/web/src/pages/pos/PosShell.tsx` `StatusIndicator`, `apps/web/src/lib/posD1a.ts` `statusSummary`); birim `posD1a.test.ts` "öncelik internet > köprü > cihaz…", web "…çevrimdışıyken tek öncelikli uyarı"
  - Güncelleme uyarısı — **VAR** — POS-10c `VersionBanner.tsx`, PIN ve satış ekranlarında asgari sürüm kontrolü.
  - Doğrudan URL / yenilemede 404 olmaması — **VAR** — `deploy/Caddyfile:83-84` `try_files {path} /index.html`, `apps/web/public/sw.js:41-45`; cihaz anahtarı ve personel oturumu yerelde, yenilemede PIN'siz döner (`PosScreenPage.tsx:81-82`)
  - PIN'siz yolların PIN ekranına dönmesi — **VAR** — 401 `POS_SESSION_REQUIRED` → kilit (`PosScreenPage.tsx:116-133`)
- Bizdeki fazlası: saat, "Bekleyenler (N)" ve "Son satışlar" düğmeleri, modül kapalı / şube kapalı / bağlantı hatası tam ekranları (`StatusScreens.tsx:20-90`), ağ hatasında komutun aynı `clientOpId` ile yeniden denenmesi (`commandQueue.ts:1-12`; test "ağ hatasında komut aynı clientOpId ile yeniden denenir ve tek uygulanır"), yenilemede kaldığı yerden dönme (Kardo'da 404, K pos/11:8).
- Bugün kazanan: **Kardo** — cihaz ve köprü durumlarını canlı veren sürücüler ve yerel kiosk davranışı eksik (§6.2).
- Y-16 kanıtı — `deploy/Caddyfile`, `posCsp.test.ts` ve `PosD1a.test.tsx` yenileme senaryosu. Açık adisyon Bekleyenler’de korunur.
- Kullanılabilirlik: üst çubuk 60 px, `component="header"`; dar ekranda sarar. Kilit düğmesi `aria-label="Ekranı kilitle"`.

##### A·S-03 ⋮ menü (PIN öncesi 5, PIN sonrası 8 öğe)
- Kaynak: K pos/10:9; K pos/11:28-29
- Kardo özellikleri ve bizdeki durum:
  - Kasa Kapanışı — **PLANLI (POS-8)** — KP-92
  - Giderler — **PLANLI (POS-8)** — KP-92
  - Mutfak Ekranı — **PLANLI (POS-6)**
  - Panele Geri Dön — **VAR** (D1-3) — ⋮ menü "Panele dön" (`apps/web/src/pages/pos/PosShell.tsx` `MoreMenu`); web `PosD1a.test.tsx` "yetkiyle süzülür; Esc kapatır ve odak düğmeye döner; Panele dön"
  - Terminal Ayarları — **VAR** (D1-3) — ⋮ menüde yalnız `POS_MANAGE` olana (`can.manage`, `/pos/terminal/settings`), panelde terminaller sayfasını açar; ayarların kendisi POS-3'te (bkz. S-04)
  - (PIN sonrası) Önceki Adisyonlar — **VAR** (D1-2) — ⋮ menüden tam ekran (bkz. S-11)
  - (PIN sonrası) Ürün Satış Durumu (tükendi) — **VAR** — POS-3 ekranı (`StockOutDialog.tsx`), D1a ile ⋮ menüde de (yetkiyle)
  - (PIN sonrası) Raporlar — **PLANLI (POS-8)** — KP-77
  - PIN öncesi ve sonrası farklı menü — **VAR** (D1-3) — PIN ekranında ⋮ (terminal ayarları, panel, yardım, sürüm), PIN sonrası yetkiyle süzülen öğeler + bağlantı durumu; web "PIN öncesi menü…"
  - (6.2) Cari hesaplar **PLANLI (POS-5)**; yazıcıya serbest mesaj **PLANLI (POS-6)** — öğeler o aşamalarda menüye eklenir
  - (POS-4 main'de) Adisyon işlemleri (taşı, birleştir, indirim, ikram, iptal) ⋮ menüde açık adisyonda ve işlem yetkisiyle; "İşlem günlüğü" yalnız `POS_MANAGE` (panelde) — **VAR** (`PosShell.tsx`, web "yönetici terminal ayarlarını görür…")
- Bizdeki fazlası (D1a): menüde canlı bağlantı durumu (üç parça), Esc ile kapanır ve odak düğmeye döner, yönetici olmayan terminal ayarı öğesini görmez.
- Bugün kazanan: **Kardo** — Kasa Kapanışı, Giderler, Raporlar (POS-8), Mutfak Ekranı (POS-6), Cari hesaplar (POS-5), yazıcıya mesaj (POS-6) PLANLI.
- Eksik menü öğeleri POS-5, 6 ve 8 ekranlarına bağlı. POS-4 işlem günlüğü ve adisyon işlemleri yetkiyle görünür.
- Kullanılabilirlik — Esc menüyü kapatıp odağı düğmeye döndürür (`PosD1a.test.tsx`).

##### A·S-04 Terminal Ayarları (POS-1'deki terminal)
- Kaynak: K pos/10:12-25
- Kardo özellikleri ve bizdeki durum:
  - Altı terminal türü — **KISMİ** — `settings.ts` içinde altı rol var. Kasa ve sipariş satış yapabilir. Diğer rollerin bağımsız ekranları ayrı aşamalarda.
  - Yazıcı servisi ve POS köprüsü — **KISMİ** — profil bağlanabilir. `TerminalApp.tsx` köprüden yanıt almadan bağlı göstermez.
  - Görünüm — **VAR** — `layout` ile otomatik, bilgisayar, tablet veya telefon.
  - Bağlı ÖKC ve varsayılan yazıcı — **PLANLI (POS-6, POS-9)**
  - Ürün fotoğrafı göster — **VAR** — `CatalogPane.tsx` içinde `showImages` kapalıyken görsel istenmez (`PosD1a.test.tsx`).
  - Siparişte zil çal — **KISMİ** — `orderBell` açıksa yeni paket ve QR siparişi için bir kez çalar. İlk listedekiler sessizdir (`delivery/reports.ts`, `ServiceNotices`, `PosD1a.test.tsx`, `pos-d1a.e2e-spec.ts`). Mutfak bağlantısı POS-6.
  - Sistem klavyesini gizle — **VAR** — `hideSoftKeyboard` ve ayrı `onScreenKeyboard` seçeneği.
  - Garson çağrısı ve zil — **VAR** — `waiterCalls`, `waiterCallBell`, POS-7 `ServiceNotices` ve `pos-qr-order.e2e-spec.ts`. Cihazda ses denenmedi.
  - Satış ekranından terminal ayarına erişim — **VAR** (D1-3) — ⋮ "Terminal ayarları" (yetkiyle) panelde terminal/profil ayarını açar; ayarlar POS-3 profilinde (rol, görünüm, görsel, zil, sistem klavyesi) ve D1a'da "uygulamanın ekran klavyesi" (`onScreenKeyboard`)
- Ayarlar işletme, profil ve terminal sırasıyla uygulanır (`settings.ts`, `SettingsEditor.tsx`).
- Bizdeki fazlası: Kardo'da "Terminal Ayarları" eski panele atıyor (K pos/10:13, 85); bizde terminal aynı panelde ve son görülme/son kasiyerle.
- Bugün kazanan: **Kardo**.
- Kalan iş, yazıcı ve cihaz bağlantılarıyla satış yapmayan rollere ait ekranlar.
- Hareketsizlik süresi `autoLockSec` ile ayarlanır. Açık işlemde bekleme için bkz. S-14.

##### A·S-05 Hızlı satış (masasız) ekranı
- Kaynak: K pos/06:11 ("hızlı satışı aç"); K pos/09:30-33; K pos/13:40
- Kardo özellikleri ve bizdeki durum:
  - Masasız tezgâh satışı — **VAR** — main `SaleScreen.tsx` (tek ekran: kategori, ızgara, adisyon); e2e `pos-quick-sale` "hızlı satış: ekle, adet, müşteri, nakit öde → satış kaydı, raporlar, stok, sadakat"; web "eşleme → PIN → ürün ekle → nakit öde → para üstü görünür"
  - Masalı ve hızlı satış ayarı — **VAR** — `tableSales`, `quickSales`, `startPage` (`settings.ts`, `TerminalApp.tsx`).
- Bizdeki fazlası (kodda): Beklet ve "Bekleyenler" (`SaleScreen.tsx` 1b `:449-456`, `TicketsDrawer.tsx`; test "Beklet adisyonu açık bırakır; Bekleyenler'den devam edilir"), barkod okutma tamponu (`useBarcode.ts`; test "barkod okutma pakette eşleşeni ekler…"), müşteri/sadakat kartı (`CustomerDialog.tsx`, `SET_CUSTOMER`), F2/F8/F9, +/−/Del kısayolları (1b `:544-596`), 409 sürüm çatışmasında güncel adisyon (test "409 sürüm çatışmasında sunucudaki adisyon alınır"), son paketle anında açılış (`hooks.ts:61-107`), KDV ayrıştırması panelde (1b `TicketPanel.tsx:253-273`), Temizle onaylı (test "Temizle kalemleri tek tek çıkarır…"), satışın aynı saniyede Satışlar/raporlar/stok/sadakata yazılması (`docs/pos-1.md:52-62`).
- Bugün kazanan: **biz** — Kardo hızlı satışın kendisi canlı görülmedi; bilinen tek madde var + çok sayıda görünür fazla. (Masalı mod POS-3 ayrı.)
- Kazanmak için iş: yok (POS-3 mod ayarı).
- Kullanılabilirlik — **dokunuş sayısı (1 ürün + nakit tam ödeme)**:
  - main: ürün (1) → "Nakit" (2) → pencerede alan boş "Ödemeyi al" (3) = **3**; sonraki satışa geçmek için tam ekran "Ödeme alındı"da "Yeni satış" (+1, Enter de olur). Klavyeyle: barkod + F8 + Enter (+Enter).
  - 1b, hazır Nakit (para üstü hesaplayıcı açık): aynı **3 (+1)**; Nakit'te bayrak kapatılırsa ürün (1) → Nakit (2) = **2 (+1)** (1b `SaleScreen.tsx:412-416`, test "para üstü hesaplayıcısı kapalı nakit…").
  - Kardo masalı akış (K pos/12:23-52): masa (1) → ürün, taslak (2) → "Adisyona Ekle" (3, masalara döner) → masa (4) → "Ödeme Al" (5) → Nakit (6) → "Ödemeyi Tamamla" (7) = **~7**; tek dokunuşla ödeme (K pos/13:40) ile ~6. Kardo hızlı satış dokunuşu **doğrulanamadı** (tahmin ≥3).
  - Düzen: md'de 176/208 px kategori, orta ızgara, 360/420 px adisyon; xs'de üst üste. Ürün kutucuğu ≥104 px, kategori 52 px, ödeme düğmeleri 56 px, adet düğmeleri 44 px. Yükleniyor iskelet (12 kutu), boş katalog yönlendirmesi, paket hatası `Alert`. Bildirimler Snackbar (hata 8 sn). `aria-live` toplam, `aria-current` seçili kalem.

##### A·S-06 Adisyon ekranı: ürün ızgarası, kategori, arama, ekran klavyesi
- Kaynak: K pos/12:27; K pos/11:84 (görülemeyenler); K pos/10:24
- Kardo özellikleri ve bizdeki durum:
  - Ürün ızgarası (kart) — **VAR** — `CatalogPane.tsx` (main; 1b görselli `:313-410`)
  - Kategori sekmeleri — **VAR** — `CategoryRail` (main; 1b alt kategori çipleri `:82-128`, gizli kategori `:33-51`); test (1b) "gizli kategori listelenmez ama aranır; üst kategoride alt kategori çipleri"
  - Anlık arama — **VAR** — ad/kod/barkod (ek barkod dahil) (1b `:61-79`, `:421`), Enter ilk eşleşeni ekler; test "arama kutusunda Enter ilk eşleşeni ekler; F9 kartla ödeme penceresini açar"
  - Ekran (yazılımsal) klavyesi ile arama — **VAR** (D1-12) — yeniden kullanılabilir `OskProvider`/`useOskField` (`apps/web/src/pages/pos/OnScreenKeyboard.tsx`), Türkçe Q ve sayı düzeni; terminal ayarı `onScreenKeyboard` (işletme → profil → terminal); arama, müşteri, masa açılışındaki müşteri adı alanlarına bağlı; barkod/F2 odağı klavyeyi açmaz, dokununca açılır (K kod/D:116); `hideSoftKeyboard` artık arama ve tutar alanında da sistem klavyesini bastırır; web `PosD1a.test.tsx` "ayar açıkken arama alanına dokununca açılır, F2 ile odak açmaz…", "müşteri penceresinde de çalışır…"
  - Taslak sepet (sarı) + "Adisyona Ekle" onayı — **PLANLI (POS-6)** — "mutfağa gönder" (`docs/pos-plan.md:651`); bugün kalem anında sunucuya yazılır (iyimser, "gönderiliyor" durumu `TicketPanel.tsx:185`)
  - Geçmiş / Sepet sekmeleri — **EKSİK** — tek kalem listesi; planda ayrı satır yok (POS-6 gönderim modeline bağlı)
- Bizdeki fazlası: ürün kutucuğunda adisyondaki adet rozeti, kategori adı ve kodu, "Seçenekli/Menü/Kg" rozetleri; F2 ile aramaya odak; barkodla seçimli ürün (POS-2).
  - Günlük ürün sınırı (KP-123) — **VAR** — ⋮ → Günlük satış sınırı, haftanın yedi günü, şube iş gününde yenileme ve kutucukta kalan miktar. `daily-limits.service.ts`, `DailyLimitDialog.tsx`, `d1a.spec.ts`, `PosD1a.test.tsx`.
- Bugün kazanan: **Kardo** — gönderim onayı ile Geçmiş ve Sepet ayrımı POS-6’ya bağlı.
- Ekran klavyesi açıkken pencereler yukarı hizalanır. Geçmişte okutulan barkod arkadaki adisyona yazılmaz (`useBarcode.ts`).
- Kullanılabilirlik: arama kutusu 48 px, `aria-keyshortcuts="F2"`; kutucuklarda tam erişilebilir ad ("Çay, ₺15,00, adisyonda 2"). Seçimli ürünlerde `aria-haspopup="dialog"`.

##### A·S-07 Adisyon başlığı (kişi, açılış, masa süresi, son sipariş, ürün adedi)
- Kaynak: K pos/12:25
- Kardo özellikleri ve bizdeki durum:
  - Kişi sayısı — **VAR** — `TableContext.tsx`.
  - Açılış zamanı — **VAR** (D1-8) — adisyon başlığında "Açılış 14:05 · N ürün · son sipariş X önce" (`apps/web/src/pages/pos/TicketPanel.tsx`); web `PosD1a.test.tsx` "…başlıkta açılış ve ürün adedi"
  - Masa süresi — **VAR** — `TableContext.tsx`.
  - Son siparişten geçen süre — **VAR** — `TicketPanel.tsx` içinde `lastOrderAt`.
  - Ürün adedi — **VAR** (D1-8) — başlıkta (yukarı)
  - Açılış saati şubenin saat diliminde görünür (`branchTime`, `PosD1a.test.tsx`).
  - Sağ panel simgeleri: yazdır **PLANLI (POS-6)**; adisyon notu **VAR** (POS-4 main'de: `SET_TICKET_NOTE`, `TicketNoteDialog.tsx`); sadakat **VAR** ("Müşteri ekle" `TicketPanel.tsx`); ⋮ **VAR** (POS-4 adisyon işlemleri menüsü, F6; D1a ile kabuğun ⋮ menüsünde de "Adisyon işlemleri")
- Bizdeki fazlası: başlıkta adisyon numarası ve müşteri etiketi; KDV hariç ara toplam ve KDV (`TicketPanel.tsx:253-267`).
- Bugün kazanan: **Kardo** — yalnız yazdır (POS-6) PLANLI; POS-4 main'e girdiği için adisyon notu ve ⋮ işlemleri VAR. POS-6 ile **biz** (fazla: başlıkta son sipariş süresi, açılış ve ürün adedi tek satırda).
- Kalan iş, POS-6 yazdırma bağlantısı.
- Kullanılabilirlik: başlık tek satır, h2.

##### A·S-08 Ürün detay penceresi (not, ön tanımlı not, adet)
- Kaynak: K pos/12:27; K pos/10:57
- Kardo özellikleri ve bizdeki durum:
  - Not — **VAR** (main, POS-2) — kalemin not simgesi → `NoteDialog` (`NoteEditor.tsx:81-132`, `SET_NOTE`); seçimli üründe pencerede not (`OptionDialog.tsx:90`)
  - Ön tanımlı notlar — **VAR** (main, POS-2) — `NoteField presets` (`NoteEditor.tsx:33-40`), panel `Seçenekler › Hazır notlar` (`/pos/note-presets`)
  - Adet — **VAR** — seçimli üründe pencerede adet (`OptionDialog.tsx:91`), kalemde +/− ve 1b toplu çarpan
  - Ekle — **VAR**
  - Seçimsiz üründe eklemeden önce detay penceresi (turuncu simge) — **VAR** (D1-8) — kutucukta köşe simgesi (44 px) ya da 550 ms uzun basma "Ayrıntıyla ekle" penceresi: not, hazır not, adet, canlı tutar; Enter ekler (`apps/web/src/pages/pos/DetailAddDialog.tsx`, `CatalogPane.tsx` `onDetail`); bekleyen toplu adet pencereye geçer; web `PosD1a.test.tsx` "köşe simgesi ve uzun basma pencereyi açar; Enter not ve adetle ekler…"
- Test: `PosScreen.test.tsx` "not ve adetle eklenir; kalem düzenlenince UPDATE_LINE, not değişince SET_NOTE gider" (POS-2).
- Bizdeki fazlası: son seçimin hatırlanması (`readLastChoice`), kalemi sonradan düzenleme (`UPDATE_LINE`).
- Bugün kazanan: **biz** — bütün maddeler VAR; fazla: iki yol (uzun basma + görünür köşe simgesi), toplu adetin pencereye geçmesi, son seçimin hatırlanması, kalemi sonradan düzenleme.
- POS-4 açık fiyatında önce birim fiyat sorulur. Toplu adet ve not tek ekleme komutuyla gider (`PosD1a.test.tsx`, D1-8).
- Kullanılabilirlik: not düğmesi 44 px, notlu kalemde vurgulu renk.

##### A·S-09 Toplu giriş (Kardo 25 sınırı)
- Kaynak: K pos/10:58
- Kardo özellikleri ve bizdeki durum:
  - Adet × ürün toplu giriş — **VAR (1b)** — sayı yaz + `*`/`×` + ürün, ya da "× Toplu adet" penceresi (1b `SaleScreen.tsx:525-582`, `QuantityDialogs.tsx:126-170`, `CatalogPane.tsx:445`); test (1b) "toplu kalem: sayı ve * sonraki ürünü o adetle ekler…"; e2e "…adet üst sınırı 9999 (25 sınırı yok)"
  - 25 kalem sınırı — fark: bizde 9999 (sunucu)
- Bizdeki fazlası: 25 sınırı yok; kg ürününde ondalık çarpan doğrudan kg; çarpan rozeti ve "Temizle".
- Bugün kazanan: **biz** — §6.1’deki düzeltme geçerli. Kardo’da sınır yola göre değişiyor.
- Sunucuda `money.ts` ve ayrıntıda `DetailAddDialog.tsx` aynı 9999 sınırını kullanır.
- Kullanılabilirlik: çarpan durumu `role="status"` + `aria-live`; Esc iptal. Barkod okuyucunun rakamları taslağa düşüp okuma bitince silinir (`:89-98`).

##### A·S-10 Kg / tartı
- Kaynak: K pos/06:24; K pos/01:21; KK yeni-panel/01-pos-menu.md:64
- Kardo özellikleri ve bizdeki durum:
  - Kilogramla satılan ürün, miktar girişi — **VAR (1b)** — `KgDialog` (1b `QuantityDialogs.tsx:48-124`, tuş takımı + klavye, canlı tutar), kalemde miktar düğmesi (1b `TicketPanel.tsx:190-201`); test (1b) "kg ürünü: miktar penceresi canlı tutar gösterir, Enter ekler; kalemde miktar düzenlenir"; e2e "kg ürünü: 0,350 kg kuruşa doğru yuvarlanır, her tartım ayrı kalem…"
  - Tartı entegrasyonu — **PLANLI (POS-6)** — `docs/pos-plan.md:691, 980`
- Bizdeki fazlası: gram duyarlılığı ve kuruşa yuvarlama özellik testi (`money.spec.ts`), her tartım ayrı kalem.
- Bugün kazanan: **Kardo** — elle kg girişi var, tartı bağlantısı yok.
- Kazanmak için iş: POS-6 tartı sürücüsü.
- Kullanılabilirlik: kg penceresinde ekran tuş takımı (dokunmatik dostu), kutucukta "/kg" ve "Kg" rozeti.

##### A·S-11 Önceki Adisyonlar (`/receipt_history`)
- Kaynak: K pos/11:31-32; K pos/13:61
- Kardo özellikleri ve bizdeki durum:
  - Liste — **VAR** (D1-2) — ⋮ "Önceki adisyonlar" tam ekran (`apps/web/src/pages/pos/HistoryScreen.tsx`), `GET /pos/receipts` (`apps/api/src/pos/receipts.service.ts`): tarih aralığı (şube saat diliminde, en çok 92 gün), durum, masa (masasız dahil), personel, ödeme yöntemi, adisyon no süzgeçleri **adreste** (`?ekran=onceki&bas=…&sayfa=…&adisyon=…`); e2e `pos-d1a` "D1-2: önceki adisyonlar sayfalı; tarih, personel, yöntem, masa ve durum süzgeçleri…", web "sayfalı; süzgeçler adreste…", "adresle açılır (yenilemede süzgeç korunur)"
  - Sütun Adisyon No — **VAR** (`#numara`)
  - Masa — **VAR** (bölüm · masa ya da "Hızlı satış")
  - Ürünler — **VAR** ("2× Çay, Simit +3")
  - Ürün Toplamı / Tutar / Ödeme Toplamı ayrı — **VAR** — üç sütun + yöntem adları; tutar ≠ ödeme satırında "Fazla/Eksik ödeme" rozeti (fazla)
  - Kapanma zamanı — **VAR** — şube saatinde kapanma ve kapatan kişi (`HistoryScreen.tsx`).
  - İşlemler — **VAR** — ayrıntı, yazıcı tanımlıysa POS-6 kuyruğuna kopya, yetkili kasada gerekçeli yeniden açma ve iade. `HistoryScreen.tsx`, `usePayments.tsx`, `PosD1a.test.tsx`, `pos-payment-concurrency.e2e-spec.ts`.
  - (6.2) Adisyon detayı: açan ve kapatan, fiyat değişikliği geçmişi, ödemeler, kalan — **VAR** (D1-2) — `GET /pos/receipts/:id`: fiş görünümü, açan/garson/kapatan/terminal, ödemeler (alan kişi, alınan/para üstü), fiyat değişiklikleri (POS-4 olay türleri: `PRICE_OVERRIDE`, `DISCOUNT`, `TREAT`, `SERVICE_CHARGE`…), çıkarılan kalemler, işlem geçmişi
  - Yenile düğmesi — **VAR**
  - Sayfalama — **VAR** (20'lik sayfa, süzgece uyan ödenen toplamı altta)
- Bizdeki fazlası: iptal edilmiş adisyon üstü çizili + "İptal", müşteri etiketi, iskelet/boş/hata durumları; D1a ile süzgeçler (Kardo'da süzgeç yok) ve adreste, ödeme ≠ tutar rozeti, çıkarılan kalemler ve işlem geçmişi, dar ekranda kart görünümü, yeniden açma yetkiyle (Kardo'da istemcide denetim yok).
- Bugün kazanan: **biz** (D1a, POS-5 ve POS-6). Ödeme toplamına reddedilen ve silinen kayıtlar girmez, durumları ayrıntıda görünür. Bahşiş ve iade ayrı gösterilir.
- Kullanılabilirlik — doğrudan adreste yöntem listesi yüklenir. Fiyat değişimi eski ve yeni tutar, gerekçe ve şube saatiyle görünür. İptal süzgecinde ödenen toplam sıfırdır (`PosD1a.test.tsx`, `pos-d1a.e2e-spec.ts`).

##### A·S-12 Tek dokunuşla tam ödeme (payAllWithPm)
- Kaynak: K pos/13:40, 88
- Kardo özellikleri ve bizdeki durum:
  - Ödeme yöntemi düğmesi tutarın tamamını o yöntemle tek dokunuşta kapatır — **VAR** (POS-5 ile güncellendi) — ayar `fastPayment`, yöntemde `fastPayment` ve `shortcutKey` (F1–F12); `apps/web/src/pages/pos/payment/usePayments.tsx` `quick`, `paymentModel.ts` `fastMethods`, `fKeyMap`; onay penceresi ayarı `confirmPayment`; test `PaymentScreen.test.tsx` "F-tuşu: yöntemin kısayolu (F5) kalanın tamamını tek tuşla öder; adisyon yüklenmeden tetiklenmez", "confirmPayment açıksa hızlı ödeme 'Emin misiniz?' sorar". Önceki not: yalnız nakitte ve "Para üstü hesaplayıcı" kapalıysa (1b `SaleScreen.tsx:412-416`, test "para üstü hesaplayıcısı kapalı nakit tam tutarı tek dokunuşla alır"); kartta her zaman onay penceresi ("Onaylandı, kapat", 1b `PaymentDialog.tsx:150`); main'de hiçbir yöntemde yok (`SaleScreen.tsx:297-303`)
- Bizdeki fazlası: klavyede F8/F9 + Enter (iki tuş); D1a: tuş çakışmasında sunucu 409 ve panelde dolu tuşun kimde olduğu, F2 koruması, hızlı düğmede şimşek ve ekran okuyucu etiketi, tuşsuz nakit/karta F8/F9 yedeği.
- Bugün kazanan: **biz** — §6.4.1’in hızlı yöntem, kısayol ve onay ayarı ölçütleri karşılandı.
- POS-5 kabulüne yöntem sırasını, hızlı tam ödemeyi ve ayrılmış tuşları koruma eklendi (`pos-plan.md`). F2 aramaya, F4 ve F6 POS-4 işlemlerine ayrıldı.
- D1a ve POS-5 birlikte: `PosD1a.test.tsx` paket sırası, şimşek, erişilebilir etiket, onay ayarı ve bekleyen marşı sınar. `PaymentScreen.test.tsx` kısmi nakit sonrası kalanla kart isteğini ve cihaz beklemesini sınar. F7 ödeme ekranını açar. `PAY` yeniden denemede aynı `clientOpId` ile gider.
- Kullanılabilirlik: bkz. S-05 dokunuş sayıları.

##### A·S-13 Ödeme penceresi (POS-1 bugünkü hâli; asıl ödeme POS-5)
- Kaynak: K pos/12:45-52; K pos/04:5-14
- Kardo özellikleri ve bizdeki durum:
  - Ödeme türleri (Nakit, Kredi Kartı, Ödenmez) — **VAR** (POS-5 ile güncellendi) — paketteki yöntemler düğme olarak (1b `TicketPanel.tsx:275-304`); Ödenmez **VAR** (POS-5 ile güncellendi) (`UNPAID` türü, yalnız `POS_UNPAID` ile görünür; `paymentModel.ts` `methodStates`)
  - Nakit: alınan tutar, para üstü, ödenecek — **VAR** — `PaymentDialog.tsx:73-121` (main ve 1b)
  - Hızlı tutar düğmeleri (100/150/200) — **VAR** — `cashSuggestions` ("Tam" + yuvarlamalar, 1b `:97-113`)
  - "Ödemeyi Tamamla" — **VAR** — "Ödemeyi al" / Enter
  - Ekran tuş takımı — **VAR** (D1a) — nakitte `Numpad` (`PaymentDialog.tsx`), ekran klavyesi/sistem klavyesi gizleme açıkken tutar alanı sistem klavyesini açmaz; web "…nakitte ekran tuş takımı tutarı yazar"
  - (6.2) Ödeme onay penceresini atlama ayarı (`disable_payment_confirmation`) — **VAR** (D1-10) — `confirmPayment` ayarı (bkz. S-12)
  - Ekran tuş takımı — **VAR** (POS-5 ile güncellendi) — `apps/web/src/pages/pos/payment/Keypad.tsx` (0–9, 00, virgül, sil, temizle, 1/2, 1/3, 1/4, 1/n); test `paymentModel.test.ts` "tuş takımı". Önceki not: tutar alanı `inputMode="decimal"` (cihaz klavyesi); `Numpad` bileşeni var ama ödemede kullanılmıyor
  - Kesir bölme 1/2…1/n, tutar alanı, kalem bazlı bölme, Seçilen/Ödenen/Kalan/Toplam, Ödeme Geçmişi, kısmi ödeme — **VAR** (POS-5 ile güncellendi) — `PaymentScreen.tsx` (Seçilen / Ödenen / Kalan / Toplam), `SplitPanel.tsx`, `PaymentHistory.tsx`; API `payments.ts` `pay` (FULL/AMOUNT/ITEMS/SPLIT). Önceki not: `docs/pos-plan.md:1176` (§9 #12: "tutar = toplam şartı")
  - Kalan sıfırlanınca kapanış — **VAR** — tek ödemede adisyon kapanır, "Ödeme alındı" ekranı (`PaymentDialog.tsx:162-195`)
- Bizdeki fazlası: tam ekran büyük para üstü (96 px), eksik tutarda "Eksik: ₺…" uyarısı, Esc/Enter, çatışmada pencerenin kapanıp güncel adisyonun gelmesi (1b `SaleScreen.tsx:431-438`).
- **POS-5 sonrası (pos/05-odeme):** kazanan **biz**. Bütün maddeler VAR; §6.2'deki "onay penceresini atlama" (`confirmPayment`, varsayılan kapalı) ve "dörtten çok yöntemde ilk üç + Diğer" (`paymentModel.ts` `splitDirect`) de VAR. Fazla: kısmi nakitte "kalan X kalacak", alınan ve para üstü kaydı, bahşiş, fazla tutar istemcide ve sunucuda engelli, ağ hatasında aynı `clientOpId` ile yeniden deneme.
- Kullanılabilirlik: düğmeler 52 px, `autoFocus` (nakitte tutar alanı, kartta onay); `aria-live` para üstü; hata pencerede kalır.

##### A·S-14 Otomatik kilit / sipariş sonrası yönlendirme / paroladan sonra açılacak sayfa
- Kaynak: K pos/06:14-16; K pos/09:10
- Kardo özellikleri ve bizdeki durum:
  - Otomatik şifre ekranına dönme süresi (sn, ayarlı) — **VAR** — POS-3 `autoLockSec` (0 ya da 10–3600 sn; işletme → profil → terminal; `TerminalApp.tsx`)
  - Sipariş sonrası yönlendirme (şifre ekranı / masa ekranı / adisyonda kal) — **VAR** — masada "Kaydet" sonrası POS-3 `afterOrder`; ödeme sonrası D1a `afterPayment` (AUTO: masadan geldiyse masa planı, değilse yeni satış / TABLES / PIN) (`apps/api/src/pos/settings.ts`, `SaleScreen.tsx` `newSale`); e2e `pos-d1a` "D1-10, A·S-14: yeni ayarlar…"
  - Paroladan sonra açılacak sayfa (masalar / hızlı satış) — **VAR** — POS-3 `startPage`
  - (6.2) Açık işlemde kilit bekler — **VAR** (D1-14) — satış pencereleri, geçmiş, masa açma ve bekleyen komutlar için `useIdleHold`. Ödeme ve kuyruk süreleri sahte saatle sınanır (`PosD1a.test.tsx`).
  - (6.3.2-9) Çıkışın sunucuda olması — **VAR** (D1-13, Kardo'da yalnız yerel) — `DELETE /pos/session` (`apps/api/src/pos/pos-auth.service.ts` `endSession`; terminal `staff_sessions_valid_after`), Kilitle ve hareketsizlik kilidi çağırır, ağ yokken kuyruk (`apps/web/src/lib/posD1a.ts` `endSession`/`flushSessionEnds`); e2e `pos-d1a` "D1-13: kilitten sonra eski belirteçle komut 401…", birim `posD1a.test.ts` "çevrimdışıyken kuyruğa…", web "ağ yokken kilit yerelde olur; ilk bağlantıda iptal gönderilir"
  - (6.2) Kasa kapanışından sonra personel oturumu kapanır — **PLANLI (POS-8)** — POS kasa oturumu POS-8'de; uç (`endSession`) hazır
  - Elle kilit — **VAR** — "Kilitle" (`TopBar.tsx:98`)
- Bizdeki fazlası: PIN değişince/yetki alınınca oturumun anında düşmesi (e2e "yetkisi alınan kişinin oturumu geçersiz olur"); D1a: kilit sunucuda da (Kardo yerelde), çevrimdışı kilit kuyruğu, ödeme sonrası yönlendirmede "masadan geldiyse masa planı" kipi.
- Bugün kazanan: **Kardo** — yalnız "kasa kapanışından sonra oturum kapanır" (POS-8) PLANLI; POS-8'de **biz**.
- Kalan iş, POS-8 kasa kapanışında sunucu oturumunu sonlandırma.
- Kullanılabilirlik: kilitlenince personel listesi tazelenir (kilitli PIN rozetleri, `PosScreenPage.tsx:98-103`).

##### A·S-15 Tercihler (diller)
- Kaynak: K pos/06:7-8; K pos/10:6
- Kardo özellikleri ve bizdeki durum:
  - Varsayılan dil ve etkin diller (7 dil) — **KISMİ** — Ürün ve kategori adları Türkçenin yanı sıra Hollandaca dahil yedi dilde girilebilir (`nameI18n`, `lib/posCatalog.ts`, D1b-5). Seçim grubu, seçenek ve menü bölümü de çeviri alır (`options.service.ts`, `posOptions.test.tsx`). İşletme düzeyinde etkin dil seçimi eksik.
  - POS arayüz dili — **KISMİ (POS-10c)** — Türkçe ve İngilizce seçilebilir. Bazı öğeler yalnız Türkçe (`terminalLanguage.ts`).
- Bizdeki fazlası: yok.
- Bugün kazanan: **Kardo**.
- İşletmede etkin dil seçimi ve diğer arayüz çevirileri POS-10 kapsamındadır.
- Kullanılabilirlik — Panelde içerik dilleri katlanır alanda. PIN ekranında ve terminal alt çubuğunda dil seçilebilir (`PinScreen.tsx`, `TerminalTools.tsx`).

---

#### Plan ve belgede yazılı olup kodda bulunamayanlar

Kaynaklar: `docs/pos-plan.md` POS-1 bölümü (366-420), §9 POS-1 ek işleri (1157-1187), izlenebilirlik (923-1110); `wt-01b/docs/pos-1b.md`; `docs/pos-1.md`.

D1b güncellemesi — Aşağıdaki ilk incelemenin 1 ve 2. maddeleri D1b-1, 3. maddesi POS-2b, 4 ve 5. maddeleri D1-6 ile karşılandı. 6. maddede etiket yalnız KP-75 (POS-6) altında. Kod ve test kanıtları [satış kataloğu notlarında](pos-d1b.md). İlk incelemenin sayımları ve oyları korunmuştur.

1. **Kategori tipi** (Ana ürün / Ekstra / Dahil edilmeyecek) — plan KP-13 ve KP-48 "→ POS-1b" (`docs/pos-plan.md:168-171, 246, 977`); 1b şemasında alan yok ((1b) `schema.prisma:7072-7098`), 1b belgesi bahsetmiyor.
2. **Kategori görseli** — KP-48 "kategori görseli" POS-1b'ye yazılı (`:246`); yalnız ürün görseli yapıldı.
3. **Çok dilli opsiyon ve menü bölümü adı** — KP-50 "Çok dilli ürün/opsiyon/slot adı" → POS-1b (`:248, 979`); `nameI18n` yalnız `PosMenuCategory` ve `PosMenuItem`'da ((1b) `schema.prisma:7088, 7136`).
4. **Kategori detayı sayfası** — §5.1 satır 57 "→ POS-1b" (`:1059` civarı); ayrı sayfa/adres yok (süzgeç).
5. **Ürün detayı ayrı sayfa** — §5.1 satır 58 "POS-1b (görsel, ek barkod, fiyat geçmişi kartı)"; kartlar pencere içinde, ayrı detay sayfası yok (madde olarak kısmen karşılanmış).
6. **"Etiket yazdır"** — KP-13 "→ POS-1b, POS-9" içinde sayılmış (`:170`); kodda yok (izlenebilirlikte KP-75 POS-6'ya da yazılı — çelişki).
7. **Satış ekranında "son kullanılanlar / favoriler"** — K pos/09 önerisi; planda POS-1 "Kardo'dan iyi" yok — madde değil, not.
8. POS-1 "Kardo'dan iyi: terminal kaybolursa panelden **tek tıkla** kaldırılır" — kodda onay penceresiyle iki tık (`PosTerminalsPage.tsx:129, 165`); küçük.
9. PIN ekranındaki yönlendirme metni "Panel › Satış ekranı › **Personel PIN'leri**" (`PinScreen.tsx:91`) — böyle bir sayfa adı yok; sayfa "Terminaller ve PIN'ler".
10. POS-1 kabulü "site şeması satır 86 'var'" — esl.md satır 86 başka bir sayfa (İndirim Türleri arşivi); kastedilen satır doğrulanamadı (bkz. Doğrulanamayanlar).
11. 1b belgesi "Web: bkz. PR açıklaması" — PR açıklaması okunmadı (ağ yok); web testleri dosyalarda görüldü (`posCatalogExtras.test.tsx`, 1b `PosScreen.test.tsx` "katalog ekleri (POS-1b)").
12. Tek dokunuşla tam ödeme (K pos/13:88 "POS-5: tek dokunuşla tam ödeme kısayolu eklenmeli") — `docs/pos-plan.md`'de hiçbir aşamaya yazılmamış; ayrıca planda `K pos/11`, `K pos/12`, `K pos/13` hiç atıflanmamış (taslak sepet/"Adisyona Ekle", adisyon başlığı, ⋮ menü, Önceki Adisyonlar sütunları, doğrudan URL 404 maddeleri planda yok).
13. Ödeme yöntemi **sıralaması** — Kardo'da var (KK 02:175), `sortOrder` sütunu var; ne §9'da ne plan aşamalarında satırı var.

§9'daki 1, 3-9 maddeleri (POS-1b) kodda doğrulandı: bayraklar, görsel, kg/ondalık, ek + iç barkod, alt kategori + POS'ta göster, toplu fiyat/KDV + Excel, ileri tarihli fiyat, çok dilli ad (veri). Hepsi yalnız **1b dalında**; main'de yok.

#### Doğrulanamayanlar

- Kardo hızlı satış (masasız) ekranı canlı görülmedi (K pos/06:11 yalnız ayar); S-05 dokunuş kıyası masalı akıştan (K pos/12) çıkarım.
- Kardo `payAllWithPm` düğmesinin ekrandaki yeri (adisyon mu ödeme ekranı mı) paket çözümlemesinden; görülmedi (K pos/13:40).
- Kardo ürün detay penceresinin (turuncu simge) seçimsiz üründe tam alanları yalnız K pos/12:27'deki kadar biliniyor.
- Kardo "Değişiklikleri POS'a Aktar", "Excele Aktar", Excel yükleme sonrası adımlar, görsel yükleme görülmedi (KK 01:297-307); kıyas kayıttaki tanımla yapıldı.
- Kardo menü ağacındaki göz simgesinin anlamı kaynaklar arasında farklı (K pos/01:6 "POS'ta göster/gizle", KK 01:25 "Ürünleri görüntüle"); KISMİ her iki anlama göre verildi.
- ESL 88 hedefi "arşivli kalem geçmiş kapanışlarda görünür, yeni kapanışta seçilemez": kasa kapanışı tarafı bu kapsamda okunmadı.
- POS-1 kabulündeki "site şeması satır 86": hangi belgenin satırı olduğu anlaşılamadı.
- 1b PR açıklaması (web testleri listesi) ağ yasağı nedeniyle okunmadı.
- Testler çalıştırılmadı (yalnız okundu); "VAR" kanıtları test adı + kod satırıdır. Tarayıcıda bakılmadı; kontrast ölçülmedi.
- `useSortable` klavye desteği `Sortable.tsx` başlığından ve yardım metninden (1b `PosCatalogPage.tsx:229`) çıkarıldı, ayrıca test edilmedi.

#### Özet sayılar

- Blok sayısı: **30** (panel 15: P-45, P-54, P-54F, P-55, P-56, P-57, P-58, P-58F, P-60, P-61, P-87, P-88, P-97, P-129, P-169; satış ekranı 15: S-01 … S-15).
- Kardo maddesi (durum etiketli madde satırı): **185**; satırın ilk etiketine göre:
  - VAR: **89** (bunların **32**'si yalnız 1b dalında, main'de yok)
  - KISMİ: **35**
  - EKSİK: **20** (bilinçli: Konaklama, PIN'i açık gösterme)
  - PLANLI: **41** (POS-3: 18, POS-4: 1, POS-5: 3, POS-6: 10, POS-7: 1, POS-8: 3, POS-9: 1, POS-10: 4; çok aşamalı maddeler ilk aşamada)
  - Bazı KISMİ satırları davranışın aşamasını ikinci etiket olarak taşır; bütün etiketler sayılırsa VAR 90, KISMİ 36, EKSİK 21, PLANLI 53.
- Kazanan dağılımı: **biz 7** (P-45, P-60*, P-61*, P-88, P-97, S-05, S-09*), **berabere 0**, **Kardo 23**. (* 1b birleşince; bugün main'de bu üçü de Kardo → main'e göre biz 4 / Kardo 26.)
- Dokunuş (1 ürün + nakit tam ödeme): biz main 3 (+1 "Yeni satış"), 1b bayrak kapalı 2 (+1); Kardo masalı ~7 (tek dokunuşla ödeme ile ~6), hızlı satış doğrulanamadı. PIN girişi: biz 6, Kardo 5.


### 1.B POS-2 ve POS-2b (main + #107)


**D1c devralma sonrası** — 24 blokta **biz 20, Kardo 4**. Kardo'da kalanlar B·REA (yolun anlamı), B·A1 (tek satırda mutfak yönlendirmesi), B·S3 (notun mutfak ve bar fişine aktarımı), B·S8 (marş kuralları). Aşağıdaki [main], [2b], [wt-03] notları ve eski iş listeleri ilk inceleme tarihine aittir. [d1c] kod ve test kanıtları için [aşama raporuna](pos-d1c.md) bakın. Veritabanı testleri yazıldı, yönetici koşusu bekleniyor. Diğer aşamaların oyları ile §6 ve §7'deki tarihsel sayımlar korunmuştur.

Okunan: `main` (ef220f0, POS-1 + POS-2), `wt-02b-secenek-ekleri` (POS-2b + 1b birleşik), karşılaştırma için `wt-03-masalar` (POS-3; yalnız tükendi için). Kardo: `origin/kardo-canli-inceleme` (K), `origin/kardo-kayitlari` (KK), `site-semasi-eslesme.md` (ESL) (KK ESL).

Etiketler: **[main]** = main'de kodda; **[2b]** = yalnız POS-2b dalında (main'e birleşmemiş); **[wt-03]** = yalnız POS-3 dalında. Durum, main + 2b birlikte düşünülerek verildi; main'e özgü durum ayrıca yazıldı. Yollar: main için `apps/...` = `apps/...`; 2b için `2b:apps/...` = `origin/pos/02b-secenek-ekleri/apps/...`.

Kullanılabilirlik notlarının hepsi koddan ve bileşen testlerinden çıkarıldı; tarayıcıda bakılmadı.

---

#### A. Panel

##### B·P59 Ürün detayı — Menü ürünü (set menü) hâli
- Kaynak: KK ESL:59; KK yeni-panel/01-pos-menu.md:68, 124-132; K pos/01:21, 27
- Kardo özellikleri ve bizdeki durum:
  - "Menü Ürünü" anahtarı, listede "Menü" rozeti — **VAR** [main] — `apps/web/src/pages/panel/pos/PosCatalogPage.tsx:678`; `POST/PATCH /pos/menu/items` `kind: SET`; test `posOptions.test.tsx` "menü rozeti, grup sayısı ve menü ürününün maliyet aralığı"
  - Menü ürününde KDV grubu gizlenir, bilgi kutusu (KDV ve stok bileşenlerden) — **VAR** [main] — `PosCatalogPage.tsx:679-682` (bilgi), `:714` (KDV alanı gizli)
  - Opsiyon kartları kaybolur (menü ürününe grup bağlanmaz) — **VAR** [main] — sunucu kuralı `400 POS_OPTIONS_INVALID` "menü ürününe grup bağlanmaz" (`docs/pos-2.md:155`, `apps/api/src/pos/options.service.ts`); test "ürünü menü ürününe çevirince grup bağlarının kalkacağını söyler ve türü gönderir"
  - "Ham Maddeler" bilgi metnine döner (menünün kendi reçetesi yok, maliyet bileşenlerden) — **VAR** [main] — `PosCatalogPage.tsx:742-750, 805` (menüde reçete alanı yok; `setCost` bileşen reçetelerinden)
  - "Menü Slotları" kartı: tanımlı slotu aramalı listeden bağlama, boş durum — **VAR** [main] — `apps/web/src/pages/panel/pos/ItemLinks.tsx:123-229` ("Bölüm ekle", "Henüz menü bölümü yok"); `PUT /pos/menu/items/:id/set-slots`
  - Bağlı slot satırında "Alternatif grup" metin kutusu ve kaldırma — **VAR** [main] — `ItemLinks.tsx:173-183`; test "menü ürününe bölümleri alternatif grupla bağlar; tek kalan alternatifi reddeder"
  - Ürün sayfasından "Yeni Slot" ile slot açma — **VAR** [d1c] — `apps/web/src/pages/panel/pos/ItemLinks.tsx` "Yeni bölüm" (açılan bölüm menüye kendiliğinden eklenir); test `posOptionsD1c.test.tsx` "menü ürününde "Yeni bölüm"…" — önceden **KISMİ** [main] — `ItemLinks.tsx:19-28, 198-200` yalnız Seçenekler › Menü bölümleri sayfasına bağlantı veriyor — ürün penceresinden bölüm açılamıyor
  - Bağlı slot adına tıklayınca slot detayına gitme — **VAR** [d1c] — `ItemLinks.tsx` `DetailLink` → `/panel/satis-ekrani/secenekler/bolum/:id` (yeni sekmede; pencere kaybolmaz); aynı test — önceden **KISMİ** [main] — bölüm başlığında genel bağlantı var (`ItemLinks.tsx:24-26`) — satır başına bölüme giden bağlantı yok
- Bizdeki fazlası: menü ürününde maliyet ve kâr marjı aralığı, "Eksik reçete" uyarısı (`PosCatalogPage.tsx:742-750, 362-376`); bölüm değişince maliyetin yeniden hesaplanacağı uyarısı (`:761`); türü değişince kalkacak bağların uyarısı (`droppedLinks`, `:684-688`); menü fiyatının kuruş kaybetmeden paylaştırılması (`apps/api/src/pos/money.ts` `allocate`; `selection.spec.ts` "toplam her zaman korunur").
- Bugün kazanan: **biz** (d1c) — iki KISMİ kapandı; fazla: ürün penceresinde açılan bölüm menüye kendiliğinden eklenir (Kardo'da bağlanmaz, KK 01:131), bölüm adından detay sayfası yeni sekmede (pencere kaybolmaz), maliyet/marj aralığı. (Önceki: Kardo.)
  - Önceki değerlendirme: **Kardo** — iki küçük madde KISMİ: ürün penceresinden bölüm açılamıyor, bölüme satırdan geçilemiyor.
- İlk incelemedeki iş: ürün penceresinde "Yeni bölüm" (açınca ürüne kendiliğinden bağlansın; Kardo'da bağlanmıyor, KK 01:131); bağlı bölüm adını Seçenekler sayfasındaki bölüm düzenleyicisine bağlantı yapmak.
- Kullanılabilirlik: ürün detayı Kardo'daki gibi ayrı bir sayfa değil, katalogdaki ürün düzenleme penceresi (adres yok, paylaşılamaz). Maliyet ve marj rozetleri tek satırda (`aria-label="Maliyet ve marj"`, `:740`). Alternatif grup alanı `datalist` öneriyle, satır başına `aria-label` (`ItemLinks.tsx:178`). Kaldırma düğmesi `IconButton size="small"`: dokunmatik hedef 44 px'in altında kalabilir.

##### B·P59b Ürün detayında opsiyon kartları (ürüne özel opsiyon, zorunlu/isteğe bağlı bağlama)
- Kaynak: KK yeni-panel/01-pos-menu.md:82, 86-87, 90-100, 207-208; K pos/01:13, 17
- Kardo özellikleri ve bizdeki durum:
  - Zorunlu ve isteğe bağlı grupları ürüne bağlama ("Bağlı" anahtarı) — **VAR** [main] — `ItemLinks.tsx:33-112` (sıralı liste + aramalı ekleme); `PUT /pos/menu/items/:id/option-groups`; test "ürüne seçim grubu ekler, sıralar ve sırayla gönderir"
  - Ürüne özel opsiyon (ad, ek fiyat, varsayılan) — **VAR** [main] — tek ürüne bağlanan seçim grubu olarak (`docs/pos-2.md:202-203` varsayımı; `optionEditors.tsx` grup düzenleyici) — ürün penceresinde satır içi ekleme yok, Seçenekler sayfasından açılıp bağlanıyor
  - Opsiyona stok kalemi + miktar + birim bağlama — **VAR** [2b] — `2b:apps/web/src/pages/panel/pos/StockOptionDialog.tsx:57-81`, `POST /pos/option-groups/from-stock` (`2b:apps/api/src/pos/pos.controller.ts:82`); e2e `pos-options-extras` "stok kartından ürünlere seçenek olarak ekle: grup açılır, ürünlere bağlanır, reçete opsiyonu yazılır, satışta stok düşer" — main'de **KISMİ**: seçenek yalnız var olan reçete opsiyonuna bağlanıyor (`docs/pos-2.md:221-222`)
  - Boş durum ve "Opsiyonları yönet →" — **VAR** [main] — `ItemLinks.tsx:81-84`
  - Satırdan kaldırma — **VAR** [main] — `ItemLinks.tsx:71`
- Bizdeki fazlası: grupların ürün içinde sorulma sırası (Kardo'da yalnız aç/kapa); [2b] koşullu grup "Şu seçilince sor" (`2b:apps/web/src/pages/panel/pos/ItemLinks.tsx:36, 94`; test "ürünün gruplarında "Şu seçilince sor": yalnız önceki grupların seçenekleri…"); [2b] stok kartından tek seferde birçok ürüne seçenek ekleme.
- Bugün kazanan: **biz** (d1c; 2b main'de) — bütün maddeler VAR; fazla: sorulma sırası, koşullu grup, "Bu ürüne özel seçenek" tek adımda grup açıp bağlar, "Bu üründe gizle" (ürün bağında seçenek gizleme).
  - Önceki değerlendirme: **biz** (2b birleşince) — bütün maddeler VAR ve sıralama ile koşullu grup fazladan. **main'e göre: Kardo** (stok bağı KISMİ).
- İlk incelemedeki iş: 2b'yi birleştirmek; ürün penceresinde "Bu ürüne özel seçenek ekle" kısa yolu (grup açıp bağlamayı tek adımda yapmak).
- Kullanılabilirlik: Kardo'da iki ayrı kart (Zorunlu / İsteğe bağlı) ve anahtar var; bizde tek sıralı liste ve aramalı ekleme. Dokunuş: Kardo'da bağlamak 1 dokunuş (anahtar, anında kaydedilir), bizde arama + seçim + pencerenin Kaydet'i (3).

##### B·P65 Ürün Opsiyonları (liste)
- Kaynak: KK ESL:65; KK yeni-panel/01-pos-menu.md:169-190, 209; K pos/01:23-24
- Kardo özellikleri ve bizdeki durum:
  - Liste sütunları: ad, tekli/çoklu, zorunlu/opsiyonel, min/maks — **VAR** [main] — `apps/web/src/pages/panel/pos/PosOptionsPage.tsx:338-378` (Ad, Tür, Seçim, Seçenekler, Kullanan ürünler), `:173-176` tür rozeti
  - Sekmeler Tümü / Zorunlu / Opsiyonel, sekmede sayı — **VAR** [main] — `PosOptionsPage.tsx:155, 300-303` (+ Porsiyon); test "listeyi gösterir; tür sekmesi ve seçenek adıyla arama süzer"
  - "Grup veya seçenek adı" araması — **VAR** [main] — `PosOptionsPage.tsx:141-145, 305`
  - Sürükle tutamağıyla sıralama — **VAR** [main] — `Sortable.tsx`, `PUT /pos/option-groups/order`; test "grupları klavyeyle sıralar; kullanılan grubu onayla arşivler"
  - Ad sütununa göre sıralama (başlığa tıklayınca) — **VAR** [d1c] — `PosOptionsPage.tsx` + `optionShared.tsx` `NameSortLabel` (elle sıra → A→Z → Z→A, adreste `sirala=`); test "Ad başlığı: elle sıra → A→Z → Z→A…" — önceden **EKSİK** — `PosOptionsPage.tsx`'te `TableSortLabel` yok; yalnız elle sıra
  - "⋯" Düzenle / Kopyala / Arşivle — **VAR** [main] — `PosOptionsPage.tsx:231-248`; `POST /pos/option-groups/:id/copy`, `PATCH /pos/option-groups/:id {archived}`
  - Boş durum + "Opsiyon Ekle" — **VAR** [main] — `PosOptionsPage.tsx:283-297`; test "grup yoksa ne işe yaradığını anlatır ve örnekle başlatır"
  - Ekle/düzenle çekmecesi: grup türü, gösterim adı, soru metni, tekli/çoklu + min/maks, öğeler (ad, ek fiyat, varsayılan, aktif, sürükle) — **VAR** [main] — `optionEditors.tsx:177-306, 398-467, 258`; testler "eksi fiyat yalnız porsiyonda; gönderimde kuruş ve stok bağı", "düzenlemede çoklu seçim, kullanan ürünler ve sunucu hatası"
  - Grup ve öğe adlarında 7 dil — **VAR** [2b] — `2b:apps/web/src/pages/panel/pos/optionEditors.tsx:147-148, 192, 282-286`; `nameI18n`; test "seçim grubu, seçenek ve menü bölümünde "Diğer diller"; yalnız değişen gönderilir" — main'de **EKSİK** (`docs/pos-2.md:180, 220`)
- Bizdeki fazlası: tekrar seçim (aynı öğe birden çok kez), porsiyon türü, öğe başına reçete maliyeti ve marj (`optionEditors.tsx:155, 445`), "Kullanan ürünler" sütunu, kullanılan grubu arşivlerken ürün listesiyle onay (`PosOptionsPage.tsx:389-396`), örnek "Boy" grubuyla başlama. Kardo'daki "çoklu seçimli grubu düzenlerken Seçim Durumu boş geliyor" hatası (KK 01:190) bizde yok: düzenlemede çoklu seçim testli.
- Bugün kazanan: **biz** (d1c) — ad sıralaması ve 7 dil VAR; fazla: tekrar seçim, porsiyon türü, öğe maliyeti/marjı, kullanan ürünler, sıralama adreste. (Önceki: Kardo.)
  - Önceki değerlendirme: **Kardo** — ad sütununa göre sıralama yok; main'de dil yok.
- İlk incelemedeki iş: tablo görünümünde Ad başlığına sıralama (elle sıra varsayılan kalsın); 2b'yi birleştirmek.
- Kullanılabilirlik: geniş ekranda tablo, dar ekranda kart listesi (`:312-336`). Sekmeler `aria-label="Grup türü"`, kaydırılabilir. Satır düğmelerinde ad içeren `aria-label` ("… grubunu düzenle"). Yükleniyor (`Loading rows={3}`), hata (`ErrorAlert` + yeniden dene), boş durum ve "süzgece uyan grup yok" ayrı ayrı var. Başarı bildirimi `role="status"`.

##### B·P66 Ürün Opsiyonları — sekme/arşiv görünümü
- Kaynak: KK ESL:66; KK yeni-panel/01-pos-menu.md:173, 209
- Kardo özellikleri ve bizdeki durum:
  - "Aktif" / "Arşivlenenler dahil" seçimi — **VAR** [main] — `PosOptionsPage.tsx:145` "Arşivdekileri göster", `:216` — bizde açılınca yalnız arşivdekiler listeleniyor, Kardo'daki gibi "dahil" değil
  - Sekme ve arşiv seçimi adreste — **VAR** [d1c] — `PosOptionsPage.tsx` `useListParams` (`tur=`, `arsiv=1`); testler "adresle açılan sayfa doğru tür sekmesinde…", "arsiv=1 arşivdekileri gösterir…" — önceden **KISMİ** [main] — üst sekme `?sekme=` adreste (`PosOptionsPage.tsx:65-77`) — grup türü sekmesi ve arşiv anahtarı adrese yazılmıyor (`useState`, `:205-207`)
  - Arşivden geri alma — **VAR** [main] — `PosOptionsPage.tsx:241-243`
- Bizdeki fazlası: [d1c] yalnız arşivi (`arsiv=1`) ya da etkinlerle birlikte arşivi (`arsiv=dahil`) açan paylaşılabilir adres, ad sırası ve “Etkinleri de göster” seçimi. Kanıt `posOptionsD1c.test.tsx`.
- Bugün kazanan: **biz** (d1c) — tür sekmesi ve arşiv adreste; fazla: ad sıralaması da adreste (`sirala=`), sekme değişince süzgeçler temizlenir. (Önceki: Kardo.)
  - Önceki değerlendirme: **Kardo** — tür sekmesi ve arşiv seçimi adrese yazılmıyor, bağlantıyla paylaşılamıyor.
- İlk incelemedeki iş: `tur=` ve `arsiv=1` sorgu parametreleri (`useSearchParams`, sekme gibi).
- Kullanılabilirlik: arşiv görünümünde sürükle tutamağı gizleniyor (`:364`); boş arşiv için ayrı metin (`:309`).

##### B·P67 Ürün opsiyonu detayı
- Kaynak: KK ESL:67; KK yeni-panel/01-pos-menu.md:192-205
- Kardo özellikleri ve bizdeki durum:
  - Ayrı detay sayfası (kendi adresi, kırıntı, "⋯") — **VAR** [d1c] — `apps/web/src/pages/panel/pos/OptionDetailPages.tsx` `PosOptionGroupPage` (`/panel/satis-ekrani/secenekler/:id`), `GET /pos/option-owner/:id`; test "doğrudan adresle açılır: kırıntı…" — önceden **EKSİK** — bizde liste kartı + düzenleme penceresi (`optionEditors.tsx`); grubun adresi yok
  - "Bu seçim grubunu kullanan ürünler" + boş durum — **VAR** [main] — `PosOptionsPage.tsx:124-139, 329, 376` ("Hiçbir üründe kullanılmıyor"); `GET /pos/option-groups` yanıtında ürünler; e2e "gruplar oluşturulur, stok opsiyonuna bağlanır, ürünlere bağlanır; maliyet ve kullanan ürünler görünür"
  - Öğe başına reçete (malzeme ekle/düzenle: stok ürünü, miktar, birim) — **VAR** [d1c] — `OptionDetailPages.tsx` `RecipeEditor`, `apps/api/src/pos/option-recipes.service.ts` (grubu kullanan her ürünün reçetesine); e2e `pos-options-d1c` "seçeneğin malzemesi grubu kullanan her ürünün reçetesine yazılır…", web "seçeneğin malzemesi satır içinde yazılır…" — önceden **KISMİ** [main + 2b] — öğe var olan stok reçetesi opsiyonuna bağlanıyor (`PosOption.saleKey` → `StockRecipeOption`, `docs/pos-2.md:22-26`); [2b] stok kartından ürünlerin reçetesine yazılıyor — opsiyon sayfasında öğe başına malzeme düzenleyici yok
  - "Aynı opsiyonun tüm öğelerine uygula" — **VAR** [d1c] — `POST /pos/option-groups/:id/recipes/apply-all`, `OptionDetailPages.tsx` `ApplyAll` (onaylı); aynı e2e, web ""Tüm seçeneklere uygula" onayla gönderilir" — önceden **EKSİK** — `docs/pos-2.md:190` "YOK (reçete ekranının işi)"; plan POS-2 kapsamında yazılıydı (`docs/pos-plan.md:440` civarı, §10 madde 2), yeni aşamaya taşınmadı
  - Öğenin aktif/tükendi durumu — **VAR** [main] — `optionEditors.tsx:467` (açık/tükendi anahtarı), `PosOptionsPage.tsx:192` "(tükendi)"
  - Öğe ek fiyatı — **VAR** [main] — `PosOptionsPage.tsx:178-199` (OptionPreview)
  - [d1c] `option-recipes.spec.ts` dört uçta hesap ve işletme sınırını denetler. `pos-options-d1c.e2e-spec.ts` yabancı stok kartını ve aynı satış anahtarını taşıyan kopyayı sınar. Yalnız bu gruba bağlı ürünlerin reçetelerine yazılır.
- Bizdeki fazlası: öğe başına maliyet ve marj ipucu (`optionEditors.tsx:445`); porsiyon öğesine barkod (`optionEditors.tsx:65, 140-145`).
- Bugün kazanan: **biz** (d1c) — ayrı detay sayfası, satır içi malzeme ve "tüm öğelere uygula" VAR; fazla: malzeme grubu kullanan bütün ürün reçetelerine tek kayıtla yazılır, "x/y ürünün reçetesinde" kapsamı ve "ürünlere göre farklı" uyarısı, onaylı toplu uygulama, rapor bağlantısı. (Önceki: Kardo.)
  - Önceki değerlendirme: **Kardo** — ayrı detay sayfası, öğe başına malzeme düzenleme ve "tüm öğelere uygula" yok.
- İlk incelemedeki iş: `/panel/satis-ekrani/secenekler/:id` detay sayfası; öğe kartında satır içi reçete düzenleme (stok reçetesi API'si üzerinden) ve "tüm öğelere uygula".
- Kullanılabilirlik: stok bağı yüklenemezse açıklayıcı uyarı (`optionEditors.tsx:379`); öğe satırları klavyeyle sıralanabiliyor (`useSortable`, `:258`).

##### B·P68 Menü Slotları
- Kaynak: KK ESL:68; KK yeni-panel/01-pos-menu.md:136-158; K pos/01:26-27
- Kardo özellikleri ve bizdeki durum:
  - Sütunlar: ad, bileşen sayısı, min/maks, tekrar seçim, durum — **VAR** [main] — `PosOptionsPage.tsx:408-422` (bileşenler, seçim, durum rozeti), SlotsTab `:425-`
  - Sürükleyerek sıralama — **VAR** [main] — `PUT /pos/set-slots/order`, `sort.handle`
  - Ad sütununa göre sıralama — **VAR** [d1c] — `PosOptionsPage.tsx` SlotsTab `NameSortLabel` — önceden **EKSİK** — sütun sıralaması yok
  - "⋯" Düzenle / Kopyala / Arşivle — **VAR** [main] — `POST /pos/set-slots/:id/copy`, `PATCH /pos/set-slots/:id`; arşivde kullanılan menüleri sayan onay (`PosOptionsPage.tsx:~466-470`)
  - Çekmece: ad, açıklama (soru), kaynak kategori, min/maks, tekrar, bileşenler (ürün, ek fiyat, aktif, sürükle; menü ürünü listelenmez) — **VAR** [main] — `optionEditors.tsx:540-717`; testler "bölümleri listeler; yeni bölümü ürünleri ve fiyat farkıyla gönderir", "kaynak kategori seçilince ürün listesi gönderilmez"; e2e "set menü bölümleri: bileşen menü olamaz…", "kategoriden beslenen menü bölümü: … yeni ürün kendiliğinden gelir, menü ürünü gelmez"
  - Slot durumu Aktif/Pasif — **VAR** [d1c] — `PosSetMenuSlot.pausedAt` (göç `20270301000840`), "Geçici kapat / Satışa aç" (liste ve detay); e2e "kapalı bölüm pakette yok; zorunluysa menü satılamaz ve nedeni söylenir…", web "bölüm geçici kapat…" — önceden **KISMİ** [main] — slot düzeyinde aktif/pasif bayrağı yok (`PosSetMenuSlot` şemasında `active` yok); arşiv ve durum rozeti ("Hazır", "Seçilecek ürün yok", "Arşivde ürün var") ile bileşen düzeyinde açık/kapalı var — slotu arşivlemeden geçici kapatma yok
  - Slot adında çok dil — **VAR** [2b] — `2b:optionEditors.tsx:558, 595-600` — main'de **EKSİK**
  - Boş durum — **VAR** [main] — "Henüz menü bölümü yok" + açıklama (Kardo'da görülemedi)
- Bizdeki fazlası: bileşen varsayılanı, bölümün kullanıldığı menüler (`UsedBy … unit="menü"`; Kardo'da görünmüyor, KK 01:165), "Seçilecek ürün yok" ve "Arşivde ürün var" uyarıları, şubede satışa kapalı bileşenin menüde gizlenmesi (e2e "menü bölümündeki bileşen şubede satışa kapanınca menüde seçilemez").
- Bugün kazanan: **biz** (d1c) — ad sıralaması, geçici kapalı ve dil VAR; fazla: kapatırken etkilenen menüleri ve zorunluluk etkisini söyleyen onay, adla kopyalama, kullanıldığı menüler. (Önceki: Kardo.)
  - Önceki değerlendirme: **Kardo** — ad sıralaması yok, slot aktif/pasif bayrağı yok.
- İlk incelemedeki iş: Ad sütununa sıralama; bölüme "geçici kapalı" bayrağı (arşivlemeden); kopyalamada onay ve adı o anda düzenleme (ESL:68 hedefi).
- Kullanılabilirlik: kaynak kategoride kategorinin ürünleri ilk 6 adla önizleniyor (`optionEditors.tsx:630`). Bileşen satırları klavyeyle sıralanıyor. Varsayılan sayısı en çok seçimi aşarsa açık hata metni (`:572`).

##### B·P69 Menü Slotları — arşiv dahil
- Kaynak: KK ESL:69; KK yeni-panel/01-pos-menu.md:140
- Kardo özellikleri ve bizdeki durum:
  - "Arşivi Göster" anahtarı — **VAR** [main] — ortak `ListToolbar` (`PosOptionsPage.tsx:141-145`)
  - Arşiv seçimi adreste — **VAR** [d1c] — `arsiv=1` (`useListParams`) — önceden **EKSİK** — yalnız `useState`
  - Arşivden geri alma — **VAR** [main]
- Bizdeki fazlası: [d1c] yalnız arşivi (`arsiv=1`) ya da etkinlerle birlikte arşivi (`arsiv=dahil`) açan paylaşılabilir adres, ad sırası ve “Etkinleri de göster” seçimi. Kanıt `posOptionsD1c.test.tsx`.
- Bugün kazanan: **biz** (d1c) — arşiv adreste; fazla: ad sıralaması da adreste, arşiv görünümünde sürükleme kapanır. (Önceki: Kardo.)
  - Önceki değerlendirme: **Kardo** — arşiv seçimi adrese yazılmıyor.
- İlk incelemedeki iş: P66 ile aynı sorgu parametresi.
- Kullanılabilirlik: P66 ile aynı.

##### B·P70 Menü slotu detayı
- Kaynak: KK ESL:70; KK yeni-panel/01-pos-menu.md:160-165
- Kardo özellikleri ve bizdeki durum:
  - Ayrı detay sayfası (adres, kırıntı) — **VAR** [d1c] — `OptionDetailPages.tsx` `PosSetSlotPage` (`/panel/satis-ekrani/secenekler/bolum/:id`); web "doğrudan adresle açılır; bileşenler, kullanan menüler, "Bileşen satışları" bağlantısı…" — önceden **EKSİK** — liste kartı + düzenleme penceresi
  - Rozetler: N ürün, min/maks, tekrar, durum — **VAR** [main] — liste kartında (`PosOptionsPage.tsx:408-422`)
  - Bileşen listesi + "Bileşenleri yönet" — **VAR** [main] — kartta bileşenler, düzenleyici
  - "⋯" Düzenle / Kopyala / Arşivle — **VAR** [main]
- Bizdeki fazlası: bölümün kullanıldığı menüler (Kardo'nun detay sayfasında yok).
- Bugün kazanan: **biz** (d1c) — ayrı detay sayfası VAR; fazla: kullanan menüler (alternatif grup adıyla), "Bileşen satışları" rapor bağlantısı, geçici kapat ve etkisi, kategoriden beslenen bölümde canlı bileşen listesi. (Önceki: Kardo.)
  - Önceki değerlendirme: **Kardo** — ayrı detay sayfası yok.
- İlk incelemedeki iş: bölüm detay adresi; ESL:70 hedefi olan "bileşen satışları → Menü bileşenleri raporu" bağlantısı.
- Kullanılabilirlik: bilgi kartta özetli; düzenlemek için pencere açılıyor.

##### B·P90 Ön Tanımlı Notlar
- Kaynak: KK ESL:90; KK yeni-panel/02-pos-satis-ayarlari.md:222-237
- Kardo özellikleri ve bizdeki durum:
  - Liste ve "Not Ekle"; not metni zorunlu — **VAR** [main] — NotesTab `PosOptionsPage.tsx:~637-690`; `GET/POST /pos/note-presets`; e2e "hazır notlar: ekle, tekil, sırala, arşivle"; web "Enter ile ekler, aynı notta sunucunun mesajını gösterir, arşivler ve geri alır"
  - Düzenle — **VAR** [main] — yerinde düzenleme (`:~715-760`); test "notu yerinde düzenler"
  - Arşivle — **VAR** [main] — `PATCH /pos/note-presets/:id`
  - Boş durum — **VAR** [main] — "Hazır not yok" (`:~666`)
  - Not sütununa göre (alfabetik) sıralama — **VAR** [d1c] — "A→Z sırala" (geri alınabilir) `PosOptionsPage.tsx` NotesTab; web "notlar: "A→Z sırala"…" — önceden **EKSİK** — yalnız elle sıra
- Bizdeki fazlası: elle sıralama (satış ekranındaki çip sırası; `PUT /pos/note-presets/order`), aynı notun ikinci kez eklenmesine sunucu mesajı, Enter ile hızlı ekleme.
- Bugün kazanan: **biz** (d1c) — A→Z VAR; fazla: elle sıralama (satış ekranı sırası), A→Z'nin "Geri al"ı, aynı not uyarısı, Enter ile ekleme. (Önceki: Kardo.)
  - Önceki değerlendirme: **Kardo** — tek eksik ada göre sütun sıralaması; geri kalanı VAR ve elle sıralama fazladan.
- İlk incelemedeki iş: "A→Z sırala" düğmesi (elle sırayı bir kez alfabetik yapan); not ile kategoriyi bağlamak ("içecekte 'az pişmiş' çıkmasın", ESL:90 hedefi; Kardo'da da yok).
- Kullanılabilirlik: form `aria-label="Not ekle"`, yardım metni "Enter ile ekleyin. En çok 60 karakter."; satır düğmelerinde not metnini içeren `aria-label`.

##### B·P91 Ön Tanımlı Notlar — arşiv dahil
- Kaynak: KK ESL:91; KK yeni-panel/02-pos-satis-ayarlari.md:225, 245
- Kardo özellikleri ve bizdeki durum:
  - Arşivdeki notları görme (`show_archive=true`) — **VAR** [main] — "Arşivdeki notlar" listesi hep ayrı bölümde (`PosOptionsPage.tsx:~679-690`)
  - Arşivden geri alma — **VAR** [main] — `aria-label="… notunu arşivden geri al"`
- Bizdeki fazlası: [d1c] arşivde metin arama, sonuç sayısı ve aynı metinle geri alma denetimi. Kanıt `PosOptionsPage.tsx` ve `posOptionsD1c.test.tsx`.
- Bugün kazanan: **biz** (d1c) — iki madde VAR; fazla: arşivdeki not geri alınırken aynı metinde etkin not varsa sunucu açıklamayla reddeder (`options.service.ts` `uniqueNote`), arşiv listesi anahtarsız hep görünür. (Önceki: berabere.)
  - Önceki değerlendirme: **berabere** — iki madde de VAR; ayrı anahtar gerekmiyor.
- İlk incelemedeki iş: —
- Kullanılabilirlik: arşiv listesi ayrı başlıkla, anahtara gerek yok.

##### B·R267 Seçim Grubu Satış Raporları
- Kaynak: KK ESL:267; KK yeni-panel/08-raporlar.md:150-162
- Kardo özellikleri ve bizdeki durum:
  - Sekmeler Tümü / Opsiyonel / Zorunlu — **VAR** [main] — `apps/api/src/sales/option-reports.ts:45-50` (+ Porsiyon); web "katalogda "Seçenek ve menü" grubu; tür sekmesi Tümü/Zorunlu/İsteğe bağlı/Porsiyon ve sorguya yazılır"; e2e "seçim grubu satışları: … sekme süzgeci"
  - Tarih aralığı (en çok 730 gün) — **VAR** [d1c] — `option-reports.ts` `OPTION_REPORT_MAX_DAYS = 730`; e2e "700 günlük aralık kabul edilir, 731 reddedilir…" — önceden **KISMİ** (366)
  - Seçim grubu çoklu seçim süzgeci — **VAR** [d1c] — `optionGroups=` (`sales-depth.service.ts` `optionGroupIds`, `SalesReportPage.tsx` `OptionGroupsPicker`); e2e "seçim grubu çoklu süzgeci…", web `optionReportsD1c.test.tsx` — önceden **EKSİK** — yalnız metin araması `q`
  - Ad (ürün adı) süzgeci — **VAR** [d1c] — `q` üst kalemin ürün adına da bakar (`option-reports.ts` `optionSales`); aynı e2e — önceden **KISMİ** [main] — `q` grup ve seçenek adında arıyor (`option-reports.ts:57`) — ürün adıyla aranmıyor
  - Arşivdekileri göster — **VAR** [d1c] — geçmiş kayıtlar başlangıçta dahil. Anahtar kapanınca güncel seçim grubu arşiv durumuna göre süzülür (`optionArchive=active`, `option-reports.ts`, `optionReportsD1c.test.tsx`, `pos-options-d1c.e2e-spec.ts`).
  - Boş durum — **VAR** [main] — ortak rapor boş durumu
- Bizdeki fazlası: grup içi pay, ek ciro (porsiyon farkı dahil), ortalama ek fiyat, fiş sayısı, özet kartları ("En çok seçilen"), CSV/Excel (`option-reports.ts:81-87`).
- Bugün kazanan: **biz** (d1c) — çoklu grup süzgeci, 730 gün ve ürün adıyla arama VAR; fazla: grup içi pay, ek ciro, ortalama ek fiyat, porsiyon sekmesi, CSV/Excel. (Önceki: Kardo.)
  - Önceki değerlendirme: **Kardo** — grup çoklu seçimi yok; aralık 366 gün; ürün adıyla arama yok.
- İlk incelemedeki iş: `group` çoklu süzgeci (rapor süzgeç altyapısında `products` gibi); seçenek raporlarında `maxDays` 730; `q`'ya üst kalemin ürün adı.
- Kullanılabilirlik: genel rapor bileşeni (yükleniyor/hata/boş ortak); tür sekmesi adrese yazılıyor (test `groupBy=portion`).

##### B·R268 Ürün Opsiyonu Raporları
- Kaynak: KK ESL:268; KK yeni-panel/08-raporlar.md:164-171
- Kardo özellikleri ve bizdeki durum:
  - Tarih aralığı (en çok 730 gün) — **VAR** [d1c] — 730 gün (aynı e2e) — önceden **KISMİ** (366)
  - Ad (opsiyon adı) süzgeci — **VAR** [main] — `option-reports.ts:94` (ürün ya da seçenek adı)
  - Opsiyon öğesi satış adedi/tutarı — **VAR** [main] — Adet, Ek ciro sütunları (`:129`); e2e "ürün opsiyonları: ürünün satılan adedine göre seçilme oranı; menü içindeki bileşenin seçimleri de"
  - Arşivdekileri göster — **VAR** [d1c] — geçmiş kayıtlar başlangıçta dahil. Anahtar kapanınca güncel seçim grubu arşiv durumuna göre süzülür (`optionArchive=active`, `option-reports.ts`, `optionReportsD1c.test.tsx`, `pos-options-d1c.e2e-spec.ts`).
- Bizdeki fazlası: seçilme oranı (ESL:268 hedefi), ürün adedi, "Menüde de" sütunu, tür sekmeleri.
- Bugün kazanan: **biz** (d1c) — 730 gün VAR; fazla: seçilme oranı, "Menüde de", grup süzgeci. (Önceki: Kardo.)
  - Önceki değerlendirme: **Kardo** — yalnız aralık sınırı (366 / 730).
- İlk incelemedeki iş: `maxDays` 730.
- Kullanılabilirlik: R267 ile aynı.

##### B·R269 Menü Bileşeni Satış Raporları
- Kaynak: KK ESL:269; KK yeni-panel/08-raporlar.md:173-179
- Kardo özellikleri ve bizdeki durum:
  - Tarih aralığı (en çok 730 gün) — **VAR** [d1c] — 730 gün (aynı e2e) — önceden **KISMİ** (366)
  - Ad süzgeci — **VAR** [main] — `option-reports.ts:141` (menü, bileşen, bölüm adı)
  - Arşivdekileri göster — **VAR** [d1c] — geçmiş kayıtlar başlangıçta dahil. Anahtar kapanınca güncel menü ve bölüm arşiv durumuna göre süzülür (`optionArchive=active`, `option-reports.ts`, `optionReportsD1c.test.tsx`, `pos-options-d1c.e2e-spec.ts`).
  - Bileşen satış adedi — **VAR** [main] — e2e "menü bileşenleri: bölüm içi pay, menü başına adet, fiyat farkı ve paylaştırılan ciro"
- Bizdeki fazlası: bölüm içi pay, menü başına adet, fiyat farkı cirosu, paylaştırılan ciro, "Satılan menü" ve "Menü cirosu" kartları (`option-reports.ts:172-177`); [2b] Satış adetleri raporunda "Menü ek ücreti" sütunu (`2b:apps/api/src/sales/sales-depth.service.ts:857-873`).
- Bugün kazanan: **biz** (d1c) — 730 gün VAR; fazla: en çok/en az seçilen bileşen kartları (ESL:269 hedefi; `option-reports.ts`), bölüm içi pay, paylaştırılan ciro. (Önceki: Kardo.)
  - Önceki değerlendirme: **Kardo** — yalnız aralık sınırı.
- İlk incelemedeki iş: `maxDays` 730; ESL:269 hedefi "en çok ve en az seçilen bileşen yan yana" kartı.
- Kullanılabilirlik: R267 ile aynı.

##### B·R270 Opsiyon Raporları (tanım envanteri)
- Kaynak: KK ESL:270; KK yeni-panel/08-raporlar.md:181-188
- Kardo özellikleri ve bizdeki durum:
  - Grup başına ürün ve öğe sayısı — **VAR** [main] — `option-reports.ts:195-217` (Seçenek, Ürün sütunları); e2e "seçim grupları: tanım ve dönemdeki kullanım; ürüne bağlı olmayan grup sayılır"
  - Sekmeler Tümü / Zorunlu / Opsiyonel — **VAR** [main] — `:188-189`
  - Opsiyon adına göre arama — **VAR** [main] — `:187`
  - Arşivdekileri göster — **VAR** [d1c] — geçmiş kayıtlar başlangıçta dahil. Anahtar kapanınca güncel seçim grubu arşiv durumuna göre süzülür (`optionArchive=active`, `option-reports.ts`, `optionReportsD1c.test.tsx`, `pos-options-d1c.e2e-spec.ts`).
- Bizdeki fazlası: dönemdeki seçim adedi ve ek ciro, en az/en çok, tekli/çoklu, "Ürüne bağlı olmayan" ve "Dönemde hiç seçilmeyen" kartları (`:220-222`), çok işletmede İşletme sütunu.
- Bugün kazanan: **biz** — bütün maddeler VAR, kullanım ve uyarı kartları fazladan.
- İlk incelemedeki iş: —
- Kullanılabilirlik: R267 ile aynı.

##### B·REA REA'dan çıkan menü yolları
- Kaynak: K pos/13:49 (`pre_defined_notes`, `product_sold_outs`, `product_variants` (+override_activity), `product_packages`)
- Kardo özellikleri ve bizdeki durum:
  - `pre_defined_notes` — **VAR** [main] — `/pos/note-presets` (`apps/api/src/pos/pos.controller.ts:142-165`)
  - `product_variants` — **VAR** [main] — `/pos/option-groups` (`pos.controller.ts:62-103`)
  - `product_variants/override_activity` — **VAR** [d1c] (ürün başına etkinlik anlamında) — `PosMenuItemOptionGroup.hiddenOptionIds`, ürün penceresinde "Bu üründe gizle"; e2e "gizlenen seçenek o üründe pakette yok ve seçilemez, başka üründe var…" — önceden **EKSİK** (anlamı belirsiz) — yalnız yol adı biliniyor. Olası anlamı: opsiyonun ürün ya da şube başına etkinliğini değiştirmek. Bizde `PosOption.active` işletme genelinde; ürün başına öğe kapatma yok. Şube başına tükendi POS-3 dalında (aşağıdaki S7)
  - `product_sold_outs` — **VAR** [main, POS-3 #106 birleşti] — `PUT /pos/stock-outs` — önceden **PLANLI (POS-3)** — `docs/pos-plan.md:254, 507, 527, 985`; kodu [wt-03] `PUT /pos/stock-outs` (`wt-03-masalar/apps/api/src/pos/pos.controller.ts:536-545`)
  - `product_packages` — **doğrulanamadı** — yol adı "paket ürün" (bundle/set menü) olabilir, paket servis de olabilir. Set menü anlamındaysa bizde `kind: SET` VAR
- Bizdeki fazlası: [d1c] zorunlu grupta yeterli seçenek bırakma denetimi, kasada ve QR menüsünde ürüne özel gizleme. Kanıt `selection-d1c.spec.ts`, `pos-qr-order.e2e-spec.ts`.
- Bugün kazanan: **Kardo** — D2-6 kabulü karşılandı. K pos/13:49 yalnız yolu gösteriyor. `override_activity` davranışının ürün düzeyinde olduğuna dair ek kanıt bulunmadığından ana dalın oyu korundu.
  - Önceki dal değerlendirmesi: **biz** (d1c) — override_activity karşılığı (ürün bağında gizleme) ve tükendi (POS-3) VAR; `product_packages` doğrulanamadı (sayılmadı). Fazla: gizleme kuralı zorunlu grupta açık seçenek bırakır, barkod adaylarından gizli boylu ürün düşer.
  - Önceki değerlendirme: **Kardo** — override_activity karşılığı yok; tükendi main'de yok.
- İlk incelemedeki iş: ürün bağında seçenek gizleme (`PosMenuItemOptionGroup.hiddenOptionIds`), "bu üründe Yulaf sütü yok" gibi; POS-3'ü birleştirmek.
- Kullanılabilirlik: —

##### B·A1 İşletme ayarlarından POS-2'ye düşenler
- Kaynak: KK yeni-panel/09-ust-duzey-loyalty-ai-ayarlar.md:133-134; KK canli-envanter/01-pos-ayarlari.md:189-190; K pos/06:23, 26; K pos/01:29-33; K pos/05:24
- Kardo özellikleri ve bizdeki durum:
  - Tek satır basım — **VAR** [POS-6] — `printing/receipt-render.ts` içinde `setMenuSingleLine` ve `printAsSingleLine`.
  - "Opsiyonları adet boyunca dağıt" — **VAR** [2b] — ürün bayrağı `splitOptionsPerUnit` (`2b:PosCatalogPage.tsx:727, 816, 978`), `ADD_ITEM units` (`2b:apps/api/src/pos/tickets.service.ts:401-410`); e2e "seçenekleri adet boyunca dağıt: 3 adet 3 ayrı seçimle tek komutta eklenir; aynı seçimler birleşir"; web "adet boyunca dağıt: her adet ayrı sekmede, "Hepsine aynısını uygula"…" — Kardo'da işletme ayarı, bizde ürün bayrağı. main'de **PLANLI (POS-2b)**: `docs/pos-2.md:192`, plan §10 madde 4
  - "Ürün eklendikten sonra ürün detayında kalma" — **VAR** [2b] — pencerede "Eklemeden sonra açık kalsın" anahtarı, terminalde hatırlanır (`2b:apps/web/src/pages/pos/OptionDialog.tsx:70, 480-508`; `2b:SaleScreen.tsx:125, 312`); web ""Eklemeden sonra açık kalsın": pencere aynı ürünle varsayılanlara döner; tercih terminalde hatırlanır" — işletme düzeyinde ayar değil, terminal tercihi. main'de **PLANLI (POS-2b)**
  - Mutfak yönlendirme — **KISMİ** [POS-6] — `pos-kitchen.e2e-spec.ts` ayrı istasyonları sınar ancak tek satır işaretli menüde tek kalem bekler. D2b-2 kabulü bu durumda da ayrı istasyon kartları istiyor.
- Bizdeki fazlası: [2b] "Hepsine aynısını uygula" ve "eksik adedi söyleyip o adede geçme" (web "eksik adet: Ekle hangi adedin eksik olduğunu söyler ve o adede geçer"); aynı seçimli adetlerin tek kalemde birleşmesi; ayar ürün başına (Kardo'da işletme geneli).
- Bugün kazanan: **Kardo** — profil varsayılanları ve çarpanla adet dağıtma VAR (`PosScreenD1c.test.tsx`). D2b-2 kabulü plana yazıldı. Mutfakta tek satır davranışı POS-6 ekibine kaldı.
  - Önceki değerlendirme: **Kardo** — tek satır basımı ve bileşen yönlendirmesi POS-6'ya kaldı. main'de dört maddenin hiçbiri yok.
- İlk incelemedeki iş: 2b'yi birleştirmek; POS-6'da `printAsSingleLine` basımı ve bileşen kartı; POS-3 terminal profili gelince "açık kal" ve "dağıt" için profil varsayılanı (`docs/pos-2b.md:69-72`).
- Kullanılabilirlik: bayraklar ürün penceresinde anahtar; "açık kal" satış penceresinin altında, kasiyerin kendi tercihi. Kardo'daki çevrilmemiş etiket ("distribute options across quantity", K pos/06:38) bizde Türkçe.

---

#### B. Satış ekranı

##### B·S1 Opsiyon / varyant seçim penceresi
- Kaynak: K pos/12:29 (Kardo'da görülemedi); K pos/11:65; panel tanımları KK yeni-panel/01-pos-menu.md:181-190; K pos/01:23-24
- Kardo özellikleri ve bizdeki durum (panelden çıkarılan davranış):
  - Zorunlu grup seçilmeden eklenmez — **VAR** [main] — `apps/web/src/pages/pos/OptionDialog.tsx:152-160, 343-350`; API `400 POS_OPTION_REQUIRED`; e2e "zorunlu seçim olmadan kalem eklenmez; seçimle eklenir, aynı seçim birleşir…"; web "seçenek penceresi: varsayılan porsiyon seçili, zorunlu grup Ekle'yi kapatır, 1–9 ve Enter ile eklenir"
  - Tekli / çoklu, min / maks — **VAR** [main] — `OptionGroupSection.tsx:97-120` (radiogroup/radio ya da group/checkbox, dolunca `aria-disabled`); `apps/api/src/pos/selection.ts`; birim "en çok, tekrar ve aktiflik kuralları"
  - Öğe ek fiyatı ve güncel tutar — **VAR** [main] — `OptionGroupSection.tsx:146-150`, düğmede "Ekle · tutar" (`OptionDialog.tsx:182`)
  - Varsayılan öğe ön seçili — **VAR** [main] — `defaultOptionSelection`; birim "varsayılanlar seçili gelir; zorunlu grup eksikse geçersiz ve ilk eksik söylenir"
  - Soru metni (Kardo'da "Opsiyon Adı") — **VAR** [main] — `OptionGroupSection.tsx:91-93`
  - Pasif/tükendi öğe gösterilmez — **VAR** [main] — pakette yalnız açık seçenekler (`apps/web/src/lib/pos.ts:133`; `docs/pos-2.md:144`)
- Bizdeki fazlası: porsiyon üstte büyük düğmelerle; tekrarlı öğede −/adet/+; klavye 1–9 / Enter / Esc; zorunlu tekli seçimden sonra odak sıradaki eksik gruba; "Son seçim" (ürün başına, terminalde); adisyondaki kalem aynı pencerede düzenlenir (`UPDATE_LINE`); not ve adet aynı pencerede; [2b] koşullu grup (web "koşullu grup: koşul sağlanınca belirir…", birim `selection.spec.ts` koşullu); [2b] adetlere ayrı seçim; [2b] düzenlemede adet değişir.
- Bugün kazanan: **biz** — panelden bilinen bütün Kardo davranışları VAR, hızlandırıcılar fazladan. (Kardo penceresi görülmediği için karşılaştırma yalnız panel tanımlarına dayanıyor.)
- İlk incelemedeki iş: —
- Kullanılabilirlik:
  - **Dokunuş sayısı (zorunlu seçenekli ürün):** zorunlu grubun varsayılanı varsa **2** (ürün → Ekle; açılışta odak Ekle'de, `OptionDialog.tsx:105-115`). Varsayılansız tek zorunlu grup **3** (ürün → seçenek → Ekle; seçince odak Ekle'ye geçer, `:117-139`). Klavyede ürün + `1` + `Enter`. Kalem hemen adisyona gidiyor (`ADD_ITEM`, `SaleScreen.tsx:204`). Kardo'da seçenekli ürün denenemedi; basit üründe bile kart → taslak sepet → "Adisyona Ekle" (K pos/12:27). Seçenekli ürün için en az 3-4 dokunuş tahmin ediliyor (doğrulanmadı).
  - Seçenek düğmeleri en az 56 px, porsiyonda 64 px; ana düğme 52 px; kapatma 48 px; "Son seçim" 44 px. Dar ekranda pencere tam ekran (`useMediaQuery`), alt kısım `safe-area-inset-bottom`. Eksik grup uyarısı `role="status"`, ana düğmeye `aria-describedby`; `aria-keyshortcuts` (Enter, Escape, 1–9). Hata `Alert role="alert"`, sunucu reddinde pencere açık kalıyor (web "barkodla seçimli ürün: … seçim hatasında pencere açık kalır"). Bekleme sırasında ana düğmede dönen gösterge.

##### B·S2 Menü ürünü (slot) seçim penceresi
- Kaynak: KK yeni-panel/01-pos-menu.md:124-158; K pos/01:27; K pos/12:29 (görülemedi)
- Kardo özellikleri ve bizdeki durum:
  - Slotlar sırayla; min/maks; tekrar seçim — **VAR** [main] — `apps/web/src/pages/pos/SetMenuDialog.tsx:76-161`; e2e "set menü: bölüm kuralları, fiyat paylaştırma, menü içinde satış ve bileşen reçetelerinden stok düşümü"; web "set menü: adım adım, bileşen seçeneği, alternatif bölüm, özet ve doğru bileşen yükü"
  - Alternatif grup (yalnız biri doldurulur) — **VAR** [main] — `lib/posOptions.ts:268`; birim "alternatif bölümler tek adım olur", API "alternatif grupta yalnız bir slot doldurulur…"
  - Bileşen ek fiyatı — **VAR** [main] — birim "… slot fiyat farkı bileşene eklenir"
  - Pasif / şubede kapalı bileşen seçilemez — **VAR** [main] — e2e "menü bölümündeki bileşen şubede satışa kapanınca menüde seçilemez"
  - KDV ve stok bileşenlerden — **VAR** [main] — `mirror.spec.ts` "set menü başlığı yazılmaz; bileşenler menü içinde, kendi KDV oranıyla"; `selection.spec.ts` "fiyat bileşenlere liste fiyatı oranında paylaştırılır; KDV bileşenin oranıyla"
  - [d1c] `setSellable` ve `visibleSlots` en az seçimi ve geçici kapalı alternatifin zorunluluğunu korur. Boş menü reddedilir. Kanıt `selection-d1c.spec.ts` ve `posOptions.test.ts`.
- Bizdeki fazlası: bileşenin kendi seçim grupları menü içinde soruluyor (Kardo'da set menüye grup bağlanamıyor, `docs/pos-2.md:33-34`); adım çubuğu ve özet; varsayılan bileşen; "Son seçim"; [2b] "açık kal" ve bileşende koşullu grup.
- Bugün kazanan: **biz** (d1c) — alternatif grubun bütün dalları boşalınca (şubede kapalı ya da tükendi) menü paketten düşer (`selection.ts` `setSellable`; e2e "alternatif grubun bütün dalları boşsa…"); zorunlu bölüm geçici kapalıysa neden söylenir (`POS_SET_PAUSED`).
  - Önceki değerlendirme: **biz** — bütün maddeler VAR, bileşen seçenekleri ve adım adım akış fazladan.
- İlk incelemedeki iş: —
- Kullanılabilirlik: adım çubuğu `nav aria-label="Menü adımları"`, `aria-current="step"`, her adımda "tamam/eksik" `aria-label` (`SetMenuDialog.tsx:196-220`); adım düğmeleri 48 px, Geri/İleri 52 px. Tekli bölüm dolunca sonraki eksik adıma geçiyor. Dokunuş: iki bölümlü varsayılansız menü = ürün + 2 seçim + Ekle = **4**; varsayılanlarla **2**.

##### B·S3 Ürün detay penceresi notu ve ön tanımlı notlar
- Kaynak: K pos/12:27; K pos/10:57; KK yeni-panel/02-pos-satis-ayarlari.md:224, 235
- Kardo özellikleri ve bizdeki durum:
  - Eklemeden önce ürün detayı — **VAR** — seçimli üründe `OptionDialog.tsx`, seçimsizde köşe düğmesi ve uzun basma ile `DetailAddDialog.tsx` (A·S-08).
  - Ön tanımlı notu tek dokunuşla ekleme — **VAR** [main] — `NoteEditor.tsx:33-50` (çip, `aria-pressed`); birim "hazır not çipi eklenir ve çıkarılır"; e2e "satış paketi seçim gruplarını, set menü bölümlerini ve hazır notları taşır"
  - Kalem notunu sonradan değiştirme — **VAR** [main] — `SET_NOTE` (`apps/api/src/pos/tickets.service.ts:400`); web "not ve adetle eklenir; kalem düzenlenince UPDATE_LINE, not değişince SET_NOTE gider"
  - Notun mutfak/bar fişine basılması — şablonda **VAR** [POS-6], uçtan uca doğrulama **KISMİ**. `printing/receipt-render.ts` mutfak fişinde notları gösterir. Gerçek cihaz denenmedi.
- Bizdeki fazlası: notu kaldırma düğmesi (`NoteEditor.tsx:119`); 140 karakter sayacı; notlu kalem adisyonda italik ve simgeli, ekran okuyucu etiketinde "not: …".
- Bugün kazanan: **Kardo** — D1-8 ile ürün ayrıntısı açılıyor. POS-6 fiş şablonunda kalem notu var (`receipt-render.spec.ts`). Satış ekranından mutfak ve bar fişine kadar notun taşındığı birlikte doğrulanmadı.
  - Önceki değerlendirme: **Kardo** — seçeneksiz üründe eklemeden önce not/adet penceresi yok; not fişe basılmıyor (POS-6).
- İlk incelemedeki iş: ürün kartında uzun basma ya da küçük "detay" simgesiyle seçeneksiz ürün için de aynı pencere (not + hazır not + adet).
- D1-8 — seçeneksiz ürüne hazır not eklemek üç dokunuş sürer. Köşe simgesi, hazır not ve Ekle. Enter da ekler (`PosD1a.test.tsx`).
- İlk incelemede seçeneksiz ürüne hazır not: bizde ürün → not düğmesi → çip → Kaydet = **4**; Kardo'da detay simgesi → çip → Ekle → Adisyona Ekle = **4**. Çipler 44 px, not alanı 48 px, pencere düğmeleri 48 px. Not penceresinde Enter kaydediyor (`onSubmit`), hata `role="alert"`.

##### B·S4 Adisyon notu
- Kaynak: K pos/12:25, 38
- Kardo özellikleri ve bizdeki durum:
  - Adisyon düzeyinde not penceresi — **VAR** [main POS-4 + d1c] — `SET_TICKET_NOTE` (POS-4, `apps/api/src/pos/tickets.service.ts`), `apps/web/src/pages/pos/TicketNoteDialog.tsx`: d1c ile hazır notlardan seçim (çip, `aria-pressed`), Enter kayıt / Shift+Enter yeni satır, "Notu kaldır"; e2e `pos-ticket-note-d1c` "SET_TICKET_NOTE aynı clientOpId ile ikinci kez gelince yinelenmez…", web `TicketNoteD1c.test.tsx` "hazır not çipleri ekler ve çıkarır; Enter kaydeder…"
  - Adisyon notu varken kalem başına açıklama zorunluluğu karşılanır (Kardo K kod/A:82, 87; §6.4.1) — **VAR** [d1c] — `apps/api/src/pos/ticket-ops.ts` `takeReason` + `ops-policy.ts` `TICKET_NOTE_COVERS` (ikram, iptal, zayi, adisyon iptali; açıklama olarak "Adisyon notu: …" yazılır), web `lib/posTicketOps.ts` `noteRequired`/`coveredByTicketNote`, `ReasonDialog.tsx`; e2e "ayar açıklama isterken adisyon notu ikramda açıklama yerine geçer…", web "ikram penceresi adisyon notunu söyler…"
  - (Eski durum, POS-4 öncesi:) **EKSİK** — komutlar: `OPEN`, `ADD_ITEM`, `UPDATE_LINE`, `SET_NOTE` (yalnız kalem), `SET_QUANTITY`, `REMOVE_LINE`, `SET_CUSTOMER`, `PAY`, `DISCARD` (`apps/api/src/pos/tickets.service.ts:330-472`); 2b ve wt-03'te de yok; `docs/pos-plan.md`'de "adisyon notu" geçmiyor
  - [d1c] Adisyon başlığındaki not düğmesi ve menü aynı pencereyi açar. Virgüllü çip bütünüyle çıkarılır, 300 karakteri aşan çip eklenmez. Zayi açıklamasında stok sebebinin kimliği korunur. Kanıt `PosTicketOps.test.tsx`, `TicketNoteD1c.test.tsx`, `pos-ticket-note-d1c.e2e-spec.ts`.
- Bizdeki fazlası: ikram/iptal penceresi açıklamanın yerine adisyon notunun geçtiğini görünür söyler ve notu gösterir (Kardo sessizce kabul eder); kişinin yazdığı açıklama önceliklidir; "Diğer" gibi açıklama isteyen sebepte ve indirim/fiyat değiştirmede not yetmez (tutara özgü gerekçe); not olay günlüğünde eski değeriyle (POS-4).
- Bugün kazanan: **biz** (d1c, POS-4 main'de) — bütün maddeler VAR, fazla yukarıda. Fişte gösterim POS-6 (B·S3 ile aynı satır).
  - İkinci tur öncesi: **biz** (POS-4 birleşince) — `SET_TICKET_NOTE` POS-4 dalında (`origin/pos/04-islemler`: `tickets.service.ts`, `TicketNoteDialog.tsx`); eksik parçalar d1c raporunda "POS-4'e not" (hazır notlardan seçim, Enter ile kayıt, clientOpId e2e'si, §6.4.1 not zorunluluğu kuralı). main'e göre: Kardo.
  - Önceki değerlendirme: **Kardo** — adisyon notu yok.
- İlk incelemedeki iş: `SET_TICKET_NOTE` komutu, adisyon başlığında not simgesi, hazır notlar; fişte gösterim POS-6'da.
- Kullanılabilirlik: —

##### B·S5 Barkodla ürün ve porsiyon ekleme
- Kaynak: K pos/01:15; KK yeni-panel/01-pos-menu.md:112-115; K pos/09:22
- Kardo özellikleri ve bizdeki durum:
  - Ürün barkoduyla adisyona ekleme — **VAR** [main] — `apps/web/src/pages/pos/useBarcode.ts`, `ADD_ITEM {barcode}` (`SaleScreen.tsx:176`); web "barkod okutma pakette eşleşeni ekler, bilinmeyen barkodu sunucuya sorar ve hatayı gösterir"
  - Ek barkodlar (bir ürüne birden çok) — **VAR** [2b; POS-1b işi] — web "ek barkod okutulunca ürün eklenir; görsel tembel yüklenir…" (2b `PosScreen.test.tsx`)
  - Seçenekli ürün barkodla: varsayılanlarla; eksikse pencere — **VAR** [main] — `SaleScreen.tsx:160-186`; web "barkodla seçimli ürün: varsayılanla eksikse pencere açılır; seçim hatasında pencere açık kalır"
  - [d1c] Şube ve kanal fiyatı, gizli boy ve tükenen ürün süzgeci, tek adayın doğrudan eklenmesi, eksik seçim veya açık fiyat sorulunca boyun korunması. Kanıt `tickets.service.ts`, `PosScreenD1c.test.tsx`, `pos-options-d1c.e2e-spec.ts`.
- Bizdeki fazlası: porsiyona (boya) barkod; okutulunca ürün o boyla ekleniyor; barkod ürünler ve boylar arasında tekil (`apps/api/src/pos/options.service.ts:150-159`, `catalog.service.ts:214-223`; e2e "boy stok reçetesindeki boy opsiyonuna bağlanır (boya göre düşüm); boy barkodu okutulunca ürün o boyla eklenir").
- Bugün kazanan: **biz** (d1c) — çoklu eşleşmede "Hangi ürün?" listesi (ad, boy, fiyat; Enter ilk ürün, 1–9 ile seçim; `BarcodeChoiceDialog.tsx`; web `PosScreenD1c.test.tsx`, e2e `POS_BARCODE_AMBIGUOUS` adaylarla); fazla: porsiyon barkodu, gizli boylu ürün adaylardan düşer. Market kipi karekod birleştirme bilinçli kapsam dışı (`docs/pos-2.md`).
  - §7 (Y-19): satış ekranında kamerayla barkod **PLANLI (POS-10)** — Kardo'nun telefon uygulamasındaki (F·K-01) madde; web satış ekranı bloğunun oyunu değiştirmez.
  - Önceki değerlendirme: **biz** — bütün maddeler VAR (ek barkod 2b/1b ile), porsiyon barkodu fazladan.
- İlk incelemedeki iş: 2b/1b'yi birleştirmek (main'de ek barkod yok).
- Kullanılabilirlik: barkod tek dokunuşsuz ekleniyor; eksik seçimde pencere kendiliğinden açılıyor.

##### B·S6 Porsiyon kavramı
- Kaynak: K pos/01:37, 43; K ozet-pos-asamalari.md:47
- Kardo özellikleri ve bizdeki durum:
  - Porsiyonu opsiyon ya da ayrı ürünle çözme (Kardo'da ayrı kavram yok) — **VAR** [main] — sıradan seçim grubu ya da ayrı ürün olarak da kurulabilir
- Bizdeki fazlası: `PORTION` grup türü (tam bir seçim, eksi fark olabilir, ad ürünün yanında "Latte (Büyük)"); boy başına reçete katsayısı (stok reçetesindeki boy opsiyonu); boy barkodu; satış sayılarında boylar ayrı satır; raporlarda Porsiyon sekmesi (`docs/pos-2.md:16-21`; `selection.spec.ts` "porsiyon farkı ürün fiyatına katılır…", "küçük porsiyon fiyatı düşürür…"; e2e porsiyon testi).
- Bugün kazanan: **biz** — Kardo'nun yolu bizde de var, porsiyon birinci sınıf kavram olarak fazladan.
- İlk incelemedeki iş: —
- Kullanılabilirlik: porsiyon pencerede en üstte, 4 sütunlu büyük düğmeler (`OptionGroupSection.tsx:104`).

##### B·S7 Opsiyon düzeyinde tükendi
- Kaynak: K pos/10:28; K pos/11:44, 75
- Kardo özellikleri ve bizdeki durum:
  - Panelde öğe aktif/pasif — **VAR** [main] — `optionEditors.tsx:467`
  - Satış ekranından yetkili kişinin opsiyon (ve ürün) tükendi işaretlemesi; Ürünler/Opsiyonlar sekmesi, Tükenenler sayacı — **VAR** [main, POS-3 birleşti; d1c doğruladı] — `apps/web/src/pages/pos/StockOutDialog.tsx`, `PUT /pos/stock-outs`; e2e `pos-stock-out` — önceden **PLANLI (POS-3)** — `docs/pos-plan.md:254, 527, 985`; kodu yalnız [wt-03]: `wt-03-masalar/apps/web/src/pages/pos/StockOutDialog.tsx:37-125`, `PUT /pos/stock-outs` (`wt-03…/pos.controller.ts:542-545`) — main ve 2b'de yok
  - Tükenen öğe satış ekranında seçilemez — **VAR** [main] — `catalog.service.ts` pakette tükeneni `soldOut` ile işaretler, sunucu `POS_OPTION_UNAVAILABLE` döndürür
- Bizdeki fazlası: POS-3 ile kalan adet sayacı, sıfırda kendiliğinden tükendi ve canlı yayılım.
- Bugün kazanan: **biz** (POS-3 main'de; d1c doğruladı) — terminalden tükendi, pakette `soldOut` (pencerede pasif gösterilir); fazla: kalan adet sayacı, sıfırda kendiliğinden tükendi, canlı yayılım.
  - Önceki değerlendirme: **Kardo** — main'de terminalden tükendi işaretlenemiyor; panel anahtarı işletme genelinde.
- İlk incelemedeki iş: POS-3'ü birleştirmek.
- Kullanılabilirlik: Tükenen seçenek pasif görünür. Gizlenen seçenek yalnız bağlı ürünün seçim listesinden çıkarılır.

##### B·S8 Marş (kurs) atama
- Kaynak: K pos/10:52; K pos/06:26; KK yeni-panel/09-ust-duzey-loyalty-ai-ayarlar.md:133
- Kardo özellikleri ve bizdeki durum:
  - Atama, ateşleme ve atlama — **VAR** [POS-6] — `pos-kitchen-courses.e2e-spec.ts`. Atlamayı 10 saniye geri alma davranışı K kod/A:122-130 ile farklı.
  - İşletme ayarı ve marş adları — **VAR** [POS-6] — `printing/print-settings.ts` ve `print-settings.spec.ts`.
- Bizdeki fazlası: —
- Bugün kazanan: **Kardo** — §6.2 ek kuralları, özellikle ödeme ve kapatma öncesi soru tam doğrulanmadı (POS-5/6).
  - §7: marş adları işletmeye göre (`course_names`, `courses_enabled`, K pos/16:66) **VAR (POS-6)** — d1c bunu `docs/pos-plan.md` POS-6 kabulüne yazdı.
  - Önceki değerlendirme: **Kardo** — dört madde de kodda yok.
- İlk incelemedeki iş: POS-6.
- Kullanılabilirlik: —

---

#### C. İlk incelemede belgede yazılı olup kodda bulunamayan maddeler

`docs/pos-plan.md` POS-2 (`:421-467`), §10 (`:1189-1208`) ve `docs/pos-2b.md`:
1. **"Tüm öğelere uygula"** (plan §10 madde 2; POS-2 kapsamı `:436-437`): kodda yok; `docs/pos-2.md:190` YOK diyor ve yeni bir aşamaya taşınmadı.
2. **Plan POS-2 "Test: birim menü KDV ayrıştırma (özellik tabanlı: bileşen KDV'leri toplamı = satır KDV'si)"** (`:449-451`): özellik testi yalnız fiyat paylaştırmasında (`selection.spec.ts:154-166` "toplam her zaman korunur"). Bileşen KDV toplamının satır KDV'sine eşitliğini tarayan bir özellik testi bulunamadı; KDV yalnız örnek testte (`:114-123`).
3. **Fişte menüyü tek satır ve KDS bileşen kartı** (§10 madde 7): yalnız veri bayrağı var (2b); davranış POS-6'da, kodu yok.
4. **"Opsiyonları adet boyunca dağıt", "eklemeden sonra seçimde kal"** (§10 madde 4): yalnız 2b dalında; main'de yok. Kardo'daki gibi işletme ayarı değil: ürün bayrağı ve terminal tercihi (`docs/pos-2b.md:69-72`).
5. **Koşullu opsiyon** (§10 madde 10): yalnız 2b dalında.
6. **Çok dilli ad, stok kartından seçenek, "Menü ek ücreti" sütunu** (`docs/pos-2.md:220-224` "Bilinen eksikler"): yalnız 2b dalında; main'de yok.
7. **Plan POS-2 "menü ürünü detayı" ve "Ürün Opsiyonları sayfaları (K1, K7)"** (KP-17, `:105`): ayrı detay sayfaları (adresli) yok; düzenleme pencereleriyle karşılandı.
8. **`docs/pos-2b.md` "Dil seçimi (arayüz dili) POS-10"**: `docs/pos-plan.md` POS-10 bölümünde arayüz dili maddesi aranmadı/doğrulanmadı. Diller şimdilik yalnız veri.
9. **`docs/pos-2.md:182`**: "Ürün detayında kal / opsiyon adedini dağıt → POS-4" yazıyor, `docs/pos-plan.md` §10 ise POS-2b diyor. Kodda 2b'de yapılmış; belgeler arasında çelişki var.

Belgede yazıp kodda doğrulananlar (örnekleme): porsiyon reçete katsayısı ve barkod (e2e), kategoriden beslenen bölüm (e2e), alternatif grup en az iki bölüm (e2e + web), şubede kapalı bileşen (e2e), dört rapor (e2e + web), hazır notlar (e2e + web), 2b koşullu grup / adet dağıtma / açık kal / tek satır bayrağı / stok kartından seçenek (e2e + web).

---

#### Doğrulanamayanlar

- Kardo satış ekranındaki seçenek, varyant ve menü ürünü penceresi hiç görülemedi (K pos/12:29; demo menüde yok). S1 ve S2 panel tanımlarından çıkarıldı; Kardo'nun dokunuş sayısı tahmin.
- `product_variants/override_activity` ve `product_packages` yollarının anlamı (K pos/13:49 yalnız yol adı). override_activity EKSİK sayıldı (belirsiz); product_packages hiçbir duruma sayılmadı.
- Kardo raporlarının (R267-R270) tablo sütunları ve özet kartları veri olmadığı için görülemedi (KK 08:161, 333). Karşılaştırma süzgeç ve sekmelerle sınırlı.
- Kardo Menü Slotları boş durumu (KK 01:302) ve İsteğe Bağlı Opsiyonlar kartının dolu hâli (KK 01:305) görülemedi.
- Kardo'da "Arşivi Göster" anahtarının raporlarda neyi değiştirdiği bilinmiyor. D1c ile arşivdekileri dışarıda bırakmak da mümkün.
- Kardo'nun dil çevirilerinin satış ekranında gösterilip gösterilmediği bilinmiyor; satış ekranı maddesi yapılmadı.
- Bizim ekranlar tarayıcıda açılmadı; kullanılabilirlik notları kod ve bileşen testlerinden. Kontrast ölçülmedi.
- Satır numaralarında `~` olanlar (NotesTab, slot arşiv onayı) dosya içi göreli konumdan hesaplandı, ±5 satır.
- 2b `optionEditors.tsx` / `ItemLinks.tsx` satır numaraları 2b dalındaki dosyaya göre; main'deki aynı adlı dosyanın satırlarıyla karışmasın.

#### İlk incelemenin özet sayıları

- Blok sayısı: **24** (panel 16: P59, P59b, P65, P66, P67, P68, P69, P70, P90, P91, R267, R268, R269, R270, REA, A1; satış ekranı 8: S1-S8)
- Madde sayısı: **106**
- Durum (main + 2b birlikte): **VAR 76**, **KISMİ 10**, **EKSİK 10**, **PLANLI 9**, doğrulanamadı 1
  - Yalnız main'e göre: VAR 71; 2b'ye bağlı 5 madde (stok bağı, iki dil maddesi, adet boyunca dağıt, açık kal) main'de KISMİ/EKSİK/PLANLI.
- Kazanan (main + 2b): **biz 6** (P59b, R270, S1, S2, S5, S6), **berabere 1** (P91), **Kardo 17**
- Kazanan (yalnız main): biz 5, berabere 1, Kardo 18 (P59b Kardo'ya geçiyor)
- Kardo'yu öne geçiren maddelerin çoğu küçük: sütuna göre sıralama (3), sorgu parametresinde arşiv/sekme (2), ayrı detay sayfaları (2), rapor aralığı 366/730 (3). Büyük boşluklar: adisyon notu (EKSİK), marş (POS-6), menüyü tek satır basma ve bileşen yönlendirme (POS-6), terminalden tükendi (POS-3), "tüm öğelere uygula" (EKSİK).


### 1.C POS-3 (#106)

D1d güncellemesi (`pos/d1d-masalar` ve `6dd53d2`) için kanıtlar ve koşum sınırları [salon notunda](pos-d1d.md). İlk incelemenin satır numaraları aşağıdaki sürüme aittir.

Dal: `origin/pos/03-masalar` (57da27f), yerel kopya `wt-03-masalar` (4e71056 üstüne; POS-1b/2b'yi içermez, henüz main'de değil).
Yol kısaltmaları: `W/` = `wt-03-masalar/apps/web/src/`, `A/` = `wt-03-masalar/apps/api/`, `plan` = `wt-03-masalar/docs/pos-plan.md`.
Kardo atıfları: `KK 02` = `kardo-kayitlari:…/yeni-panel/02-pos-satis-ayarlari.md`, `KK 09` = `…/yeni-panel/09-ust-duzey-loyalty-ai-ayarlar.md`, `K pos/nn` = `kardo-canli-inceleme:docs/kardo-inceleme/pos/nn-*.md`, `ESL` = `site-semasi-eslesme.md` (ESL).
Tarayıcıda bakılmadı; kullanılabilirlik yargıları kod ve bileşen testlerinden.

---

##### C·P3-01 Bölümler / Masalar listesi (`/venue/sections`)
- Kaynak: ESL:76; KK 02:7-19; K pos/02:5-6
- Kardo özellikleri ve bizdeki durum:
  - Bölüm (oturma alanı) adı ile ekle, zorunlu — **VAR** — `W/pages/panel/pos/PosFloorPage.tsx:339-374` (AreaDialog, ad boşken "Oluştur" pasif), `POST /pos/areas` (`A/src/pos/pos.controller.ts:79`); e2e `pos-tables.e2e-spec.ts:74` "bölüm oluşturulur; yeni bölüm listenin başına gelir; aynı ad reddedilir"; web `posFloor.test.tsx:267`
  - Bölüm adını düzenle — **VAR** — RenameAreaDialog `PosFloorPage.tsx:311-335`, `PATCH /pos/areas/:id`
  - Satır × sütun ızgara boyutu (yeni bölüm 5×10) — **VAR** — AreaDialog ızgara seçimi `PosFloorPage.tsx:357` (GRID_PRESETS), sunucu varsayılanı `gridCols 10, gridRows 5` `A/src/pos/floor-admin.service.ts:167`
  - "Arşivi Göster" anahtarı — **VAR** — `PosFloorPage.tsx:194-204` ("Arşivdekiler (n)" anahtarı ve liste), `GET /pos/floor-plan?branchId&archived` (`floor-admin.service.ts:140-147`)
  - Arşivle (satır menüsü) — **VAR** — `PosFloorPage.tsx:233` + ConfirmDialog `:257-269`
  - Bölüm Ekle düğmesi — **VAR** — `PosFloorPage.tsx:66` (sayfa başlığı) ve boş durumda `:88`
  - Sürükle-bırak sıralama (klavyede boşlukla) — **VAR** — `useSortable` `W/pages/panel/pos/Sortable.tsx:40,90-110` (boşluk/Enter tut, oklarla taşı), `PUT /pos/areas/order` (`floor-admin.service.ts:225-230`)
  - Yeni bölüm listenin en üstüne — **VAR** — `floor-admin.service.ts:165-167` (min sortOrder − 1); e2e `pos-tables:74`
  - Satır işlemleri: detay / tasarımı düzenle / düzenle / arşivle — **VAR** — bölüm seçilince aynı sayfada kroki, "Adı değiştir", "Arşivle" (`PosFloorPage.tsx:228-235`)
  - Başlıkta kayıt sayısı ("Bölümler / Masalar (n)") — **VAR** (geriye dönük D3-5) — "Bölümler (n)" (`apps/web/src/pages/panel/pos/PosFloorPage.tsx` AreaList), "Masalar (n)" (`apps/web/src/pages/panel/pos/AreaTables.tsx`); test `apps/web/src/pages/panel/pos/posSalonExtras.test.tsx` "Bölümler (n)" ve "Masalar (n)"
  - "Rehber · 3 dk" (Masa düzeni turu) — **VAR** (D3-5) — "Rehber · 3 adım" düğmesi, `salon` turu (`apps/web/src/lib/guides.ts`, TourHost): bölüm ekle → masa ekle → kroki kaydet; test `apps/web/src/pages/panel/pos/posSalonExtras.test.tsx` "rehber turu üç adımı sırayla gösterir"
- Bizdeki fazlası: şube seçici (çok şubede bölüm şubeye bağlı, `PosFloorPage.tsx:76`); her bölüm satırında "n masa · k açık adisyon" (`:186`); klavyeyle sıralama için ekran okuyucu duyurusu (`sort.live`); kaydedilmemiş kroki varken bölüm/şube değiştirmede uyarı (`leaveGuard.tsx`, test `posFloor.test.tsx:246`); boş bölümde "ilk bölümü ekle" çağrısı (`:84-90`).
- Bugün kazanan: **biz** (geriye dönük düzeltmeden sonra) — bütün maddeler VAR; fazla: şube seçici, satırda açık adisyon sayısı, klavyeyle sıralama, kaydedilmemiş kroki uyarısı.
- Tamamlandı — Bölüm sayacı ve üç adımlı tur (`PosFloorPage.tsx`, `guides.ts`, D3-5).
- Kullanılabilirlik: tek sayfa (liste solda 260 px, kroki sağda); boş durum açıklamalı ve tek düğmeli; yükleniyor `Loading`, hata `ErrorAlert`; sıralama klavyeyle yapılabiliyor ve canlı bölgeden duyuruluyor; düğmelerin `aria-label`'ları bölüm adını içeriyor ("Salon bölümünü arşivle"). Kardo'daki sağdan çekmece yerine küçük diyalog: dokunuş sayısı aynı (Ekle → ad → Oluştur = 3).

##### C·P3-02 Bölümler — arşiv dahil (`?show_archive=true`)
- Kaynak: ESL:77; KK 02:11, 18
- Kardo özellikleri ve bizdeki durum:
  - Arşivli bölümleri listede göster — **VAR** — `PosFloorPage.tsx:194-204`
  - Arşivleme işlemi (Kardo'da onay metni görülmedi) — **VAR** — ConfirmDialog `PosFloorPage.tsx:257-269`
  - Arşivden geri alma (Kardo'da görülmedi) — **VAR** — "Geri al" `PosFloorPage.tsx:145,202` (`PATCH /pos/areas/:id {archived:false}`)
- Bizdeki fazlası: açık adisyonu olan bölüm arşivlenemez ve nedeni söylenir — 409 `POS_AREA_HAS_OPEN` "Bu bölümde n açık adisyon var; kapanmadan arşivlenemez." (`floor-admin.service.ts:206-210`; e2e testi yok); arşivli bölüme yerleşim/toplu masa 400 `POS_AREA_ARCHIVED` (`:240,296`).
- Bugün kazanan: **biz** — bütün maddeler var; açık adisyon koruması ve geri alma görünür fazlası.
- Tamamlandı — Açık adisyonlu bölümün arşivlenmesine karşı 409, eşzamanlı masa açma ve arşivleme için ortak kilit (`pos-salon-extras.e2e-spec.ts`, D3-10).
- Kullanılabilirlik: arşiv listesi bir anahtar arkasında, satırda "Geri al"; geri alma onaysız (doğru: zararsız işlem). Arşivleme onay penceresi var.

##### C·P3-03 Bölüm detayı (masalar) (`/venue/sections/:id`)
- Kaynak: ESL:78; KK 02:21-31; K pos/02:7-8
- Kardo özellikleri ve bizdeki durum:
  - Yerleşim kartı: "Tasarımı düzenle" — **VAR** — kroki tasarımcısı bölüm seçilince aynı sayfada (`PosFloorPage.tsx` → `FloorDesigner`)
  - Grid boyutu satırı + "Düzenle" (5×8, 5×10, 8×10, 10×10, 8×13, 13×21) — **VAR** — `W/pages/panel/pos/FloorDesigner.tsx:849-914` (hazır boyut düğmeleri `GRID_PRESETS` `W/lib/posFloor.ts:187` + 3–30 serbest; masaları kesecek küçültme engelli); test `posFloor.test.tsx:220`, e2e `pos-tables:83`
  - "POS'ta tasarım modu" anahtarı (bölüm başına, kroki ↔ düz liste) — **VAR** — `PosFloorPage.tsx:243-246` (`showPlan`), satış ekranında `W/pages/pos/FloorScreen.tsx:98`; test `posFloor.test.tsx:279`
  - Masalar tablosu: ad + durum rozeti (Boş/Dolu) — **VAR** (D3-1) — "Masalar (n)" listesi: ad, Boş/Dolu (n adisyon)/Temizlenecek, sandalye (`apps/web/src/pages/panel/pos/AreaTables.tsx`); test `apps/web/src/pages/panel/pos/posSalonExtras.test.tsx` "Bölümler (n)" ve "Masalar (n)"
  - Masaları sürükleyerek sıralama — **VAR** (D3-1) — `useSortable` + `PUT /pos/areas/:id/tables/order` (`apps/api/src/pos/floor-admin.service.ts` `reorderTables`); kroki kaydı sırayı korur; satış ekranına yansır: e2e `apps/api/test/pos-salon-extras.e2e-spec.ts` "D3-1: masa sırası elle değişir, satış ekranına yansır", web `apps/web/src/pages/panel/pos/posSalonExtras.test.tsx` "klavyeyle masa sırası değişir"
  - Masalar için "Arşivi Göster" — **VAR** (D3-1) — `GET /pos/floor-plan?archivedTables=true`, "Arşivdeki masalar (n)" ve "Geri al" (`PATCH /pos/tables/:id`, ad çakışması 409 `POS_TABLE_NAME_TAKEN`); e2e `apps/api/test/pos-salon-extras.e2e-spec.ts` "arşivli masalar listelenir ve geri alınır", web `apps/web/src/pages/panel/pos/posSalonExtras.test.tsx` "arşivli masalar listelenir; geri alma 409"
  - "Masa Ekle" (ad zorunlu) — **VAR** — `FloorDesigner.tsx:378` (ilk boş hücreye "Masa n" adıyla eklenir, ad seçili öğe panelinde değişir); ad şubede tekil `POS_TABLE_NAME_TAKEN`; test `posFloor.test.tsx:75`
  - "Masayı Düzenle" (ad) — **VAR** — seçili öğe paneli (`FloorDesigner.tsx:650-840`)
  - Masa arşivle — **VAR** — Delete/çöp ile krokiden kaldırılan masa kayıtta arşivlenir (`floor-admin.service.ts:265`); açık adisyonluysa 409 `POS_TABLE_HAS_OPEN`; e2e `pos-tables:116`, web `posFloor.test.tsx:145`
  - "Toplu Ekle" ("Masa Adedi", otomatik ad) — **VAR** — BulkDialog `FloorDesigner.tsx:923-956` (adet 1–100 + önek + sandalye), `POST /pos/areas/:id/tables`; e2e `pos-tables:134` (adlar şubede kaldığı numaradan), web `posFloor.test.tsx:220`
  - Boş durum ("Henüz masa yok" + Masa Ekle) — **VAR** (D3-1) — boş ızgarada "Henüz masa yok" + "Masa ekle"/"Toplu ekle" (`FloorDesigner.tsx`), listede "Bu bölümde masa yok"; test `apps/web/src/pages/panel/pos/posSalonExtras.test.tsx` "masasız bölümde açıklamalı boş durum"
  - "Rehber · 3 dk" (bölümün yerleşimini çiz) — **VAR** (D3-5) — `salon` turu (C·P3-01 ile aynı)
- Bizdeki fazlası: toplu eklemede önek ve sandalye, adların şubede devam etmesi, ızgara dolunca `POS_LAYOUT_FULL` (e2e `pos-tables:134`); açık adisyonlu masa silinemez (rozet + uyarı).
- Bugün kazanan: **biz** (geriye dönük) — bütün maddeler VAR; fazla: Temizlenecek durumu ve adisyon sayısı listede, klavyeyle sıralama, geri alınan masanın boş hücreye kendiliğinden yerleşmesi, toplu eklemede önek/sandalye.
- Tamamlandı — Liste, sıra, arşivden geri alma, ad çakışması, boş ızgara ve tur (`AreaTables.tsx`, `posSalonExtras.test.tsx`, `pos-salon-extras.e2e-spec.ts`, D3-1/5).
- Kullanılabilirlik: Kardo'da masa eklemek çekmece (Ekle → ad → Oluştur = 3 dokunuş); bizde "Masa ekle" tek dokunuşla krokiye düşer, ardından "Kaydet" (2 dokunuş, ad isteğe bağlı değiştirilir). Toplu eklemede kroki kaydedilmemişse düğme pasif ve nedeni ipucunda ("Önce yerleşimi kaydedin") — doğru ama ipucu yalnız fareyle görünür (Tooltip), dokunmatikte neden görünmez.

##### C·P3-04 Kroki tasarımcısı (`/venue/sections/:id/designer`)
- Kaynak: ESL:79; KK 02:33-44; K pos/02:10-13, 25
- Kardo özellikleri ve bizdeki durum:
  - Hücre tabanlı ızgara, hücrelerin erişilebilir adı ("Hücre, sütun X, satır Y") — **VAR** — `FloorDesigner.tsx:429-431` `role="grid"`, öğelerde `role="gridcell"` ve konumlu `aria-label` (`floorDesigner.ts` itemLabel; test `floorDesigner.test.ts:81`)
  - Masayı sürükleyip hücreye bırakma — **VAR** — pointer olayları, hücreye yapışma (`FloorDesigner.tsx:435-563`); test `posFloor.test.tsx:75` "sürükleyince hücreye yapışır"
  - Aksesuar paleti: Şemsiye, Kasa, Kapı (açık), Havuz, Yangın söndürücü, Kapı (kapalı), Palet, Bölücü (yatay), Bölücü (dikey), Tuvalet — **VAR** — `W/lib/posFloor.ts:166-185` (`FIXTURE_KINDS` ilk on); palet `FloorDesigner.tsx:623-640`
  - Aksesuar yerleştirme: simgeye tıkla → hücreye tıkla, "Yerleştirmeyi iptal et" — **VAR** — tıklayınca ilk boş hücreye ya da sürükleyerek istenen hücreye (`FloorDesigner.tsx:629-640`); test `posFloor.test.tsx:172`
  - "Aksesuarı düzenle": genişlik / yükseklik (hücre) — **VAR** — Stepper `FloorDesigner.tsx:809-810`
  - "Aksesuarı düzenle": görünüm Dikdörtgen / Daire — **VAR** (D3-2) — `LayoutFixture.shape` (`apps/api/src/pos/pos3.dto.ts`), panelde "Görünüm" düğmesi, satış ekranında daire çizim (`FloorScreen.tsx` PlanGrid); e2e `apps/api/test/pos-salon-extras.e2e-spec.ts` "aksesuar daire şekli saklanır", web `apps/web/src/pages/panel/pos/posSalonExtras.test.tsx` "daire görünümü gövdede gider", `apps/web/src/pages/pos/PosSalonExtras.test.tsx` "daire aksesuar krokide daire çizilir"
  - "Masa yerleşimini düzenle": genişlik, yükseklik, sandalye (vars. 4), Dikdörtgen/Daire — **VAR** — `FloorDesigner.tsx:780-830` (şekil ToggleButton `:792`, sandalye, boyut); şema `PosTable.shape/w/h/seats` (`A/prisma/schema.prisma:7598-7612`)
  - Hücreye hangi masanın bağlı olduğu (açılır liste) — **VAR** — bizde her masa kendi öğesi; bağlama gerekmez (seçili öğe panelinde ad)
  - "Masalar (n)" yerleştirilmemiş masa çipleri — **VAR** — tasarım gereği yerleşmemiş masa yok: masa ve toplu masa ilk boş hücreye oluşur (`floor-admin.service.ts:298-315`)
  - Seçili öğede düzenle (kalem) ve ızgaradan kaldır (çöp) — **VAR** — seçili öğe paneli ve "Sil" (`FloorDesigner.tsx:833`), Delete kısayolu
  - Sağ alt köşe boyut tutamağı (fareyle boyutlandırma) — **VAR** (D3-2) — seçili öğede tutamak (pointer, hücreye yapışır; dokunmatikte geniş vuruş alanı), Shift+ok korunur (`FloorDesigner.tsx` `handle`); test `apps/web/src/pages/panel/pos/posSalonExtras.test.tsx` "tutamakla sürükleyince boyut değişir; klavyeyle (Shift+ok) boyutlandırma da çalışır"
  - (fazla, geriye dönük) Aksesuar–masa çakışması — aksesuar masanın üstüne binemez: tasarımcıda kırmızı işaret + "Kaydedilemez" uyarısı, sunucuda 400 `POS_LAYOUT_FIXTURE_OVERLAP` (`floor-admin.service.ts` `fixtureClash`); e2e `apps/api/test/pos-salon-extras.e2e-spec.ts` "aksesuar masanın üstüne binemez", web `apps/web/src/pages/panel/pos/posSalonExtras.test.tsx` "aksesuar masanın üstüne binince uyarı"
  - Masa kutusunda ad ve sandalye sayısı — **VAR** — kroki hücresi (`FloorDesigner.tsx:541-600`)
  - "Ayarlar" (grid boyutu penceresi) — **VAR** — `FloorDesigner.tsx:849-914`
  - "Tasarımı kaydet" (değişiklik yokken pasif) + "Tasarım kaydedildi" — **VAR** — `FloorDesigner.tsx:407` (`!dirty` iken pasif), `PUT /pos/areas/:id/layout`; e2e `pos-tables:83`
  - Üst çubukta "POS'ta tasarım modu" anahtarı — **VAR** — aynı sayfadaki bölüm kartında (`PosFloorPage.tsx:243`)
  - Tasarımcıdan "Masa Ekle", "Toplu Ekle" — **VAR** — `FloorDesigner.tsx:378-385`
- Bizdeki fazlası: döndürme 0/90/180/270 (Kardo'da yok, K pos/02:25); 6 ek aksesuar (bar, mutfak, bitki, merdiven, pencere, yazı); klavyeyle tam kullanım (ok taşı, Shift+ok boyut, R döndür, Delete, Ctrl+D çoğalt, Esc, Ctrl+Z / Ctrl+Shift+Z) — test `posFloor.test.tsx:110`; canlı çakışma denetimi, kaydet kapalı + nedeni yazılı (test `:158`); iki yönetici aynı anda kaydederse 409 `POS_LAYOUT_VERSION` ve "başkası değiştirdi" penceresi (test `:195`, e2e `pos-tables:83`); kaydedilmemiş değişiklikte çıkış uyarısı (test `:246`); "Vazgeç" ile taslağı geri alma; açık adisyonlu masa silinemez.
- Bugün kazanan: **biz** (geriye dönük) — bütün maddeler VAR; fazla: döndürme, 6 ek aksesuar, tam klavye, aksesuar–masa çakışma denetimi, sürüm çakışması penceresi.
- Tamamlandı — Daire ve dikdörtgen aksesuar, köşe tutamağı ve klavye (`posSalonExtras.test.tsx`, `posFloor.test.tsx`, D3-2).
- Kullanılabilirlik: klavye erişimi Kardo'dan belirgin iyi (her işlem kısayollu, `SrOnly` yardım metni `:369-371`, `aria-live` duyuruları `:372`); dokunmatik sürükleme pointer olaylarıyla; boyut stepper düğmeleri 36×36 px (`:716-728`) — dokunmatik için alt sınırda. Kaydet/Vazgeç/Geri al araç çubuğu tek satırda; "Kaydedilmemiş değişiklik var" rozeti. Toplu ekleme ve ızgara boyutu değişikliği kaydedilmemiş taslak varken kapalı (iki ayrı kayıt yolu; kullanıcı önce kaydetmek zorunda).

##### C·P3-05 Masa Renkleri (zamanlayıcılar) (`/pos-settings/table-color-timers`)
- Kaynak: ESL:80; KK 02:46-60; K pos/02:15-16
- Kardo özellikleri ve bizdeki durum:
  - Kural: süre (dakika) → renk; "Zamanlayıcı Ekle" — **VAR** — `W/pages/panel/pos/ColorRulesEditor.tsx` (satır ekle/sil, `:117-140`), sunucu doğrulaması `A/src/pos/settings.ts:119-133` (1–10 kural, 0–1440 dk, tekil dakika); `PUT /pos/settings` (`colorRules` anahtarı); birim `settings.spec.ts:44,68`, e2e `pos-tables:246`
  - Renk seçici + #RRGGBB serbest hex alanı — **VAR** (D3-3) — SwatchPicker'ın yanında `input type=color` + `#RRGGBB` alanı (`ColorRulesEditor.tsx` `CustomColor`, `parseHex`); test `apps/web/src/pages/panel/pos/posSalonExtras.test.tsx` "geçersiz hex reddedilir, geçerli hex kaydedilir"
  - Liste, düzenle, sil — **VAR** — kural satırları ve sil düğmesi (`ColorRulesEditor.tsx:122-140`)
  - Boş durum ("Henüz zamanlayıcı yok") — **VAR** — "Kural yok: masa kartı süreye göre renk değiştirmez." (`ColorRulesEditor.tsx:117`)
  - POS'ta masa kartının süreye göre renge bürünmesi — **VAR** — `FloorScreen.tsx:417-418,471-472` (`colorFor`), süre sunucu saatine göre; web `PosTables.test.tsx:37` "30/60 dk eşikli renk (saat sahte)"
- Bizdeki fazlası: bölüme özel kural ("İşletme kuralını kullan / Bu bölüme özel", `PosFloorPage.tsx:297-305`, test `posFloor.test.tsx:279`, e2e `pos-tables:246`); 0/30/60/120 dk önizlemesi (`ColorRulesEditor.tsx:23-27`); hazır varsayılan 60 dk sarı / 120 dk kırmızı (`settings.ts:95-98`); kural profil ve terminal katmanında da ezilebilir.
- Bugün kazanan: **biz** (geriye dönük) — bütün maddeler VAR; fazla: bölüme özel kural, önizleme, renk tabanı seçimi (D3-13).
- Tamamlandı — Renk seçici ve altı haneli kod doğrulaması (`ColorRulesEditor.tsx`, `posSalonExtras.test.tsx`, D3-3).
- Kullanılabilirlik: Kardo'da ayrı sayfa; bizde işletme ayarı (Ayarlar ve profiller) ve bölüm kartında — ayrı menü öğesi yok, ama `posNav` anahtar kelimeleri "renk zamanlayıcı" ile aranabilir. Renk paleti `role="radiogroup"`, oklarla gezinme, seçili renkte onay işareti (yalnız renge dayanmıyor), renk adı ipucunda.

##### C·P3-06 İşletme Ayarları — Genel (masa / akış / adisyon / kilit anahtarları)
- Kaynak: ESL:295; KK 09:128-133; K pos/06:10-19; K pos/02:18-19
- Kardo özellikleri ve bizdeki durum:
  - Masalı Satışı Aç — **VAR** — `tableSales` (`A/src/pos/settings.ts:41`), sunucu reddi `POS_TABLE_SALES_OFF` (`tickets.service.ts:221`); panel `W/lib/posFloor.ts:93`
  - Hızlı Satışı Aç — **VAR** — `quickSales`, sunucu `POS_QUICK_SALES_OFF` (`tickets.service.ts:232`); ikisi birden kapanamaz (`settings.ts:199`, birim `settings.spec.ts:25`)
  - Ödeme Tamamlanınca Masayı Kapat — **VAR** — `closeTableOnPay` (`tickets.service.ts:632`); kapalıysa masa "Temizlenecek" olur; e2e `pos-tables:208` (… → DIRTY → temizlendi EMPTY)
  - Açık Masaları Göster — **VAR** — `showOpenTickets`: sağda açık adisyonlar paneli + açık toplam (`FloorScreen.tsx:263-283`)
  - "Benim Masalarım" sekmesini göster — **VAR** — `myTablesTab` (`FloorScreen.tsx:165,176`)
  - Masa kartında personel adını göster — **VAR** — `showWaiterOnCard` (`FloorScreen.tsx:435,516`)
  - Masa Açılışında Müşteri Adı ve Sayısı Sor — **VAR** — `askGuestCount`, `askCustomerName` (`TerminalApp.tsx:132-135,214-223`); ayrıca `guestCountRequired`, sunucu `POS_GUEST_COUNT_REQUIRED` (`tickets.service.ts:230,648`)
  - "open customer count modal on init" (açılışta sayı penceresi) — **VAR** — ayar açıkken boş masaya dokununca pencere açılır (`TerminalApp.tsx:130-137`); test `PosTables.test.tsx:262`
  - Sipariş Sonrası Yönlendirme (Şifre Ekranı / Masa Ekranı / Adisyon İçerisinde Kal) — **VAR** — `afterOrder` PIN/TABLES/STAY (`SaleScreen.tsx:408-415`); test `PosTables.test.tsx:262` ("Kaydet masa planına döner")
  - Paroladan sonra yönlenecek sayfa (Masalar / Hızlı Satış) — **VAR** — `startPage` (`TerminalApp.tsx:61`); e2e `pos-profiles:92`, web `PosTables.test.tsx:396`
  - Otomatik Şifre Ekranına Dönme Süresi (10…180 sn) — **VAR** — `autoLockSec` 10–3600 (`settings.ts:155-158`), panelde 10/20/30/60/90/120/180/300/600/900 seçenekleri (`W/lib/posFloor.ts:117`), terminalde `useIdleLock` (`TerminalApp.tsx:59`)
  - Otomatik Kapatma (süre seçeneklerinde) — **VAR** — `autoLockSec = 0` = kapalı (`settings.ts:48,156`)
  - Çoklu Adisyona İzin Ver — **VAR** — `multiTicket`, kapalıyken 409 `TABLE_OCCUPIED` (`tickets.service.ts:227`); e2e `pos-tables:149`
  - Ödeme Tamamlanınca Adisyonu Kapat — **VAR** — `autoCloseOnPaid`, `payments.ts` ve `PaymentScreen.test.tsx`. Kapalıysa bakiye sıfır olunca elle kapatılır.
  - Sipariş Zil Numarası Tanımla — **PLANLI (POS-6)** — plan:667-668 ("sipariş zil numarası")
  - Hesap Yazdırılınca Renk Değiştir (Yazdırma grubunda, masa rengi) — **PLANLI (POS-6)** — plan:518; bugünkü karşılık "Hesap iste" → masa "Hesap istendi" durumu (`TableContext.tsx:115-116`, e2e `pos-tables:208`)
- Bizdeki fazlası (Kardo'da yok, kodda): **terminal profilleri ve ayar kalıtımı** kod varsayılanı → işletme → profil → terminal, her katman yalnız değiştirdiği anahtarı saklar ve kaynağı gösterilir (`A/src/pos/settings.ts:185-204`, `profiles.service.ts`; birim `settings.spec.ts:5`, e2e `pos-profiles:67`, web `posSettings.test.tsx:81-120,176`) — Kardo'da ayarlar yalnız işletme geneli (K pos/06:39), bu açık bir fazla; hazır profiller (Kasa, Salon el terminali, Bar, Mutfak ekranı) tek tıkla (`settingsLayers.ts:109-113`, test `posSettings.test.tsx:132`); "Varsayılan / İşletmeden: Açık" göstergesi ve "Sıfırla / İşletmeye bırak" (`SettingsEditor.tsx:20-21,121`); açık Kaydet düğmesi + kaydedilmemişte çıkış uyarısı (Kardo'da otomatik kayıt, KK 09:139); her ayar değişikliği denetim kaydında önce/sonra ile (`pos.settings_updated`, `profiles.service.ts:120`); ayar değişince terminallere canlı `settings` olayı (e2e `pos-stream:178`); "kişi sayısı zorunlu" ayrı anahtar; Türkçe etiketler (Kardo'da çevrilmemiş iç anahtar adları, K pos/06:38).
- Bugün kazanan: **Kardo**. D3-6 ayarlarında adisyon kapanışı etkin. Zil numarası ve yazdırma rengi bu sayfada hâlâ pasif (`posSalonExtras.test.tsx`).
- Kullanılabilirlik: Kardo'nun 30 anahtarlık düz listesine karşı bizde Akış / Masa / Cihaz grupları (`W/lib/posFloor.ts:92-113`) ve her anahtarda kaynak etiketi; bağlantılı kurallar (kişi zorunlu → sor açılır; iki satış biçimi birden kapanmaz) sunucu ve istemcide aynı (`floorDesigner.test.ts:100`). Kardo'daki Hızlı Satışta Ürün Yazdır, Mola, KDS, Marş vb. anahtarlar bu blok dışında (başka aşamalar).

##### C·P3-07 Rol / yetki: masa kilidini devralma, tükendi yönetme (K pos/07)
- Kaynak: K pos/07:35, 37, 39; K pos/02:21-22; KK yeni-panel/04-personel.md:69 (plan:313 atfı)
- Kardo özellikleri ve bizdeki durum:
  - "Başka personelin kilitlediği masayı devralabilir" — **VAR** — `POS_TABLE_TAKEOVER` (`A/src/access/permissions.ts`, hazır rollerde `role-templates.ts`); sunucu 403 `POS_TAKEOVER_NOT_ALLOWED`; e2e `pos-lock:111` (Personel 403, Vardiya Sorumlusu devralır)
  - "POS ekranında ürün tükendi durumunu yönetebilir" — **VAR** — `POS_STOCK_OUT`, 403 `POS_STOCK_OUT_NOT_ALLOWED`; e2e `pos-stock-out:78`; "Tükendi" düğmesi yalnız yetkiliye (`TopBar.tsx:99-103`, `cfg.can`)
  - "Masayı başka personele atayabilir" — **VAR** — `POS_ASSIGN_WAITER` + `SET_WAITER` (WaiterDialog `TableDialogs.tsx:212`); e2e `pos-tables:177` (Personel atayamaz, Vardiya Sorumlusu atar)
- Bizdeki fazlası: yetkiler işletme/şube kapsamlı (`scopes: ABR`), Kardo'da ikili; devralma olay günlüğüne (`TAKEOVER`) ve işlem kaydına (`pos.ticket_takeover`) yazılır (e2e `pos-lock:111`); mevcut hesaplara göçle hazır rollere eklenir (`20270301000400_pos_3_masalar/migration.sql`).
- Bugün kazanan: **biz** — üç madde var, kapsam ve denetim izi fazlası. "Adisyonun sahibi yetkisiz atayabilir" (K kod/A:114) bilinçli fark olarak `docs/pos-3.md` "Bilinçli farklar"a yazıldı (§6.5.1 önerisi).
- Kazanmak için iş: — (masa taşı / birleştir / ürün taşı yetkileri POS-4'te, plan:521).
- Kullanılabilirlik: yetkisiz personelde "Devral" ve "Tükendi" düğmeleri hiç çizilmiyor (gizli, pasif değil) — neden göremediği söylenmiyor; kilit şeridinde yalnız "Yenile" kalır.

##### C·P3-08 Satış ekranı — Masalar ekranı
- Kaynak: K pos/11:10-16; K pos/10:27; K pos/12:23
- Kardo özellikleri ve bizdeki durum:
  - Bölüm sekmeleri — **VAR** — `FloorScreen.tsx:172-177` (`role="tablist"`, sekmede dolu masa sayısı)
  - Masa ara (tüm bölümlerde masa adı) — **VAR** — `FloorScreen.tsx:100-103,178-191` (sorgu varken bütün bölümler), `matchTable` (`W/lib/posFloor.ts`); web `PosTables.test.tsx:54`
  - Self Servis düğmesi (tanımlı self servis masasını açar) — **VAR** — karşılığı "Hızlı satış" (F4) masasız adisyon (`FloorScreen.tsx:208-212`); ayrı self servis masası kavramı yok, masasız adisyonlar açık adisyonlar panelinde görünür (`:113`)
  - Masa kartı: ad, toplam tutar — **VAR** — `FloorScreen.tsx:479-502`
  - Masa kartı: son sipariş (geçen süre) — **VAR** — `lastOrderAt` → `sinceLast` (`FloorScreen.tsx:421-422`); sunucu kalem eklenince yazar
  - Masa kartı: açılış süresi (açık masada) — **VAR** — `openMinutes` (`FloorScreen.tsx:417`); süre sunucu saatine göre (`PosTables.test.tsx:49`)
  - Boş masada "–" — **VAR** — boş kartta durum/sandalye ("Boş" / "n sandalye", `FloorScreen.tsx:494`)
  - Sıralama: Varsayılan ↔ Son Sipariş Saati — **VAR** — `TABLE_SORTS` DEFAULT, LAST_ORDER (+3) (`W/lib/posFloor.ts:439-446`); yalnız liste görünümünde (`FloorScreen.tsx:215-233`); test `PosTables.test.tsx:81`
  - "POS'ta tasarım modu" açıkken çizilmiş ızgara — **VAR** — `PlanGrid` (`FloorScreen.tsx:346-386`, hücre en az 64 px, daire masa, silik aksesuarlar)
  - Hata metni "masa bilgileri alınamadı, tekrar deneyiniz" — **VAR** — `FloorScreen.tsx:156-162` ("Masa bilgileri alınamadı" + "Tekrar dene")
- Bizdeki fazlası: altı masa durumu ve gösterge (`Legend`, `FloorScreen.tsx:325`; Kardo'da Boş/Dolu); kartta kişi, garson, çoklu adisyon, "başkası düzenliyor" kilit rozeti, "benim" rozeti, uyarı rozeti; beş sıralama + beş süzgeç (Tümü/Dolu/Boş/Hesap istendi/Uyarılı); sağda açık adisyonlar ve açık toplam; terminalde kroki/liste anahtarı (yerelde hatırlanır `VIEW_KEY`); harf/rakam yazınca arama kutusuna odak, Enter tek eşleşmeyi açar; "Temizlendi" düğmesi; açıklamalı boş durumlar (salon yok / bölümde masa yok / süzgeç boş / Benim masalarım boş, `:235-259`).
- Bugün kazanan: **biz** — Kardo maddelerinin hepsi var (Self Servis karşılığı hızlı satış), görünür fazlası çok.
- Kazanmak için iş: kroki görünümünde de sıralama/süzgeç yok (yalnız liste) — Kardo'da da yok; isteğe bağlı: süzgeci krokide soluklaştırma olarak uygulamak. (Geriye dönükte yapılmadı: Kardo maddesi değil.) Masa sırası artık panelden elle verilir (D3-1).
- Kullanılabilirlik — Liste kartı en az 112 px, kroki kartı 64 px, bölüm sekmesi 44 px. Erişilebilir ad son sipariş süresi, eşik ve onay bilgisini içerir. `TerminalTools.tsx` üzerinden gelen bekleyen talepler ilgili masada rozet olur, karar verilince kalkar. POS-7 garson çağrısı aynı kartta görünür (`PosSalonExtras.test.tsx`). Dar ekranda toplamlı çekmece var (D3-9).

##### C·P3-09 Masa / adisyon ⋮ menüsü
- Kaynak: K pos/12:23, 38; K pos/10:31
- Kardo özellikleri ve bizdeki durum (bugünkü hâl):
  - Masalara Dön — **VAR** — üst çubukta "Masalar" (`TopBar.tsx:94-97`) ve Esc (`SaleScreen.tsx:561`); kira bırakılarak döner (`:548`)
  - Müşteri Adı ve Sayısı Ekle / Müşteri Sayısı Tanımla — **VAR** — açılış penceresi ve adisyonda kişi çipine dokununca `SET_INFO` (`TableContext.tsx:74`, `SaleScreen.tsx:430,730-739`); e2e `pos-tables:177`
  - Adisyona İsim Ver — **VAR** (D3-7) — "Ad ver" çipi ayardan bağımsız (`apps/web/src/pages/pos/TableContext.tsx`), pencere adı her zaman sorar; test `apps/web/src/pages/pos/PosSalonExtras.test.tsx` "Ad ver çipi ad penceresini açar ve SET_INFO gönderir". POS-4 dalında karşılığı yok (grep).
  - Başka personele ata — **VAR** — garson çipi → WaiterDialog, `SET_WAITER` (`TableContext.tsx:80`, `SaleScreen.tsx:447`)
  - Masa Taşı — **VAR** (POS-4, #111 main'de) — `MOVE_TABLE` / `MOVE_LINES` (`apps/api/src/pos/ticket-ops.ts`), `apps/web/src/pages/pos/TableMoveDialogs.tsx`; e2e `apps/api/test/pos-merge-move.e2e-spec.ts`
  - Masa Birleştir — **VAR** (POS-4) — `MERGE` (`ticket-ops.ts`), `TableMoveDialogs.tsx`; e2e `pos-merge-move`
  - Para Çekmecesini Aç — **PLANLI (POS-6, POS-8)** — plan:670, 949 (KP-76); bugün yok
- Bizdeki fazlası: "Hesap iste" (durum `BILL`, masa kartında görünür), "Temizle", "Kaydet" (ayara göre yönlendirir) alt düğmeleri (`TableContext.tsx:112-119`); adisyon başlığında bölüm, durum, süre (`TableContext.tsx`).
- Bugün kazanan: **Kardo** — taşı / birleştir artık VAR (POS-4 main'de), adisyona sonradan ad VAR (D3-7); kalan tek madde para çekmecesi PLANLI (POS-6/8). Çipler 36 px'e büyütüldü.
- Kalan iş — Para çekmecesini açma (POS-6/8).
- Kullanılabilirlik — Kişi, ad ve garson işlemleri başlıkta tek dokunuşla açılır (`TableContext.tsx`, 36 px).

##### C·P3-10 Müşteri bilgisi penceresi (masa açılışı)
- Kaynak: K pos/12:23, 98; K pos/10:32
- Kardo özellikleri ve bizdeki durum:
  - Adisyon Adı + Müşteri Sayısı alanları, kaydetmek adisyonu oluşturur — **VAR** — GuestDialog (`W/pages/pos/TableDialogs.tsx:16-130`), "Masayı aç" → `POST /pos/tickets {tableId, guestCount, customerName}` (`TerminalApp.tsx:104-127`); test `PosTables.test.tsx:262`
  - Ekran klavyesi — **VAR** (D3-4) — 1–8 kişi düğmeleri, adım düğmeleri ve Türkçe ad klavyesi. `GuestNameField.tsx` dokunmatik cihazda odakla, gizleme açıkken isteğe bağlı düğmeyle açılır. Açılış ve sonradan ad verme, büyük harf, sayı, seçim ve 60 karakter sınırı `PosSalonExtras.test.tsx` içinde.
  - Bilgi girilmezse adisyon ilk üründe kendiliğinden açılır — **VAR** (D3-4, bilinçli fark) — kalemsiz ve bilgisiz masa adisyonu kira bırakılınca ya da kira dolunca kendiliğinden iptal (`apps/api/src/pos/empty-ticket.ts`; `tickets.service.ts` unlock, `floor-terminal.service.ts` floor); kişi sayısı/ad girilen masa bilerek açılmıştır ve kalır; kişi sayısı zorunluyken açılış penceresi Esc/dışarı dokunmayla kapanmaz (`TableDialogs.tsx`); e2e `apps/api/test/pos-salon-extras.e2e-spec.ts` "D3-4: …iptal olur", web `apps/web/src/pages/pos/PosSalonExtras.test.tsx` "3 dokunuş" ve "kişi sayısı zorunluyken açılış penceresi kapatılamaz"
  - Ad ya da sayı zorunluysa doğrulama — **VAR** — `guestCountRequired`: düğme "Kişi sayısını seçin" ve pasif (`TableDialogs.tsx:52,125-127`); sunucu 400 `POS_GUEST_COUNT_REQUIRED`
- Bizdeki fazlası: eşzamanlı iki terminal aynı boş masayı açarsa biri kazanır, diğerine uyarı ve güncel plan (`TerminalApp.tsx:115-120`, e2e `pos-tables:149`); kişi sayısı raporda kuver/kişi başı için (`sales` kaydı, `docs/pos-3.md:83-88`).
- Bugün kazanan: **biz** — D3-4 kabulündeki kendiliğinden iptal yolu ve ad klavyesi tamamlandı. Soru ayarları kapalıyken üç dokunuş. Eşzamanlı açılış uyarısı ve bilgi girilmiş masayı koruma fazlamız.
- Kanıt — `empty-ticket.ts` kilit aldıktan sonra hesabı, şubeyi, kirayı ve boşluk koşullarını tekrar denetler. POS-4 notu veya müşteri bağı, hesap isteği, ödeme, kalem geçmişi ve POS-7 kanal kaydı korunur. `pos-salon-extras.e2e-spec.ts` içinde D3-4 ve ikinci hesap senaryoları var.
- D1a ve D1d — Terminal klavyesi etkinse ad alanına dokununca yalnız bu klavye açılır. Türkçe ad klavyesi düğmeyle de açılabilir. Seçili metni değiştirme ve “Tamam” ile gönderme `PosSalonExtras.test.tsx` içinde sınanır.
- Kullanılabilirlik: Enter gönderir, rakam tuşu kişi seçer (`TableDialogs.tsx:64-71`), `role="radiogroup"` ile 52 px düğmeler; hata `role="alert"`. **Dokunuş sayısı (masa aç → 1 ürün → gönder):** bizde varsayılan ayarla 5 (masa, kişi "3", "Masayı aç", ürün, "Kaydet"), kişi atlanırsa 4, soru ayarları kapalıysa 3 — test `PosTables.test.tsx:262` aynı 5 tıklamayı yapar. Kardo: 3 (masa, ürün, "Adisyona Ekle", K pos/12:27); Kardo'da kişi sayısı girmek ⋮ → "Müşteri Adı ve Sayısı Ekle" → sayı → Kaydet ile +4 (toplam 7). Not: bizde "Kaydet" yalnız gezinme (kalemler eklenirken kaydedilir); mutfağa gönderim POS-6.

##### C·P3-11 Masa kilidi, zorla devralma, personel kilidi, "masa devralındı"
- Kaynak: K pos/12:67 (POST/PUT/DELETE lock); K pos/10:31; K pos/02:22
- Kardo özellikleri ve bizdeki durum:
  - Masaya girince kilit al, canlı tut, çıkışta bırak — **VAR** — `POST /pos/tickets/:id/lock` (al ve yenile), `POST /pos/tickets/:id/unlock` (`pos.controller.ts:522-535`); istemci 20 sn'de yeniler, adisyondan çıkınca bırakır (`W/pages/pos/useLease.ts:16,78-85,122-126`); kira 60 sn; e2e `pos-lock:68,132,145`
  - Kilidi zorla alma (override) — **VAR** — `{takeover:true}`, `LockBanner` "Devral" (`TableContext.tsx:17-45`); e2e `pos-lock:111`, web `PosTables.test.tsx:314`
  - Personel kilidi (kilit kişiye bağlı) — **VAR** — `lockMembershipId` + terminal (`schema.prisma` PosTicket); aynı kişi başka terminalde açarsa kira oraya geçer (e2e `pos-lock:99`)
  - "Masa devralındı" bildirimi — **VAR** — canlı akış `takeover` olayı yalnız kaybeden terminale (`tickets.service.ts:338`, e2e `pos-stream:199`); ekranda "X bu adisyonu devraldı. Ekran salt okunur." (`TableContext.tsx:21`, `useLease.ts:90-100`)
- Bizdeki fazlası: kim, hangi terminal, ne zamandan beri görünür (409 `TICKET_LOCKED` gövdesi); masa kartında ve açık adisyon satırında kalıcı "… düzenliyor" rozeti (Kardo'da pencereyle, K pos/10:87,94); eşzamanlı iki kilit isteğinde biri 409 (e2e `pos-lock:85`); devralma olay günlüğü + işlem kaydı; ödeme/iptal kirayı temizler.
- Bugün kazanan: **biz** — bütün maddeler var, görünürlük ve denetim izi fazlası.
- Kazanmak için iş: — (çevrimdışı kilit kuralları POS-10).
- Kullanılabilirlik: kilit çatışmasında ekran salt okunur, uyarı şeridi `role="status"` kim/terminali yazar, "Yenile" ve (yetkiliyse) "Devral" düğmeleri; salt okunurken ürün eklemeye çalışınca "Adisyon salt okunur; önce devralın." bildirimi (`SaleScreen.tsx:211`). Çoklu adisyon seçicisinde de kilitli adisyon adla işaretli (`TableDialogs.tsx:173`).

##### C·P3-12 Çoklu adisyon
- Kaynak: K pos/06:19; K pos/02:19; KK 09:133
- Kardo özellikleri ve bizdeki durum:
  - Bir masada birden çok açık adisyon (ayarla) — **VAR** — `multiTicket`; kapalıyken 409 `TABLE_OCCUPIED`, açılınca ikinci adisyon açılır (e2e `pos-tables:149`)
  - Masada adisyon seçimi / yeni adisyon — **VAR** — TicketChooser (`TableDialogs.tsx:134-210`, "Yeni adisyon" `canAdd`); `TerminalApp.tsx:140-146,227-240`
- Bizdeki fazlası: masa başına işlem kilidiyle eşzamanlı açılışta tek kazanan; seçicide adisyon no, ad, tutar ve kilit sahibi; masa kartında "n adisyon" rozeti ve en ileri durum (`PosTables.test.tsx:29`); müşteri adı adisyonları ayırt etmek için.
- Bugün kazanan: **biz** — madde var, görünür fazlası var.
- Kazanmak için iş: —
- Kullanılabilirlik: tek adisyonlu dolu masa doğrudan açılır (seçici yalnız çoklu adisyonda) — gereksiz dokunuş yok; seçicide ilk adisyona odak (`autoFocus`).

##### C·P3-13 "Benim masalarım"
- Kaynak: K pos/06:12; KK 09:133
- Kardo özellikleri ve bizdeki durum:
  - Personelin açtığı / sahibi olduğu masalar ayrı sekmede — **VAR** — `FloorScreen.tsx:103,165-176` (`isMine`: garsonu olduğu masa), ayarla (`myTablesTab`)
- Bizdeki fazlası: sekmede sayaç, bölüm adıyla liste, boş durumda açıklama ("Garsonu olduğunuz açık masa yok…", `:257`); masa kartında "benim" rozeti.
- Bugün kazanan: **biz** — madde var, sayaç ve açıklamalı boş durum fazlası.
- Tamamlandı — Garsonun kendi açık masalarını seçen `isMine` için `PosSalonExtras.test.tsx` (D3-10).
- Kullanılabilirlik — Benim masalarım sekmesinde liste zorunlu. Pasif kroki düğmesinin erişilebilir adı sebebi de bildiriyor.

##### C·P3-14 Canlı güncelleme ve bağlantı göstergesi
- Kaynak: K pos/10:8, 75-79; K pos/11:6
- Kardo özellikleri ve bizdeki durum:
  - Canlı olaylar (WebSocket `/cable`; sipariş güncellemesi vb.) — **VAR** — SSE `GET /pos/stream` (`pos.controller.ts:555-560`, `A/src/pos/events.service.ts`), olaylar `ticket`, `floor`, `menu`, `settings`, `takeover`; istemci `W/pages/pos/liveStream.ts`; e2e `pos-stream:150-216` (olay sırası 2 sn içinde), web `PosTables.test.tsx:102,108,361`
  - Bağlantı (Wi-Fi) göstergesi, çevrimiçi/çevrimdışı dinleme — **VAR** — üst çubukta "Çevrimdışı" ve akış koptuğunda "Yeniden bağlanıyor" (`TopBar.tsx:78-92`); web `PosTables.test.tsx:382`
- Bizdeki fazlası: kopunca 5 sn yoklamaya düşer, artan beklemeyle (1–15 sn) yeniden bağlanır ve tam özeti okur (olay kaybı olmaz); 15 sn `ping` ile sunucu saati (süreler terminal saatinden bağımsız); oturum 5 dk'da bir yeniden denetlenir; 401 kalıcıdır (`PosTables.test.tsx:108`); Caddy `flush_interval -1` (`deploy/Caddyfile:27`).
- Bugün kazanan: **biz** — iki madde var, kopma dayanıklılığı fazlası.
- Tamamlandı (D3-11) — `events.service.ts` ayrı bağlantıyla PostgreSQL LISTEN/NOTIFY, kendi iletisini atlama, bayt sınırına göre parçalama ve yeniden bağlanınca tazeleme sağlar. `salon-extras.spec.ts` şube sınırı ve ileti boyutunu sınar. `pos-events-bridge.e2e-spec.ts` ile `pos-stream.e2e-spec.ts` iki uygulamada tek teslimi ve onayın yalnız hedef terminale gitmesini sınar. Veritabanı koşusu bekliyor.
- Kullanılabilirlik: gösterge yalnız sorun varken görünür (Kardo'da sürekli Wi-Fi simgesi); "Yeniden bağlanıyor" `role="status"` ve `title` ile ne olduğunu açıklıyor ama `title` dokunmatikte görünmez.

##### C·P3-15 Ürün Satış Durumu (tükendi) ekranı
- Kaynak: K pos/11:43-45; K pos/10:28
- Kardo özellikleri ve bizdeki durum:
  - Ürünler / Opsiyonlar ayrımı — **VAR** — tek pencerede "Ürünler" ve "Seçenekler" bölümleri (`W/pages/pos/StockOutDialog.tsx:102-130`); ayrı sekme değil
  - Arama — **VAR** — `StockOutDialog.tsx` seçenek ve grup yanında bağlı ürün adıyla da arar. İşlem sürerken ikinci değişiklik engellenir (`PosSalonExtras.test.tsx`, D3-8, K kod/D:97-102).
  - "Tükenenler (sayaç)" süzgeci — **VAR** — sekme `Tükenenler (n)` (`:83`)
  - Kategori sekmeleri — **VAR** — `Tabs` (`:81-86`)
  - Ürün kartında "Satışta" anahtarı (tek dokunuş) — **VAR** — satırda tükendi anahtarı (`:202`, Kardo'nun tersi yönde: açık = tükendi); `PUT /pos/stock-outs`; web `PosTables.test.tsx:408`, e2e `pos-stock-out:91,120,144`
- Bizdeki fazlası: kalan adet sayacı ("5 kaldı", sıfırda otomatik tükendi, son adedi iki terminal aynı anda satamaz; e2e `pos-stock-out:166`) — Kardo'da yalnız ikili (K pos/11:45); sunucu tükendi ürünü/seçeneği reddeder (`POS_ITEM_UNAVAILABLE`, `POS_OPTION_UNAVAILABLE`); değişiklik bütün terminallere canlı (`menu` olayı); ürün kartında "N kaldı" (3 ve altı sarı); işlem kaydı `pos.stock_out/stock_back`.
- Bugün kazanan: **biz** — beş madde var, sayaç ve sunucu reddi fazlası.
- Kazanmak için iş: (1) pencerede "kim, ne zaman işaretledi" gösterimi (API `GET /pos/stock-outs` `setByName`/`createdAt` döndürüyor, `floor-terminal.service.ts:162`; arayüz göstermiyor); (2) tükendi işaretli ürünün adisyondaki mevcut kaleminin adedi artırılabiliyor (`docs/pos-3.md:255-256`, bilinen eksik). → **Yapıldı** (D3-8): (1) `StockOutDialog.tsx` `loadMarks`; (2) 409 `POS_ITEM_UNAVAILABLE` (`tickets.service.ts` `consume`), e2e `apps/api/test/pos-salon-extras.e2e-spec.ts` "adedi artırılamaz (409)"; ayrıca masa planında "Tükendi" (`TerminalApp.tsx`, `FloorStockOut.tsx`) ve panelde "Tükenen ürünler" (`apps/web/src/pages/panel/pos/PosStockOutsPage.tsx`, `apps/api/src/pos/stock-out-admin.service.ts`); testler `apps/web/src/pages/pos/PosSalonExtras.test.tsx` "masa planı üst çubuğunda Tükendi…", `apps/web/src/pages/panel/pos/posSalonExtras.test.tsx` "kim/ne zaman listelenir", e2e `apps/api/test/pos-salon-extras.e2e-spec.ts` "panelde şubenin tükendi listesi".
- Kullanılabilirlik — Yetkililer tükendi penceresini masa planından ve satıştan açar. İşaretleyen kişi ve şube saati hem panel hem terminalde görünür (`stockOutWhen`, `posSalonExtras.test.tsx`, `PosSalonExtras.test.tsx`). Canlı menü olayı açık pencereyi tazeler.
- A·S-06 ile ortak denetim — Günlük sınırı dolan ürünün elle işaretlenmiş gibi sayılmadığı iki ekranda da sınandı (`PosSalonExtras.test.tsx`). Önceki günün kalemini artırma ve elle tükenen üründe 409 senaryoları `pos-d1a.e2e-spec.ts` içinde.

##### C·P3-16 Masa renk zamanlayıcısı (satış ekranında)
- Kaynak: K pos/02:15-16; KK 02:46-48
- Kardo özellikleri ve bizdeki durum:
  - Eşik süresi son siparişten, isteğe göre açılıştan sayılır — **VAR** (D3-13). `timerMinutes` en yeni siparişi alır. Sonradan açılan ürünsüz adisyon süreyi sıfırlamaz. Sipariş yoksa en eski açılış kullanılır. Hesap istendiğinde veya ödenirken zamanlayıcı nötrdür (`posFloor.ts`, `PosSalonExtras.test.tsx`, `pos-salon-extras.e2e-spec.ts`).
  - Hesap fişi basılınca beş dakika gri — **KISMİ** (K kod/A:145). POS-6 yazdırma kuyruğuna eklerken `billPrintedAt` yazar. D1d birleşiminde `timerMinutes` bu andan itibaren beş dakika eşik rengini kaldırır. Süre dolunca bölüm kuralı geri gelir (`PosSalonExtras.test.tsx`). Kart durum rengini korur.
- Bizdeki fazlası: bölüme özel kural; süre sunucu saatine göre (terminal saati kaysa da doğru, `PosTables.test.tsx:49`); renk yanında durum rengi ve rozet.
- Bugün kazanan: **Kardo** — §6 sonucunu koruyoruz. Fiş basımına bağlı gri renk bekliyor.
- Kalan iş — Gri süreyi doğrulanmış yazdırma başarısından başlatmak.
- Kullanılabilirlik — Kartın erişilebilir adı açık süreye ek olarak son sipariş süresini ve renk eşiğinin aşıldığını söyler (`FloorScreen.tsx`).

##### C·P3-17 Uzun açık / negatif adisyon işareti
- Kaynak: K pos/11:15, 71 (Kardo'da işaret yok)
- Kardo özellikleri ve bizdeki durum:
  - (Kardo'da madde yok: 19 saat açık, eksi toplamlı adisyon uyarısız duruyor)
- Bizdeki fazlası: 12 saatten uzun açık, eksi toplam, kalemli ama sıfır toplam adisyon masa kartında ve açık adisyonlar listesinde uyarı rozeti; liste görünümünde "Uyarılı (n)" süzgeci (`W/lib/posFloor.ts:421-437`, `FloorScreen.tsx:107,228,485,547`); web `PosTables.test.tsx:75,81`.
- Bugün kazanan: **biz** — Kardo'da karşılığı yok, bizde görünür.
- Kazanmak için iş: eşik sabit 12 sa (`STALE_MINUTES`); ayar yapılması POS-8 adayı (`docs/pos-3.md:243-244`). Rozetin sunucu tarafı yok (yalnız istemci hesabı) — panel raporunda da gösterilmesi. → **Eşik ayarı yapıldı** (Y-7 ilk parça): işletme/profil/terminal ayarı `staleMinutes` (60–2880 dk, varsayılan 720; `apps/api/src/pos/settings.ts`, panel "Uzun açık adisyon uyarısı"), rozet ve "Uyarılı" süzgeci eşiği ayardan alır (`apps/web/src/lib/posFloor.ts` `ticketWarnings`, `warningText`); testler `apps/web/src/pages/pos/PosSalonExtras.test.tsx` "uzun açık eşiği…", e2e `apps/api/test/pos-salon-extras.e2e-spec.ts` "C·P3-17". Panel dikkat listesi `POS_LONG_OPEN` ve ikram oranı uyarısı Y-7'nin kalanı: **POS-8**. §7.1'deki Kardo panel uyarısı F·P-01'de sayılı; C·P3-17'de "eşik sabit" gerekçesi kalktı, blok **biz**.
- Kullanılabilirlik: rozet kartta simge (uyarı üçgeni), `aria-label`'da "uyarı: 12 saatten uzun açık" metni; uyarı simgesi `aria-hidden` olan bir kümede, metin etikette — ekran okuyucu için doğru.

##### C·P3-18 Terminal türleri ve köprü terminal ("Terminal Ayarları")
- Kaynak: K pos/10:12-25, 93; KK yeni-panel/03-pos-cihaz-qr-satis-ekrani.md:6-25
- Kardo özellikleri ve bizdeki durum:
  - Tür "Pos" (yalnız sipariş, yazıcı/ÖKC yok) — **VAR** — rol `ORDER` "Sipariş terminali (ödeme alamaz)" (`A/src/pos/settings.ts:12-27`), sunucu 403 `TERMINAL_ROLE`; e2e `pos-profiles:106`
  - Tür "Servis" (ana kasa) — **VAR** — rol `CASHIER`
  - Tür "Müşteri Ekranı" — **PLANLI (POS-6)** — rol seçilir, terminal yalnız rol ekranı gösterir (`StatusScreens.tsx:96-116`); ekran plan:668 (`/satis/musteri-ekrani`)
  - Tür "Mutfak Ekranı (KDS)" — **PLANLI (POS-6)** — rol `KDS` satış yapamaz (e2e `pos-profiles:123`, web `PosTables.test.tsx:402`); ekran plan:630-643
  - Tür "Kiosk" — **EKSİK** — rol `KIOSK` var, ekran yok; plan:955 "kapsam dışı (POS-10 sonrası)", aşama yok (geriye dönük: `docs/pos-3.md` "Sonraki aşamalara kalanlar"da POS-10 sonrası olarak yazıldı)
  - Tür "Yazıcı Servisi" (yazdırma köprüsü) — **PLANLI (POS-6)** — rol `PRINT_BRIDGE` seçilir, işi yok (plan:655-660 yazıcı)
  - Yazıcı servisi / POS servisi olarak başka terminal seçimi (köprü) — **PLANLI (POS-6, POS-9)** — `bridgeTerminalId` atanır (aynı şube, `POS_BRIDGE_INVALID`, e2e `pos-profiles:145`; panel `PosTerminalsPage.tsx:345-356`) ama yazdırma/ÖKC yönlendirmesi yok (panel yardım metni "POS-6/POS-9")
  - Görünüm (varsayılan, bilgisayar, tablet, telefon) — **VAR** — `SaleScreen.tsx` dört düzeni uygular. `FloorScreen.tsx` dar ekranda ve telefon profilinde çekmece gösterir (`RemoteApproval.test.tsx`, `PosSalonExtras.test.tsx`).
  - POS ekranında ürün fotoğrafı göster — **VAR** — `SaleScreen.tsx` ürün görselini `showImages` ile süzer. Açık ve kapalı durum `PosSalonExtras.test.tsx` içinde.
  - Siparişlerde bu terminalde zil çal — **PLANLI (POS-6)** — `orderBell` saklanır (`W/lib/posFloor.ts:109` "POS-6/7")
  - Yazılımsal klavyeyi gizle — **KISMİ** — Masa arama, açılış ve sonradan verilen ad (`GuestNameField.tsx`, `PosSalonExtras.test.tsx`). Genel satış alanları D1a kapsamında.
  - Garson çağırma bildirimi ve zil — **VAR** (POS-7) — `delivery/reports.ts` terminal tercihleriyle çağrıları süzer ve zil ayarını verir. `ServiceNotices` ve `CallBadge` birlikte çalışır (`pos-qr-order.e2e-spec.ts`, `PosSalonExtras.test.tsx`).
  - Bağlı POS cihazları (ÖKC) ve varsayılan yazıcı — **PLANLI (POS-9, POS-6)** — plan:771, 630
- Bizdeki fazlası: tür bir **profil** özelliği (çok terminale tek yerden), profil + terminale özel ayar + geçerli ayar özeti panelde (`PosTerminalsPage.tsx:305-381`, web `posSettings.test.tsx:155,176`); terminal ayarı aynı panelde (Kardo'da eski panele atıyor, K pos/10:85); kullanılan profil arşivlenemez (409 `POS_PROFILE_IN_USE`).
- Bugün kazanan: **Kardo** — Müşteri ekranı, KDS, kiosk, yazıcı servisi ve cihaz köprüsü bekliyor.
- Kalan iş — POS-6 ekranlar, sipariş zili ve yazıcı, POS-9 ÖKC, POS-10 sonrası kiosk ve D1a genel giriş alanları.
- D1a birleşiminde A·S-04 ve A·S-06 kanıtları eklendi. Ürün arama, müşteri, nakit ve masa adında sistem klavyesi gizlenebilir. Paket ve QR sipariş zili çalışır (`PosD1a.test.tsx`, `PosSalonExtras.test.tsx`). Eksik cihaz işlevleri nedeniyle sonuç **Kardo** olarak kalır.
- Kullanılabilirlik: satış yapmayan rolde terminal açıklamalı rol ekranı gösterir ("Bu terminalde satış yapılmaz. Rolü Panel › … sayfasından değiştirin"), "Kilitle" düğmesi; panelde rol rozeti ve profil yardım metni. Saklanıp çalışmayan anahtarlar panelde ipucuyla işaretli ("Mutfak ve paket siparişleriyle (POS-6/7) çalışır") — yanıltıcı değil.

##### C·P3-19 El terminali / sipariş terminali
- Kaynak: K pos/10:15; K pos/07 (ödeme alabilir yetkisi); plan:815-818
- Kardo özellikleri ve bizdeki durum:
  - Sipariş alır, ödeme alamaz — **VAR** — rol `ORDER`: ödeme düğmeleri çizilmez (`SaleScreen.tsx:644-645` `canPay`), sunucu "ödeniyor"a geçirmeyi de reddeder; web `PosTables.test.tsx:338`, e2e `pos-profiles:106`
  - Hesap isteği kasaya düşer (garson → kasa) — **VAR** — "Hesap iste" `SET_STAGE BILL`, masa "Hesap istendi" ve kasada görünür (`TableContext.tsx:115`, test `PosTables.test.tsx:338`)
  - Telefon ve el cihazı düzeni — **VAR** — POS-10c satış düzeni ve D3-9 toplamlı tek çekmece. `RemoteApproval.test.tsx` 360 px sipariş terminalinde üç dokunuşu ve ödeme denetimini, `PosSalonExtras.test.tsx` çekmeceden adisyon açmayı ve geniş ekranda telefon tercihini sınar.
- Bizdeki fazlası: hazır "Salon el terminali" profili (sipariş rolü, masa planıyla açılır, kaydedince masalara döner, 30 sn kilit; `settingsLayers.ts:111`); demo verisinde ilk şubeye el terminali (`A/src/demo/demo-pos.ts`).
- Bugün kazanan: **biz** — Üç madde var. Hazır profil, açık toplam ve çekmecede uyarı eşiği fazlamız.
- Kanıt — `PosTables.test.tsx` hesap isteğini, `pos-profiles.e2e-spec.ts` sunucuda ödeme engelini kapsar. Veritabanı koşusu bekliyor.
- Kullanılabilirlik — Dar ekranda tek sütun, sayı ve toplamla açılan alt çekmece, en az 48 px düğmeler ve Türkçe/İngilizce açma ve kapama etiketleri (`FloorScreen.tsx`).

---

#### Kullanılabilirlik özeti (POS-3 ekranları, koddan)
- **Masa aç → ürün ekle → gönder:** bizde varsayılan ayarla 5 dokunuş (masa, kişi, "Masayı aç", ürün, "Kaydet"); kişi atlanırsa 4; "kişi sayısı sor" ve "müşteri adı sor" kapalıysa 3. Kardo 3 (kişi bilgisi girilirse 7). Varsayılan `askGuestCount: true` (`settings.ts:87`) Kardo'dan bir-iki dokunuş fazla; kişi sayısını raporlamak isteyen işletmede bizde daha az.
- **Boş adisyon** — Bilgisiz, hiç kalemi olmamış masa adisyonu kira bırakılınca iptal edilir. Terminal kapanırsa kira bitince ve açılışın üzerinden en az bir dakika geçince ilk salon okumasında temizlenir (D3-4).
- **Tasarımcıda klavye:** tam (taşı, boyut, döndür, sil, çoğalt, geri al/yinele), ekran okuyucu yardımı ve canlı duyurular; test `posFloor.test.tsx:110`. Kardo'da yalnız hücre adları erişilebilir.
- **Boş bölüm / salon yok** — Satışta açıklama ve hızlı satış, panelde boş ızgaradan tekil ve toplu ekleme (D3-1).
- **Bağlantı kopması:** "Yeniden bağlanıyor" + 5 sn yoklama; adisyon komutları POS-1'in yeniden deneme kuyruğuyla (`retryDelays`).
- **Kilit çatışması:** salt okunur şerit, kim/terminal, Yenile/Devral; eşzamanlı masa açılışında uyarı + plan tazeleme.
- **Dokunmatik hedefler** — Masa kartı 64–112 px, sekme 44 px, kişi düğmeleri 52 px. Başlık çipleri ve tasarımcı boyut düğmeleri 36 px.

#### İlk incelemeden sonra belge ve kod uyumu

- D3-12 ile plan `/satis` içindeki salon görünümünü, yerleşim kaydını, tekil arşiv ve sıralama uçlarını, gerçek kira alanlarını ve elle SSE yayınını tarif ediyor.
- D3-1/2/8/10 ile masa sırası ve arşivi, aksesuar şekli, işaretleyen ve saat gösterimi, açık adisyonlu bölüm testi tamamlandı. Ekran klavyesi için C·P3-10 ve 18'e bakın.
- ESL:78–79'daki toplu numara önizleme ve ayrı sunucu taslağı Kardo kabulüne dahil değil. Krokide yerel taslak var, Kaydet doğrudan yayımlar.

#### İlk incelemedeki birleşme çakışma riski (POS-3 ↔ POS-1b/2b)
Kaynak: `git diff --name-only 4e71056 origin/pos/03-masalar` ∩ `… origin/pos/02b-secenek-ekleri` (19 ortak dosya); `git merge-tree 4e71056 origin/pos/03-masalar origin/pos/02b-secenek-ekleri` (salt okuma, eski biçim) çatışma bloğu sayıları:
- **Yüksek:** `apps/web/src/pages/pos/SaleScreen.tsx` (5 çatışma; 03'te +235, 02b'de +312 satır), `apps/web/src/pages/pos/TicketPanel.tsx` (3), `apps/api/src/pos/pos.dto.ts` (3), `apps/api/src/pos/tickets.service.ts` (2; 03 +252, 02b +132 — komut işleme, `ADD_ITEM` tükendi/sayaç denetimi ile 2b seçenek ekleri aynı bölgede), `apps/web/src/lib/pos.ts` (2), `apps/api/src/pos/catalog.service.ts` (2; tükendi `soldOut` paketi ↔ 1b katalog ekleri), `apps/api/src/pos/pos.parts.ts` (2).
- **Orta:** `apps/web/src/pages/pos/CatalogPane.tsx` (1; 03 "N kaldı"/tükendi rozeti ↔ 2b ürün ızgarası +223), `apps/web/src/lib/posOptions.ts` (1), `apps/api/src/pos/option-defs.ts` (1; seçenek tükendi ↔ 2b), `apps/web/src/lib/posPanel.ts` (1), `apps/api/src/audit/audit.ts` (1), `apps/api/prisma/schema.prisma` (1 blok; ama 03 dalı `prisma format` ile ~700 satırı yalnız boşlukta yeniden hizalamış — `git diff -w` 181 satır, düz 877 — 2b'nin şema eklemeleriyle elle birleştirmede yanlış hizalama/gürültü riski).
- **Otomatik birleşen ama gözden geçirilmeli:** `apps/api/src/db/tenant-filter.ts`, `apps/api/src/sales/sales-depth.service.ts` (03 masa raporu "Adisyon açılmayan masa" ↔ 2b), `apps/api/src/pos/pos.controller.ts`, `apps/api/test/pos-catalog.e2e-spec.ts`, `apps/api/test/pos-options.e2e-spec.ts`, `apps/web/src/pages/panel/pos/posPanel.test.tsx`.
- **Göç sırası:** POS-3 göçü `20270301000400_pos_3_masalar`, 1b/2b göçleri `…000500`, `…000510`. 1b/2b önce main'e girip dağıtılırsa POS-3 göçü adı daha eski olduğu hâlde sonradan uygulanır (Prisma `migrate dev` sıra/sürüklenme uyarısı verir); birleşmeden önce POS-3 göçünü `…000520` gibi yeniden adlandırmak önerilir.
- `docs/pos-plan.md` main'de de değişmiş (4e71056 → ef220f0), POS-3 de değiştirmiş: belge çatışması olası.

#### İlk incelemede doğrulanamayanlar
- Tarayıcıda hiçbir ekran açılmadı; görünüm, kontrast ve gerçek dokunmatik boyutlar koddan çıkarıldı. Testler çalıştırılmadı (yalnız adları okundu).
- Kardo'nun "Açık Masaları Göster" anahtarının tam anlamı kayıtta açıklanmıyor (KK 09:133); bizdeki "açık adisyonlar paneli" ile eşlendi.
- Kardo'nun "Self Servis masası" açılmadı (K pos/11:16); hızlı satışla eşdeğer sayıldı.
- Kardo Masa Renkleri listesi, düzenle/sil pencereleri kayıtta görülmedi (KK 02:52,58); bu maddeler genel CRUD varsayımıyla eşlendi.
- Kardo arşiv onay metinleri görülmedi (KK 02:18,44).
- Kardo masa ⋮ menüsündeki "Para Çekmecesini Aç" ve taşı/birleştir POS-4/6/8 kapsamında; bu blokta yalnız bugünkü hâl yazıldı.
- `isMine` ("Benim masalarım") için ayrı bileşen/birim testi bulunamadı.
- `POS_AREA_HAS_OPEN` için e2e testi bulunamadı (kodda var).
- Birleşme çatışma sayıları eski `git merge-tree` (3 bağımsız değişkenli) çıktısından; gerçek birleşmede Git'in rename/whitespace sezgileri farklı sonuç verebilir.
- POS-1b ile tek başına (02b'siz) karşılaştırma yapılmadı; 02b dalı 1b'yi içerdiği için 02b kesişimi üst küme sayıldı.

#### İlk incelemenin sayıları
- Blok: 19
- Kardo maddesi: 118 (P3-17'de Kardo maddesi yok)
  - VAR: 87
  - KISMİ: 9
  - EKSİK: 6
  - PLANLI: 16 — POS-4: 2, POS-5: 1, POS-6: 6, POS-6+POS-8: 1, POS-6+POS-9: 1, POS-9+POS-6: 1, POS-7: 1, POS-10: 2, POS-1b: 1
- Kazanan dağılımı: **biz 10** (P3-02, 07, 08, 11, 12, 13, 14, 15, 16, 17) · **Kardo 9** (P3-01, 03, 04, 05, 06, 09, 10, 18, 19) · **berabere 0**


#### D1d sonrası sayılar

- 19 blokta **15 biz, 4 Kardo**. Kardo'nun kazandığı bloklar C·P3-06, 09, 16 ve 18.
- §6'da bulunan fiş basımı kuralını ayrı sayınca 119 madde var. POS-6 birleşimiyle 106'sı VAR, 10'u PLANLI, ikisi KISMİ ve biri EKSİK. §6 ve §7'nin önceki sürüm karşılaştırmaları tarihsel sonuçlardır.
- D3-10 ile önceki incelemede bulunamayan iki test de eklendi. `isMine` birim testi geçti. `POS_AREA_HAS_OPEN` veritabanı koşusunu bekliyor.

### 1.D POS-4, POS-5, POS-8 sayfaları (bugünkü main)


İnceleme D. Yalnız okuma yapıldı. Tarih: 2026-12-13.

Okunan kod:
- **main** çalışma ağacı (ef220f0; POS-1 + POS-2).
- Karşılaştırma için **wt-03** `origin/pos/03-masalar` (POS-3, birleşmemiş). wt-01b ve wt-02b'de POS-4/5/8 konusunda kod yok: `discount|campaign|treat` araması yalnız `mirror.ts` ve test dosyası döndürdü.

Okunan plan:
- `docs/pos-plan.md` (main) bölümleri: POS-4 :533-591, POS-5 :592-649, POS-8 :766-809, POS-10 :862-921, §2.1 :149-306, §5 :923-1027, §5.1 :1028-1110, §12 :1227-1257.
- wt-03 kopyası `wt-03/docs/pos-plan.md` main'den **daha eskidir**. Bu kopyada `K pos/10` ekleri (KP-85…95) ve §5.1 tablosu yok; POS-4/5/8 bölümleri dışında yalnız POS-3 notu farklı. Plan kontrolü bu yüzden main kopyasıyla yapıldı.
- Kardo'nun `K pos/11`, `K pos/12` ve `K pos/13` bulguları (05:00 gün sınırı, `payAllWithPm`, 10 rapor kartı, kalem menüsü, kesirli bölme, kasa kapanışında açık masa uyarısı) **iki plan kopyasında da geçmiyor**. Aşağıdaki "Plan eksikleri" listesi büyük ölçüde buradan çıkıyor.

Kısaltmalar:
- **K** = `origin/kardo-canli-inceleme:docs/kardo-inceleme/`
- **KK** = `origin/kardo-kayitlari:docs/kardo-kayitlari/canli-envanter/yeni-panel/`
- **ESL** = `kardo-kayitlari:docs/kardo-kayitlari/site-semasi-eslesme.md`
- **plan** = main `docs/pos-plan.md`

Ana kod bulguları (blokların çoğunun dayanağı):
- POS adisyonunda indirim, ikram, zayi, servis ücreti ve fiyat değişikliği alanı yok.
  - `PosTicketLine` ve `PosTicket`: `apps/api/prisma/schema.prisma:7192-7294`.
  - Komutlar yalnız ADD_ITEM, UPDATE_LINE, SET_NOTE, SET_QUANTITY, REMOVE_LINE, SET_CUSTOMER, PAY, DISCARD: `apps/api/src/pos/tickets.service.ts:330-476`.
  - wt-03 bunlara SET_INFO, SET_WAITER ve SET_STAGE'i ekliyor (`wt-03/apps/api/src/pos/tickets.service.ts:645-676`).
- `PAY` tek ödemeyle, tutar = toplam şartıyla adisyonu kapatıyor: "parçalı ödeme sonraki sürümde" (`tickets.service.ts:457`).
- Satış kaydına yansıtma (`apps/api/src/pos/mirror.ts:85-102`) şunları sabit yazıyor: `discountTotal: 0`, `tipTotal: 0`, `serviceCharge: 0`.
- Aynı yansıtmada (`mirror.ts:69`) yalnız silinmemiş kalemler gidiyor; `removedItems` gönderilmiyor. Sonuç: POS'ta silinen kalem "Silinen ürünler" raporuna düşmüyor.
- Panel raporlarının altyapısı ikram, indirim, silinen kalem, atık ve fiyat değişikliği alanlarını kasa ajanı/API kaynaklı satışlarda zaten taşıyor:
  - Alanlar: `apps/api/src/sales/normalized.ts:20-155`, `SaleRemovedItem` :1930, `SalePriceChange` :1996.
  - Testler: e2e `sales-depth.e2e-spec.ts:118, 150, 389, 397, 410, 423, 432`.
- Ödeme türleri: `SalePaymentMethod` = CASH, CARD, MEAL_CARD, ONLINE, OTHER (`schema.prisma:1633`). Ödenmez, mobil, cari, sadakat ve bahşiş türleri yok.
- Yetkiler: main'de yalnız `POS_SELL` ve `POS_MANAGE` var (`apps/api/src/access/permissions.ts:121-122`). wt-03 bunlara `POS_TABLE_TAKEOVER`, `POS_STOCK_OUT` ve `POS_ASSIGN_WAITER`'ı ekliyor (`wt-03/.../permissions.ts:124-126`).

Durum etiketleri:
- "**PLANLI (POS-3, wt-03'te kodlu)**" = kod yalnız birleşmemiş POS-3 dalında var. main'de olmadığı için PLANLI sayıldı.
- Panel sayfası VAR olup POS verisi akmıyorsa, iki ayrı madde yazıldı.

---

#### A. Panel sayfaları

##### D·P1 POS Onay Talepleri (`/pos-action-requests`) — ESL 32
- Kaynak: K pos/07:18-19; K pos/13:44 (`pos_action_requests`); KK ESL:32; plan §5.1:1040 (POS-10 ekran, POS-4 kayıt).
- Kardo özellikleri ve bizdeki durum:
  - Talep listesi (geçmiş + bekleyen) — **PLANLI (POS-10)** — plan:888-906 "Panelde Onay talepleri sayfası"; kodda `PosApproval` modeli ya da `/pos/approvals` ucu yok (schema'da `Pos*Approval*` yok). Benzeri `/panel/onaylar` (`ApprovalsPage.tsx`) yalnız izin/vardiya/mesai için (`routes.tsx:339`).
  - Süzgeçler: durum, işlem, talep eden, zaman — **PLANLI (POS-10)** — plan:896-897.
  - Bekleyen talebi panelden onaylama/reddetme — **PLANLI (POS-10)** — plan:897.
  - Talepten sonra adisyon değiştiyse uygulanmaz, ÖKC'ye kilitliyse uygulanmaz — **PLANLI (POS-10)** — plan:893-895 ("Uygulanamadı" + neden).
  - Talep durumları (Bekliyor/Onaylandı/Reddedildi/Geri çekildi/İptal/Uygulandı/Uygulanamadı) — **PLANLI (POS-10)** — plan:891-893 (+ "Süresi doldu").
- Bizdeki fazlası (kodda): yok. Şüpheli işlem incelemesi `ReceiptAlerts.tsx` ve fiş inceleme formu (`ReceiptDetail.tsx:74-75`, `PUT /sales-alerts/:id/review`) var, ama bunlar sonradan inceleme; onay talebi değil.
- Bugün kazanan: **Kardo**. Sayfa ve kayıt modeli kodda yok.
- Kazanmak için iş:
  - (1) `PosApproval` kaydı POS-4'te gelsin (yerinde PIN onayı da aynı kayda yazılsın); liste sayfası POS-10'u beklemeden POS-4 ile salt okunur açılsın.
  - (2) Talep satırında bağlam kartı: adisyon özeti, personelin bugünkü iptal/ikram adedi ve tutarı, şüpheli işlem bayrağı.
  - (3) Ölçüt: talepten karara medyan süre ve "süresi doldu" oranı sayfanın üstünde kart olarak görünsün.
  - (4) Süzgeçler adreste dursun (G5 deseni).
- Kullanılabilirlik: ekran yok.

##### D·P2 POS Onayları ayarı (`/settings/pos-approvals`) — ESL 296
- Kaynak: K pos/07:5-16; K pos/13:44 (`pos_approval_settings`); KK ESL:296; plan §2.1 KP-42 :222-233; §5.1:1100.
- Kardo özellikleri ve bizdeki durum:
  - 7 işlem × aç/kapa (kalem iptali, adisyon iptali, ikram, fiyat düşürme, ödeme silme, zayi, indirim) — **PLANLI (POS-4)** — (POS-5 ile güncellendi: POS-4 kuralları kodda; `PAYMENT_DELETE` ve `REFUND` POS-5'te `gate()` ile uygulanıyor, yeni `PAYMENT_EDIT` ve `REOPEN` kuralları eklendi; `apps/api/src/pos/ops-policy.ts` `APPROVAL_ACTIONS`, `payments.ts` `paymentVoid`, `refund`, `reopen`) — plan:568-571 `PosApprovalRule` "Kardo'nun 7 işlemi + iade".
  - İşlem başına tutar eşiği (≥ eşik onaya düşer) — **PLANLI (POS-4)** — plan:570.
  - Onaycı kendi işleminde muaf; taslak kalem ve otomatik promosyon muaf — **PLANLI (POS-4)** — plan:570-571.
  - Onaycı seçimi (işletme + genel merkez personeli, çoklu) — **PLANLI (POS-10)** — plan:890 "Onaycılar kişi ve rol olarak".
  - Boss (yönetici uygulaması) push — **PLANLI (POS-10)** — plan:888-889.
  - POS cihazına push (onay cihazı terminali) — **PLANLI (POS-10)** — plan:889-890.
  - SMS yedeği (1–120 dk) — **PLANLI (POS-10)** — plan:890-891.
  - Onaycı başına bildirim kanalı seçimi (Boss / POS) — **KISMİ** — kodda yok; plan kanalları sayıyor (plan:888-891) ama "onaycı başına kanal seçimi" ayarını yazmıyor. Plan eksiği.
- Bizdeki fazlası (kodda): yok. Şüpheli işlem kuralları (`sale-alerts.service.ts`, `suspicious.ts`) sonradan uyarı verir; ön onay değildir.
- Bugün kazanan: **Kardo**.
- **POS-5 sonrası (pos/05-odeme):** kazanan **Kardo** (değişmedi). Onay kanalları (Boss, POS cihazı, SMS) ve onaycı seçimi POS-10. POS-5 fazlası: ödeme düzeltme ve yeniden açma da kuralda (Kardo'da yeniden açma kapısız).
- Kazanmak için iş:
  - (1) Kuralların şube başına tanımlanması (ESL önerisi). "Onaycı yoksa kural kaydedilmez" doğrulaması: `422 APPROVER_REQUIRED`.
  - (2) Rol limitleri ile eşik tek ekranda: plan:566-567 `PosRoleLimit`.
  - (3) Zaman aşımı politikası (otomatik ret / beklet): plan:896.
  - (4) "Bu kural son 30 günde kaç işlemi onaya düşürürdü" önizlemesi. Geçmiş satış ve kasa ajanı verisi zaten raporlarda; ölçülebilir.
- Kullanılabilirlik: ekran yok.

##### D·P3 Kampanyalar (`/campaigns/pos-campaigns`) — ESL 81
- Kaynak: K pos/03:7, 16-21; KK 02-pos-satis-ayarlari.md:62-80; ESL:81; plan §5.1:1065.
- Kardo özellikleri ve bizdeki durum:
  - Liste: başlık, açıklama, tarih aralığı, günlük saatler ("Tüm gün"), göz/düzenle/sil — **PLANLI (POS-4)** — plan:571-575 `PosPromotion` (POS-4b).
  - Ekle/düzenle çekmecesi: başlık (zorunlu), açıklama, başlangıç/bitiş tarih+saat, gece yarısını aşan günlük saat aralığı — **PLANLI (POS-4)** — plan:573 "zaman tarih/gün/saat (gece yarısını aşabilir)".
  - "Arşivi Göster" anahtarı (Kardo'da sil kalıcı) — **EKSİK** — planda kampanya için arşiv yazılı değil (yalnız ESL önerisi). Plan eksiği.
  - POS'ta otomatik uygulama — **PLANLI (POS-4)** — plan:571-575.
- Bizdeki fazlası (kodda): yok.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) Tek promosyon motoru (planda var) + **aktif/pasif anahtarı**. Kardo'da yok (KK 02:76, 259); plan bunu da yazmıyor.
  - (2) Şube ve kanal kapsamı (Kardo'da yok, KK 02:76).
  - (3) Kullanım sayacı ve ciro etkisi kartı (kampanya bitince "verilen indirim / getirdiği ciro").
  - (4) Saat dilimi tutarlılığı: Kardo'da liste 00:30, detay 00:00 gösteriyor (KK 02:69). Bizde tek `Europe/Istanbul` biçimleyici ve bunu doğrulayan bir birim test.
- Kullanılabilirlik: ekran yok.

##### D·P4 Kampanya detayı (koşullar) — ESL 82
- Kaynak: KK 02:82-97; ESL:82; plan §5.1:1066.
- Kardo özellikleri ve bizdeki durum:
  - Koşul listesi ("n birincil → m ikincil", indirim rozeti) — **PLANLI (POS-4)** — plan:572-574 "koşul ürün/kategori/sepet tutarı…, etki yüzde/tutar/X al Y öde/sabit fiyat".
  - Kural kurucu: birincil ürün/kategori + miktar, ikincil ürün/kategori + miktar, Tutar/Yüzde (0 kabul edilmez) — **PLANLI (POS-4)** — aynı satırlar.
  - Kampanya başına birden çok koşul — **PLANLI (POS-4)** — plan:574 "öncelik, birleştirilebilir mi".
- Bizdeki fazlası (kodda): yok.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) Kaydetmeden önce örnek sepet simülatörü. Plan bunu "POS-4b sonrası aday" diye erteliyor (plan:1253-1254); kazanmak için POS-4b'ye alınmalı.
  - (2) Sepette "neden bu indirim" açıklaması (plan:578 kabulde var).
  - (3) Çakışma kuralı ekranda görünsün: öncelik sırası sürükle-bırak.
- Kullanılabilirlik: ekran yok.

##### D·P5 Happy Hour (`/discounts/happy-hours`) — ESL 83
- Kaynak: K pos/03:8; KK 02:99-118; ESL:83; plan §5.1:1067.
- Kardo özellikleri ve bizdeki durum:
  - Liste: başlık, tarih aralığı, indirim rozeti, gün rozetleri; düzenle/sil — **PLANLI (POS-4)** — plan:575 "happy hour ve süreli indirim bunun şablonu".
  - Form: tarih aralığı (zorunlu), Yüzde/Tutar, Ürün/Kategori çoklu seçim, 7 günlük haftalık program (gün başına saat) — **PLANLI (POS-4)** — plan:573, 579 ("happy hour 17:00–19:00 dışında uygulanmaz").
  - Onaydan muaf otomatik indirim — **PLANLI (POS-4)** — plan:571.
- Bizdeki fazlası (kodda): yok. ESL önerisinin dayanacağı saatlik yoğunluk ısı haritası `SalesInsights.tsx` var, ama happy hour'a bağlı değil.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) Program seçimini satış yoğunluk haritasının (`panel/SalesInsights.tsx`) üstünde yapmak.
  - (2) Aynı gün başlayıp biten happy hour'a izin. Kardo'da "Bitiş, başlangıçtan önce olamaz" hatası aynı günü de reddediyor (KK 02:110); bizde kabul testi.
  - (3) Aktif/pasif anahtarı.
- Kullanılabilirlik: ekran yok.

##### D·P6 Süreli İndirimler (`/discounts/timed-discounts`) — ESL 84
- Kaynak: K pos/03:9; KK 02:120-140; ESL:84; plan §5.1:1068.
- Kardo özellikleri ve bizdeki durum:
  - Liste: başlık, dönem, indirim, Ürün/Kategori rozeti — **PLANLI (POS-4)** — plan:575.
  - Form: başlangıç/bitiş tarih+saat, Yüzde/Tutar, ürün/kategori çoklu seçim — **PLANLI (POS-4)** — plan:573.
- Bizdeki fazlası (kodda): yok.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) Bitişte otomatik özet (indirim tutarı, adet, ciro; ESL önerisi).
  - (2) İleri tarihli indirim için "başlamasına X saat" rozeti.
  - (3) Tek motor içinde şablon olarak (üç ayrı ekran değil).
- Kullanılabilirlik: ekran yok.

##### D·P7 İndirim Türleri (+ arşiv) (`/pos-settings/discount-types`) — ESL 85-86
- Kaynak: K pos/03:5; KK 02:142-166; ESL:85-86; plan §2.1 KP-24 :191-192; §5.1:1069-1070.
- Kardo özellikleri ve bizdeki durum:
  - Liste: Adı, Türü (Yüzde/Birim), Miktar; Düzenle, Arşivle — **PLANLI (POS-4)** — plan:541 `PosDiscount` (ad, tür, oran, üst sınır, yetki), `/pos/discounts` (plan:545).
  - "Arşivi Göster" (`show_archive=true`) — **KISMİ** — plan arşivi yazmıyor. Arşiv deseni başka POS tanımlarında kodlu (ödeme yöntemi `archivedAt`, `schema.prisma` PosPaymentMethod), indirim türünde yok. Plan eksiği.
  - POS'ta tanımlı türden seçme — **PLANLI (POS-4)** — plan:563-565 "Tanımlı indirim türleri, izinli oranlar, yalnız tanımlı indirim".
- Bizdeki fazlası (kodda):
  - Kasadan gelen indirimi adına/sebebine/garsona göre raporlama var: `/panel/satis-raporlari/discounts` (`sales-depth.service.ts:107`, e2e `sales-depth.e2e-spec.ts:423`).
  - Fiş listesinde indirim sekmesi var: `ReceiptDiscounts.tsx`.
  - İkisi de tanım ekranı değil.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) Tür başına üst sınır ve "not zorunlu" bayrağı (plan:541 üst sınır var, not bayrağı yok).
  - (2) Tür başına rol kısıtı (garson yalnız "Öğrenci %10").
  - (3) Arşivli tür eski raporlarda adıyla kalsın: test `pos-discounts` arşiv.
  - (4) Kullanım sayısı sütunu (son 30 gün).
- Kullanılabilirlik: ekran yok.

##### D·P8 Cari Hesap / Müşteriler (`/customers`) — ESL 36
- Kaynak: K pos/08:19-20, 33; KK 06-cari-fatura-entegrasyon.md:213-227; ESL:36; plan §5.1:1041.
- Kardo özellikleri ve bizdeki durum:
  - Müşteri listesi (ad, telefon, bakiye), "İsim veya telefona göre ara", "Arşivi Göster" — **VAR** — `/panel/finans/musteri-isletmeler` (`routes.tsx:390`, `panel/finance/PartiesPage.tsx`), `LedgerParty` ad/telefon/arşiv (`schema.prisma` model LedgerParty), e2e `ledger.e2e-spec.ts`.
  - "Yeni Müşteri" formu: ad, soyad, telefon (zorunlu) — **VAR** — `PartiesPage.tsx:82-114` (kart müşteri/tedarikçi; telefon zorunlu değil).
  - "Negatif bakiyeye izin ver" (veresiye limiti) — **VAR** (POS-5 ile güncellendi) — `LedgerParty.posAccount`, `allowNegative`, `creditLimit`; panel `PartiesPage.tsx` "POS cari hesabı", "Eksi bakiyeye izin ver", "Borç limiti"; kural `apps/api/src/pos/accounts.ts` `limitCheck`; e2e `pos-account-limit` "panelde limit…". Önceki not: plan:626-627 "müşteri başı limit ve negatif bakiyeye izin"; kodda alan yok (LedgerParty'de limit yok).
  - POS'tan cariye satış (veresiye) ve fişe bağlı bakiye — **VAR** (POS-5 ile güncellendi) — `ACCOUNT` ödeme türü, `PosAccountEntry` (fişe bağlı); `accounts.ts` `prepareAccountPayment`; e2e `pos-account-limit`. Önceki not: plan:599, 626; `SalePaymentMethod`'da cari türü yok (`schema.prisma:1633`).
- Bizdeki fazlası (kodda):
  - Vade günü (`paymentTermDays`) ve vade süzgeci.
  - Tedarikçi ve müşteri aynı kartta; vergi no tekilliği (`@@unique([businessId, taxId])`).
  - Sadakat sekmesi `PartyLoyaltyTab.tsx`.
- Bugün kazanan: **Kardo**. POS'tan veresiye ve negatif bakiye ayarı yok.
- **POS-5 sonrası (pos/05-odeme):** kazanan **biz**. Bütün maddeler VAR. Fazla: limit aşımı 422 `ACCOUNT_LIMIT` ve `POS_ACCOUNT_MANAGE` PIN'iyle aşma (onay kaydı), vadesi geçmiş borç, işletme düzeyinde "cari açık" anahtarı, cari raporu (`/panel/satis-ekrani/odeme-raporlari?sekme=cari`).
- Kazanmak için iş:
  - (1) POS-5'te `ACCOUNT` ödeme türü + `POS_ACCOUNT_MANAGE`.
  - (2) Limit aşımında `422 ACCOUNT_LIMIT` (plan:632) ve yetkili PIN ile aşma.
  - (3) Bakiye hareketi fişe bağlı. Ekstrede fiş no tıklanınca `/panel/fisler?saleId=` açılır.
  - (4) Vadesi geçmiş cari için POS'ta uyarı rozeti.
- Kullanılabilirlik:
  - `PartiesPage.tsx` panel listesi. Ad/telefon araması ve arşiv var; müşteri/tedarikçi doğrulama hatası metinli (`PartiesPage.tsx:104`).
  - Panel ekranı olduğu için dokunmatik hedefi ölçülmedi. Bileşen testi `ledger.test.tsx`.

##### D·P9 POS müşterisi detayı — ESL 37
- Kaynak: ESL:37; KK 06:226-227 (Kardo'da detay görülemedi); plan §5.1:1042.
- Kardo özellikleri ve bizdeki durum:
  - Müşteri detayı (bakiye/veresiye hareketleri, tahsilat; Kardo'da görülemedi) — **VAR** (POS-5 ile güncellendi) — `PartyDetailPage.tsx` "Satış ekranı cari hesabı" (POS bakiyesi, vadesi geçmiş) ve ekstrede fişe bağlı satırlar (`/panel/fisler?fis=<saleId>`; API `accounts.ts` `posStatementRows`); POS'ta detay ve tahsilat `AccountsScreen.tsx`; e2e `pos-account-limit` "panel: cari kartında satış ekranı özeti, ekstrede fiş satırı". Önceki not: `/panel/finans/cariler/:id` (`routes.tsx:391`, `PartyDetailPage.tsx`: özet, belgeler, tahsilatlar, ekstre, yazdır). Ekstre satırları faturaya bağlı; POS fişine bağlı değil (ESL:37). Fişe bağlanma PLANLI (POS-5) plan:599.
- Bizdeki fazlası (kodda): ekstre yazdırma (`PartyDetailPage.tsx` yazdır), belgeler.
- Bugün kazanan: **Kardo**. Kardo'da görülemedi, ama ekstre POS fişine bağlanmıyor ve madde KISMİ olduğu için kural gereği Kardo.
- **POS-5 sonrası (pos/05-odeme):** kazanan **biz**. Madde VAR. Fazla: ekstre yazdırma, fişe tek tık geçiş, vadesi geçmiş tutar. Cari tahsilatın kasa kapanışına kalem olarak düşmesi POS-8 (Kardo maddesi değil, "kazanmak için iş").
- Kazanmak için iş:
  - (1) Ekstrede POS fişi satırı ve fişe tek tık geçiş.
  - (2) Dönem sonu mutabakat PDF'i.
  - (3) Cari tahsilatın kasa kapanışına "cari tahsilat" kalemi olarak düşmesi.
- Kullanılabilirlik: panel sayfası; yazdır ve sekmeler var (`?sekme=ekstre`).

##### D·P10 Personel İndirimleri (`/staff-discounts`) — ESL 39
- Kaynak: K pos/03:10; KK 04-personel.md:253-258; ESL:39; plan KP-64 :251, §5.1:1043.
- Kardo özellikleri ve bizdeki durum:
  - Personelin KALAN PUAN ve GÜNLÜK PUAN kutuları — **VAR** (POS-5 ile güncellendi) — `PosStaffPoints` cüzdanı; panel `/panel/satis-ekrani/personel-indirimleri` (`PosStaffWalletsPage.tsx`), personel `/m/puanim` (`MyStaffPointsPage.tsx`); e2e `pos-staff-points` "cüzdan…". Önceki not: plan:624-625 "Personel puanıyla ürün ve günlük ücretsiz içecek (KP-64)". Kodda personel puan cüzdanı yok. Prim puanı (`/panel/prim`, `BonusPage.tsx`) farklı bir şey.
  - Puanla alınabilecek ürün kartları — **VAR** (POS-5 ile güncellendi) — `/m/puanim` alınabilir ürünler ve "kaç puan eksik" (`staff-points.service.ts` `my`); satış ekranında `StaffPurchase.tsx`. Önceki not: aynı satır.
  - "Personel ücretsiz ekstra ürün alamaz" ayarı — **VAR** (POS-5 ile güncellendi) — `PosOpsPolicy.staffNoFreeExtras` (panel İşlem kuralları › Ödeme); `staff-points.ts` `staffItems` (422 `STAFF_NOT_ALLOWED`); e2e `pos-staff-points` "… staffNoFreeExtras …". Önceki not: plan KP-64 :251 (madde listesinde), POS-5 gövdesinde ayrıca yazılı değil.
- Bizdeki fazlası (kodda): personel telefon ekranı `/m/*` var (ör. `/m/prim` `routes.tsx:479`). Puan cüzdanı için hazır kabuk.
- Bugün kazanan: **Kardo**.
- **POS-5 sonrası (pos/05-odeme):** kazanan **biz**. Bütün maddeler VAR. Fazla: personelin kendi telefonunda `/m/puanim`, QR'la alım ve telefondan onay, günlük puan şubenin saat diliminde, puan yükleme açıklama zorunlu, ödeme silinince puan geri.
- Kazanmak için iş:
  - (1) `/m/puanim` personel ekranı: kalan puan, alınabilir ürünler, "kaç puan eksik".
  - (2) Personel tüketiminin personel maliyeti raporuna (Faz 46 tahmini maaş) eklenmesi.
  - (3) Günlük puan bitince POS'ta personel ürünü pasif.
- Not: ESL:39 aşamayı "POS-9" diyor, plan "POS-5". Belgeler arası çelişki (Doğrulanamayanlar'a yazıldı).
- Kullanılabilirlik: ekran yok.

##### D·P11 Personel Ürün Puanları (+ kategori süzgeci) (`/products/staff-points`) — ESL 154-155
- Kaynak: KK 01-pos-menu.md:215-234; ESL:154-155; plan §5.1:1088-1089.
- Kardo özellikleri ve bizdeki durum:
  - Ürün başına "kaç puanla ücretsiz", "personel alabilir mi" satır içi düzenleme — **VAR** (POS-5 ile güncellendi) — `/panel/satis-ekrani/personel-puanlari` (`PosStaffPointsPage.tsx`), `PUT /pos-admin/staff-points/items/:id`; test `posPayments.test.tsx` "satır içinde puan ve izin kaydedilir…". Önceki not: plan KP-64 :251 ve :624-625; kodda yok.
  - Ürün adı ve kategori süzgeci (adreste) — **VAR** (POS-5 ile güncellendi) — aynı sayfa; test "…kategori süzgeci adrese yazılır". Önceki not: aynı; ayrıntı planda yok.
  - "Kategoriye Uygula" toplu pencere — **VAR** (POS-5 ile güncellendi) — `POST /pos-admin/staff-points/apply-category` (önizleme yazmaz); test "kategoriye uygula önce kaç ürünün değişeceğini gösterir". Önceki not: plan ayrıntıyı yazmıyor (plan eksiği: toplu uygulama).
- Bizdeki fazlası (kodda): `/panel/prim` puan planı (`BonusPage.tsx`), satış ve görev prim puanı. Kardo'nun personel puanından farklı bir prim modeli, ama "puan kazanma" tarafı bizde daha zengin.
- Bugün kazanan: **Kardo**.
- **POS-5 sonrası (pos/05-odeme):** kazanan **Kardo** (değişmedi). §7.2.1'deki "şubeler personel puanını belirleyebilir" (`K pos/16:67`) **KISMİ**: ayar (`branchStaffPoints`) ve API (`PosMenuItemPrice.staffPoints`) var, panelde şube puanı düzenleme arayüzü yok. Fazla: puan değişikliği geçmişi (`PosStaffPointLog`), toplu uygulamada "etkilenecek N ürün" önizlemesi.
- Kazanmak için iş:
  - (1) Puan değişikliği geçmişi (kim, ne zaman).
  - (2) Toplu uygulamada "etkilenecek N ürün" önizlemesi (ESL önerisi).
  - (3) Prim puanı ile ürün puanını tek cüzdanda birleştirme kararı.
- Kullanılabilirlik: ekran yok.

##### D·P12 İkram ve Personel — Personel sekmesi (`?kind=staff`) — ESL 283
- Kaynak: KK 08-raporlar.md:286-293; ESL:283; plan §5.1:1097.
- Kardo özellikleri ve bizdeki durum:
  - Personel tüketimi listesi (tarih aralığı, 365 gün) — **VAR** (POS-5 ile güncellendi) — `/panel/satis-ekrani/odeme-raporlari?sekme=personel`, `GET /pos-admin/reports/staff-consumption` (`pos5-reports.service.ts` `staffConsumption`); e2e `pos-staff-points` "QR yolu: … rapora düşer". Önceki not: yalnız §5.1 tablosunda (plan:1097); POS-5 gövdesinde personel tüketimi kaydı/raporu yazılı değil. Plan eksiği. Benzeri `/panel/satis-raporlari/treats?groupBy=staff`, ama bu ikram eden garsona göre (`sales-depth.service.ts:108`).
- Bizdeki fazlası (kodda): ikram raporu garson/ürün/gün kırılımı (e2e `sales-depth.e2e-spec.ts:423`).
- Bugün kazanan: **Kardo**.
- **POS-5 sonrası (pos/05-odeme):** kazanan **biz**. Madde VAR. Fazla: kişi / ürün / gün kırılımı, liste değeri ve (stok açıkken) reçete maliyeti, CSV.
- Kazanmak için iş:
  - (1) Satış kalemine `staffConsumption` işareti (POS-5) ve kişi kartında "tüketim" sekmesi.
  - (2) Maliyet (reçeteden) sütunu.
- Kullanılabilirlik: ekran yok (sekme).

##### D·P13 Puan ile Satışlar (`/reports/point-sales`) — ESL 285
- Kaynak: KK 08:305-313; ESL:285; plan §5.1:1098.
- Kardo özellikleri ve bizdeki durum:
  - Puanla alınan ürünler listesi, tarih aralığı — **VAR** (POS-5 ile güncellendi) — `?sekme=puanla`, `GET /pos-admin/reports/point-sales` (`pos5-reports.service.ts` `pointSales`: personel, ürün, adet, puan, liste değeri, fiş). Kardo raporu Çalışan Raporları altında, yani personel puanı; müşteri puanı kullanımı sadakat hareketlerinde ve D·P15 raporunda. Önceki not: plan:623 "Sadakat ödemesi (puanla ödeme, `POS_LOYALTY`)", :630-631 kabul "puanla ödemede üye puanı düşer". Rapor sayfası plan gövdesinde yok (yalnız §5.1). Sadakat hareketlerinde ödül kullanımı var (`/panel/sadakat/hareketler`, `routes.tsx:386`), satış satırı yok.
- Bizdeki fazlası (kodda): sadakat hareketleri sayfası (kazanım, kullanım, düzeltme, süre dolumu).
- Bugün kazanan: **Kardo**.
- **POS-5 sonrası (pos/05-odeme):** kazanan **biz**. Madde VAR. Fazla: fişe bağlantı, liste değeri toplamı, ürün süzgeci, CSV.
- Kazanmak için iş:
  - (1) Puanla ödeme satış satırına `loyaltyPaid` işareti; rapor "Ürün satış raporu" süzgeçleriyle.
  - (2) Personel puanı mı müşteri puanı mı ayrımı (Kardo raporu Çalışan Raporları altında, KK 08:306).
- Kullanılabilirlik: ekran yok.

##### D·P14 Adisyon Detayı (panelden ödeme, kapatma, kalem kaldırma) — ESL 163
- Kaynak: KK 05-muhasebe-kayitlar.md:27-42; ESL:163; plan KP-70 :272, §5.1:1090.
- Kardo özellikleri ve bizdeki durum:
  - Başlık: no, bölüm-masa, durum, sipariş tipi, açan; TOPLAM/ÖDENEN/KALAN/İNDİRİM — **VAR** — `panel/ReceiptDetail.tsx`, `sales-reports/ReceiptDepth.tsx` (masa, kişi, açılış-kapanış, silen, cihaz, silinen kalemler, geçmeyen ödemeler); test `receipts.test.tsx`.
  - Kalemler tablosu (ürün, adet, birim, tutar, personel) — **VAR** — aynı.
  - "Kalemi kaldır" ve 14 gün içinde geri al — **VAR** (POS-5 ile güncellendi) — `POST /pos-admin/tickets/:id/lines/:lineId/remove|restore` (`panel-tickets.service.ts` `removeLine`, `restoreLine`; `PANEL_EDIT_WINDOW_DAYS = 14`, 409 `POS_EDIT_WINDOW`); web `PosReceiptActions.tsx`; e2e `pos-panel-tickets`. Önceki not: plan:598-599 "panelden fişe ödeme ekleme ve kalem kaldırma". Kodda panelden yazan uç yok: ReceiptDetail'de yalnız `PUT/DELETE /sales-alerts/:id/review` (`ReceiptDetail.tsx:74-75`).
  - "+ Ödeme Ekle" çekmecesi (yöntem, tutar = kalan, not) — **VAR** (POS-5 ile güncellendi) — `POST /pos-admin/tickets/:id/payments` (`addPayment`, kaynak PANEL); test `receipts.test.tsx` "ödeme ekle: yöntem ve kalan tutar önerilir…". Önceki not: aynı.
  - "Adisyonu Kapat" (kalan varken pasif) — **VAR** (POS-5 ile güncellendi) — `POST /pos-admin/tickets/:id/close` (`close`, tutar eşitliği); test "kalan varken kapat pasif ve nedeni yazılı". Önceki not: KP-70 :272 "kapat"; POS-5 gövdesi "kapatma"yı açıkça yazmıyor (plan:598-599 yalnız ödeme ekleme ve kalem kaldırma). Küçük plan eksiği.
- Bizdeki fazlası (kodda):
  - Fiş inceleme formu (sorun yok / sorunlu + not) ve şüpheli işlem rozetleri: `ReceiptDetail.tsx:74`, `receipts.test.tsx:169`.
  - Geçmeyen ve silinen ödemeler.
- Bugün kazanan: **Kardo**.
- **POS-5 sonrası (pos/05-odeme):** kazanan **biz**. Bütün maddeler VAR. Fazla: kasa kapanışı onaylı günde parasal düzeltme yok (409 `CLOSING_LOCKED`), kalem kaldırmada sebep + `POS_VOID` + olay kaydı, olay günlüğü zaman çizelgesi, ödeme silme ve yeniden açma panelden de onay kuralıyla.
- Kazanmak için iş:
  - (1) Panelden kalem kaldırma yalnız sebep + yetki (`POS_VOID`) + işlem kaydıyla.
  - (2) Panelden ödeme eklemede kasa kapanışı onaylıysa engel (`409 CLOSING_LOCKED`).
  - (3) Kapatırken tutar eşitliği zorunlu (`TICKET_UNBALANCED`, plan:632-633).
  - (4) Detayda olay günlüğü zaman çizelgesi (`PosTicketEvent` zaten var, `schema.prisma:7321`). POS fişi için "kim ne yaptı" listesi panelde gösterilsin.
- Kullanılabilirlik: panel detayı; inceleme formu sekmeli. Panelden yazan işlem olmadığı için hata durumları yalnız inceleme kaydı için var.

##### D·P15 Loyalty Ürünleri (`/loyalty/products`) — ESL 240
- Kaynak: KK 12-loyalty.md:102-116; ESL:240; plan §5.1:1092.
- Kardo özellikleri ve bizdeki durum:
  - Ürün bazında sadakat indirimi raporu (Ürün, Kategori, Adet, Toplam İndirim), tarih aralığı, kategori süzgeci (`product_category_id`) — **VAR** (POS-5 ile güncellendi) — sadakat ödemesi kalemlere "Sadakat" indirimi olarak dağıtılır (`mirror.ts`, ödeme `allocation`); rapor `?sekme=sadakat-urunleri`, `GET /pos-admin/reports/loyalty-products` (`pos5-reports.service.ts` `loyaltyProducts`: ürün, kategori, adet, toplam indirim, ürün cirosuna oranı; kategori süzgeci); e2e `pos-loyalty-pay` "Loyalty ürünleri raporu…". Önceki not: yalnız §5.1:1092 "POS-5 (ödül ürünü satış ekranında)". POS-5 gövdesinde sadakat indiriminin kalemlere dağıtılması ve bu rapor yazılı değil (plan:598 "sadakat ödülü ve puan"). Plan eksiği. Kodda `mirror.ts:89` `discountTotal: 0`; sadakat indirimi kaleme dağıtılmıyor.
- Bizdeki fazlası (kodda):
  - Sadakat raporu (`LoyaltyReportPages.tsx`): kazanılan/kullanılan puan, verilen indirim, geri gelme oranı.
  - POS'ta müşteri bağlama: `SET_CUSTOMER`, `tickets.service.ts:428-446`; e2e `pos-quick-sale.e2e-spec.ts:113` "… sadakat".
- Bugün kazanan: **Kardo**.
- **POS-5 sonrası (pos/05-odeme):** kazanan **biz**. Madde VAR. Fazla: indirimin ürün cirosuna oranı, adisyon sayısı, iade edilen kullanımın düşülmesi.
- Kazanmak için iş:
  - (1) Sadakat indirimi kalemlere orantılı dağıtılıp satış satırına yazılsın (kuruş kaybı olmadan).
  - (2) Rapor, ürün satış raporunun süzgeçleriyle.
  - (3) İndirimin ürün cirosuna oranı sütunu.
  - Not: ESL:240 aşamayı "POS-1, POS-6", plan "POS-5" diyor (çelişki).
- Kullanılabilirlik: ekran yok.

---

#### B. ESL'de "var" sayılmış, satış ekranına bağlı sayfalar (★)

##### D·S1 Adisyonlar (+ açık süzgeci) (`/accounting/receipts`) — ESL 161-162
- Kaynak: KK 05:12-25; K pos/08:5-6; ESL:161-162.
- Kardo özellikleri ve bizdeki durum:
  - Tarih aralığı + durum (tüm/açık/kapalı) süzgeci — **VAR** — `/panel/fisler` (`routes.tsx:361`, `ReceiptsPage.tsx`; `?tur=acik`, `lib/receipts.ts:40`); test `receipts.test.tsx:124-154`.
  - Sütunlar: no, masa, kişi, açılış, kapanış, toplam, indirim, ödenen — **VAR** — `ReceiptsPage.tsx:286-342` (masa, kişi, açılış-kapanış, sıralama; ESL:161).
  - Bizim POS adisyonlarının listede görünmesi — **VAR** — `mirror.ts` → `writeMirror` (`tickets.service.ts:508-526`); e2e `pos-quick-sale.e2e-spec.ts:113` "satış kaydı, raporlar".
  - POS adisyonunda masa ve kişi sütunu dolu — **VAR** (POS-3 birleşti; POS-5 ile güncellendi) — `mirror.ts` `tableName`, `guestCount`. Önceki not: `wt-03/apps/api/src/pos/mirror.ts:34-39, 95-96` (tableName, guestCount). main'de POS fişinde masa/kişi yok.
  - POS adisyonunda indirim sütunu — **VAR** (POS-4 birleşti; POS-5 ile güncellendi) — `mirror.ts` `discountTotal` (sadakat indirimi dahil). Önceki not: `mirror.ts:89` sabit 0.
- Bizdeki fazlası (kodda):
  - CSV/Excel dışa aktarma (`sales.controller.ts:117` `receipts/export`).
  - Şüpheli işlem rozetleri ve inceleme durumu (`receipts.test.tsx:169`); açık kalma süresi sütunu.
- Bugün kazanan: **Kardo**. Bizim POS fişlerinde masa, kişi ve indirim yok. Kasa ajanı verisi için sayfa kendi başına Kardo'dan iyi.
- **POS-5 sonrası (pos/05-odeme):** kazanan **biz** (POS-3 ve POS-4 birleşmesi + POS-5). Bütün maddeler VAR. Fazla: CSV/Excel, şüpheli rozetleri, POS fişinde panelden düzeltme (D·P14), açık adisyonun kısmi ödemesi "toplamdan farklı" sayılmaz (`ReceiptsPage.tsx`; test `receipts.test.tsx`).
- Kazanmak için iş:
  - (1) POS-3 birleşince masa/kişi.
  - (2) POS-4'te indirim yansıtması.
  - (3) Listede "tutarı tutmuyor" rozeti POS fişleri için de (POS-5'ten sonra hep boş kalmalı; test).
- Kullanılabilirlik: süzgeçler adreste (`receipts.test.tsx:131-138`), modül kapalıysa uyarı (`:204`), yetkisiz yönlendirme (`:192`). Panel; dokunmatik ölçüsü yok.

##### D·S2 Hesaplar (günlük özet) (`/accounting/daily-summary`) — ESL 164-165
- Kaynak: KK 05:44-55; K pos/08:8-9; ESL:164-165.
- Kardo özellikleri ve bizdeki durum:
  - Tarih aralığı (≤92 gün), "Açık Adisyonlar" bağlantısı, Excel/PDF — **VAR** — `/panel/satis-raporlari/ledger` (`sales-depth.service.ts:89` gün defteri: ciro, KDV dökümü, indirim, ikram, iptal, silinen, atık, ödeme tipleri; dışa aktarma `sales-depth.controller.ts:43`); test `salesReports.test.tsx` (ledger).
  - POS satışlarının günlük hesaba girmesi — **VAR** — iş günü `businessDate` (`tickets.service.ts:526`); şube kesim saati `schema.prisma` Branch "İş günü kesim saati".
  - POS satışında indirim/ikram/silinen/atık kolonlarının dolması — **VAR** (POS-4 birleşti; POS-5 ile güncellendi) — `mirror.ts` indirim, ikram, silinen ve zayi; POS-5 ile ödenmez ve personel tüketimi ikram, sadakat indirim, bahşiş `tipTotal` olarak. Önceki not: `mirror.ts:89, 69` (yansıtılmıyor).
- Bizdeki fazlası (kodda): KDV matrah ve oran dökümü, güne tıklayınca fişler (`ledger-day`).
- Bugün kazanan: **Kardo**. POS kaynaklı satırların bir kısmı boş kalıyor.
- **POS-5 sonrası (pos/05-odeme):** kazanan **biz** (POS-4 birleşmesi + POS-5). Bütün maddeler VAR. Fazla: KDV dökümü, güne tıklayınca fişler; geçmeyen ve silinen ödeme ciroya girmez.
- Kazanmak için iş:
  - (1) POS-4 yansıtması.
  - (2) Gün satırında kasa kapanışı durumu ve farkı (ESL önerisi; `CashClosing` ile birleşim).
- Kullanılabilirlik: panel raporu; tarih süzgeci adreste (ESL:165).

##### D·S3 Ödemeler (`/accounting/transactions`) — ESL 167
- Kaynak: KK 05:78-94; ESL:167.
- Kardo özellikleri ve bizdeki durum:
  - Tarih, ödeme yöntemi, banka, kaynak (POS cihazı/QR/TSM/kullanıcı), durum (başarılı/bekliyor/başarısız), silinmiş süzgeçleri; XLSX — **VAR** — `/panel/satis-raporlari/payments` (`sales-depth.service.ts:92` banka, yetki kodu, referans, terminal; `method, payState, q` süzgeçleri; dışa aktarma).
  - POS ödemelerinin listede görünmesi (kaynak "Satış ekranı") — **VAR** — `mirror.ts:96-104` `origin: 'Satış ekranı'`.
  - POS ödemesinde bekleyen/başarısız/silinen durum — **VAR** (POS-5 ile güncellendi) — satış kaydında `state` (PENDING/FAILED) ve `removed` + silen (`mirror.ts`); panel "Ödemeler" raporu durum, silinmiş, kaynak, yöntem, banka süzgeçleriyle (`payment-reports.service.ts`, `?sekme=odemeler`); e2e `pos-payment-reports` "ödemeler: durum, silinmiş, kaynak ve yöntem süzgeçleri…". Önceki not: plan:601-602 `PosTicketPayment` durum (PENDING/SUCCESS/FAILED/VOIDED); bugün yalnız başarılı ödeme yazılıyor (`tickets.service.ts:465-467`).
- Bizdeki fazlası (kodda): kart son 4 hane, terminal künyesi (kasa ajanı verisinde).
- Bugün kazanan: **Kardo**. POS ödemelerinde durum yaşam döngüsü yok.
- **POS-5 sonrası (pos/05-odeme):** kazanan **biz**. Bütün maddeler VAR. Fazla: banka, onay kodu, son 4 hane, terminal adı, "cihazda iptal bekleniyor" durumu, CSV.
- Kazanmak için iş:
  - (1) POS-5 ödeme durumları.
  - (2) "Kaynak" süzgecine "Satış ekranı / terminal adı".
  - (3) Ödeme satırından kasa kapanışı kalemine eşleşme (ESL önerisi).
- Kullanılabilirlik: panel raporu, sayfalı.

##### D·S4 Tutar hatalı adisyonlar (`/accounting/receipt-amount-mismatches`) — ESL 168
- Kaynak: K pos/08:11-12; KK 05:96-107; K pos/13:47 (`receipts/amount_mismatches`); ESL:168.
- Kardo özellikleri ve bizdeki durum:
  - Fark eşiği (Kardo 0,20 ₺) ile tutarı hatalı adisyon listesi — **VAR** — `/panel/kasa-merkezi` "Tutarı hatalı fişler" (`PosHubPage.tsx:1063-1075`; eşik ayarlanabilir "Kabul edilen fark (TL)" `:450-454`; `pos-hub/reconcile.ts:6`); test `posHub.test.tsx`.
  - Tür süzgeci (inceleme bekleyen, fazla/eksik ödenmiş, uzlaştırılmış) — **KISMİ** — bizde liste var ama uzlaştırma durumu/türü süzgeci yok (`PosHubPage.tsx` yalnız aralık).
  - Bizim POS'ta tutar hatası oluşmaması — **VAR** — `PAY` tutar = toplam şartı (`tickets.service.ts:457`). POS-1 satışı yapı gereği dengeli. Kısmi ödeme gelince korunması PLANLI (POS-5) `TICKET_UNBALANCED` plan:632-633. (POS-5 ile güncellendi: `payments.ts` `closeCommand` 409 `TICKET_UNBALANCED`; kasa merkezinde "POS fişleri: 0 hatalı" sayacı, `GET /pos-admin/reports/mismatch-count`, `PosHubPage.tsx`; e2e `pos-payment-reports`, `pos-balance-guard`.)
- Bizdeki fazlası (kodda): Z raporu ile gün mutabakatı aynı ekranda (`PosHubPage.tsx:944-1060`), eşik kullanıcı ayarı.
- Bugün kazanan: **Kardo**. Tür/uzlaştırma süzgeci eksik, bu yüzden madde KISMİ.
- **POS-5 sonrası (pos/05-odeme):** kazanan **Kardo** (değişmedi). Tür / uzlaştırma süzgeci hâlâ KISMİ. POS-5 fazlası: "POS fişleri: 0 hatalı" sayacı; servis ücretli POS fişi artık hatalı görünmez (`pos-hub/reconcile.ts`).
- Kazanmak için iş:
  - (1) Satıra "uzlaştırıldı + not" durumu.
  - (2) Tür süzgeci.
  - (3) POS-5 sonrası "POS fişleri: 0 hatalı" sayacı (önleme kanıtı).
- Kullanılabilirlik: boş durum metni var ("Bu aralıkta tutarı hatalı fiş yok", `PosHubPage.tsx:1066-1068`), yükleniyor ve hata durumları var (`:1064-1065`), tabloda aria-label var.

##### D·S5 Kasa Kapanışları (+ bankalar, onay/düzenle/sil yetkileri) (`/accounting/register-closings`) — ESL 195-196
- Kaynak: K pos/08:14-17; KK 05:200-216; K pos/13:48 (`register_closing_banks`); ESL:195-196.
- Kardo özellikleri ve bizdeki durum:
  - Tarih (iş günü) — **VAR** — `/panel/finans/kasa-kapanisi` (`routes.tsx:371`, `CashClosingPage.tsx`, `ClosingFormDialog.tsx`); API `GET/PUT /finance/closings` (`finance.controller.ts:356-394`).
  - Açılış tutarı — **VAR** — `ClosingFormDialog.tsx:98, 248-249` (önceki kapanıştan öneri `:61-62`).
  - Kupür sayımı 0,05–200 ₺ — **VAR** — `finance.ts:98` `DENOMINATIONS` 200 ₺…0,05 ₺; "Banknot dökümü / toplam" anahtarı `ClosingFormDialog.tsx:257`; test `finance.test.tsx:174`.
  - Nakit, kredi kartı, mobil tutarları — **VAR** — ödeme kalemleri (`finance.ts:79-85` Nakit, Kart, Yemek kartı, Çevrimiçi, Havale; kalem eklenebilir).
  - Kasadan gider satırları (ekle/sil) — **VAR** — `ClosingFormDialog.tsx:160` gider silme; formda günün kasa giderleri (e2e `finance.e2e-spec.ts:664`).
  - Bankalar (kart tahsilatını bankaya göre girme) — **VAR** — CARD türünde birden çok ödeme kalemi tanımlanabilir (`FinanceSettingsPage.tsx`; e2e `finance.e2e-spec.ts:233`).
  - Onaylama ayrı yetki — **VAR** — `FINANCE_APPROVE` (`permissions.ts:84`); `POST /finance/closings/:id/approve`; e2e `finance.e2e-spec.ts:803` "yönetici … görür", `:837` "onaylanan kapanış kilitlenir".
  - Düzenleme ayrı yetki — **VAR** — `CASH_CLOSE_EDIT` (`permissions.ts:86`); e2e `:818`.
  - Silme ayrı yetki — **VAR** — `CASH_CLOSE_DELETE` (`permissions.ts:87`); e2e `:882` "silme ayrı yetkidir".
  - Kapanışın POS gün sonuyla ilişkisi (POS verisiyle kendiliğinden dolma) — **PLANLI (POS-8)** — plan:767-770 "47. aşama kapanış formunun POS verisiyle kendiliğinden dolması". Bugün sistem tutarı satış kaydından (`closings.service.ts:189` `tillDays`) geliyor, POS satışı da bu yoldan girdiği için sistem tutarı dolu. Ama POS kasa oturumu ve açılışı yok.
- Bizdeki fazlası (kodda):
  - Kör beyan: kapanışı giren kişi sistem tutarını ve farkı görmez (`ClosingFormDialog.tsx:6-7`; e2e `finance.e2e-spec.ts:750`; web test `finance.test.tsx:251`).
  - Taslak → gönderildi → onaylandı → gerekçeli yeniden açma (`:81`, e2e `:855`).
  - Kasa verisi bayatsa gerekçeli onay (`closings.service.ts:713-716`, e2e `:930`).
  - Eksik gün takibi ve e-posta özeti (e2e `:989`).
  - Kuruş küpürleri (Kardo POS'ta yok, K pos/12:59).
- Bugün kazanan: **Kardo**. Panel sayfasının bütün Kardo maddeleri VAR ve görünür fazlası var, ama POS gün sonu bağı PLANLI. Yalnız panel sayfası sayılırsa **biz**.
- Kazanmak için iş:
  - (1) POS-8: kasa oturumundan otomatik doldurma.
  - (2) Açık POS adisyonu varken kapanışta uyarı + gerekçe. Bugün uyarı kodu yok: `finance.ts:429` uyarı türleri DAY_OPEN, STALE_DATA, NO_TILL_DATA, MANUAL_IGNORED; açık adisyon yok.
  - (3) Kapanış yazdırma / PDF (CashClosingPage'de yazdırma yok).
  - (4) Ölçüt: "kapanış girişi ≤ 90 sn" (kupür + kalemler tek ekranda, Tab sırası testli).
- Kullanılabilirlik:
  - Panel diyaloğu: kupür ızgarası / toplam anahtarı, alan doğrulama metinleri (`ClosingFormDialog.tsx:163-165`).
  - Uyarılar Alert ile (`:231-232`), onay hatası metinli (`:218`).
  - Tuş takımı yok (panel, klavye odaklı). Dokunmatik hedef ölçüsü bilinmiyor.

##### D·S6 Kasa açma geçmişi (`/staff/register-opening-logs`) — ESL'de satır yok
- Kaynak: K pos/08:3, 16; K pos/13:48 (`register_opening_logs`); plan KP-78 :285; §5:1007.
- Kardo özellikleri ve bizdeki durum:
  - Kasa açılış kayıtları listesi (Kardo'da yetki yoktu, içerik görülemedi) — **PLANLI (POS-8)** — plan:790-793 "kasa oturumu zaman çizelgesi … Kardo'nun 'kasa açma geçmişi'ni karşılar". Kodda `PosDrawer`/`PosDrawerSession` yok.
  - Satışsız çekmece açılışlarının kaydı — **PLANLI (POS-8)** — plan:792.
- Bizdeki fazlası (kodda): yok.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) Zaman çizelgesi: açılış, ara çekim, giriş/çıkış, satışsız çekmece, X, Z.
  - (2) Satışsız çekmece açılışı şüpheli işlem kuralına bağlansın (günde > N).
  - (3) Kasiyer bazlı süzgeç.
- Kullanılabilirlik: ekran yok.

##### D·S7 Roller — POS işlem yetkileri (`/settings/staff-roles`) — ESL 133
- Kaynak: K pos/07:21-42; KK 04-personel.md:51-75 (özellikle :69); ESL:133.
- Sayfa: `/panel/roller` (`routes.tsx:333`, `RolesPage.tsx`; karşılaştırma tablosu `:96, 353-376`; hassas izin uyarısı `:137-139`; test `rolesDepth.test.tsx`). Kardo'nun POS işlem yetkileri tek tek:
  - Satış ekranına git / POS'ta satış — **VAR** — `POS_SELL` (`permissions.ts:121`).
  - Ödeme alabilir — **VAR** (POS-5 ile güncellendi) — `POS_TAKE_PAYMENT` (`permissions.ts`; satış yapabilen her role göçle verildi). Önceki not: ayrı yetki yok; `POS_SELL` ödeme de alır. wt-03'te terminal rolüyle sınırlanıyor (`wt-03/.../settings.ts:27-30` `canTakePayment`, rol bazlı, kişi bazlı değil). Plan kişi yetkisi olarak yazmıyor (plan:326-336 listesinde "ödeme alabilir" yok). Plan eksiği.
  - İkram yapabilir — **PLANLI (POS-4)** — `POS_TREAT` plan:328, 562.
  - İndirim yapabilir — **PLANLI (POS-4)** — `POS_DISCOUNT` plan:328.
  - Adisyonda fiyat değiştirebilir — **PLANLI (POS-4)** — `POS_PRICE_OVERRIDE` plan:329.
  - Ürün iptali yapabilir — **PLANLI (POS-4)** — `POS_VOID` plan:328. Bugün `REMOVE_LINE` yetkisiz herkese açık (`tickets.service.ts:421-427`).
  - Ödeme iptal yapabilir — **VAR** (POS-5 ile güncellendi) — `POS_PAYMENT_VOID`. Önceki not: `POS_PAYMENT_VOID` plan:334.
  - Ödenmez ödeme yapabilir — **VAR** (POS-5 ile güncellendi) — `POS_UNPAID`. Önceki not: `POS_UNPAID` plan:334.
  - Atık yapabilir — **PLANLI (POS-4)** — `POS_WASTE` plan:331.
  - POS ekranında ödeme düzenleyebilir — **VAR** (POS-5 ile güncellendi) — `POS_PAYMENT_EDIT`. Önceki not: `POS_PAYMENT_EDIT` plan:335.
  - Para çekmecesini açabilir — **PLANLI (POS-8)** — `POS_CASH_DRAWER` plan:330.
  - POS ekranında raporları görebilir — **PLANLI (POS-8)** — `POS_REPORTS_VIEW` plan:335.
  - POS ekranında cari hesapları yönetebilir — **VAR** (POS-5 ile güncellendi) — `POS_ACCOUNT_MANAGE`. Önceki not: `POS_ACCOUNT_MANAGE` plan:334.
  - POS ekranında ürün tükendi durumunu yönetebilir — **PLANLI (POS-3, wt-03'te kodlu)** — `POS_STOCK_OUT` (`wt-03/.../permissions.ts:125`).
  - POS ekranında masa taşıyabilir — **PLANLI (POS-4)** — `POS_MOVE_TABLE` plan:332.
  - POS ekranında masa birleştirebilir — **PLANLI (POS-4)** — `POS_MERGE_TABLE` plan:332.
  - Masalar arası ürün taşıyabilir — **PLANLI (POS-4)** — `POS_MOVE_LINES` plan:332.
  - Masayı başka personele atayabilir — **PLANLI (POS-3, wt-03'te kodlu)** — `POS_ASSIGN_WAITER` (`wt-03/.../permissions.ts:126`; `SET_WAITER` `wt-03/.../tickets.service.ts:656-665`).
  - Sadakat işlemi yapabilir — **VAR** (POS-5 ile güncellendi) — `POS_LOYALTY` (sadakatle ödeme ve telefonla tanınan üyeyi doğrulama). Önceki not: `LOYALTY_OPERATE` panel/personel ekranı için var (`permissions.ts`, "Sadakat üyesi kaydet, puan ver ve ödül kullandır"). POS'ta `SET_CUSTOMER` bu yetkiye bakmıyor. `POS_LOYALTY` PLANLI (POS-5) plan:334.
  - Başka personelin kilitlediği masayı devralabilir — **PLANLI (POS-3, wt-03'te kodlu)** — `POS_TABLE_TAKEOVER` (`wt-03/.../permissions.ts:124`).
  - Kasa kapanışı onaylayabilir / düzenleyebilir / silebilir — **VAR** — `FINANCE_APPROVE`, `CASH_CLOSE_EDIT`, `CASH_CLOSE_DELETE` (`permissions.ts:84-87`).
  - Yeni siparişlerde bildirim / Kardo ödeme bildirimleri — **EKSİK** — kişi düzeyinde POS bildirim tercihi planda yok. Terminal düzeyinde zil ayarı var (wt-03 `orderBell` `settings.ts:72`).
  - Boss erişimi / Asistan erişimi — **KISMİ** — yönetici telefon ekranları (53. aşama) ve asistan (56. aşama) kendi yetkileriyle var; POS kapsamı dışında sayıldı, ayrıntılı doğrulanmadı.
  - Yeni rolde taşıma/birleştirme/ürün taşıma varsayılan açık — **PLANLI (POS-4)** — plan:562-563.
- Bizdeki fazlası (kodda):
  - Rol × izin karşılaştırma tablosu (`RolesPage.tsx:353-376`) ve hassas izin uyarısı (`:137-139`).
  - İzin kapsamı (hesap/işletme/şube/kendisi; `ABR` scopes).
  - Kişiye özel izin ezme (`permission-overrides.ts`).
- Bugün kazanan: **Kardo**. 24 maddeden yalnız 2'si VAR.
- **POS-5 sonrası (pos/05-odeme):** kazanan **Kardo** (değişmedi). POS-5 yetkileri VAR (ayrıca `POS_REFUND`, `POS_REOPEN`); POS-4 yetkileri main'de. Kalanlar: çekmece ve rapor yetkisi PLANLI (POS-8), kişi bildirim tercihleri EKSİK, Boss/Asistan KISMİ.
- Kazanmak için iş:
  - (1) POS-4/5/8 yetkileri eklenince "Satış ekranı" grubu Kardo'nun 18 POS anahtarını karşılamalı. Kabul testi: rol şablonlarında garson/kasiyer/müdür varsayılanları (`role-templates.spec.ts`).
  - (2) İkili yetkiye ek **rol limiti** (indirim %, ikram ₺/gün, iptal adedi/gün; plan:566-567). Kardo'da yok.
  - (3) "Ödeme alabilir" kişi yetkisi (`POS_TAKE_PAYMENT`).
- Kullanılabilirlik: panel sayfası; karşılaştırma sekmesi, rol silmede onay (ESL:133).

##### D·S8 Atık ürünler (`/stock/wasted-products`, + toplu) — ESL 226-227
- Kaynak: ESL:226-227; K pos/12:31, 35 (POS'ta Atık); K pos/13:51 (`wasted_products` +bulk).
- Kardo özellikleri ve bizdeki durum:
  - Panel atık listesi ve toplu atık girişi — **VAR** — `/panel/stok/zayi` (`routes.tsx:398`, `panel/stock/WastesPage.tsx`; `StockWaste` `schema.prisma:4882`, nedenler `:4859`; `STOCK_WASTE` yetkisi); test `stock*.test.tsx`, e2e `stock.e2e-spec.ts`.
  - POS kaleminden "Atık" (satış ekranında zayi, stoktan düşme) — **PLANLI (POS-4)** — plan:542-543 "zayi stok zayi hareketine gider", :578 kabul.
- Bizdeki fazlası (kodda): depo ve neden zorunlu, satır başına fotoğraf, personel telefonundan zayi (ESL:226-227).
- Bugün kazanan: **Kardo**. POS'tan atık yok.
- Kazanmak için iş:
  - (1) POS atığı stok zayi hareketine `source: POS, ticketId` ile bağlansın.
  - (2) Atık nedeni listesi stoktaki `StockWasteReason` ile ortak olsun.
  - (3) Atık mutfağa gitmiş kalemse mutfak fişinde "ZAYİ" basılsın (POS-6).
- Kullanılabilirlik: panel sayfası (bu turda ayrıntılı bakılmadı).

##### D·R1 İptal edilen (silinen) ürünler raporu (`/reports/removed-products`) — ESL 271
- Kaynak: KK 08:190-197; K pos/13:52 (`removed_products_summary`); ESL:271.
- Kardo özellikleri ve bizdeki durum:
  - Silinen kalem listesi (tarih aralığı ≤ 90 gün) — **VAR** — `/panel/satis-raporlari/removed` (`sales-depth.service.ts:105`: kim, ne zaman, neden, mutfağa gitti mi, atık mı; kişiye/ürüne/sebebe göre); e2e `sales-depth.e2e-spec.ts:410`.
  - Bizim POS'ta silinen kalemin rapora düşmesi — **EKSİK** — `REMOVE_LINE` kalemi `removedAt` ile işaretliyor (`tickets.service.ts:421-427`), ama `ticketToSale` yalnız aktif kalemleri gönderiyor (`mirror.ts:69`), `removedItems` yok. Planda POS-4 "Silinen kalem `SaleRemovedItem`'a" (plan:542) yalnız POS-4 komutları için yazılı; POS-1'in bugünkü `REMOVE_LINE`'ının da yansıtılması gerektiği açık değil. EKSİK sayıldı.
- Bizdeki fazlası (kodda): sebep, mutfağa gitti mi, atık kırılımı; kişiye göre gruplama.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) POS-1 `REMOVE_LINE` dahil her kaldırma `removedItems` olarak yansıtılsın. Test: kalem sil → removed raporunda 1 satır.
  - (2) Silme şüpheli işlem kuralına bağlansın (ESL önerisi).
- Kullanılabilirlik: panel raporu, sayfalı.

##### D·R2 Fiyat değişiklikleri raporu (`/reports/price-changes`) — ESL 272
- Kaynak: KK 08:199-207; K pos/13:52; ESL:272.
- Kardo özellikleri ve bizdeki durum:
  - Fiyat değişikliği listesi (eski/yeni, değiştiren, tarih) — **VAR** — `/panel/satis-raporlari/price-changes` (`sales-depth.service.ts:106`; `SalePriceChange` `schema.prisma:1996`); e2e `sales-depth.e2e-spec.ts:150`.
  - POS'ta adisyonda fiyat değiştirmenin rapora düşmesi — **PLANLI (POS-4)** — `PRICE_OVERRIDE` plan:544, 571-572. Bugün komut yok.
  - Katalog fiyat değişikliğinin (panel menü düzenleme) rapora düşmesi — **KISMİ** — POS-1 katalogda fiyat geçmişi kartı plan POS-1b'de (plan §9). Main'de `PosMenuItemPrice` var, ama rapora fiyat değişikliği yazılmıyor (rapor yalnız kasa gönderim ucundan besleniyor, ESL:272). Ayrıntılı doğrulanmadı.
- Bizdeki fazlası (kodda): fark sütunu, arama süzgeci.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) `PRICE_OVERRIDE` + "sebep zorunlu" ayarı.
  - (2) Katalog fiyat değişikliğinin de rapora yazılması.
  - (3) Değişikliğin sonraki 7 gün adet etkisi sütunu (ESL önerisi).
- Kullanılabilirlik: panel raporu.

##### D·R3 İkramlar raporu (`/reports/complimentary-items`) — ESL 282
- Kaynak: KK 08:286-293; K pos/13:52; ESL:282.
- Kardo özellikleri ve bizdeki durum:
  - İkram listesi (tarih aralığı) — **VAR** — `/panel/satis-raporlari/treats` (`sales-depth.service.ts:108` ürüne/garsona/güne göre adet ve liste değeri); e2e `sales-depth.e2e-spec.ts:423`.
  - Bizim POS'tan ikramın rapora düşmesi — **PLANLI (POS-4)** — `TREAT` plan:544; `mirror.ts` satırda `treat` alanı göndermiyor.
- Bizdeki fazlası (kodda): garsona/güne göre kırılım.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) POS-4 ikramı `treat: true` + liste değeri ile yansıtılsın.
  - (2) İkram maliyeti reçeteden (ESL önerisi).
  - (3) Rol başına günlük ikram ₺ limiti (plan:566).
- Kullanılabilirlik: panel raporu.

##### D·R4 İndirim özeti (`/reports/discount-summary`) — ESL 281
- Kaynak: KK 08:274-284; ESL:281.
- Kardo özellikleri ve bizdeki durum:
  - Toplam indirim, sebep sayısı, uygulama sayısı; sebebe göre dağılım; satırdan kalem listesine geçiş — **VAR** — `/panel/satis-raporlari/discounts` (`sales-depth.service.ts:107` adına/sebebine/garsona göre); `/panel/fisler` indirim sekmesi (`ReceiptDiscounts.tsx`); e2e `sales-depth.e2e-spec.ts:423`.
  - Bizim POS indirimlerinin rapora düşmesi — **PLANLI (POS-4)** — `mirror.ts:89` `discountTotal: 0`.
- Bizdeki fazlası (kodda): yüksek indirim şüpheli işlem bildirimi (`suspicious.ts`; `receipts.test.tsx:169`).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) POS-4 kalem ve fiş indirimi `discountName/discountReason` ile.
  - (2) Kardo'daki drill-down tutarsızlığını ("eşleşen kalem bulunamadı", KK 08:283) bizde test ile önlemek: fiş indirimi kalemlere dağıtılmış olarak listelenir.
- Kullanılabilirlik: panel raporu.

##### D·R5 Kuver özeti (`/reports/couvert-summary`) — ESL 262
- Kaynak: KK 08:105-116; K pos/13:52; ESL:262.
- Kardo özellikleri ve bizdeki durum:
  - Kuver, ürün, kuver ortalaması, fiyat ortalaması; gün/hafta/ay/yıl — **VAR** — `/panel/satis-raporlari/covers` (`sales-depth.service.ts:101`); e2e `sales-depth.e2e-spec.ts:389`.
  - Bizim POS adisyonunda kişi sayısının rapora düşmesi — **PLANLI (POS-3, wt-03'te kodlu)** — `wt-03/.../mirror.ts:96` `guestCount`; main'de yok.
- Bizdeki fazlası (kodda): kişi başı ciro.
- Bugün kazanan: **Kardo**. main POS fişinde kişi yok.
- Kazanmak için iş: POS-3 birleşmesi; kuver başı ciroyu saat dilimine göre vermek (ESL önerisi).
- Kullanılabilirlik: panel raporu.

##### D·R6 Masa özeti (`/reports/table-summary`) — ESL 264
- Kaynak: KK 08:126-148; ESL:264.
- Kardo özellikleri ve bizdeki durum:
  - Masa ve Take Away sekmeleri; masa, fiş, ürün, ciro; bölüme göre grup — **VAR** — `/panel/satis-raporlari/tables` (`sales-depth.service.ts:102`: ciro, adisyon, kişi, ortalama, oturma süresi, devir), `tables-none`, `table-history`; e2e `sales-depth.e2e-spec.ts:397`.
  - Bizim POS satışlarının masaya bağlanması — **PLANLI (POS-3, wt-03'te kodlu)** — `wt-03/.../mirror.ts:95` `tableKey`, `tableName`, `tableSection`.
- Bizdeki fazlası (kodda): hiç adisyon açılmamış masalar (`tables-none`), oturma süresi ve devir.
- Bugün kazanan: **Kardo**. main POS'ta masa yok.
- Kazanmak için iş: POS-3 birleşmesi; masa başına ortalama oturma süresi hedefi (renk zamanlayıcısıyla aynı eşik).
- Kullanılabilirlik: panel raporu.

##### D·R7 Personel satış özeti (`/reports/staff-sales-summary`) — ESL 284
- Kaynak: KK 08:295-303; K pos/13:52; ESL:284.
- Kardo özellikleri ve bizdeki durum:
  - Personel başına adisyon, satış adedi, ciro, ortalama adisyon — **VAR** — `/panel/satis-raporlari/staff-matrix` (`sales-depth.service.ts:114`), `/panel/satislar` personel sekmesi (`SalesInsights.tsx`); e2e `sales-depth.e2e-spec.ts:432`. POS satışında personel adı yansıtılıyor (`mirror.ts:85-86`, kalem `staffName`).
  - İkram ve Zayi sütunları (personel başına) — **PLANLI (POS-4)** — POS'ta ikram/zayi yok.
- Bizdeki fazlası (kodda): garson × kategori/ürün matrisi, seçili ürün grupları.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: POS-4 sonrası ikram/zayi/indirim sütunları; kişi başı ortalama sepet ve fiş başına ürün (ESL önerisi).
- Kullanılabilirlik: panel raporu.

##### D·R8 Kasa gider özeti (`/reports/register-expense-summary`) — ESL 280
- Kaynak: KK 08:265-272; ESL:280.
- Kardo özellikleri ve bizdeki durum:
  - Kasa kapanışındaki giderlerin özeti, Excel — **VAR** — `/panel/finans/raporlar` "Kasa kapanış giderleri" sekmesi (`FinanceReportsPage.tsx:572-604, 776`; API `GET /finance/reports/closing-expenses` + export `finance.controller.ts:423-429`).
  - POS ekranından girilen giderin bu rapora düşmesi — **PLANLI (POS-8)** — plan:805-807 "satış ekranında … gider girişi"; POS'ta gider ekranı yok.
- Bizdeki fazlası (kodda): gider kategorisi, ciroya oran, fiş görseli (e2e `finance.e2e-spec.ts:283, 352`).
- Bugün kazanan: **Kardo**. Panel raporu tam, ama POS'tan gider girişi yok.
- Kazanmak için iş: POS gider girişi aynı `Expense` kaydına (`schema.prisma:3602`) `source: POS` ile yazılsın.
- Kullanılabilirlik: panel raporu, sekmeli.

---

#### C. Ayar grupları (İşletme ayarları)

##### D·A1 İşletme ayarları — "Ödeme" (7)
- Kaynak: K pos/06:5; K pos/04:16-17; K pos/03:6.
- Kardo özellikleri ve bizdeki durum:
  - İzin verilen indirim oranları listesi (1–100) — **PLANLI (POS-4)** — plan:564 "izinli oranlar".
  - "Sadece tanımlı indirimler uygulanabilir" — **PLANLI (POS-4)** — plan:564-565.
  - "POS ekranı ödeme doğrulamasını kapat" — **VAR** (POS-5 ile güncellendi) — §6.1'e göre madde "ödeme onay penceresini atlama"dır: ayar `confirmPayment` (varsayılan kapalı = onaysız tek dokunuş; `apps/api/src/pos/settings.ts`). Yöntem başına cihaz adımını istemciden atlama (`skip_pos_validation`) bilinçli reddedildi: 400 `POS_SKIP_VALIDATION_REJECTED`; yöntem ayarı `allowCloseWithoutIntegration` geçerli. Önceki not: bilinçli ret: plan:629-630, KP-68 §5:997 "POS-5 (bilinçli ret)", §12:1251. Bizde eşitlik zorunlu; bugün zaten `tickets.service.ts:457`.
  - Cari hesap aktif — **VAR** (POS-5 ile güncellendi) — `PosOpsPolicy.accountsEnabled` (panel İşlem kuralları › Ödeme; kapalıyken 409 `ACCOUNTS_DISABLED`). Önceki not: plan:626.
  - Ortalamadan cariyi hariç tut — **KISMİ** (POS-5 ile güncellendi) — ayar `excludeAccountFromAvg` saklanıyor; raporda uygulanması PLANLI (POS-8). Önceki not: plan:795 "rapor ayarı"; KP-83 §5:1012.
  - Ortalamadan ikramı hariç tut — **KISMİ** (POS-5 ile güncellendi) — ayar `excludeTreatFromAvg` saklanıyor; rapor POS-8. Önceki not: aynı.
  - POS entegrasyon tipi (Yok/Ingenico/Hugin) — **PLANLI (POS-9)** — plan KP-40 :213-218 (bu ajanın kapsamı dışında, yalnız not).
- Bizdeki fazlası (kodda):
  - wt-03'te POS ayarları kalıtımlı (işletme → profil → terminal; `wt-03/.../settings.ts:1-9`), ama bu yedi anahtarın hiçbiri `PosSettingsValues`'ta yok (`settings.ts:39-80`).
  - main'de ödeme yöntemi panel sayfası var (`PosPaymentMethodsPage.tsx`).
- Bugün kazanan: **Kardo**.
- **POS-5 sonrası (pos/05-odeme):** kazanan **Kardo** (değişmedi). İzinli oranlar ve yalnız tanımlı indirim POS-4 ile main'de; ödeme onayı ve cari VAR. Ortalama ayarları raporda POS-8, POS entegrasyon tipi POS-9. Fazla: bahşiş dağıtım kuralı, şube personel puanı, personel ek ücretli seçenek ayarı.
- Kazanmak için iş:
  - (1) Bu anahtarlar wt-03'teki kalıtımlı ayar modeline eklensin (terminal profili başına izinli oran farklı olabilir; Kardo'da yok).
  - (2) Her ayar değişikliği işlem geçmişine (plan §12:1250).
- Kullanılabilirlik: ekran yok (main). wt-03'te ayar sayfası var, bu grup yok.

##### D·A2 İşletme ayarları — "Notlar" (5)
- Kaynak: K pos/06:28-29; plan KP-63 :250.
- Kardo özellikleri ve bizdeki durum:
  - İkramda not zorunlu — **PLANLI (POS-4)** — plan:563-564 "İşlem başına not/sebep zorunluluğu ayarı (ikram, zayi, iptal, indirim, fiyat)"; kabul `422 NOTE_REQUIRED` :577.
  - Atıkta (zayi) not zorunlu — **PLANLI (POS-4)** — aynı.
  - İptalde not zorunlu — **PLANLI (POS-4)** — aynı.
  - İndirimde not zorunlu — **PLANLI (POS-4)** — aynı.
  - Fiyat değiştirmede sebep zorunlu — **PLANLI (POS-4)** — aynı; KP-19 :186-187.
- Bizdeki fazlası (kodda):
  - Hazır notlar (POS-2): `note-presets` uçları (`pos.controller.ts:142-160`), `PosNotePreset` (`schema.prisma:7500`).
  - Satış ekranında not düzenleyici (`NoteEditor.tsx`).
  - Bunlar kalem notu; işlem sebebi değil.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) Sebep listesi `PosReason` (plan:542) hazır notlarla aynı düzenleyicide yönetilsin.
  - (2) Sebep zorunluyken POS penceresinde hazır sebep çipleri (tek dokunuş).
  - (3) Sebep raporu: sebebe göre iptal/ikram tutarı.
- Kullanılabilirlik: ekran yok.

##### D·A3 İşletme ayarları — "Servis Ücreti" (3)
- Kaynak: K pos/06:31-32; plan KP-25 :193-194.
- Kardo özellikleri ve bizdeki durum:
  - Servis ücreti tipi (yüzde/tutar) — **PLANLI (POS-4)** — plan:574 "Servis ücreti sabit/yüzde/kişi başı".
  - Tutar — **PLANLI (POS-4)** — aynı.
  - Otomatik uygula — **PLANLI (POS-4)** — aynı ("otomatik").
- Bizdeki fazlası (kodda): rapor altyapısı servis ücretini taşıyor (`normalized.ts:142`), POS yansıtması 0 (`mirror.ts:102`).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) Kişi başı servis ücreti (Kardo'da yok). Birim test planlı (plan:583).
  - (2) Masa/kanal kapsamı (yalnız salonda otomatik; pakette yok).
  - (3) Fişte servis ücretinin kaldırılması yetki + sebep ile.
- Kullanılabilirlik: ekran yok.

---

#### D. Satış ekranı (POS) ekranları

Bugün main'de satış ekranı: `/satis` (`apps/web/src/pages/pos/routes.tsx`, `SaleScreen.tsx`, `TicketPanel.tsx`, `PaymentDialog.tsx`, `CustomerDialog.tsx`, `TicketsDrawer.tsx`). Hızlı satış var; masa yok (masa wt-03'te).

##### D·E1 Kalem menüsü (İkram, İptal, Atık, İndirim Yap, Ürünleri Taşı)
- Kaynak: K pos/12:31-36; K pos/10:50-51; K pos/12:71-74 (API).
- Kardo özellikleri ve bizdeki durum:
  - İkram (onaylı, "İkram" ₺0 etiketi) — **PLANLI (POS-4)** — `TREAT` plan:544.
  - İptal Et (kalem silme, "Sil" onayı) — **VAR** — `TicketPanel.tsx:206` "kalemini sil" düğmesi, `Delete` kısayolu (`SaleScreen.tsx:436`), `REMOVE_LINE` (`tickets.service.ts:421-427`, kaldıran kişi ve zaman kayıtlı); test `PosScreen.test.tsx:528`. Sebep ve yetki yok (Kardo'da da yok).
  - Atık — **PLANLI (POS-4)** — plan:542-543.
  - İndirim Yap: Tutar / Yüzde / Ön tanımlı, tuş takımı, "-%10" rozeti — **PLANLI (POS-4)** — `DISCOUNT` plan:544, :563-565.
  - Ürünleri Taşı (boş masaya taşınca yeni adisyon) — **PLANLI (POS-4)** — `MOVE_LINES` plan:543.
  - Gruplu satır ("2 x Oralet") tek tek açılır — **KISMİ** — adet artır/azalt var (`TicketPanel.tsx:179-187`), ama gruplu satırı tek adetlere bölme yok. Plan bunu yazmıyor (plan eksiği: kalem bölme, ikram/indirim tek adede uygulama).
- Bizdeki fazlası (kodda):
  - Kalem notu (`TicketPanel.tsx:197`, `SET_NOTE`).
  - Seçimleri düzenleme (`:202`, `UPDATE_LINE`).
  - Klavye kısayolları (Delete, ±; `SaleScreen.tsx:413-436`).
  - Silinen kalem olay günlüğünde (`PosTicketEvent`).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) Kalem menüsü tek uzun basış / sağ tık ile açılsın. Her işlem sebep çipleri + eşik üstünde yerinde PIN (plan:532-536).
  - (2) **İndirim geri alınabilir** (Kardo'da kaldırma yolu yok, K pos/12:32): `REMOVE_DISCOUNT` komutu + test.
  - (3) Silmede 5 sn "Geri al" bildirimi (Kardo'da yok).
  - (4) Gruplu satırdan "1 adedini ikram et/iptal et".
- Kullanılabilirlik:
  - Kalem satırında 44×44 px simge düğmeleri (`TicketPanel.tsx:197-206`).
  - Satır aria-label'ı ad, adet, tutar, not ve seçimi okuyor (`:146`).
  - Silme onaysız (tek dokunuş; Kardo'da onay var). Yanlış dokunuşta geri alma yok; risk.

##### D·E2 Adisyon menüsü (İsim ver, Masa taşı, Personele ata, Masa birleştir, Çekmece aç, Müşteri sayısı, adisyon notu, Loyalty Kullan—Barkod)
- Kaynak: K pos/12:23-25, 38; K pos/10:31-32.
- Kardo özellikleri ve bizdeki durum:
  - Adisyona İsim Ver — **PLANLI (POS-3, wt-03'te kodlu)** — `SET_INFO customerName` (`wt-03/.../tickets.service.ts:645-654`).
  - Masa Taşı — **PLANLI (POS-4)** — `MOVE_TABLE` plan:543.
  - Başka personele ata — **PLANLI (POS-3, wt-03'te kodlu)** — `SET_WAITER` (`wt-03/.../tickets.service.ts:656-665`).
  - Masa Birleştir — **PLANLI (POS-4)** — `MERGE` plan:543.
  - Para Çekmecesini Aç — **PLANLI (POS-8)** — KP-76 §5:1005 (POS-6, POS-8), plan:690 ve :792.
  - Müşteri Sayısı Tanımla — **PLANLI (POS-3, wt-03'te kodlu)** — `SET_INFO guestCount`.
  - Adisyon notu (fiş düzeyi not) — **EKSİK** — main'de yalnız kalem notu (`SET_NOTE` kalem). Planda adisyon notu yazılı değil (`grep "adisyon notu"` boş). Plan eksiği.
  - Loyalty Kullan — Barkod Okut — **KISMİ** — `CustomerDialog.tsx` telefon ya da kart koduyla üye bağlar (`SET_CUSTOMER`, `tickets.service.ts:428-446`; e2e `pos-quick-sale.e2e-spec.ts:113`). Barkod okuyucu ürün ekleme için dinleniyor (`useBarcode.ts`), müşteri kartı için ayrı okutma yok. Ödül kullanma yok: PLANLI (POS-5) plan:598, 623.
- Bizdeki fazlası (kodda):
  - Müşteri numarası maskeli gösteriliyor ("0532 *** ** 67"), ham telefon saklanmıyor (`schema.prisma` PosTicket `customerRef/customerLabel`).
  - Bekletme ve "Bekleyenler" çekmecesi (`TicketsDrawer.tsx`; test `PosScreen.test.tsx:513`).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) Adisyon notu (mutfak fişine ve fişe basılır).
  - (2) Sadakat kartı barkodu/QR'ı okutunca müşteri bağlansın: barkod önekiyle ayırt et.
  - (3) Ödül kullanımı tek dokunuş ("Ödül var: 1 kahve").
  - (4) Taşıma/birleştirme "Geri al" (K pos/12:94).
- Kullanılabilirlik:
  - Müşteri düğmesinin aria-label'ı durumu söylüyor (`TicketPanel.tsx:101`).
  - Müşteri penceresi form + hata Alert'i (`CustomerDialog.tsx`).
  - Masa işlemleri için ekran yok (main).

##### D·E3 Taşıma / birleştirme akışı
- Kaynak: K pos/12:40-43, 75; K pos/10:31; K pos/07:36-37.
- Kardo özellikleri ve bizdeki durum:
  - Masa Taşı: sarı şerit ("İşlemden Vazgeç" / "Bu masaya taşı"), "Masa taşındı" bildirimi — **PLANLI (POS-4)** — plan:534, 543.
  - Birleştirme: hedef yalnız açık masalar — **PLANLI (POS-4)** — plan:548 kabul "birleştirmede kalemler ve ödemeler kaybolmaz".
  - Ürün taşıma, boş masada yeni adisyon — **PLANLI (POS-4)** — plan:534-535.
  - Kilit/devralma ile etkileşim, "masa devralındı" bildirimi — **PLANLI (POS-3, wt-03'te kodlu)** — `POST /pos/tickets/:id/lock|unlock` (`wt-03/.../pos.controller.ts:522-529`), `POS_TABLE_TAKEOVER`.
- Bizdeki fazlası (kodda): yok (main).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) Geri al (10 sn).
  - (2) Taşıma/birleştirme olay günlüğü ve mutfak fişi.
  - (3) Birleştirmede kısmi ödemeli adisyon koruması (test `pos-merge-move`).
  - (4) Sürükle-bırak taşıma (masa planında).
- Kullanılabilirlik: ekran yok.

##### D·E4 Fiyat değişikliği (satış ekranında)
- Kaynak: K pos/10:50; K pos/07:27; K pos/06:29.
- Kardo özellikleri ve bizdeki durum:
  - Adisyonda kalem fiyatını değiştirme (yetkili) — **PLANLI (POS-4)** — `PRICE_OVERRIDE` plan:544; `POS_PRICE_OVERRIDE` plan:329.
  - Açık fiyatlı ürün (dinamik fiyat) — **PLANLI (POS-4)** — plan:571-572.
- Bizdeki fazlası (kodda): yok.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) Fiyat düşürme eşiği onaya (Kardo 7 işleminden biri).
  - (2) Fiyat artırma ayrı izin.
  - (3) Rapora eski/yeni/sebep (R2).
- Kullanılabilirlik: ekran yok.

##### D·E5 Kampanya seçimi (satış ekranında)
- Kaynak: K pos/10:50 ("kampanya seçiniz").
- Kardo özellikleri ve bizdeki durum:
  - POS'ta adisyona elle kampanya seçme — **EKSİK** — plan promosyonu otomatik motor olarak yazıyor (plan:571-575). Personelin elle kampanya seçmesi (otomatik olmayan/kuponlu kampanya) yazılı değil. Plan eksiği.
- Bizdeki fazlası (kodda): yok.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) Promosyona "elle uygulanır" bayrağı ve POS'ta kampanya listesi (yalnız koşulu tutanlar etkin, tutmayanlarda "neden" metni).
  - (2) Kupon kodu.
- Kullanılabilirlik: ekran yok.

##### D·E6 Adisyon iptali (çöp kutusu)
- Kaynak: K pos/12:54, 77 (`DELETE receipts/:id`); K pos/07:8.
- Kardo özellikleri ve bizdeki durum:
  - Tüm kalemleri tek onayla silme, adisyonu iptal — **VAR** — "Temizle" (`TicketPanel.tsx:288`) + onay penceresi (`SaleScreen.tsx:556-562`); kalemler tek tek `REMOVE_LINE`, ardından `DISCARD` (`tickets.service.ts:472-476`; adisyonda kalem varken `409 POS_TICKET_NOT_EMPTY`); test `PosScreen.test.tsx:528` "Temizle kalemleri tek tek çıkarır, sonra boş adisyonu iptal eder".
  - Kısmi ödemeli adisyonda iptal — **PLANLI (POS-4)** — `VOID_TICKET` plan:544; kapandıktan sonra iptal plan:536. Bugün kısmi ödeme olmadığı için durum doğmuyor.
- Bizdeki fazlası (kodda):
  - Kalemsiz adisyonun satış kaydı ve stok düşümü geri alınıyor: e2e `pos-quick-sale.e2e-spec.ts:219` "kalemi kalmayan açık adisyonun satış kaydı ve stok düşümü geri alınır".
  - Ödenmiş adisyon silinemiyor: PAY sonrası durum PAID, komut kabul edilmiyor.
- Bugün kazanan: **Kardo** (kural gereği). Kardo'nun adisyonu silme maddesi VAR, üstüne ödemeli adisyon koruması ve stok geri alımı görünür fazlası var. Ama kısmi ödemeli adisyon iptali (`VOID_TICKET`) PLANLI. Kardo'da bu davranış "uyarısız silme" (K pos/12:54), yani bir zayıflık; o madde sayılmasa blok **biz** olurdu.
- Kazanmak için iş:
  - (1) `VOID_TICKET` sebep zorunlu + eşik onayı.
  - (2) Ödemeli adisyonda iptal yerine "iade" akışına yönlendir (K pos/12:95).
- Kullanılabilirlik:
  - Temizle onay penceresi aria-labelledby'lı (`SaleScreen.tsx:556`).
  - Kalemsizse onay sormadan iptal (`:497`).
  - "Temizle" dar ekranda outlined düğme.

##### D·E7 Ödeme ekranı (tuş takımı, 1/2…1/n, kalem bazlı bölme, Seçilen/Ödenen/Kalan/Toplam, ödeme geçmişi, kalan 0'da masa kapanır, payAllWithPm)
- Kaynak: K pos/12:45-52, 76-77; K pos/13:40, 88; K pos/10:33-37.
- Kardo özellikleri ve bizdeki durum:
  - Ekranda sayı tuş takımı — **VAR** (POS-5 ile güncellendi) — `payment/Keypad.tsx`. Önceki not: tutar alanı `inputMode: 'decimal'` (dokunmatikte sistem sayı klavyesi) ve hızlı tutar düğmeleri (`PaymentDialog.tsx:81-111`). Ekran içi tuş takımı yok. wt-03'te "ekran klavyesini gizle" ayarı var (`settings.ts:74`), tuş takımı yok. Plan POS-5'te tuş takımı yazılı değil (yalnız POS-1b kg girişi için plan:406). Plan eksiği.
  - 1/2, 1/3, 1/4, 1/n kesirli bölme — **VAR** (POS-5 ile güncellendi) — `Keypad.tsx` + `SET_SPLIT`; `split.ts` `equalShare`; test `PaymentScreen.test.tsx` "1/2 bölme en çok 4 dokunuşla". Önceki not: plan:593 "hesap bölme (eşit…)", kabul "kalan kuruş son parçaya" :609.
  - Kalem bazlı bölme (ödenen kalem soluk/üstü çizili) — **VAR** (POS-5 ile güncellendi) — `PaymentScreen.tsx` kalem listesi, `SplitPanel.tsx`; test "kalem bazlı: … ödenen kalem soluk, 'Ödendi' ve seçilemez". Önceki not: plan:593 "kaleme göre"; `PosTicketSplit` :601.
  - Seçilen / Ödenen / Kalan / Toplam satırı — **VAR** (POS-5 ile güncellendi) — `PaymentScreen.tsx`. Önceki not: plan:594 "kısmi ödeme ve kalan", :642-643.
  - Ödeme geçmişi (kısmi ödemeler "Başarılı") — **VAR** (POS-5 ile güncellendi) — `PaymentHistory.tsx`. Önceki not: plan:601-602 ödeme durumu. Bugün `PaidScreen` yalnız son ödemeyi gösteriyor (`PaymentDialog.tsx:161`).
  - Kalan sıfırlanınca masa kendiliğinden kapanır — **VAR** (POS-5 ile güncellendi) — `payments.ts` `finishTotals` (`autoCloseOnPaid`) + `closeTableOnPay`. Önceki not: hızlı satışta ödeme adisyonu kapatıyor (`tickets.service.ts:468` `status: 'PAID'`). Masa kapanması wt-03 `closeTableOnPay` (`settings.ts:58`). Kısmi ödemeyle kalan sıfırlanma POS-5.
  - Tek dokunuşla tam ödeme (`payAllWithPm`) — **VAR** — yöntem düğmeleri doğrudan tam tutarla ödeme penceresini açar (`TicketPanel.tsx:248-275`, `onPay(m)`), F8 nakit / F9 kart (`SaleScreen.tsx:419-428`). Pencere boşsa tam tutar alınır (`PaymentDialog.tsx:42, 90`). Test `PosScreen.test.tsx:301` (nakit öde), `:480` (F9). Kardo: "Ödeme Al" → yöntem; biz: yöntem → Enter.
  - "Ödeme alındı ama masa kapatılamadı" durumu — **VAR** (POS-5 ile güncellendi) — kalan 0 ve kapanmamış adisyon açık kalır, adisyon panelinde "Adisyonu kapat" (`CLOSE`; `TicketPanel.tsx` `onCloseTicket`); test "kalan 0 ve otomatik kapanış kapalı: 'Adisyonu kapat' CLOSE gönderir". Önceki not: plan:645-646.
- Bizdeki fazlası (kodda):
  - Ödeme sonrası tam ekran para üstü (96 px) ve Enter ile yeni satış (`PaymentDialog.tsx:159-191`).
  - Ağ hatasında aynı `clientOpId` ile yeniden deneme (test `PosScreen.test.tsx:439`).
  - 409 sürüm çatışmasında sunucu adisyonu alınıyor (`:418`).
  - Eşzamanlı iki komutta biri 409 (e2e `pos-quick-sale.e2e-spec.ts:235`).
- Bugün kazanan: **Kardo**. Bölme, kısmi ödeme ve geçmiş yok.
- **POS-5 sonrası (pos/05-odeme):** kazanan **Kardo** (değişmedi). Bütün bu blok maddeleri VAR; §7.2.1 "varsayılan tutar ayarı" da VAR (`defaultPaymentAmount`). Kalan tek madde §6.2 "taslak ya da bekleyen marş varken ödemeye geçilmez": taslak şartı VAR (`payRequiresSaved`, 409 `POS_DRAFT_LINES`), bekleyen marş şartı PLANLI (POS-6). Fazla: kişi ve kalem bazlı kısmi adet, "bölme bitti" bildirimi, bahşiş, dokunuş ölçütleri testte (tam nakit 2, 1/2 bölme 4).
- Kazanmak için iş:
  - (1) POS-5 bölme ekranı: kesir + kalem + kişi. Kalan kuruş son paya (Kardo'da belirsiz, K pos/12:96); özellik tabanlı test `split.spec.ts` (plan:611).
  - (2) Ekran içi tuş takımı (dokunmatik kasada sistem klavyesine bağımlılık kalmasın).
  - (3) Ödeme geçmişinde satır silme yetkili + sebepli (`POS_PAYMENT_VOID`).
  - (4) Ölçüt: tam nakit ödeme 2 dokunuş (bugün: yöntem + Enter; korunmalı), kesirli 1/2 bölme ≤ 4 dokunuş.
- Kullanılabilirlik:
  - Pencere `aria-labelledby` (`PaymentDialog.tsx:62`). Tutar `aria-label="Ödenecek tutar"`, para üstü `aria-live="polite"` (`:74, 117`).
  - Esc/Enter kısayolları görünür `Kbd` ile (`:135-148`).
  - Düğmeler 52–56 px (`PaymentDialog.tsx:107, 135, 143`; `TicketPanel.tsx:263`); dokunmatik için yeterli.
  - Gönderirken "Ödeme alınıyor…" ve düğmeler kilitli (`:147`). Hata pencerede Alert ile kalır (`:128-132`).
  - Dokunuş sayısı: nakit tam tutar biz 2 (Nakit + Enter) + 1 (Yeni satış). Kardo 3–4 (Ödeme Al → Nakit → hızlı/Tamamla).

##### D·E8 Nakit penceresi (para üstü, 100/150/200 hızlı)
- Kaynak: K pos/12:48; K pos/04:13.
- Kardo özellikleri ve bizdeki durum:
  - Tutar, Para Üstü, Ödenecek Tutar — **VAR** — `PaymentDialog.tsx:72-120`; test `PosScreen.test.tsx:301` "para üstü görünür".
  - 100/150/200 hızlı düğmeleri — **VAR** — `cashSuggestions(total)` tam tutar + üste yuvarlanmış 4 öneri (`lib/pos.ts:449-458`; `PaymentDialog.tsx:96-111`). Sabit 100/150/200 yerine tutara göre (ör. 152,50 → Tam, 155, 160, 200).
  - "Ödemeyi Tamamla" — **VAR** — `PaymentDialog.tsx:138-149`.
  - Eksik nakitte engel — **VAR** — `short` doğrulaması (`:44, 90`), sunucuda `POS_TENDERED_SHORT` (`tickets.service.ts:462`).
- Bizdeki fazlası (kodda):
  - Tutara göre akıllı öneriler (`lib/pos.ts:449`).
  - Eksik tutarı söyleyen yardım metni (`:90`).
  - Ödeme sonrası tam ekran para üstü.
  - Klavyeyle tam akış (Enter).
- Bugün kazanan: **biz**. Kardo maddelerinin hepsi VAR, üstüne görünür fazlalar var.
- **POS-5 sonrası (pos/05-odeme):** kazanan **biz** (değişmedi). POS-5 fazlası: kısmi nakitte "kalan X kalacak" ve alınanla kısmi ödeme (`PaymentDialog.tsx`), alınan ve para üstü ödeme satırına yazılır.
- Kazanmak için iş (korumak):
  - (1) Kısmi nakitte (POS-5) aynı pencere "bu ödeme" ve "kalan"ı birlikte göstersin.
  - (2) Yöntem bayrağı "para üstü hesaplayıcı göster" (KP-65) kapalıysa sade pencere.
  - (3) "Ödemeden sonra çekmeceyi aç" (POS-6/8).
- Kullanılabilirlik:
  - Hızlı tutarlar `role="group" aria-label="Hızlı tutarlar"`, her düğmenin aria-label'ı ("Tam tutar …", "… alındı"; `:96, 106`).
  - Para üstü 48 px, aria-live. Seçilen hızlı tutar "contained" ile vurgulanıyor.

##### D·E9 Diğer ödeme türleri (kart, ödenmez, mobil, online, kapıda, Halkbank QR, bahşiş, iade)
- Kaynak: K pos/12:47; K pos/10:38-42, 49; K pos/04:6-14; K pos/07:29.
- Kardo özellikleri ve bizdeki durum:
  - Kredi kartı — **VAR** — `CARD` türü, "Onaylandı, kapat" (`PaymentDialog.tsx:122-126, 147`); e2e `pos-quick-sale.e2e-spec.ts:209`. Cihaz entegrasyonu yok (Kardo web'de de ÖKC'siz).
  - Yemek kartı (Multinet/Sodexo) — **VAR** — `MEAL_CARD` (`schema.prisma:1633`; `PaymentDialog.tsx:124`).
  - Ödenmez — **VAR** (POS-5 ile güncellendi) — `UNPAID` türü, `POS_UNPAID`, sebep zorunlu; ciroda 0, ikram raporunda liste değeriyle; e2e `pos-unpaid`. Önceki not: `POS_UNPAID` plan:621-622, kabul :630.
  - Mobil ödeme — **VAR** (POS-5 ile güncellendi) — `MOBILE` türü ve `terminalType`; e2e `pos-payments` "yemek kartı sağlayıcısı ve mobil ödeme". Önceki not: plan:619 "mobil". Bugün enum'da MOBILE yok.
  - Online ödendi — **VAR** — `ONLINE` türü (`schema.prisma:1633`, `lib/pos.ts:12` "Online / paket platformu"). Paket siparişine bağlı "online ödendi" akışı POS-7.
  - Kapıda ödeme — **PLANLI (POS-7)** — plan:642-644 "(POS-7 paketle)". (POS-5 ile güncellendi: §6.1 ile E·S-03'e taşındı; bu blokta sayılmaz.)
  - Halkbank QR (banka QR) — **KISMİ** (POS-5 ile güncellendi) — akış var (BANK_QR kanalı, QR görseli `qrSvg`, yoklama, 60 sn'de `QR_TIMEOUT`, iptal; `card-terminal.ts`, `tickets.service.ts` `checkPayment`; e2e `pos-payment-concurrency` "banka QR…"), ama yalnız sahte sürücüyle: gerçek banka QR sağlayıcısı yok. Önceki not: plan:644 "banka QR ödemesi sağlayıcı arayüzünde yer tutucu".
  - Bahşiş — (§6.1 ile Kardo maddesi olmaktan çıktı; POS-5 ile güncellendi: bizde VAR, fazla) — plan:595.
  - İade — **VAR** (POS-5 ile güncellendi) — `REFUND` (tam/kısmi, onay kuralı `REFUND`, RETURN satış kaydı, stok ve sadakat geri); e2e `pos-refund`. Önceki not: plan:597-598, `Sale.type RETURN` :603; test `pos-refund` :612.
  - Loyalty Ödeme (sadakat ödemesi) — **VAR** (POS-5 ile güncellendi) — §6.1'e göre "sadakatle kullanılamayan yöntem bayrağı": `loyaltyAllowed`, 422 `METHOD_NOT_LOYALTY`; sadakatle ödeme `loyalty-pay.ts`; e2e `pos-loyalty-pay`. Önceki not: plan:623.
- Bizdeki fazlası (kodda): ödeme yöntemlerinin kasa kapanışı kalemine bağlanması (`PosPaymentMethod.closingLineId`, `schema.prisma` PosPaymentMethod), F8/F9 kısayolları.
- Bugün kazanan: **Kardo**.
- **POS-5 sonrası (pos/05-odeme):** kazanan **Kardo** (değişmedi). Banka QR yalnız sahte sağlayıcıyla (KISMİ); "Kapıda ödeme" §6.1 ile E·S-03'e taşındı. §6.2 ve §7.2.1 maddeleri VAR: bekleyen kart ödemesi 10/90 sn (`TerminalWait.tsx`; gerçek cihaz POS-9), ödenmez yalnız yetkiyle görünür, iade = ödeme silme + cihazda iade (onaylı), personel alımı QR'la (`StaffPurchase.tsx`, `/m/puanim/onay/:token`). Fazla: bahşiş ve dağıtımı, bekleyen ödemeler listesi ve gerçek iptal, ödeme silme ile iade ayrı belgeler.
- Kazanmak için iş:
  - (1) Yöntem iki katman (tür + sağlayıcı; plan:618-620). Yeni yemek kartı yapılandırmayla eklenir.
  - (2) Bahşiş personele dağıtım kuralı (K pos/04:37). Kartla bahşişin kasa kapanışına etkisi.
  - (3) İade stok ve sadakati geri alır (plan:610).
- Kullanılabilirlik: var olan yöntem düğmeleri 56 px, 2 sütunlu ızgara, tek sayıda yöntemde son düğme tam genişlik (`TicketPanel.tsx:249-268`). Yöntem yoksa yönlendirici metin (`:277-279`).

##### D·E10 Cari ekranı (`/running_accounts`)
- Kaynak: K pos/11:61-62; K pos/10:28; K pos/13:61.
- Kardo özellikleri ve bizdeki durum:
  - POS'ta cari listesi (Ad Soyad, Telefon, Cari bakiye), arama, Geri — **VAR** (POS-5 ile güncellendi) — ⋮ › Cari hesaplar (`apps/web/src/pages/pos/payment/AccountsScreen.tsx`), `GET /pos/accounts` (`POS_ACCOUNT_MANAGE`); e2e `pos-account-limit` "cari ekranı POS_ACCOUNT_MANAGE ister". Önceki not: plan:626-627 `POS_ACCOUNT_MANAGE`. Ekran açıkça yazılı değil ama yetki ve cari ödeme planlı.
  - Müşteri başına detay (`/running_accounts/:customerId`) — **VAR** (POS-5 ile güncellendi) — `GET /pos/accounts/:id` (hareketler, fişe bağlı). Önceki not: aynı.
- Bizdeki fazlası (kodda): panelde cari kart ve ekstre (P8, P9).
- Bugün kazanan: **Kardo**.
- **POS-5 sonrası (pos/05-odeme):** kazanan **biz**. Maddeler VAR; §6.2 "cari tahsilat (5 yöntem)" da VAR (`POST /pos/accounts/:id/collect`, `accounts.ts` `COLLECT_METHODS`; e2e "tahsilat beş yöntemle…"). Fazla: ekran yetkili (Kardo'da rota korumasız), limit rozeti, vadesi geçmiş borç, ödeme ekranında cari seçimi ve "Yetkili onayıyla yaz".
- Kazanmak için iş:
  - (1) Ödeme ekranında "Cariye yaz" → müşteri ara (ad/telefon) → limit rozeti.
  - (2) POS'ta tahsilat (cari bakiyesinden nakit al) ve kasa kapanışına "cari tahsilat".
- Kullanılabilirlik: ekran yok.

##### D·E11 Kasa kapanışı ekranı (POS içinde)
- Kaynak: K pos/11:34-38; K pos/12:56-61, 78; K pos/10:9, 72.
- Kardo özellikleri ve bizdeki durum:
  - Açılış tutarı, Nakit, Kredi kartı, Mobil ödeme + ekran tuş takımı — **PLANLI (POS-8)** — plan:766-770, 786-788. Panelde karşılığı VAR (S5); POS'ta ekran yok.
  - Küpür sayım tablosu (1–200 ₺) — **PLANLI (POS-8)** — plan:786-787 (0,05–200 ₺). Panelde VAR (`finance.ts:98`).
  - Gider listesi + Gider Ekle (solda) — **PLANLI (POS-8)** — plan:805-806.
  - Açık masa uyarısı (engellemez) — **PLANLI (POS-8)** — plan:770-773 "açık adisyon varken gün kapanmaz (ya da yetkiliyle devredilir)". Panel kapanışında da yok (S5).
  - Yazdır — **PLANLI (POS-8)** — plan:807 "X/Z fişi POS-6 rapor şablonuyla"; kapanış fişi yazdırma açıkça yazılı değil.
  - Kapanış sonrası PIN ekranına dönüş — **PLANLI (POS-8)** — planda yazılı değil. POS-1 PIN kabuğu var (`PinScreen.tsx`), ama kapanış sonrası davranış tanımsız. Plan eksiği (küçük).
- Bizdeki fazlası (kodda): panel kapanışının kör beyanı, onay akışı ve kuruş küpürleri (S5).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) POS'ta kör sayım. Kardo'da beklenen–sayılan fark yok (K pos/12:60); bizde sayım kaydedildikten sonra yöntem başına fark + zorunlu fark nedeni (`422 REASON_REQUIRED`, plan:798).
  - (2) Açık adisyon varken gerekçe ya da devretme.
  - (3) Ölçüt: kasa kapanışı ≤ 2 dk, POS toplamlarıyla panel kapanışı birebir (plan:772).
- Kullanılabilirlik: ekran yok (POS). Panel karşılığı için S5'e bakın.

##### D·E12 Giderler ekranı (POS)
- Kaynak: K pos/11:40-41; K pos/10:73.
- Kardo özellikleri ve bizdeki durum:
  - Gider tablosu (Açıklama, Tutar, Oluşturan, Zaman, İşlem) — **PLANLI (POS-8)** — plan:805-806. Panelde VAR: `/panel/finans/giderler` (`routes.tsx:372`, `ExpensesPage.tsx`).
  - Gider Ekle: açıklama zorunlu, tutar, tuş takımı — **PLANLI (POS-8)** — aynı. Panelde VAR; vardiya sorumlusu yalnız kasadan ödenen gideri 2 gün geriye yazabiliyor (e2e `finance.e2e-spec.ts:336`).
- Bizdeki fazlası (kodda): panel giderinde kategori, ödeme kaynağı, fiş fotoğrafı/PDF (e2e `finance.e2e-spec.ts:263, 352`). Kardo POS'ta bunlar yok (K pos/11:41).
- Bugün kazanan: **Kardo**. POS'ta ekran yok.
- Kazanmak için iş:
  - (1) POS gider penceresi aynı `Expense` kaydına: kategori çipleri, "kasadan" sabit, kamerayla fiş fotoğrafı.
  - (2) Ölçüt: gider girişi ≤ 3 dokunuş + tutar.
- Kullanılabilirlik: ekran yok (POS).

##### D·E13 Raporlar ekranı (POS)
- Kaynak: K pos/11:47-51; K pos/07:33.
- Kardo özellikleri ve bizdeki durum:
  - Tarih-saat aralığı, varsayılan 05:00 → ertesi 05:00, Filtrele — **PLANLI (POS-8)** — `POS_REPORTS_VIEW` plan:795. Gün sınırı panelde VAR (şube kesim saati 0–12, `schema.prisma` Branch; `DayRulePage.tsx`). POS ekranının içeriği planda yazılı değil. Plan eksiği.
  - 10 kart: Toplam Ciro, Açık Masa Tutarı, Ürün Adedi, Ürün Tutarı, İkram, İptal-İade Adedi, İptal-İade Tutarı, İndirim, Ödeme Adedi, Ödeme Tutarı — **PLANLI (POS-8)** — yalnız "X raporu" olarak (plan:767-768, 795). Kart listesi yazılı değil.
  - Kategori kırılımı (oran, kategori, adet, fiyat) — **PLANLI (POS-8)** — aynı; yazılı değil.
  - Ödeme tipi kırılımı — **PLANLI (POS-8)** — aynı.
  - Yazdır — **PLANLI (POS-8)** — plan:807 (POS-6 rapor şablonu).
- Bizdeki fazlası (kodda): panel raporları POS satışlarını görüyor (S2, R7). Satış ekranından panele aynı alan adında geçiş (POS-1 `/satis` ve `/panel` aynı uygulama).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) POS raporlar ekranı: Kardo'nun 10 kartı + personel ve saat dilimi kırılımı (Kardo'da yok, K pos/11:51, 74).
  - (2) Kasiyerin kendi vardiyası varsayılan.
  - (3) "Açık masa tutarı" kartından açık adisyon listesine geçiş.
- Kullanılabilirlik: ekran yok.

##### D·E14 Kasa başlatma (açılış tutarı)
- Kaynak: K pos/10:71; plan KP-92 :301.
- Kardo özellikleri ve bizdeki durum:
  - POS'ta kasa başlatma, açılış tutarı girişi — **PLANLI (POS-8)** — plan:767, 805-808; kabul "kasası başlatılmamış terminalde nakit ödeme yerine 'kasayı başlat' açılır". Bugün nakit ödeme kasa açılışı olmadan alınıyor (`tickets.service.ts:448-470`).
- Bizdeki fazlası (kodda): panel kapanışında açılış önerisi (önceki kapanışta bırakılan tutar; `ClosingFormDialog.tsx:61-62`).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) Açılış tutarı önceki kapanışın "kasada bırakılan"ından önerilsin (panel mantığı yeniden kullanılır).
  - (2) Açılış farkı uyarısı (önceki bırakılanla ≠).
  - (3) Kasiyer bazlı oturum (vardiya devri; plan:767-768).
- Kullanılabilirlik: ekran yok.

##### D·E15 X / Z raporu
- Kaynak: K pos/10:74; K pos/11:51; K pos/08:17.
- Kardo özellikleri ve bizdeki durum:
  - X raporu (anlık) — **PLANLI (POS-8)** — plan:768 `/pos/reports/x`.
  - Z raporu (gün sonu) — **KISMİ** — ÖKC Z raporu ile mutabakat panelde VAR (`PosHubPage.tsx:944-1060`, `PosDayClose` `schema.prisma:2939`; Z girişi `:1152-1178`). Bizim POS'un kendi Z kaydı PLANLI (POS-8) plan:769-770 "Z kaydı (`PosDayClose`)".
  - X/Z fişi yazdırma — **PLANLI (POS-8)** — plan:807.
- Bizdeki fazlası (kodda): Z ile satış farkının gün gün mutabakatı ve "en büyük fark" özeti (`posHubInsights.ts:16-33`).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş:
  - (1) X raporu vardiya/kasiyer bazlı.
  - (2) Z kapanışı tek sihirbazda: açık adisyon, bekleyen ödeme, entegrasyonsuz kapatılan ödeme, tutarı tutmayan fiş kontrol satırları (plan:793-794).
  - (3) Z alındıktan sonra o iş gününe satış yazılamaz (`409 DAY_CLOSED`).
- Kullanılabilirlik: ekran yok (POS). Panel Z mutabakatı tablolu, durum rozetli (`PosHubPage.tsx:972`).

---

#### Plan eksikleri (docs/pos-plan.md'de POS-4/5/8 kapsamında yazılı olmayan Kardo maddeleri)

main ve wt-03 kopyalarının ikisinde de yok (wt-03 daha eski olduğu için ayrıca daha da eksik).

1. **`K pos/11`, `K pos/12`, `K pos/13` bulguları plana hiç işlenmemiş.** Plan yalnız `K pos/10`'a kadar (KP-85…95). Aşağıdaki maddelerin çoğu buradan:
   - POS-5 için `payAllWithPm` (K pos/13:40, 88).
   - POS-4 için `pos_action_requests` (K pos/13:44, 89).
   - POS-8 için `register_closing_banks`, `register_opening_logs`, `receipts/amount_mismatches` (K pos/13:90).
2. **POS-4:**
   - Kalem menüsünün tam listesi (İkram, İptal, Atık, İndirim Tutar/Yüzde/Ön tanımlı, Ürünleri Taşı; K pos/12:31).
   - Gruplu satırı tek adetlere açma (K pos/12:36).
   - **İndirimi kaldırma/değiştirme** (Kardo'nun zayıflığı; K pos/12:93).
   - **Taşıma/birleştirmede "Geri al"** (K pos/12:94).
3. **POS-4:** satış ekranında **elle kampanya seçimi** ("kampanya seçiniz", K pos/10:50). Plan yalnız otomatik motor yazıyor.
4. **POS-4:** kampanya ve indirim türü için **arşiv** ("Arşivi Göster", KK 02:65, 148) ve **aktif/pasif anahtarı** (Kardo'da yok, KK 02:259). Plan ikisini de yazmıyor.
5. **POS-4 / POS-3:** **adisyon (fiş) düzeyinde not** (K pos/12:38). Planda yalnız kalem notu var.
6. **POS-4:**
   - Kampanya önizleme simülatörü POS-4b sonrasına ertelenmiş (plan:1253-1254), ama Kardo'yu geçmek için gerekli (K pos/03:21).
   - Kalem satırında indirim rozeti ("-%10", K pos/12:32) kabul ölçütünde yok.
7. **POS-4 / POS-10:** onaycı **başına bildirim kanalı seçimi** (Boss / POS cihazı; K pos/07:16). Plan kanalları sayıyor, kişi başına seçimi yazmıyor.
8. **POS-5:** ödeme ekranının bileşenleri:
   - **ekran içi tuş takımı**;
   - **1/2…1/n kesir düğmeleri**;
   - **Seçilen/Ödenen/Kalan/Toplam satırı**;
   - **ödeme geçmişi paneli**;
   - **ödenen kalemin soluk/üstü çizili gösterimi** (K pos/12:46-52).
   - Plan "hesap bölme (eşit, kişiye, kaleme göre)" der ama ekran ayrıntısı ve kabul ölçütü yok.
9. **POS-5:** "**tek dokunuşla tam ödeme**" (`payAllWithPm`) planda yok. Bizde POS-1'de karşılığı var; POS-5'te bölme ekranı eklenirken korunması kabul ölçütüne yazılmalı.
10. **POS-5:** panelden **"Adisyonu Kapat"** (KP-70 :272'de var, POS-5 gövdesi :598-599'da yalnız ödeme ekleme ve kalem kaldırma). Kalem kaldırmada Kardo'nun **14 gün** sınırı ve geri alma (KK 05:37) planda yok.
11. **POS-5:**
    - **Sadakat indiriminin kalemlere dağıtılması ve "Loyalty Ürünleri" raporu** (ESL 240; KK 12:102-116) gövdede yok; yalnız §5.1 tablosunda.
    - **"Puan ile Satışlar" raporu** (ESL 285) gövdede yok; yalnız §5.1 tablosunda.
    - **"Personel tüketimi" raporu / İkram ve Personel — Personel sekmesi** (ESL 283) gövdede yok; yalnız §5.1 tablosunda.
12. **POS-5:**
    - Personel ürün puanları sayfasının ayrıntısı ("Kategoriye Uygula" toplu, satır içi kayıt; KK 01:215-234) yok.
    - **"Personel ücretsiz ekstra ürün alamaz"** ayarı yalnız KP-64'te; POS-5 gövdesinde yok.
13. **POS-5:** POS'ta **cari ekranı** (`/running_accounts` liste + müşteri detayı, K pos/11:61-62). Planda yetki ve ödeme türü var, ekran yok.
14. **POS-5:** müşteri **sadakat kartını barkodla okutma** ("Loyalty Kullan — Barkod Okut", K pos/12:38).
15. **POS-8:** POS **Raporlar ekranının içeriği**:
    - 05:00 gün sınırı varsayılanı;
    - 10 özet kartı;
    - kategori ve ödeme tipi kırılımı;
    - Yazdır (K pos/11:47-50).
    - Plan yalnız "X raporu" ve `POS_REPORTS_VIEW` diyor.
16. **POS-8:** POS kasa kapanışı ekranında:
    - **açık masa uyarısı** (plan "gün kapanmaz" diyor, ama kasa kapanışı uyarısı/engeli ve listelenen masa adları yazılı değil);
    - **kapanış fişini yazdırma**;
    - **kapanıştan sonra PIN ekranına dönüş** (K pos/11:36-37; K pos/12:61).
    - Panel kapanışında da açık adisyon uyarısı kodu yok (`finance.ts:429`).
17. **POS-8:** kasa kapanışında **banka kırılımı** (`register_closing_banks`, K pos/13:48). Panelde ödeme kalemiyle karşılanıyor; POS kasa oturumunda nasıl olacağı yazılı değil.
18. **POS-1 → POS-4 bağı:** POS-1'in bugünkü `REMOVE_LINE` kaldırmaları satış kaydına `removedItems` olarak yansımıyor (`mirror.ts:69`). Plan POS-4'te yalnız yeni komutlar için `SaleRemovedItem` yazıyor (plan:542). Bugünkü kaldırmanın rapora yansıması açıkça bir aşamaya bağlanmalı.
19. **Yetkiler:** "**Ödeme alabilir**" kişi yetkisi (K pos/07:25; KK 04:69). Plan listesinde (plan:326-336) yok; wt-03'te yalnız terminal rolü düzeyinde.
20. **Yetkiler:** "Yeni siparişlerde bildirim" ve "Kardo ödeme bildirimlerini alabilir" kişi tercihleri (K pos/07:40) hiçbir aşamada yok.
21. **Belge çelişkisi:**
    - ESL:39 Personel İndirimleri'ni POS-9, plan §5.1:1043 POS-5'e bağlıyor.
    - ESL:240 Loyalty Ürünleri'ni POS-1/POS-6, plan §5.1:1092 POS-5'e bağlıyor.
    - ESL:32 POS-4 diyor, plan POS-10 (ekran) + POS-4 (kayıt) diyor.
    - Planın kaydı tutarlı. ESL güncellenmeli.
22. **wt-03/docs/pos-plan.md eski:** main'deki `K pos/10` eklerinin (KP-85…95, POS-4/5/8 ek paragrafları plan:642-648, :805-808) ve §5.1 tablosunun hiçbiri wt-03 kopyasında yok. POS-3 birleşirken plan dosyası çakışması beklenmeli.

---

#### Doğrulanamayanlar

- **Tarayıcıda bakılmadı.** Kullanılabilirlik notları yalnız bileşen kodu ve testlerden. Kontrast, gerçek dokunma alanı ve odak sırası ölçülmedi.
- **Kasa açma geçmişi:** Kardo'da sayfa yetkisizdi (K pos/08:3). Alanları bilinmiyor; madde listesi REA yol adından (K pos/13:48) ve plan KP-78'den.
- **POS Onay Talepleri sayfası:** Kardo'da yalnız süzgeç adları görüldü (K pos/07:19), sütunları görülmedi.
- **Kardo'nun "Kampanya seçiniz" penceresi:** yalnız paket mesaj adından (K pos/10:50); elle mi otomatik mi seçildiği doğrulanamadı.
- **Kardo'nun Halkbank QR, bahşiş, iade, cariye yazma, kart ödemesi:** canlı denenmedi (K pos/12:5, ozet:40). Maddeler paket mesajlarından.
- **Katalog fiyat değişikliğinin fiyat değişiklikleri raporuna yazılıp yazılmadığı** (R2 ikinci madde): main'de `PosMenuItemPrice` güncellemesinin `SalePriceChange` üretmediği yalnız rapor açıklamasından ("Kasada değiştirilen fiyatlar", `sales-depth.service.ts:106`) ve ESL:272 notundan çıkarıldı. Uçtan uca test bulunmadı.
- **S7 "Boss erişimi / Asistan erişimi":** 53. ve 56. aşama yetkileri ayrıntılı okunmadı; KISMİ sayıldı.
- **S8 WastesPage:** kullanılabilirlik ayrıntısı bu turda okunmadı (ESL'ye ve dosya varlığına dayanıldı).
- **P8 PartiesPage'de telefonla arama:** ad araması kodda görüldü. Telefonla arama ayrıca doğrulanmadı (ESL ve `LedgerParty.phone` alanına dayanıldı).
- **wt-01b ve wt-02b:** yalnız anahtar sözcük aramasıyla tarandı. POS-4/5/8 konusunda kod yok sonucu bu aramaya dayanıyor.
- **E6 oylaması:** Kardo'nun "kısmi ödemeli adisyonu uyarısız silme" davranışı bir özellik değil zayıflık. Yine de madde olarak PLANLI yazıldı ve kural gereği kazanan Kardo sayıldı. Yorum farkı olabilir.
- **S5 oylaması:** panel sayfası tek başına "biz" (bütün maddeler VAR + kör beyan, onay akışı). POS gün sonu bağı PLANLI olduğu için kural gereği "Kardo" sayıldı.

#### Özet sayılar

Sayım, dosyadaki madde satırlarından `grep` ile yapıldı.

- **Blok sayısı: 49**

  | Bölüm | Blok | Kapsam |
  |---|---|---|
  | Panel | 15 | P1–P15 |
  | ★ panel sayfası | 8 | S1–S8 |
  | ★ rapor | 8 | R1–R8 |
  | Ayar grubu | 3 | A1–A3 |
  | Satış ekranı | 15 | E1–E15 |

- **Madde sayısı: 195**

  | Durum | Madde |
  |---|---|
  | VAR | 43 |
  | KISMİ | 13 |
  | EKSİK | 5 |
  | PLANLI | 134 |

  PLANLI maddelerin aşamalara dağılımı (her madde tek aşamaya sayıldı):

  | Aşama | Madde |
  |---|---|
  | POS-4 | 54 |
  | POS-5 | 34 |
  | POS-8 | 25 |
  | POS-3 (kodu wt-03 dalında hazır, main'de yok) | 10 |
  | POS-10 | 9 |
  | POS-7 | 1 |
  | POS-9 | 1 |

- **Kazanan dağılımı: biz 1, berabere 0, Kardo 48.**
  - Tek "biz" bloğu E8 (Nakit penceresi).
  - Yoruma açık iki blok var. E6, Kardo'nun zayıflığı sayılan madde dışarıda bırakılırsa "biz" olur. S5 kasa kapanışı yalnız panel sayfası olarak değerlendirilirse "biz" olur.
- **En kısa yoldan "biz"e dönebilecek bloklar:**
  - POS-3 birleşmesiyle: R5, R6.
  - POS-3 birleşmesi ve POS-4 indirim yansıtması birlikte: S1.
  - POS-4 yansıtmasıyla (ikram, indirim, silinen kalem, zayi): R1, R3, R4, R7, S2.
  - Panel kapanışına açık adisyon uyarısı ve yazdırma eklenmesiyle, POS-8 bağı dışında: S5.
  - Tutarı hatalı fişlere tür ve uzlaştırma süzgeci eklenmesiyle: S4.
- **Plan eksikleri: 22 madde** (yukarıdaki liste). Bunların 15'i doğrudan POS-4, POS-5 ya da POS-8 gövdesine yazılmalı.


### 1.E POS-6, POS-7, POS-9, POS-10 sayfaları (bugünkü main)


Yalnız okundu. Kod: `main` = çalışma ağacı (HEAD `ef220f0`). Dallar yalnız ek bilgi olarak anıldı (POS-3 dalı `wt-03-masalar`); "VAR" yalnız main'deki koda verildi.
Plan: `docs/pos-plan.md` (main, 1252 satır; POS-6 650-712, POS-7 714-764, POS-9 810-860, POS-10 862-920). `wt-03-masalar/docs/pos-plan.md` (1101 satır) main'dekinden **eskidir**: `K pos/10` ekleri (KP-85…95) ve POS-6/7/9/10 "`K pos/10` ekleri" paragrafları yalnız main'de; plan atıfları main satır numarasıyla.

Ortak bulgular (her blokta tekrar yazılmadı):
- **Main'de POS-6/7/9/10 kodu yok.** `apps/api/src/pos/pos.controller.ts` uçları yalnız katalog, seçenek, menü, not, terminal, personel PIN, ödeme yöntemi, adisyon ve `POST /pos/tickets/:id/commands`; komutlar `ADD_ITEM, SET_QUANTITY, REMOVE_LINE, SET_CUSTOMER, PAY, DISCARD, UPDATE_LINE, SET_NOTE` (`pos.dto.ts:264`). Şemada `PosPrinter`, `PosStation`, `PosPrintJob`, `PosKitchenItem`, `PosFiscalDevice`, `PosFiscalDocument`, `PosDelivery`, `PosCustomer`, `PosAddress`, `PosExternalOrder`, `PosApproval` **yok** (`schema.prisma` `// ---- POS ----` 7012-7520). `grep -ril "printer|print_job|fiscal|ÖKC|courier|qr-menu|customer-display|escpos|receipt-template|waiter"` → api/web/kasa-ajani'de **sıfır** eşleşme.
- **Canlı olay altyapısı yok:** main'de `@Sse`, `text/event-stream`, `EventSource`, `WebSocket` hiç yok (KDS, numaratör, müşteri ekranı, onay güncellemesi, garson çağrısı için gerekir; plan POS-3'te SSE'yi kuruyor).
- `Station` modeli (`schema.prisma:4452`) **personel/vardiya istasyonu**dur (vardiya planı, `QuickShift.stationId`), mutfak istasyonu değil; POS-6 `PosStation` adıyla çakışmaz ama kullanıcıya iki "istasyon" kavramı gösterilmemeli.
- POS-3 dalında (birleşmedi) terminal rolleri `CASHIER, ORDER, CUSTOMER_DISPLAY, KDS, KIOSK, PRINT_BRIDGE`, köprü terminal `bridgeTerminalId`, ayarlar `orderBell`, `waiterCalls`, `waiterCallBell`, `layout PHONE` var (`wt-03-masalar/apps/api/src/pos/settings.ts:12-104`, `schema.prisma:7043-7049, 7652-7674`); bunlar yalnız ayar/rol, ekran ve davranış yok ("Diğerlerinin ekranı sonraki aşamalarda (POS-6/7/10)", `settings.ts:24`).

---

#### Panel sayfaları

##### E·P-01 Barkod Etiketleri (`/products/barcode-labels`)
- Kaynak: `KK ESL:62`; `KK yeni-panel/01-pos-menu.md:67, 264-269` (plan KP-75 atfı); plan `docs/pos-plan.md:281, 689-690, 1004`.
- Kardo özellikleri ve bizdeki durum:
  - Ürün seçip barkod etiketi basma — **PLANLI (POS-6)** — plan 689-690 "Etiket yazdırma (ürün etiketi, barkod etiketi A4 ve 60×40 mm PDF)"; kodda etiket üreten uç/ekran yok. Temel parçalar var: menü ürününde `barcode` (`schema.prisma:7105`), stok kartında çoklu barkod (`StockProductBarcode`, 4692-4725), PDF üretici `apps/api/src/pdf/pdf.ts`.
  - Etiket ölçüsü (A4 sayfa / 60×40 mm) — **PLANLI (POS-6)** — plan 689-690.
  - Etiket yazıcısına (yazıcı tipi "Etiket") doğrudan basım — **PLANLI (POS-6)** — plan 675 (tip termal/etiket/nokta vuruşlu); sürücü yok.
- Bizdeki fazlası: yok (kodda).
- Bugün kazanan: **Kardo** — etiket basımı kodda yok.
- Kazanmak için iş: şablonda fiyat, ad, barkod, KDV dahil fiyat, birim fiyat (₺/kg, Fiyat Etiketi Yönetmeliği alanı) alanları; çoklu seçimde ürün başına adet; son kullanılan ölçü işletmede hatırlanır (ESL 62 önerisi); fiyat değişen ürünler için "değişenleri bas" düğmesi (son basımdan beri fiyatı değişen ürünler, ölçüt: tek tıkla liste); A4'te 3×8 ve 60×40'ta 1 sütun düzeni birim testle anlık görüntü.
- Kullanılabilirlik: ekran yok.

##### E·P-02 Yazıcılar (+ arşiv) (`/pos-settings/printers`, `?show_archive=true`)
- Kaynak: `KK ESL:98-99`; `KK yeni-panel/03:27-49`; `KK yeni-panel/10:7-22`; `K pos/05:5-12`; `K pos/13:45` (`printers` +move).
- Kardo özellikleri ve bizdeki durum:
  - Yazıcı listesi (ad, tür, bağlantı; sıralanabilir sütunlar) — **PLANLI (POS-6)** — plan 663 `/panel/satis-ekrani/yazicilar`, 656 `PosPrinter`.
  - Tür: Yazıcı / Mutfak Ekranı (KDS) — **PLANLI (POS-6)** — plan 675.
  - Yazıcı tipi: termal fiş / etiket / nokta vuruşlu — **PLANLI (POS-6)** — plan 675-676.
  - Bağlantı Ethernet (IP:port) / USB (ad) — **PLANLI (POS-6)** — plan 676 (+ kasa ajanı).
  - Satır genişliği 48/42 — **PLANLI (POS-6)** — plan 676.
  - Varsayılan yazıcı rozeti, "Varsayılan yap" (KDS'te yok) — **PLANLI (POS-6)** — plan 677 "varsayılan".
  - Sürükle-bırak sıralama (klavyeyle de) — **EKSİK** — POS-6 bölümünde yazıcı sıralaması yazılı değil.
  - Arşivle / Arşivi göster / geri al — **EKSİK** — POS-6'da yazıcı arşivi yazılı değil (ESL 99 satırı plan §5.1 `:999` POS-6'ya bağlanmış ama aşama metninde yok).
  - Boş ad doğrulaması, "Yazıcı oluşturuldu" bildirimi — **PLANLI (POS-6)** — sayfanın kendisi plan 663.
- Bizdeki fazlası: yok (kodda). Kasa ajanı (`apps/kasa-ajani`) bugün yalnız satış dosyası okur; yazdırma yok (README "Kasa yazılımının dışa verdiği satış dosyalarını okur").
- Bugün kazanan: **Kardo** — sayfa yok.
- Kazanmak için iş: plandaki deneme çıktısı ve sağlık (plan 692-693) + şunlar: arşivlenen yazıcıya bağlı kategori/ürün listesi ve "yenisine taşı" (ESL 99 önerisi); son başarılı basım zamanı ve son hata sütunu; yazıcı düşünce yedek yazıcıya otomatik aktarma (plan 671-672) eşiği "2 başarısız denemeden sonra" gibi ölçülebilir; sıralama klavyeyle (Kardo'da var, bizde de olmalı).
- Kullanılabilirlik: ekran yok.

##### E·P-03 İstasyonlar (`stations` + `seed_defaults`)
- Kaynak: `K pos/13:45` (yalnız API yolu; ekran görülmedi).
- Kardo özellikleri ve bizdeki durum:
  - İstasyon kaydı (mutfak, bar …) — **PLANLI (POS-6)** — plan 651-652 "istasyon yönlendirmesi (ürün/kategori → istasyon)", 656 `PosStation`, `PosStationRoute`.
  - Hazır istasyonları tek tıkla oluşturma (`seed_defaults`) — **EKSİK** — planda yazılı değil.
- Bizdeki fazlası: `Station` (vardiya istasyonu, `schema.prisma:4452`) personel tarafında var; mutfak yönlendirmesiyle ilgisi yok (fazlası sayılmaz).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: POS-6'da işletme türüne göre hazır istasyon seti (kafe: Bar; restoran: Sıcak, Soğuk, Bar, Tatlı), kategori adlarından otomatik öneri ("İçecek" → Bar); istasyon başına hedef hazırlık süresi (plan 704) ve KDS'te istasyon süzgeci; vardiya `Station` ile adlandırma çakışmasını panelde ayırmak ("Mutfak istasyonu").
- Kullanılabilirlik: ekran yok.

##### E·P-04 Numaratör Ekranları (`/pos-settings/order-status-boards`)
- Kaynak: `KK ESL:100`; `KK yeni-panel/03:51-70`; `KK yeni-panel/10:24-51`; `K pos/05:34-35`; `K pos/13:50`.
- Kardo özellikleri ve bizdeki durum:
  - Liste (Ad, Tema, satır içi Aktif anahtarı, hazır kalma süresi, son bağlantı / "Henüz bağlanmadı") — **PLANLI (POS-6)** — plan 685-688.
  - Form: ad, tema (4 tema kartı), hazır kalma süresi 1–120 dk (vars. 10), ses, aktif — **PLANLI (POS-6)** — plan 686-687 (süre, tema, ses).
  - Önkoşul: en az bir KDS kaydı (sunucu doğrulaması) — **PLANLI (POS-6)** — KDS POS-6'da; önkoşul kuralı yazılı değil.
  - "Hızlı satışta ürün yazdır" kapalıysa uyarı kutusu + ayara bağlantı — **EKSİK** — planda bu uyarı yazılı değil (14 anahtarın tabloya dönüşmesi plan 683-685, uyarı yok).
  - ⋯ Bağlantıyı kopyala / yeni sekmede aç / bağlantıyı yenile (gizli anahtar) / sil — **PLANLI (POS-6)** — plan 687 "gizli bağlantı yenileme".
  - Boş durum (açıklama + ikinci ekle düğmesi) — **PLANLI (POS-6)** — sayfa plan kapsamında; boş durum metni yazılı değil.
- Bizdeki fazlası: benzer desen kodda var ama numaratör değil: kiosk eşleştirme (tek kullanımlık kod, anahtar yenileyince eski cihaz düşer) `apps/web/src/pages/kiosk/KioskPage.tsx`, e2e `apps/api/test/kiosk.e2e-spec.ts` ("yeni kod üretmek eski cihazın bağlantısını koparır"). Yeniden kullanılabilir; Kardo maddesini karşılamaz.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: TV bağlantısı için **karekod** (Kardo'da yok; ESL 100 önerisi) ve kiosk'taki eşleştirme kodu deseni; hangi KDS/istasyonu izleyeceği seçimi (Kardo'da yok, `KK 10:27`); numaraların hangi kanalları göstereceği (paket, gel-al, kiosk, hızlı satış) seçimi; "son bağlantı" 2 dk'dan eskiyse panelde kırmızı rozet; plan kabulü "KDS hazır → 2 sn içinde Hazır" (plan 695) korunur.
- Kullanılabilirlik: ekran yok.

##### E·P-05 Numaratör TV ekranı (gizli anahtarlı TV sayfası; ESL 101 ve 11.1 ek satırı 317)
- Kaynak: `KK ESL:101, 317`; `KK yeni-panel/10:48-49, 139`.
- Kardo özellikleri ve bizdeki durum:
  - Sırada / Hazırlanıyor / Hazır sütunları, tema, ses — **PLANLI (POS-6)** — plan 686-687 `/numarator/:anahtar`.
  - Hazır numaranın süre dolunca düşmesi — **PLANLI (POS-6)** — plan 695-696.
  - Gizli anahtarlı adres; pasif kayıtta tasarımsız "Not found" — **PLANLI (POS-6)** — plan 687 (gizli bağlantı); pasif/iptal edilmiş bağlantı durumu yazılı değil.
- Bizdeki fazlası: yok (kodda). Kiosk ekranında "Bağlantı düzelince QR kendiliğinden görünür" hata metni ve 20 sn'de bir yenilenen QR var (`KioskPage.tsx:56, 240`); numaratörde yeniden kullanılabilir desen.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: bağlantı kopunca "bağlantı yok" bandı ve kendiliğinden yeniden bağlanma (ESL 101); anahtar yenilenince eski ekranda "bağlantı değişti" sayfası (ESL 317); pasif ekran tasarımlı açıklama gösterir (Kardo düz 404); sesin ilk dokunuştan sonra açılması ekranda yazılı ("Sesi açmak için dokunun"); 1080p'de 3 metreden okunur yazı (≥ 8 vh rakam).
- Kullanılabilirlik: ekran yok.

##### E·P-06 Fiş Şablonları listesi + Rapor fişi editörü (`/pos-settings/receipt-templates`, `/<id>`)
- Kaynak: `KK ESL:102-103`; `KK yeni-panel/03:72-98`; `KK yeni-panel/10:53-70`; `K pos/05:14-15`; `K pos/13:46` (`receipt_templates`, `/preview`, `/schema`).
- Kardo özellikleri ve bizdeki durum:
  - Üç tür (Adisyon, Mutfak, Rapor) kartı, türe "+ Yeni Şablon" — **PLANLI (POS-6)** — plan 679-680 "adisyon, mutfak, rapor/Z".
  - Şablon satırı: ad, oluşturma zamanı, "Aktif" rozeti; ⋯ Düzenle/Kopyala/Sil (tek aktif şablon silinemez) — **PLANLI (POS-6)** — tasarımcı plan 679; kopyala/sil/aktif kuralı yazılı değil.
  - Editör: blok listesi, sürükle sırala, blok aç/kapa (üstü çizili) — **PLANLI (POS-6)** — plan 680.
  - Blok seçenekleri: hizalama, kalın, ters renkli başlık, yazı tipi (4), boyut 12–60, altına ayraç, alt boşluk — **PLANLI (POS-6)** — plan 680 (hizalama, kalın, boyut, ayraç); ters renk, yazı tipi, alt boşluk yazılı değil.
  - Canlı ön izleme (örnek veriyle) — **PLANLI (POS-6)** — plan 680-681.
  - Kayıt durumu göstergesi, "Varsayılana dön", Kaydet — **PLANLI (POS-6)** — plan 681 "kaydedilmemiş değişiklik uyarısı"; varsayılana dön yazılı değil.
  - Rapor fişi blokları: Başlık, Kategoriler, Ödeme Türleri, Özet (açık masa, ürün adedi, kg, ikram, iptal-iade, ödenmez, ödeme), Alt Metinler — **PLANLI (POS-6, POS-8)** — plan 680 "rapor/Z"; plan 806 "X/Z fişi POS-6 rapor şablonuyla".
- Bizdeki fazlası: işletme logosu ve vergi no kodda var (`schema.prisma:283, 288-291`), plan 681-682 "işletme bilgisi ve vergi no kendiliğinden dolar" bunun üstüne kurulabilir (Kardo'da elle yazılıyor, `KK 10:83`); bugün fiş yok, fazlası sayılmaz.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: ön izlemede **gerçek son adisyonla** görünüm (ESL 103); deneme çıktısı; sayfadan ayrılırken kaydedilmemiş değişiklik penceresi (Kardo'da yok, `KK 10:60`); şube başına etkin şablon (ESL 102); aktif şablonu açıkça seçme düğmesi (Kardo'da yok, `KK 10:59`); 42/48 sütunda metin çıktısının anlık görüntü testi (plan 700-701); sürükle tutamağının Türkçe erişilebilir etiketi (Kardo'da "Drag to reorder", `KK 10:70`).
- Kullanılabilirlik: ekran yok.

##### E·P-07 Adisyon fişi ve Mutfak fişi düzenleyicisi (ESL 314-315)
- Kaynak: `KK ESL:314-315`; `KK yeni-panel/10:72-93`.
- Kardo özellikleri ve bizdeki durum:
  - Adisyon fişi 11 blok: Adisyon No Bandı, Logo, Başlık Alanları (Masa, Tarih, Adisyon, Personel, Müşteri, WiFi), Ürün Tablosu (birim fiyat, seçenek, not), Toplamlar, Ödemeler, KDV Tablosu, Not, QR Kod (bağlantı + üst metin), Alt Metinler, İşletme Bilgileri — **PLANLI (POS-6)** — plan 288 KP-73 "adisyon (11 blok)" → POS-6 679; blokların tek tek adı aşama bölümünde yok.
  - Mutfak fişi 5 blok: Adisyon No Bandı, Başlık Alanları (büyük punto), Ürünler (seçenek, not, ürün ayracı; fiyat yok), Not, Alt Metinler — **PLANLI (POS-6)** — plan 679, 682 "mutfak şablonunda istasyon seçimi".
  - Fişte Wi-Fi bilgisi alanı — **EKSİK** — Wi-Fi şifresi planın hiçbir aşamasında yok (plan 301, 1020 yalnız "Wi-Fi zili").
  - Fişte QR kod bloğu (serbest bağlantı) — **EKSİK** — planda yazılı değil.
- Bizdeki fazlası: yok (kodda).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: mutfak fişinde **alerjen ve not ayrı, büyük puntolu blok** (ESL 315); marş numarası ve "2. MARŞ" bandı (plan 678 marş); iptal fişi şablonu (plan 652, Kardo'da tür olarak yok); adisyon fişinde QR'ın **e-Arşiv sorgu/geri bildirim bağlantısına** kendiliğinden dolması; Wi-Fi şifresi şube kaydından gelir (elle yazılmaz).
- Kullanılabilirlik: ekran yok.

##### E·P-08 Arka Ekran Slider (+ `kiosk_sliders`) (`/pos-settings/pay-screen-sliders`)
- Kaynak: `KK ESL:104`; `KK yeni-panel/03:100-114`; `K pos/05:37-38`; `K pos/13:50`.
- Kardo özellikleri ve bizdeki durum:
  - Görsel/video yükleme (görsel ≤ 2 MB, video ≤ 25 MB), gösterim süresi (sn, vars. 5) — **PLANLI (POS-6)** — plan 291 KP-71 "slayt (görsel ≤2 MB, video ≤25 MB)" → POS-6 688-689 "boşta slayt"; slayt yönetim sayfası ve dosya sınırları aşama bölümünde yazılı değil.
  - Arşivi göster, boş durum — **PLANLI (POS-6)** — aynı (sayfa düzeyi).
  - Kiosk slaytları (`kiosk_sliders`) — **EKSİK** — plan kiosku bilinçli dışarıda bırakıyor (plan 756, 1011, 1252).
- Bizdeki fazlası: yok (kodda). Dosya yükleme altyapısı başka modüllerde var (işletme logosu 1 MB, `schema.prisma:288`; görev fotoğrafı `TaskPhoto`).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: slayta başlangıç/bitiş tarihi ve süresi dolanın kendiliğinden kalkması (ESL 104); şube seçimi; menüden ürün kartı slaytı (fiyat katalogdan, fiyat değişince slayt güncel); menü adı ile sayfa başlığı aynı olmalı (Kardo'da "Arka Ekran Slider" ≠ "Ödeme Ekranı Slider", `KK 03:101`).
- Kullanılabilirlik: ekran yok.

##### E·P-09 Paket Servis Adresleri (`/delivery-addresses`)
- Kaynak: `KK ESL:89`; `K pos/10:62` (teslimat adresleri); plan 198-201 (KP-32/33).
- Kardo özellikleri ve bizdeki durum:
  - Müşteri + çoklu adres defteri — **PLANLI (POS-7)** — plan 717 "adres defteri", 721 `PosCustomer`, `PosAddress`, 741 "çoklu adres".
  - XLSX içe/dışa aktarma — **PLANLI (POS-7)** — plan 741, 753 (`pos-delivery` adres defteri XLSX).
  - Telefonla müşteri arama (ad, telefon, müşteri tipi) — **PLANLI (POS-7)** — plan 716, 762.
- Bizdeki fazlası: sadakat üyesi (`LoyaltyMember`, `schema.prisma:6728`) ve cari (`LedgerParty`, 3992; adres alanı 4003) var; adisyonda müşteri maskeli etiketle (`PosTicket.customerLabel`, `SET_CUSTOMER` komutu). Paket adresi yok; fazlası sayılmaz.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: arayan numara → müşteri kartı, son sipariş ve "aynısını tekrarla" tek dokunuş (plan 755; ESL 89 önerisi); adres başına teslim notu ve konum; KVKK: telefon karması (55. aşama deseni, plan 721) ve adres saklama süresi; mükerrer müşteri birleştirme.
- Kullanılabilirlik: ekran yok.

##### E·P-10 QR Menü › Menüler (`/pos-settings/qr-menu`)
- Kaynak: `KK ESL:110`; `KK yeni-panel/13:18-25, 70-97`; `KK yeni-panel/03:116-132` (kilitli).
- Kardo özellikleri ve bizdeki durum (çoğu tanıtım sitesinden; panelde kilitli):
  - QR menü yayını, satış menüsünden içe aktarma / senkron — **PLANLI (POS-7)** — plan 745-747 "menü yayını katalogdan", 1218.
  - QR'a özel sıralama ve gizleme — **EKSİK** — planda yok.
  - Logo, kapak, renk, tema — **EKSİK** — plan 1218 "tema … POS dışı".
  - Çok dilli menü — **PLANLI (POS-1b)** — plan 277 KP-50 (katalogda çok dilli ad); QR görünümünde dil seçimi yazılı değil.
  - Ürün görseli, açıklama, alerjen — **KISMİ** — POS-1b dalında görsel; main'de menü ürününde görsel yok (plan 276 KP-49); alerjen planda yok.
  - Tükenen ürün sipariş edilemez — **PLANLI (POS-3, POS-7)** — tükendi POS-3 (plan 254 KP-56); QR'a yansıması yazılı değil.
  - Happy hour/promosyonun QR fiyatına yansıması — **PLANLI (POS-4b, POS-7)** — promosyon motoru POS-4/4b, kanal fiyatı POS-7 738-740.
- Bizdeki fazlası: yok (kodda).
- Bugün kazanan: **Kardo** (Kardo'da ek paket, bizde hiç yok).
- Kazanmak için iş: ayrı menü kopyası tutmadan katalogdan okuma (ESL 110); QR görünümü ≤ 1 sn ilk boyama (statik önbellekli, mobil 4G); alerjen ve kalori alanı; misafir dil seçimi katalogdaki çevirilerle; QR menü sayfası Lighthouse erişilebilirlik ≥ 95.
- Kullanılabilirlik: ekran yok.

##### E·P-11 QR Menü › QR Ayarları (`/pos-settings/qr-menu/settings`)
- Kaynak: `KK ESL:112`; `KK yeni-panel/13:34-45`.
- Kardo özellikleri ve bizdeki durum:
  - Masadan sipariş aç/kapa — **PLANLI (POS-7)** — plan 745-748 (`QR_ORDER` kanalı, ayrı modül).
  - Garson çağırma aç/kapa + alacak cihazlar — **PLANLI (POS-6, POS-7)** — plan 709-710, 750-751; POS-3 dalında `waiterCalls`, `waiterCallBell` ayarı var (`wt-03/settings.ts:76-77`), main'de yok.
  - Konum koruması (GPS yarıçapı, "Anti-Troll") — **EKSİK** — plan 1218 "konum koruması … POS dışı".
  - Mutfak açılış/kapanış saatleri (dışında sipariş yok) — **EKSİK** — planda yok.
  - Sosyal bağlantılar, Wi-Fi, Google yorum yönlendirmesi — **EKSİK** — planda yok.
  - Masa başına ayrı QR / işletmeye tek QR, toplu indirme; menü değişince kod aynı — **EKSİK** — POS-7'de QR üretimi ve toplu PDF yazılı değil.
- Bizdeki fazlası: kodda QR üretimi var (kiosk QR SVG, `KioskPage.tsx:182`; `/kiosk/qr` ucu), masa QR'ı değil.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: masa QR'ları toplu PDF (A4'te 6 kart, masa adıyla), masa yeniden adlandırılınca kod değişmez (ESL 112); konum koruması yerine **masa QR'ında dönen kısa jeton** (kiosk QR'ındaki 20 sn deseni; ekranda değil basılı QR'da kullanılamaz → adisyon açıkken geçerli, ölçüt: kapalı masaya sipariş `403`); mutfak saatleri şube çalışma saatlerinden (`/panel/calisma-saatleri` var) okunur.
- Kullanılabilirlik: ekran yok.

##### E·P-12 QR Menü › QR Raporları (`/pos-settings/qr-menu/reports`)
- Kaynak: `KK ESL:113`; `KK yeni-panel/13:47-51`.
- Kardo özellikleri ve bizdeki durum:
  - QR menü tıklama raporu — **EKSİK** — planda yok.
  - Saatlik QR raporu — **EKSİK** — planda yok.
- Bizdeki fazlası: kanal kırılımlı satış raporları var (`/panel/satis-raporlari/:slug`, `apps/web/src/lib/salesReports.ts:218, 327` "Kanala göre"; API `sales-reports.service.ts:736, 803`). QR siparişi `QR_ORDER` kanalı olarak gelirse bu raporlara düşer; tıklama raporu değil.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: bakılan ürün ↔ satılan ürün yan yana, "bakıldı ama alınmadı" oranı (ESL 113); saatlik QR açılışı ile masa doluluğu karşılaştırması; kişisel veri tutmadan (çerezsiz, oturum karması) ölçüm.
- Kullanılabilirlik: ekran yok.

##### E·P-13 Teslimat ayarları (`/integrations/delivery-settings`)
- Kaynak: `K 00-site-semasi.md:49` (yetkisiz, içerik görülmedi); `K pos/13:54` (`getir_configs`, `yemek_sepeti_configs`, `trendyol_configs`, `migros_configs`, `fuudy_configs`, `delivery_hero_configs`, `hesap_kurye_config`, `maxi_jet_config`, `courier_integrations`); `K ozet-pos-asamalari.md:37`.
- Kardo özellikleri ve bizdeki durum:
  - Getir yapılandırması — **PLANLI (POS-7)** — plan 743-744.
  - Yemeksepeti / Delivery Hero — **PLANLI (POS-7)** — plan 743 "Yemeksepeti"; Delivery Hero ayrı yapılandırma olarak yazılı değil.
  - Trendyol Yemek — **PLANLI (POS-7)** — plan 744.
  - Migros Yemek — **PLANLI (POS-7)** — plan 744.
  - Fuudy — **EKSİK** — yalnız 2.1'de rapor kanalı olarak (plan 203), POS-7 sürücü listesinde yok.
  - Hesap Kurye (kurye platformu) — **EKSİK** — planda hiç yok.
  - Maxi Jet (kurye) — **PLANLI (POS-7)** — plan 744-745 "kurye platformu (MaxiJett benzeri) arayüzde yer tutucu".
  - Platform başına anahtar/şube eşlemesi, otomatik kabul, hazırlık süresi — **PLANLI (POS-7)** — plan 1217 (§11 varsayımı); POS-7 bölümünde sayfa olarak yazılı değil.
- Bizdeki fazlası: dış kaynak bağlantı altyapısı var: kasa bağlantı merkezi (`/panel/kasa-merkezi`, `PosHubPage.tsx`), şifreli sır saklama (`pos-hub/secret.ts`), "Ne yapmalı?" hata kılavuzu (`pos-hub/error-guide.ts`, `GET /pos-hub/error-guide`), kaynak duraklat/sürdür (`agents.controller.ts:24-30`). Platform bağlantısı yok; fazlası sayılmaz.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: her platform kartında bağlantı sınaması, son sipariş zamanı ve hata kılavuzu (52. aşama deseni yeniden kullanılır); platform menü eşleme ekranı (platform ürünü ↔ katalog, eşlenmemiş ürün sayısı); "otomatik kabul" + "N dk içinde kabul edilmezse uyarı"; Fuudy ve Hesap Kurye'yi sürücü listesine almak ya da bilinçli dışarıda bırakmak.
- Kullanılabilirlik: ekran yok.

##### E·P-14 Paket siparişler (`/integrations/delivery-requests`, `delivery_requests` +stats)
- Kaynak: `K 00-site-semasi.md:49` (yetkisiz); `K pos/13:54`.
- Kardo özellikleri ve bizdeki durum:
  - Platform siparişleri listesi (panelde) — **PLANLI (POS-7)** — plan 717-718 "platform siparişlerinin tek kutuda toplanması", 723 `PosExternalOrder`.
  - İstatistik (`stats`) — **PLANLI (POS-7)** — plan 734 "kurye başına teslim süresi raporu"; platform istatistik ekranı yazılı değil.
  - Aynı siparişin iki kez alınmaması — **PLANLI (POS-7)** — plan 730.
- Bizdeki fazlası: kanal ve sipariş türü kırılımlı satış raporları (`salesReports.ts:218, 327`; `orderType` DELIVERY sınıflaması `sales/normalized.ts:86-91, 192`) dış kasalardan gelen paket satışlarını bugün raporluyor.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: platform başına kabul süresi, iptal oranı ve iptal sebebi dağılımı; platform komisyonu girilince net ciro; kanal fiyatıyla kârlılık (plan 738-740).
- Kullanılabilirlik: ekran yok.

##### E·P-15 POS Cihazları / Terminaller (`/pos-settings/pos-devices`)
- Kaynak: `K pos/04:19-22`; `K 00-site-semasi.md:41`; `K pos/13:45` (`pos_devices`, `pos_credentials`); `K ozet-pos-asamalari.md:54`.
- Kardo özellikleri ve bizdeki durum:
  - Cihaz adı — **PLANLI (POS-9)** — plan 818 `PosFiscalDevice`, 836.
  - Marka: Ingenico, Pavo, inPos, Beko, Hugin, PayGo, Beko Cloud, Pay.nl — **PLANLI (POS-9)** — plan 836-837 (Pay.nl bilinçli kapsam dışı).
  - Model (IDE280, IWE280, MOVE 5000F, PAX A910SF) — **PLANLI (POS-9)** — plan 838.
  - Seri no, sicil no — **PLANLI (POS-9)** — plan 838.
  - Bağlantı Ethernet/USB, IP, port — **PLANLI (POS-9)** — plan 838-839 (+ üretici bulutu).
  - Yönetici PIN (şifreli) — **PLANLI (POS-9)** — plan 840-841.
  - İşletme "POS entegrasyon tipi: yok / Ingenico / Hugin" — **PLANLI (POS-9)** — plan 841-842 "entegrasyon tipi şube ya da terminal profili düzeyinde".
- Bizdeki fazlası: satış terminali eşleme ve son görülme var (`PosTerminal.lastSeenAt`, `schema.prisma:7019-7046`; panel `PosTerminalsPage.tsx:116` "Son görülme"; test `posPanel.test.tsx` "terminal ekleyince büyük eşleme kodunu ve geri sayımı gösterir"; e2e `pos-terminal.e2e-spec.ts`) — Kardo'nun "Tanımlı Cihazlar" karşılığı, ÖKC değil.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: cihaz kartında bağlantı sınaması ("cihaza ulaşıldı, sicil eşleşti"), son mali fiş no ve son Z; yönetici PIN'i hiçbir uçtan dönmez (e-belge `secretSealed` deseni, `schema.prisma:6518-6519`); terminal ↔ ÖKC eşlemesi tek ekranda.
- Kullanılabilirlik: ekran yok.

##### E·P-16 TSM Ayarları (`/pos-settings/tsm-configs`)
- Kaynak: `K pos/04:24-25` (yetkisiz); `K pos/13:53` (`restaurant_tsm_configs`).
- Kardo özellikleri ve bizdeki durum:
  - TSM yapılandırması (içerik görülmedi) — **PLANLI (POS-9)** — plan 839 "protokol (GMP-3 / TSM)", 1215 (§11 varsayımı).
- Bizdeki fazlası: yok.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: TSM bağlantı durumu ve son eşitleme zamanı; TSM'ye gönderilmiş/bekleyen adisyon sayısı; hata kılavuzu.
- Kullanılabilirlik: ekran yok.

##### E·P-17 e-Fatura / muhasebe entegrasyonları (Paraşüt, WeFact, WEGS) — POS satış belgesi açısından
- Kaynak: `K 00-site-semasi.md:49`; `K pos/13:55` (`parasut_*`, `wegs_*`, `we_fact_*`, `e_tab_config`); `KK yeni-panel/06:242-254` (WEGS ayarları: kapalı adisyonları saatte bir aktar, ödeme yöntemi → WEGS tipi ve kasa/banka eşlemesi); `KK yeni-panel/09:180` (Paraşüt, e-Adisyon kontör paketleri).
- Kardo özellikleri ve bizdeki durum:
  - Kapalı adisyonu muhasebe/e-belge sistemine aktarma (saatte bir, son 48 saat) — **PLANLI (POS-9)** — plan 217-218 KP-41 "muhasebeye kapalı adisyon aktarımı (belge kesmeden) → POS-9"; POS-9 bölümünde (810-860) yazılı değil, yalnız e-Arşiv/e-Fatura kesme var.
  - Ödeme yöntemi → entegratör tipi ve kasa/banka eşlemesi — **KISMİ** — e-belge ayarında ödeme şekli eşlemesi var (`EInvoiceSettings.paymentMappings`, `schema.prisma:6521`; `einvoice.service.ts:140, 179`; uç `PUT /finance/e-belge/settings`) ama gelen e-Fatura içindir, POS adisyonu aktarmaz.
  - Satıştan e-Arşiv / e-Fatura kesme — **PLANLI (POS-9)** — plan 813-814, 821-822; bugün giden e-belge yalnız abonelik faturasında (`apps/api/src/billing/invoice-provider.ts:126-138` `issue()`), işletme satışında yok; finans e-belge sürücüsü yalnız `listIncoming` (`finance/e-belge/einvoice-provider.ts:32-39`).
  - e-Adisyon — **EKSİK** — planda yalnız 2.1'de kontör paketi olarak geçiyor (plan 217), aşamada yok.
  - Paraşüt / WeFact sürücüsü — **EKSİK** — planda adı yok (WeFact Hollanda pazarı; Paraşüt Türkiye'de yaygın).
- Bizdeki fazlası (kodda): gelen e-Fatura kutusu, UBL-TR XML yükleme, alış faturasına dönüştürme, satır eşleme, yapay zekâyla fatura okuma (`einvoice.controller.ts:28-145`; web `/panel/finans/e-belge`, `EInvoicePage.tsx`, test `ebelge.test.tsx` 10 test; e2e `ebelge-sadakat.e2e-spec.ts`). POS satış belgesi açısından Kardo maddesini karşılamaz.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: POS-9'a "kapalı adisyon → muhasebe aktarımı" maddesini yazmak (anlık + toplu, yeniden deneme kuyruğu, aktarılamayanlar listesi); e-Arşiv kesilen adisyonda ETTN fişte ve adisyonda; alıcı e-Fatura mükellefi sorgusu (`billing/invoice-provider.ts:132` `TaxpayerInfo` deseni) satış ekranında VKN girilince kendiliğinden; Paraşüt sürücüsü için karar.
- Kullanılabilirlik (e-belge sayfası, gelen kutusu): `EInvoicePage.tsx` sınama sonucu ve son eşitleme iletisi gösterir; POS açısından ekran yok.

##### E·P-18 Ürün KDV Oranları — ÖKC sırası (`/accounting/product-pos-types`)
- Kaynak: `KK ESL:169`; plan 1091 (§5.1 → POS-9 `PosTaxGroup`).
- Kardo özellikleri ve bizdeki durum:
  - KDV grubu tanımı (ad, oran, sıra) — **VAR** — `VatGroup` (`schema.prisma:4073-4096`: ad, oran, sortOrder, hazır anahtar, arşiv); web `/panel/finans/kdv-raporlari?sekme=gruplar` (`panel/finance/VatReportsPage.tsx`).
  - Satış ürününe KDV grubu bağlama — **KISMİ** — menü ürününde yalnız `taxRateBp` (oran; `schema.prisma:7110`), gruba bağ yok; `VatGroup` yalnız fatura kalemlerinde (`schema.prisma:4187`).
  - KDV grubu → ÖKC departman sırası — **PLANLI (POS-9)** — plan 842-843 `PosTaxGroup.fiscalDepartment`, kabul 847-850.
- Bizdeki fazlası: kasadan gelen KDV oranı eşlemesi (`PosMapping.taxRateBp`, `schema.prisma:2908`; `/panel/kasa-merkezi`).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: oran değişimi tarihli (eski fiş eski oranla; ESL 169); kullanımdaki grup silinemez; departmanı eşlenmemiş grup panelde kırmızı uyarı ve satışta anlaşılır hata (plan 849-850).
- Kullanılabilirlik: `VatReportsPage` var (gruplar sekmesi); ÖKC sırası için ekran yok.

##### E·P-19 Mobil Menü (`/pos-settings/mobile-menu`)
- Kaynak: `K 00-site-semasi.md:47` (yalnız yol adı; içerik kayıtlarda yok).
- Kardo özellikleri ve bizdeki durum:
  - Mobil menü sayfası (içerik bilinmiyor; büyük olasılıkla işletme müşteri uygulamasının menü görünümü, `K 00:59`) — **EKSİK** — planda yok.
- Bizdeki fazlası: yok.
- Bugün kazanan: **Kardo** (sayfa var, bizde karşılığı yok; içerik doğrulanamadı).
- Kazanmak için iş: önce içeriğinin görülmesi; QR menüyle aynı katalog görünümü olacaksa POS-7 QR modülüne katılır.
- Kullanılabilirlik: ekran yok.

---

#### Ayar grupları

##### E·A-01 İşletme ayarları › Yazdırma (14 anahtar + "Hızlı satışta ürün yazdır")
- Kaynak: `K pos/05:17-28`; `K pos/06:5`; plan 290 KP-74, 683-685.
- Kardo özellikleri ve bizdeki durum (her anahtar bir madde; planın genel kuralı: "olay × hedef × kanal tablosu, Kardo'nun 14 anahtarı bu tablonun hazır satırları", plan 683-685):
  - 1 Sipariş girilince yazdır — **PLANLI (POS-6)** — plan 683 olay "sipariş".
  - 2 Fişte logo — **PLANLI (POS-6)** — Logo bloğu tasarımcıda (KP-73); anahtar olarak yazılı değil. İşletme logosu kodda var (`schema.prisma:288`).
  - 3 Masa değişikliğinde yazdır — **PLANLI (POS-6)** — plan 683-684 "masa taşıma".
  - 4 Masa birleşmede yazdır — **PLANLI (POS-6)** — plan 684 "birleşme".
  - 5 İptal/iade yazdır — **PLANLI (POS-6)** — plan 683 "iptal/iade", 665 iptal fişi.
  - 6 Masalı satışta kapanışta yazdır — **PLANLI (POS-6)** — plan 684 "kapanış".
  - 7 Hızlı satışta kuver kapanışında yazdır — **PLANLI (POS-6)** — plan 684 "kapanış" × kanal; "kuver" ayrıntısı yazılı değil.
  - 8 Paket servis çıktısı onaylanınca gelsin — **PLANLI (POS-6, POS-7)** — plan 684 "paket onayı", 742.
  - 9 Mutfak fişinde küçük yazı — **PLANLI (POS-6)** — tasarımcıda yazı boyutu (plan 680).
  - 10 Menü ürünlerini tek satırda birleştir — **PLANLI (POS-6)** — plan 1205 (veri POS-2b, davranış POS-6).
  - 11 Hesap yazdırılınca masa rengi değişsin — **PLANLI (POS-3, POS-6)** — POS-3 masa durumu "hesap istendi" (plan 470); ön hesap fişi POS-6 652.
  - 12 Fiş numarası (fişte) — **PLANLI (POS-6)** — tasarımcıda "Adisyon No" (KP-73); anahtar olarak yazılı değil. Adisyon numarası kodda var (`PosTicket.number`, `schema.prisma:7200`).
  - 13 Personel adı (fişte) — **PLANLI (POS-6)** — aynı; `openedByName` kodda var.
  - 14 Adisyon yazdırırken notları göster — **PLANLI (POS-6)** — tasarımcıda "Notları göster"; kalem notu kodda var (`PosTicketLine.note`, `SET_NOTE`).
  - 15 (Genel) Hızlı satışta ürün yazdır (KDS ve numaratörü etkiler) — **PLANLI (POS-6)** — plan 685 "hızlı satışta mutfağa gönder dahil".
- Bizdeki fazlası: yok (kodda). Main'de POS ayar modeli yok; ayar kalıtımı (işletme → profil → terminal) POS-3 dalında (`wt-03/settings.ts:1-9`).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: kural tablosunda her satırın "bu kural şu fişleri basar" ön izlemesi; anahtar başına değil senaryo başına hazır set (kafe / restoran / paket mutfağı); ayar değişikliği işlem geçmişine (plan 1238); numaratörü etkileyen ayar kapatılınca o sayfada uyarı (Kardo'da var, bizde de yazılmalı).
- Kullanılabilirlik: ekran yok.

##### E·A-02 İşletme ayarları › Genel bölümünden POS-6/7/9/10 anahtarları ve Wi-Fi şifreleri
- Kaynak: `K pos/06:10-26`; `K 00-site-semasi.md:61` (Wi-Fi şifreleri); `K pos/05:30-32`.
- Kardo özellikleri ve bizdeki durum:
  - Mutfak yönlendirme (KDS): menü bileşenleri kendi KDS'ine ayrı kart — **PLANLI (POS-6)** — plan 678 "KDS'e menü bileşeni ayrı kart".
  - Marş (kurs) sistemi — **PLANLI (POS-6)** — plan 651, 678-679, 708-712 (`ASSIGN_COURSE`, `FIRE_COURSE`, `SKIP_COURSE`).
  - Hızlı satışta ürün yazdır — **PLANLI (POS-6)** — plan 685 (A-01 madde 15 ile aynı ayar).
  - Arka ekranda adisyon göster — **PLANLI (POS-6)** — plan 688 "müşteri ekranı: canlı adisyon".
  - Telefondan sipariş alma aktif — **PLANLI (POS-7)** — plan 740.
  - Siparişe kurye atama aktif — **PLANLI (POS-7)** — plan 740-741, 717.
  - Sipariş zil numarası tanımla — **PLANLI (POS-6)** — plan 687-688.
  - POS cihazı kontrol et (terminal sağlık/eşleşme) — **PLANLI (POS-9)** — plan 845-846 "Terminal sağlık paneli".
  - Tartı entegrasyonu aktif — **PLANLI (POS-6)** — plan 691-692 `SCALE_DRIVER=fake`.
  - Wi-Fi şifreleri (sayfa) — **EKSİK** — planda yok.
- Bizdeki fazlası (kodda): kasa ajanı sağlık izleme (son kalp atışı, kuyruk uzunluğu, son hata, "koptu" bildirimi: `PosAgent`, `schema.prisma:6290-6317`; `pos-hub/agent-status.ts`; web `posAgent.tsx`, test `posAgent.test.tsx` "yerel ajan: liste, kurulum (anahtar bir kez), kaldırma onay ister"; panel `PosHubPage.tsx:263-264` "Yerel ajan: N çalışıyor, N gecikti, N koptu") — "POS cihazı kontrol et"in yerel ajan karşılığı; ÖKC sağlığı değil.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: Wi-Fi şifresini şube kaydına ekleyip fişte, müşteri ekranında ve QR menüde göstermek, şifre değişince tek yerden; "POS cihazı kontrol et"i kasa ajanının sağlık desenine bağlamak (son görülme > 2 dk → panel ve terminal uyarısı); tartıda ağırlık kararlı olmadan ekleme yok (ölçüt: kararsız okumada "Ekle" pasif).
- Kullanılabilirlik: ekran yok (ayar sayfası POS-3 dalında).

---

#### Satış ekranı (Kardo POS iç ekranları ve akışları)

##### E·S-01 Mutfak Ekranı (`/kitchen-display`)
- Kaynak: `K pos/11:53-56`; `K pos/10:9, 28`; `K pos/13:61`; `K pos/05:30-32, 40-47`; `KK yeni-panel/10:7-22`.
- Kardo özellikleri ve bizdeki durum:
  - KDS seçici (işletmedeki KDS tanımları) — **PLANLI (POS-6)** — plan 651-653 istasyon; KDS'te istasyon/ekran seçimi yazılı değil ama istasyon yönlendirmesi var.
  - Aktif (sayaçlı) / Tamamlananlar sekmeleri — **PLANLI (POS-6)** — plan 653-654 "sıra, süre, hazır, servis edildi, geri çağır"; "Tamamlananlar" sekmesi ve sayaç yazılı değil.
  - Bildirimler paneli (kapatılabilir) — **EKSİK** — planda yok.
  - Bildirim zili — **PLANLI (POS-6)** — POS-3 dalı `orderBell` (`wt-03/settings.ts:72`), plan 709-710 (zil); KDS zili açıkça yazılı değil.
  - Gece kipi — **EKSİK** — planda yok.
  - Boş durum ("bekleyen sipariş yok") — **PLANLI (POS-6)** — ekran plan 663 `/mutfak`; boş durum metni yazılı değil.
  - Tam ekran (alt sekmeler gizli) — **PLANLI (POS-6)** — plan 663 "büyük yazı, dokunmatik".
- Bizdeki fazlası: yok (kodda). Dış kasalardan gelen "mutfağa gitti" bilgisi raporlanıyor (`sales-depth.service.ts:1336-1342, 1367` "Mutfağa gitti" sütunu) — KDS değil.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: plandaki istasyon, hedef süre, gecikme rengi, toplu hazır, expo (plan 703-705) + gece kipi (koyu tema, tasarım sisteminde zaten koyu kip var), iptal/değişiklik bildirimi kartın üstünde kırmızı şerit ve sesli uyarı; ortalama hazırlama süresi ürün raporunda (plan 670-671); dokunma hedefi ≥ 48 px, tek dokunuşla "hazır", 5 sn "geri al".
- Kullanılabilirlik: ekran yok.

##### E·S-02 Müşteri Ekranı (`/customer-display`)
- Kaynak: `K pos/11:58-59`; `K pos/05:37-38`; `K pos/10:77` (müşteri ekranı güncellemesi olayı).
- Kardo özellikleri ve bizdeki durum:
  - Canlı adisyon (sepet) — **PLANLI (POS-6)** — plan 688-689.
  - Boşta slayt — **PLANLI (POS-6)** — plan 689.
  - Tanımlı ekran listesi / seçim — **PLANLI (POS-3, POS-6)** — POS-3 dalında rol `CUSTOMER_DISPLAY` (`wt-03/settings.ts:12, 18`); ekran yok.
  - Tanımsızsa boş ekran (Kardo'da mesaj bile yok) — **PLANLI (POS-6)** — ekran planlı; boş durum yazılı değil.
- Bizdeki fazlası: yok (kodda).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: tanımsız/eşleşmemiş ekranda kurulum adımları ve eşleme kodu (kiosk deseni); para üstü ve ödeme sonucu büyük puntoyla; sadakat puanı ve "telefon numaranızı girin" daveti (sadakat modülü var); bağlantı kopunca "bağlantı yok" yerine son sepet donmaz, temizlenir.
- Kullanılabilirlik: ekran yok.

##### E·S-03 Paket Servis (`/orders`)
- Kaynak: `K pos/11:24-26`; `K pos/10:59-69`; plan 299 KP-89.
- Kardo özellikleri ve bizdeki durum:
  - Durum süzgeçleri Tümü / Bekleyen / Hazırlanıyor / Yolda / Tamamlanan (sayaçlı) — **PLANLI (POS-7)** — plan 716-717 "hazırlanıyor/yolda/teslim durumu", 727 `/satis/paket` (sipariş panosu); sayaç yazılı değil.
  - İki panel: liste + detay ("soldan sipariş seçin" boş durumu) — **PLANLI (POS-7)** — plan 727 (pano); yerleşim yazılı değil.
  - Elle yenile düğmesi — **PLANLI (POS-7)** — pano kapsamında; yazılı değil.
  - Telefon siparişi — **PLANLI (POS-7)** — plan 716, 740.
  - Müşteri arama (telefon, ad, müşteri tipi) — **PLANLI (POS-7)** — plan 716, 762.
  - Kurye durumları (çağrıldı, yolda, ulaştı, teslim, başarısız) zaman damgalı — **PLANLI (POS-7)** — plan 758-759.
  - "Siparişi Getir'e teslim ettim" — **PLANLI (POS-7)** — plan 725 `updateStatus`.
  - İleri tarihli sipariş, teslim saati — **PLANLI (POS-7)** — plan 759-760, kabul 762-763.
  - Teslimat notları (kapı no, zili çalma, çatal-kaşık istemiyor, kapıya as) — **PLANLI (POS-7)** — plan 760-761.
  - Platform iptal sebepleri (Getir, Delivery Hero, Migros) — **PLANLI (POS-7)** — plan 761-762.
  - Kapıda ödeme, online ödendi — **PLANLI (POS-5, POS-7)** — plan 298 KP-88; online ödeme türü kodda var (`ONLINE`, `pos.dto.ts:8`).
- Bizdeki fazlası: adisyonda `orderType` alanı (`DINE_IN, TAKEAWAY, DELIVERY`, `schema.prisma:7202-7203`), satış kaydına `channel: 'Satış ekranı'` yansıması (`pos/mirror.ts:84-85`) ve kanal/sipariş türü raporları hazır; paket akışı yok.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: plandaki gecikme uyarısı (plan 733) ölçülebilir: söz verilen süreyi aşan sipariş kırmızı, sayaçta ayrı; platform ve kendi siparişi tek panoda; arayan numara açılır pencere (plan 718); kurye başına nakit ve teslim süresi; boş durumda "ilk paket siparişini aç" ve platform bağlantısı yoksa ayara bağlantı.
- Kullanılabilirlik: ekran yok.

##### E·S-04 Görevler (POS alt menüsü, `/todos`)
- Kaynak: `K pos/11:18-19`; `K pos/10:8`; plan 302 KP-93, 915-916.
- Kardo özellikleri ve bizdeki durum:
  - Görev listesi (Kardo'da boşken mesaj bile yok) — **VAR** — panel `/panel/gorevler`, `/panel/gorevler/bugun`, rapor ve şablonlar (`routes.tsx:343-347`, `TasksPanelPage.tsx`, `TaskDayPage.tsx`); personel `/m/gorevler` (`staff/MyTasksPage.tsx`, testler `myTasksDepth.test.tsx`, `myTasksDepth43.test.tsx`); mobil `TasksScreen.tsx`; e2e `task-depth.e2e-spec.ts`, `task-recurrence-photos.e2e-spec.ts`.
  - Satış ekranı kabuğundan (alt sekme) erişim — **PLANLI (POS-10)** — plan 915-916 "POS alt menüsünde Görevler ve QR mesai (var olan görev ve mesai modüllerine bağlantı)"; bugün `TopBar.tsx` yalnız Bekleyenler, Son satışlar, Kilitle.
- Bizdeki fazlası (kodda): tekrarlayan görev, fotoğraflı kanıt, onay/inceleme, günlük rapor (`TaskRecurrences.tsx`, `TaskPhotos.tsx`, `TaskReview.tsx`, `TaskReportPage.tsx`); boş durum `EmptyState` (`TasksPanelPage.tsx`, `MyTasksPage.tsx`).
- Bugün kazanan: **Kardo** — işlev bizde çok daha derin ama satış ekranından erişim (Kardo maddesi) yok.
- Kazanmak için iş: POS alt çubuğuna "Görevler" (rozetle bekleyen görev sayısı); PIN'le giren personelin o günkü görevleri, satış ekranından tek dokunuşla "yapıldı" + fotoğraf; görevin satış ekranında açılması 1 dokunuş.
- Kullanılabilirlik (var olan `/m/gorevler`): boş durum mesajlı (`EmptyState`); fotoğraf ekleme ayrı bileşen; dokunmatik telefon düzeni (`StaffShell`). Satış ekranında ekran yok.

##### E·S-05 QR Mesailer (POS alt menüsü, `/shifts`: Personel, Mesai, Giriş, Çıkış, Mola)
- Kaynak: `K pos/11:21-22`; `K pos/10:8`; plan 302, 915-916.
- Kardo özellikleri ve bizdeki durum:
  - QR ile giriş/çıkış ve mola — **VAR** — kiosk ekranı 20 sn'de bir değişen QR, mola kipi (`kiosk/KioskPage.tsx:56, 81`, `/kiosk/qr?mode=break`); personel okutma `/m/qr` (`staff/QrScanPage.tsx`), mobil `QrScanScreen.tsx`; e2e `kiosk.e2e-spec.ts` ("yönetici kiosk ekler; tek kullanımlık kodla cihaz eşleşir ve QR gösterir"); web test `kiosk.test.tsx` ("süresi dolmuş QR için anlaşılır hata").
  - Liste: Personel, Mesai (vardiya), Giriş, Çıkış, Mola süresi — **VAR** — `/panel/giris-cikis` tablo Kişi, Şube, Vardiya, Giriş, Çıkış, Mola, Net süre (`AttendancePanelPage.tsx:261-271`); test `kiosk.test.tsx` "giriş-çıkış listesinde QR ile yapılan kayıt işaretlenir".
  - Satış ekranı kabuğundan erişim — **PLANLI (POS-10)** — plan 915-916.
- Bizdeki fazlası (kodda): vardiyayla karşılaştırma (geç giriş, erken çıkış, gelmeyen; "Vardiyası başladı, giriş yapmadı" uyarısı `AttendancePanelPage.tsx:176-219`), şu an moladakiler kutusu, elle düzeltme ve düzeltme geçmişi (`CorrectionHistory.tsx`), boş durum.
- Bugün kazanan: **Kardo** — işlev bizde derin ama POS'tan erişim yok.
- Kazanmak için iş: POS alt çubuğuna "Mesailer" (bugün içerdekiler, moladakiler); PIN girişini mesai girişiyle birleştirme seçeneği (plan 914-915) — ölçüt: vardiyası başlamış ve giriş yapmamış personel PIN'le girince "mesaiyi başlat?" sorusu, tek dokunuş.
- Kullanılabilirlik (var olan ekranlar): kiosk açık zeminde sabit renk kipi (`routes.tsx:464-470` `FixedColorMode light`), QR `min(62vmin, 520px)` büyük, yedek elle kod 44 px; uyarılar `role="status"` ve `aria-label`; boş/hata durumları yazılı ("QR hazırlanıyor…", bağlantı hatası metni). Satış ekranında ekran yok.

##### E·S-06 Yazdırma kuyruğu (`print_jobs`, `JoinDevice`, 3 sn yeniden deneme, ana uygulama yoksa beklemede)
- Kaynak: `K pos/13:34-39, 71-72, 85-87`; `K pos/10:76-77`.
- Kardo özellikleri ve bizdeki durum:
  - Sunucu tarafı yazdırma kuyruğu (iş kaydı, durum) — **PLANLI (POS-6)** — plan 654, 657 `PosPrintJob` (durum, deneme).
  - Cihaz grubuna katılma ve canlı iş bildirimi — **PLANLI (POS-6)** — plan 710-711 "yazdırma köprüsü terminali (kasa ajanı) üzerinden basım"; canlı kanal POS-3 SSE (main'de SSE yok).
  - Açılışta/yeniden bağlanınca bekleyen işleri çekme — **PLANLI (POS-6)** — kuyruk kapsamında; yazılı değil.
  - Başarısızlıkta yeniden deneme — **PLANLI (POS-6)** — plan 665-666 "basılamayan iş yeniden denenir ve terminalde uyarı olur".
  - Ana uygulama/köprü yoksa işin beklemede kalması — **PLANLI (POS-6)** — plan 710; "köprü yoksa kullanıcı uyarısı" (`K pos/13:86-87` önerisi) planda yazılı değil.
- Bizdeki fazlası (kodda, yazdırma değil ama aynı desen): kasa ajanında yerel kuyruk, bağlantı gelince sırayla gönderim, reddedilenler `hatali` klasöründe nedeniyle (`apps/kasa-ajani/src/queue.js`, README "Klasörler"); test `apps/kasa-ajani/test/agent.test.js`. Satış ekranı komut kuyruğu aynı `clientOpId` ile yeniden dener (`pages/pos/commandQueue.ts:1-11`, `DEFAULT_RETRY_DELAYS = [400, 1200, 3000]`).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: iş durumu (bekliyor / basıldı / hata) satış ekranında rozet ve panelde liste; köprü çevrimdışıysa adisyonda "mutfağa gitmedi" uyarısı ve başka yazıcıya yönlendir; aynı iş iki kez basılmaz (iş kimliği yazıcı tarafında idempotent; ölçüt: yeniden bağlanmada çift fiş yok, e2e); kasa ajanına ESC/POS çıkışı (plan 1137).
- Kullanılabilirlik: ekran yok.

##### E·S-07 ÖKC akışları
- Kaynak: `K pos/10:43-48, 75-77`; `K ozet-pos-asamalari.md:15`; plan 300 KP-90, 855-860.
- Kardo özellikleri ve bizdeki durum:
  - "ÖKC'ye gönder" ve gönderilmiş adisyonun kilitlenmesi — **PLANLI (POS-9)** — plan 811-813, kabul 823-824 `423 TICKET_FISCAL_LOCKED`.
  - Kilitliyken "iptal edip düzenle" (ÖKC'ye iptal isteği, yanıtla kilit kalkar) — **PLANLI (POS-9)** — plan 855-856.
  - "Cihaz işlem yapıyor" ara durumu (her komut reddedilir) — **PLANLI (POS-9)** — plan 856-857.
  - TSM'ye gönder / TSM'den kaldır (`tsm_lock`) — **PLANLI (POS-9)** — plan 857.
  - ÖKC fişi yazdır — **PLANLI (POS-9)** — plan 857-858 "ÖKC fişi kontrolü".
  - Beko fiş kontrolü — **PLANLI (POS-9)** — plan 857-858 (marka adı yazılı değil, genel "fiş kontrolü").
  - Fiş iptali (void) — **PLANLI (POS-9)** — plan 858.
  - Cihaza komut olayı (`pos_device_command`) — **PLANLI (POS-9)** — plan 858 "cihaza komut olayı SSE'de".
  - Entegrasyonsuz kapatma (yöntem bayrağı) — **PLANLI (POS-9)** — plan 843-845; ödeme yöntemi kodda var (`PosPaymentMethod`, `schema.prisma:7163`) ama bayrak yok.
- Bizdeki fazlası: yok (kodda). Z raporu mutabakat modeli dış kasalar için var (`PosDayClose`, `schema.prisma:2939`; `/panel/kasa-merkezi`) — plan 814 ÖKC Z'yi buraya yazacak.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: kilit durumu masa kartında ve adisyonda kalıcı rozet + mali fiş no (plan 830-832; Kardo'da yalnız pencere, `K pos/10:87`); entegrasyonsuz kapatma gerekçeli ve gün sonunda "eşlenmemiş" listesi (plan 847-848); cihaz hatasında adisyon açık kalır, yeniden dene tek dokunuş (plan 824-825).
- Kullanılabilirlik: ekran yok.

##### E·S-08 Uzaktan onay — satış ekranı tarafı
- Kaynak: `K pos/10:53-56`; `KK yeni-panel/03:134-169`; plan 228-233 KP-42, 862-911.
- Kardo özellikleri ve bizdeki durum:
  - "Onay bekliyor" durumu (kalem/adisyon) — **PLANLI (POS-4, POS-10)** — plan 896-897 "garson ekranında bekleyen talep rozeti".
  - "Zamanlanmış onay bekliyor" — **PLANLI (POS-10)** — plan 232 (2.1); POS-10 bölümünde yalnız "zaman aşımı politikası (otomatik ret ya da beklet)" (plan 893-894), "zamanlanmış" durumu adıyla yazılı değil.
  - Onay talebi güncellendi olayı (karar gelince ekran güncellenir) — **PLANLI (POS-10)** — plan 897 "karar gelince kalem anında güncellenir".
  - Yerinde yönetici PIN kararı — **PLANLI (POS-4, POS-10)** — plan 897-898 "yerinde PIN ile geçiş aynı `PosApproval` kaydına".
  - Push (yönetici uygulaması), POS cihazına push, SMS yedeği (1–120 dk) — **PLANLI (POS-10)** — plan 885-889.
- Bizdeki fazlası (kodda, POS dışı): push altyapısı (`PushDevice` `schema.prisma:1564`, `PUSH_DRIVER=expo`, `notifications/channels.ts:9-12`, test `channels.spec.ts`), SMS sürücüsü (`phone/sms.ts`, `SMS_DRIVER=log|netgsm`, `sms.spec.ts`), mobil yönetici onay ekranı İK talepleri için (`apps/mobile/src/screens/manager/ApprovalsScreen.tsx`, `LeaveApprovalsScreen.tsx`); e2e `notifications.e2e-spec.ts`. POS onayına bağlı değil.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: plandaki bağlam kartı (plan 895-896); onay kararı ≤ 2 sn içinde garson ekranında (SSE; ölçüt e2e); bekleyen talebi garson geri çekebilir; mobil yönetici uygulamasındaki onaylar sekmesine POS talepleri (aynı ekran yapısı, plan 875-876).
- Kullanılabilirlik: ekran yok (POS'ta); mobil İK onay ekranı var.

##### E·S-09 Çevrimdışı çalışma
- Kaynak: `K pos/10:79, 86`; `K pos/13:72`; plan 244-245 KP-44, 862-911, 1229.
- §6.5 düzeltmesi geçerli. Kardo’nun yerel sunucu kipi var.
  - Bağlantı göstergesi — **VAR** — `TopBar.tsx` ve `PosShell.tsx` içindeki `StatusIndicator` çevrimiçiyken de görünür. İnternet, köprü ve cihaz için tek öncelikli uyarı gösterir.
  - Yeniden bağlanınca bekleyen işleri yeniden çekme (Kardo'da yalnız yazdırma işleri) — **VAR** (adisyon komutları için) — `commandQueue.ts` aynı `clientOpId` ile 3 kez yeniden dener, sunucu tekrarı tek uygular; test `PosScreen.test.tsx:439` "ağ hatasında komut aynı clientOpId ile yeniden denenir ve tek uygulanır"; 409'da sunucu adisyonu alınır (`PosScreen.test.tsx:418`).
- Bizdeki fazlası (kodda): idempotent komut kuyruğu (`clientOpId`), sürüm çatışmasında sunucu hâlinin alınması, PWA kabuğu (`apps/web/public/sw.js` uygulama kabuğunu önbellekler; test `pwa.test.ts` "hizmet çalışanı API isteklerini önbelleğe almaz"). Çevrimdışı **satış** (IndexedDB, kalıcı kuyruk, çatışma ekranı) yok → **PLANLI (POS-10)**, plan 865-869, kabul 877-878 "30 dakika satış".
- Bugün kazanan: **Kardo** — §6.5’teki sonuç korundu. Kalıcı çevrimdışı satış kuyruğu POS-10a’ya bağlı.
- D1-15 — çevrimdışıyken bekleyen komut sayısı üst çubukta görünür. Yetenek bildirmeyen köprü etkin gösterilmez (`PosD1a.test.tsx`, `posD1a.test.ts`).
- **POS-10a güncellemesi (`pos/10a-cevrimdisi-kuyruk`, ayrıntı `docs/pos-cevrimdisi.md`):**
  - Kalıcı komut kuyruğu (IndexedDB) — **VAR**: kesikken eklenen kalem "Kuyrukta" rozetiyle kalır, yenileme/kapanmada korunur, dönüşte aynı `clientOpId` ile toplu gönderilir (`POST /pos/replay`); Playwright a, e: sunucuda tam bir kez.
  - "Kuyrukta N işlem" sayacı ve her zaman görünen üç durumlu gösterge (Çevrimiçi / Bağlantı zayıf / Çevrimdışı) — **VAR** (`ConnectionIndicator.tsx`); "Wi-Fi var internet yok" ≤ 4,5 sn (Playwright d).
  - Çakışma ekranı ve 409'da yeniden uygulama — **VAR** (`ConflictDialog.tsx`, `offline/rebase.ts`; Playwright f1–f4).
  - Kesikken açılış ve çevrimdışı PIN — **VAR** (Playwright b, c).
  - İnternet gerektiren işlemlerde açık uyarı ("İnternet gerekli: …") ve panelde kesikken açık/kapalı listesi — **VAR**.
  - Çevrimdışı ayarı (`offline_configuration` karşılığı: açık mı, en çok süre, nakit izni) ve test kipi (`offline_test_active` karşılığı: "Çevrimdışını dene", eşitleme günlüğü, panelde son eşitleme raporu) — **VAR** (Y-10).
  - Kardo'da kalan: yerel ağ sunucusu kipi (çok kasa kesikken birbirini görür). Nakit ödeme ve yazdırma kuyruğu POS-10b'de.
  - Önerilen oy: **biz** (bulut kipinde Kardo'da hiç olmayan kuyruk, sayaç, gerçek internet göstergesi, çakışma ekranı, çevrimdışı PIN ve deneme raporu; yerel sunucu Kardo'da).

##### E·S-10 Garson çağırma / Wi-Fi zili
- Kaynak: `K pos/10:24, 78`; `KK yeni-panel/13:78-79`; plan 301 KP-91.
- Kardo özellikleri ve bizdeki durum:
  - Masadan garson çağrısı terminale bildirim — **PLANLI (POS-6, POS-7)** — plan 709-710, 750-751.
  - Terminal başına "garson çağırma bildirimi alabilir" + zil — **KISMİ** — POS-3 dalında ayar (`waiterCalls`, `waiterCallBell`, `wt-03/settings.ts:76-77, 103-104`); main'de yok, davranış hiçbir dalda yok. Main'e göre **PLANLI (POS-6)** sayılmalı; burada dal kanıtı için KISMİ yazıldı.
  - Donanım "Wi-Fi zilleri" (masadaki kablosuz çağrı düğmesi) — **EKSİK** — planda yalnız QR'dan çağrı; donanım zil sürücüsü yazılı değil.
  - "Hesap / su" gibi istek türleri (blog) — **EKSİK** — planda yok.
- Bizdeki fazlası: yok.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: çağrı türü (garson, hesap, su) seçimli; çağrı yanıtlanma süresi ölçülür ve raporlanır (ölçüt: ortalama yanıt süresi şube raporunda); masa kartında yanıp sönen rozet; donanım zil için `WaiterBellDriver` arayüzü (sahte sürücüyle).
- Kullanılabilirlik: ekran yok.

##### E·S-11 QR ile giriş (PIN ekranında süreli QR)
- Kaynak: `K pos/10:7`; plan 296 KP-86, 913-920.
- Kardo özellikleri ve bizdeki durum:
  - PIN ekranında dönen, süreli QR (telefon uygulamasıyla giriş/mesai) — **PLANLI (POS-10)** — plan 913-915, kabul 919-920 "QR süresi dolunca kod yenilenir, eski kodla giriş 401".
  - Son kullanıcılar (hızlı geçiş) — **PLANLI (POS-10)** — plan 915; `PinScreen.tsx`'te QR ve son kullanıcı yok (grep boş).
- Bizdeki fazlası (kodda): süreli dönen QR + telefonla okutma deseni zaten var (kiosk QR, `KioskPage.tsx:141-182`; `/m/qr`, mobil `QrScanScreen.tsx`; e2e `kiosk.e2e-spec.ts`); PIN kilitleme (5 hatalı deneme, `PosStaffPin`, `pos/pin.ts`, test `PosScreen.test.tsx:371` "hatalı PIN kalan hakkı, kilitli PIN bitiş saatini söyler").
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: kiosk QR altyapısını POS PIN ekranına taşımak; QR girişi mesai başlatmayla birleşik (plan 914-915); QR ile giren personelin cihazında "Bu terminale giriş yapıldı: <terminal>" onayı.
- Kullanılabilirlik: PIN ekranı var (`PinScreen.tsx`); QR girişi için ekran yok.

##### E·S-12 Sürüm güncelleme uyarısı
- Kaynak: `K pos/10:78`; plan 302 KP-94, 917-918.
- Kardo özellikleri ve bizdeki durum:
  - "Sistemde güncelleme mevcut, yenilemek için tıklayınız" bandı — **PLANLI (POS-10)** — plan 917-918 "servis çalışanı yeni sürüm bulunca yenile bandı, açık adisyon kaybetmeden". Kodda yok: `main.tsx:32-34` yalnız `register('/sw.js')`, `updatefound`/`controllerchange` dinlenmiyor; `sw.js:16` kurulumda `skipWaiting()` (yeni sürüm sessizce devralır).
- Bizdeki fazlası: yok.
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: bant yalnız adisyon boşken kendiliğinden yeniler, doluyken "adisyon bitince yenilenecek" der (ölçüt: açık adisyonda yenileme yok, birim test); sunucu en düşük istemci sürümünü bildirir, çok eskiyse komutlar `426` ile reddedilir ve bant zorunlu olur.
- Kullanılabilirlik: ekran yok.

##### E·S-13 El terminali / mobil POS (garson telefonu)
- Kaynak: `K pos/10:14-22` (Pos türü = yalnız sipariş; görünüm telefon/tablet); plan 295 KP-85, 297 KP-45, 863-865.
- Kardo özellikleri ve bizdeki durum:
  - Yalnız sipariş alan terminal türü (ödeme yok) — **PLANLI (POS-3)** — POS-3 dalında rol `ORDER`, `canTakePayment` (`wt-03/settings.ts:16-30`), main'de yok.
  - Görünüm: bilgisayar / tablet / telefon — **KISMİ** — main'de satış ekranı duyarlı (`TopBar.tsx` `xs/sm/md` kırılımları, `flexWrap`), ama telefon düzeni ayrı tasarlanmış değil; POS-3 dalında `layout: AUTO|DESKTOP|TABLET|PHONE` ayarı; plan POS-10 864-865 "garson el terminali görünümü (`/satis` dar ekran düzeni, PWA)".
  - Android kabuğu (APK) — **PLANLI (POS-10)** — plan PWA ile karşılıyor (864-865); yerel kabuk yok.
- Bizdeki fazlası (kodda): PWA (manifest, simgeler, uygulama kabuğu önbelleği; `pwa.test.ts`); aynı alan adı ve tek giriş (Kardo'da satış ekranı ayrı alan adında, `KK 03:171-176`).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: 360 px genişlikte tek elle kullanılabilir düzen (alt çubukta masa, adisyon, gönder; dokunma hedefi ≥ 48 px); masada sipariş → mutfağa gönder ≤ 3 dokunuş (ölçüt, bileşen testi); el terminalinde ödeme yalnız rol izin verirse.
- Kullanılabilirlik: satış ekranı var (hızlı satış); telefon düzeni için ayrı ekran yok.

##### E·S-14 Kiosk (self servis sipariş)
- Kaynak: `K pos/10:19` (terminal türü Kiosk); `K pos/05:35` (numaratörde kiosk siparişleri); `K pos/13:50` (`kiosk_sliders`); plan 292 KP-82.
- Kardo özellikleri ve bizdeki durum:
  - Kiosk terminal türü — **KISMİ** — POS-3 dalında rol `KIOSK` (`wt-03/settings.ts:12, 20`), ekran yok; main'de yok.
  - Kiosk siparişi (self servis, numaratöre düşer) — **EKSİK** — plan bilinçli dışarıda: "Kiosk siparişi (KP-82) bu planın dışında, POS-10 sonrası aday" (plan 756-757, 1011, 1252).
  - Kiosk slaytları — **EKSİK** — aynı.
- Bizdeki fazlası: `/kiosk` var ama **giriş-çıkış kiosku** (personel QR'ı), satış kiosku değil (`routes.tsx:464-470`).
- Bugün kazanan: **Kardo**.
- Kazanmak için iş: kiosku POS-10 sonrası ayrı aşama olarak plana yazmak; katalog, seçenek (POS-2) ve ödeme (POS-5, kart terminali) hazır olduğunda kiosk = `KIOSK` rolü + müşteri dostu katalog + numaratör; ölçüt: 3 ürünlük sipariş ≤ 60 sn.
- Kullanılabilirlik: satış kiosku ekranı yok; giriş-çıkış kiosku açık zeminde sabit renk, büyük QR.

---

#### Plan eksikleri (Kardo'da olup `docs/pos-plan.md`'nin ilgili aşama bölümünde yazılı olmayanlar)

POS-6 (650-712):
1. Yazıcı **arşivi** (arşivle, arşivi göster, geri al) ve **sürükle-sırala** (klavyeyle) — ESL 98-99; aşama metninde yok (yalnız §5.1 eşleme satırı).
2. Hazır istasyon oluşturma (`stations/seed_defaults`) — `K pos/13:45`.
3. Numaratör sayfasında "Hızlı satışta ürün yazdır kapalı" uyarısı ve numaratör için "en az bir KDS" önkoşulu — `KK 03:56, 67`.
4. Fiş şablonu: aktif şablon seçimi, kopyala, "varsayılana dön", tek aktif şablonun silinememesi; blok seçeneklerinde ters renk, yazı tipi, alt boşluk — `KK 03:78-91`, `KK 10:58-70`.
5. Fişte **Wi-Fi bilgisi** alanı ve **QR kod bloğu**; Wi-Fi şifreleri sayfası (şube kaydı) hiçbir aşamada yok — `KK 10:75, 81`; `K 00:61`.
6. Arka ekran slayt yönetim sayfası (dosya türü ve sınırları, gösterim süresi, arşiv) aşama bölümünde yalnız "boşta slayt" olarak geçiyor — `KK 03:100-114` (KP-71'de var, POS-6 metninde yok).
7. KDS ekranı: **Tamamlananlar** sekmesi ve sayaçlar, **bildirim paneli**, **gece kipi**, KDS/istasyon seçici, boş durum — `K pos/11:55-56`.
8. Müşteri ekranı tanımsız/eşleşmemişken boş durum — `K pos/11:59`.
9. Yazdırma kuyruğu: açılışta ve yeniden bağlanınca bekleyen işleri çekme; köprü/ana uygulama yoksa kullanıcı uyarısı; iş durumunun ekranda görünmesi — `K pos/13:34-39, 85-87`.
10. 14 yazdırma anahtarından "fişte logo", "fiş numarası", "personel adı", "notları göster", "hızlı satışta kuver kapanışında yazdır" tek tek yazılı değil (genel "hazır satırlar" kuralı var, plan 684-685) — `K pos/05:19-27`.

POS-7 (714-764):
11. Platform listesinde **Fuudy** ve **Hesap Kurye** yok; **Delivery Hero** Yemeksepeti'nden ayrı yapılandırma olarak yazılı değil — `K pos/13:54`.
12. Teslimat ayarları sayfası (platform başına anahtar, şube eşleme, otomatik kabul) aşama metninde yok, yalnız §11 varsayımı (plan 1217) — `K 00:49`.
13. Paket panosunda durum sayaçları, liste + detay yerleşimi, elle yenile — `K pos/11:25`.
14. QR menü: QR'a özel sıralama/gizleme, alerjen, tema; masa başına QR üretimi ve toplu indirme; mutfak saatleri; QR raporları (tıklama, saatlik); "hesap/su" istek türleri — `KK 13:34-51, 70-97`. (Konum koruması, tema, geri bildirim plan 1218'de bilinçli "POS dışı".)
15. Donanım **Wi-Fi zili** (kablosuz çağrı düğmesi) — `K pos/10:78`.

POS-9 (810-860):
16. **Kapalı adisyonun muhasebe/e-belge sistemine aktarımı** (WEGS deseni: toplu, ödeme yöntemi → tip ve kasa/banka eşlemesi) — KP-41 (plan 217-218) POS-9'a bağlanmış ama aşama metninde yok — `KK 06:242-254`.
17. **e-Adisyon** ve Paraşüt/WeFact sürücü kararı — `KK 09:180`; `K pos/13:55`.
18. Beko'ya özgü fiş kontrolü marka adıyla yazılı değil (genel "fiş kontrolü" var) — `K pos/10:48`.

POS-10 (862-920):
19. "**Zamanlanmış onay bekliyor**" durumu adıyla POS-10 talep durumları listesinde yok (2.1 satır 232'de var) — `K pos/10:54`.

Plan dışı (bilinçli; Kardo'da var):
20. Kiosk siparişi ve `kiosk_sliders` (plan 756-757, 1252).
21. Mobil Menü (`/pos-settings/mobile-menu`) — planda hiç geçmiyor; içeriği bilinmiyor.

---

#### Doğrulanamayanlar
- Kardo'da içeriği görülmeyen sayfalar (maddeler Kardo'nun API yol adlarından, tanıtım sitesinden ya da başka sayfalardaki izlerden çıkarıldı): Teslimat ayarları, Paket siparişler, TSM ayarları (yetkisiz, `K 00:49`, `K pos/04:25`); QR Menü dört sayfası (abonelik kilidi, `KK 13:9-25`); Mobil Menü (yalnız yol adı, `K 00:47`); İstasyonlar (yalnız API yolu, `K pos/13:45`); Mutfak ve Müşteri ekranının dolu hâli, KDS kartı, paket sipariş kartı/detayı (`K pos/11:56, 59, 26`); Numaratör TV'nin aktif yerleşimi (`KK 10:49, 147`).
- QR Menü › Geri Bildirimler (ESL 111) brifte sayılmadı; plan 1218 "geri bildirim POS dışı" diyor; bu dosyada blok açılmadı.
- "Wi-Fi zilleri"nin donanım mı yoksa QR çağrısı mı olduğu Kardo kayıtlarında kesin değil (`K pos/10:78` "masadan garson çağırma"); donanım varsayımıyla "EKSİK" yazıldı.
- POS-3 dalındaki ayar/rol kanıtları (`wt-03-masalar`) main'de değil; S-10, S-13, S-14'teki "KISMİ" yalnız dal kanıtına dayanıyor, main'e göre bu maddeler PLANLI ya da EKSİK sayılmalı.
- Kullanılabilirlik notları yalnız koddan ve bileşen testlerinden; tarayıcıda bakılmadı.
- Brifte verilen `wt-03-masalar/docs/pos-plan.md`'nin "güncel kopya" olduğu varsayımı tutmadı: main'deki plan daha yeni (1252 > 1101 satır; `K pos/10` ekleri yalnız main'de). Plan kontrolü main'e göre yapıldı; wt-03 kopyasında POS-6/7/9/10'un "`K pos/10` ekleri" paragrafları ve KP-85…95 yok.

#### Özet sayılar
- Blok: 35 (Panel 19, Ayar 2, Satış ekranı 14).
- Madde: 169. **VAR 6**, **KISMİ 6**, **EKSİK 27**, **PLANLI 130**. (KISMİ'lerin üçü yalnız POS-3 dalı kanıtına dayanıyor: S-10, S-13, S-14.)
- Kazanan: **biz 1** (S-09 çevrimdışı göstergesi + idempotent yeniden deneme), **berabere 0**, **Kardo 34**.
- Plan eksikleri: 21 madde (POS-6: 10, POS-7: 5, POS-9: 3, POS-10: 1, plan dışı: 2).


## 2. Geriye dönük gözden geçirme (POS-1, POS-1b, POS-2, POS-2b, POS-3)

Her iş kalemi tek başına PR'lanabilecek büyüklükte yazıldı.

- **Büyüklük:** XS < ½ gün · S ≈ 1 gün · M 2–3 gün · L ≥ 4 gün.
- **Kimlik:** `D1-…` POS-1, `D1b-…` POS-1b, `D2-…` POS-2, `D2b-…` POS-2b,
  `D3-…` POS-3.
- **"Blok":** 1. bölümdeki ayrıntılı bloğun kimliğidir. Kanıt ve dosya
  satırları orada.
- **Sıra:** iş kalemleri önem sırasına göre dizildi.

### 2.0 Önce yapılacak: açık PR'ları birleştirmek

Bugün main'de kazandığımız sayfa sayısı 11. Açık üç PR birleşince 25 olur.

| PR | Kazandırdığı bloklar |
| --- | --- |
| #105 (1b) | A·P-60, A·P-61, A·S-09 |
| #107 (2b) | B·P59b ve 1b'nin 32 VAR maddesi |
| #106 (POS-3) | C bölümünün 10 "biz" bloğu |

Birleştirme riskleri (1.C "Birleşme çakışma riski"):

- **Ortak dosyalar:** POS-3 ile 1b/2b arasında 19 ortak dosya var. En
  riskliler `SaleScreen.tsx` (5 çatışma), `TicketPanel.tsx`, `pos.dto.ts`,
  `tickets.service.ts`, `lib/pos.ts`, `catalog.service.ts` ve `pos.parts.ts`.
- **Şema:** POS-3, `schema.prisma`'da yaklaşık 700 satırı yalnız boşluk
  bakımından yeniden hizalamış.
- **Göç sırası:** POS-3 göçünün adı (`…000400`), 1b/2b göçlerinden
  (`…000500`, `…000510`) eski. Birleştirmeden önce yeniden adlandırılmalı.
- **Plan dosyası:** POS-3 dalındaki `docs/pos-plan.md` main'dekinden eski
  (1101'e karşı 1252 satır). İçinde `K pos/10` ekleri ve §5.1 yok; birleşmede
  main'deki hâli korunmalı.

| Kimlik | Başlık | Kapsam | Kabul ölçütü | Büyüklük |
| --- | --- | --- | --- | --- |
| D0-1 | POS-3'ü 1b+2b üstüne yeniden yerleştirme | #105 → #107 → #106 sırası. Göç adını değiştir, boşluk değişikliklerini geri al, `SaleScreen.tsx` çatışmalarını çöz. | `npm run typecheck` ve `npm test` yeşil. POS e2e (`pos-*.e2e-spec.ts`) yeşil. `prisma migrate` temiz veritabanında sırayla uygulanıyor. | M |

### 2.1 POS-1 (main, #101)

Kapsadığı Kardo sayfaları (1.A): P-45, P-54, P-54F, P-55, P-56, P-57, P-58,
P-58F, P-87, P-88, P-97, P-129, P-169 ve satış ekranında S-01…S-08, S-10…S-15.

Main'e göre bugün: **biz 4** (P-45, P-88, P-97, S-05), **Kardo 26**.

EKSİK ya da KISMİ kalan maddeler ve düzeltme işleri (öncelik sırasıyla):

| Kimlik | Başlık | Kapsam (blok) | Kabul ölçütü | Büyüklük |
| --- | --- | --- | --- | --- |
| D1-1 | Satış kaydına silinen kalemleri ve indirimi yansıtmak | `mirror.ts:69` `REMOVE_LINE` kaldırmalarını `removedItems` olarak yazmıyor. `mirror.ts:85-102` indirim, bahşiş ve servisi hep 0 yazıyor. Bu yüzden satış ekranımızın satışları panelin "Silinen ürünler", ikram ve indirim raporlarına düşmüyor (D·R1, D·R3, D·R4). | Kalem sil → "Silinen ürünler" raporunda 1 satır (e2e). Planda hiçbir aşamaya bağlı değil (1.D plan eksiği 18). | S |
| D1-2 | Önceki Adisyonlar ekranı | A·S-11. Bugün "Son satışlar" son 24 saati ve en çok 30 kaydı gösteriyor. Gereken: `GET /pos/tickets?view=HISTORY&from&to&page`; sütunlar Adisyon No, Masa, Ürünler, Ürün toplamı, Tutar, Ödeme toplamı, Kapanma, İşlemler; Yenile ve sayfalama; satır detayında fiş görünümü. Fazlamız: tutar ≠ ödeme olan satır rozetle işaretlenir. | Bileşen testi: 3 sayfa gezinme, boş durum ve hata durumu. e2e: tarih aralığı süzgeci. | M |
| D1-3 | ⋮ menü, "Panele dön" ve sürüm etiketi | A·S-02, A·S-03. Kabuğa ⋮ menüsü gelir; öğeler yetkiye göre süzülür (Önceki Adisyonlar, Panele dön, Terminal ayarları). Sonraki aşamaların ekranları buraya eklenir. Kabukta derleme sürümü görünür. | Bileşen testi: yetkisiz kullanıcı öğeyi görmez; Esc menüyü kapatır; odak düğmeye döner. | S |
| D1-4 | Ödeme yöntemlerini sıralamak | A·P-87. `PUT /pos/payment-methods/order` ucu ve panelde `useSortable` (sürükle ve klavye). Satış ekranı yöntemleri türe göre yeniden dizmeyi bırakır, paketteki sırayı izler. | e2e: sıra değişince paketteki sıra değişir. Bileşen testi: klavyeyle taşıma duyurulur. | S |
| D1-5 | Ürün ve kategori kopyalama | A·P-54, A·P-58. `POST /pos/menu/items/:id/copy` ve kategori için aynısı. Kopya fiyatları, seçenek bağlarını ve barkodsuz adı ("… (kopya)") alır. | e2e: kopyada barkod tekrarlanmaz; seçenek bağları kopyalanır. | S · **VAR (D1b dalı)** |
| D1-6 | Ürün detay sayfası ve kategori adresi | A·P-57, A·P-58. Yeni adres `/panel/satis-ekrani/katalog/urun/:id`. İçerik kartlara bölünür: fiyat geçmişi, seçenekler, reçete (satırlar üründen düzenlenir), barkodlar, görseller, son 30 gün satış. Kategori süzgeci adrese yazılır (`?kategori=`). | Doğrudan adresle açılıyor; yenileme korunuyor. Bileşen testi: her kartın boş durumu. | M · **VAR (D1b dalı)** |
| D1-7 | Katalog listesi ekleri | A·P-54, A·P-56. Kategorileri sürükleyerek ve klavyeyle sıralama. Satırda "Satışta / gizli" anahtarı. Aramanın kategori adına genişlemesi. Arşivlemede 5 sn "Geri al" bildirimi. Arşiv görünümünün adreste durması (`ArchiveToggle`). | Bileşen testi her biri için ayrı. | M · **VAR (D1b dalı)** |
| D1-8 | Adisyon başlığı ve "ayrıntıyla ekle" | A·S-07, A·S-08 (B·S3 ile aynı iş). Başlığa açılış saati ve ürün adedi (`openedAt`, `itemCount` zaten var). Ürün kutucuğuna uzun basınca ya da köşe simgesine dokununca not, hazır not ve adet penceresi açılır. Seçeneksiz üründe de çalışır. | Bileşen testi: uzun basma pencereyi açar; Enter ekler; not kalemde görünür. | S |
| D1-9 | Kişi kartında satış ekranı PIN'i | A·P-129. Kişi kartının Hesap sekmesinde "Satış ekranı PIN'i" satırı: durum ve "PIN belirle / yenile" düğmesi (var olan uçla). | Bileşen testi: PIN hiçbir yerde açık gösterilmez. | XS · **VAR (D1b dalı)** |
| D1-10 | Tek dokunuşla tam ödeme bütün yöntemlerde | A·S-12. 1b'de yalnız nakitte var. Kartta ve yemek kartında, cihaz entegrasyonu yokken, yöntem düğmesine uzun basma tutarın tamamını kapatır. | Bileşen testi: 1 dokunuşta ödeme komutu tam tutarla gider. POS-5 kabulüne "korunur" maddesi yazılır. | S |
| D1-11 | PIN ekranı ekleri | A·S-01. Yardım/destek bağlantısı (platform ayarından). `PinScreen.tsx:91` metni "Personel PIN'leri" yerine sayfanın gerçek adı "Terminaller ve PIN'ler" olmalı. Dil seçici POS-10'da, QR girişi POS-10'da (PLANLI). | Bileşen testi: metin ve bağlantı. | XS |
| D1-12 | İsteğe bağlı ekran klavyesi | A·S-06. Dokunmatik terminalde arama ve sayı alanları için ekran klavyesi; terminal ayarıyla açılır ya da kapanır (POS-3'ün `hideSoftKeyboard` ayarı). | Bileşen testi: ayar açıkken arama alanına odaklanınca klavye çıkar. | S |

**D1a durumu** (dal `pos/d1a-satis-ekrani`; ayrıntı 1.A bloklarında):

- D1-1 — POS-4 ana dalda. İptal ve zayi rapora girer, taslak çıkarma girmez (`docs/pos-4.md`, `pos-ticket-ops.e2e-spec.ts`, `apps/api/src/pos/mirror.ts`: `removedItems`, `discountTotal`, `serviceCharge`, `treatTotal`). Kalan: `tipTotal` (bahşiş) hep 0 → **POS-5** (bahşiş ödeme akışında alınır; ödeme kaydında alanı yok).
- D1-2 **VAR** — `GET /pos/receipts`, `GET /pos/receipts/:id`; `HistoryScreen.tsx`; e2e `pos-d1a`, web `PosD1a.test.tsx`.
- D1-3 **VAR** — ⋮ menü (PIN öncesi/sonrası), Panele dön, Terminal ayarları (yetkiyle), sürüm; `PosShell.tsx`.
- D1-4 **VAR** — `PUT /pos/payment-methods/order`, panelde `useSortable`, satış ekranı paket sırası.
- D1-8 **VAR** — başlıkta açılış/ürün adedi/son sipariş; uzun basma + köşe simgesi `DetailAddDialog.tsx`.
- D1-10 **VAR** (§6.4.1 hâli) — `fastPayment`, `shortcut` (409), `confirmPayment`.
- D1-11 **VAR** — yardım/destek, sayfa adı metni, PIN'le doğrudan giriş (`POST /pos/session/pin`). POS-10c oturum kaydı, dil seçimi, son kullanıcılar ve telefonla giriş korunur. Mesai QR’ı için bkz. A·S-01.
- D1-12 **VAR** — `OnScreenKeyboard.tsx` (`onScreenKeyboard` ayarı); arama, müşteri, masa açılışı müşteri adı.
- D1-13 **VAR** — `DELETE /pos/session`, çevrimdışı kuyruk. D1-14 **VAR** — `useIdleHold`. D1-15 **VAR** — `StatusIndicator`.
- A·S-14 ek: ödeme sonrası yönlendirme `afterPayment`. A·S-13 ek: nakitte ekran tuş takımı.

A·P-58F için paket fiyatı POS-7 ve D1b ile, dinamik fiyat POS-4 ile geldi.
Bekleyenler A·P-58F (yazıcı POS-6, KDV grubu POS-9), A·S-04 (POS-6/9), A·S-14 (POS-8), A·S-10
(tartı POS-6), A·S-13 (POS-5), A·S-15 (POS-10), A·P-169 (POS-9).

**Kullanılabilirlik** (koddan; tarayıcıda bakılmadı):

- **Dokunuş:** masasız 1 ürün + nakit tam ödeme bizde 3 dokunuş (ürün, Nakit,
  Ödemeyi al), sonraki satış için +1. Kardo'nun masalı akışında yaklaşık 7.
  Kardo'nun masasız hızlı satışı canlı görülmedi.
- **PIN girişi** — adla altı, ortak dört haneli doğrudan girişte dört dokunuş. Kardo’da beş.
- **Klavye ve erişilebilirlik:** barkod, adet ve ödeme kısayolları var. Boş,
  yükleniyor ve hata durumları ayrı ayrı yazılmış. Ayrıntı 1.A bloklarında.

### 2.2 POS-1b (#105, açık)

Kapsadığı bloklar: A·P-54F, A·P-55, A·P-58, A·P-60, A·P-61, A·P-87 (bayraklar),
A·S-09, A·S-10 (elle kg). PR birleşince A·P-60, A·P-61 ve A·S-09 "biz" olur.

| Kimlik | Başlık | Kapsam (blok) | Kabul ölçütü | Büyüklük |
| --- | --- | --- | --- | --- |
| D1b-1 | Kategori tipi ve kategori görseli | A·P-54F. Plan bunu 1b'ye yazmıştı; ne kodda ne 1b belgesinde var. `PosMenuCategory.kind` (ana / ekstra / ciro dışı) eklenir; ciro dışı kategori raporlarda ciroya katılmaz. Kategori görseli ürün görseli altyapısıyla yapılır. | e2e: ciro dışı kategori satışı ciro raporuna girmez. Bileşen testi: görsel yükleme. | M · **VAR (D1b dalı)** |
| D1b-2 | Satış ekranı ön izlemesini düzenlenebilir yapmak | A·P-55. Bugün salt okunur. Gereken: "+ Ürün" ve "+ Alt kategori" kutucukları, kutucuğa dokununca ürün penceresi, kutucukları sürükleyerek sıralama (`PUT /pos/menu/items/order` zaten var), görünüm tercihini hatırlama. | Bileşen testi: ön izlemeden eklenen ürün listede görünür. | M · **VAR (D1b dalı)** |
| D1b-3 | Toplu fiyatı tek adımda geri almak (fazla) | A·P-60. ESL hedefi. Son toplu değişiklik tek düğmeyle geri alınır. | e2e: geri alma bütün fiyatları ve ileri tarihli fiyatları eski hâline getirir. | S · **VAR (D1b dalı)** |
| D1b-4 | Belge düzeltmesi: "etiket yazdır" | Plan bu maddeyi hem POS-1b'ye hem POS-6'ya yazıyor. POS-6'da tek yere bağlanır. | Plan satırı tek. | XS · **VAR (D1b dalı)** |

### 2.3 POS-2 (main, #104)

Kapsadığı bloklar: B·P59, B·P59b, B·P65…P70, B·P90, B·P91, B·R267…R270,
B·REA, B·A1 ve satış ekranında B·S1…B·S8.

D1c sonrası **biz 20, Kardo 4** (B·REA, A1, S3, S8). Kanıtlar §1.B ve [D1c raporunda](pos-d1c.md).

İlk inceleme (main + 2b): **biz 6** (P59b, R270, S1, S2, S5, S6), **berabere 1**
(P91), **Kardo 17**. Main'e göre: biz 5, berabere 1, Kardo 18.

| Kimlik | Başlık | Kapsam (blok) | Kabul ölçütü | Büyüklük |
| --- | --- | --- | --- | --- |
| D2-1 | Adisyon notu | B·S4, D·E2. Plan'da hiç yok. `SET_TICKET_NOTE` komutu, adisyon başlığında not simgesi, hazır notlardan seçim. Fişte basılması POS-6'nın işi. | e2e: not komutu sürüm ve `clientOpId` ile yinelenmez. Bileşen testi: Enter ile kaydedilir. | S |
| D2-2 | Seçenek grubu ve menü bölümü detay sayfaları | B·P67, B·P70. `/panel/satis-ekrani/secenekler/:id` ve bölüm adresi. Öğe kartında satır içi reçete. "Tüm öğelere uygula" plan'da POS-2'ye yazılıydı, yapılmadı. "Bileşen satışları" raporuna bağlantı. | Doğrudan adresle açılır. e2e: "tüm öğelere uygula" her öğenin reçetesine yazar. | M |
| D2-3 | Liste sıralama ve adreste durum | B·P65, P66, P68, P69, P90. Ad sütununa sıralama (elle sıra varsayılan kalır). Notlarda "A→Z" düğmesi. Tür sekmesi ve arşiv seçimi adrese yazılır (`tur=`, `arsiv=1`). | Bileşen testi: adresle açılan sayfa doğru sekmede. | S |
| D2-4 | Menü bölümüne "geçici kapalı" bayrağı | B·P68. Bölüm arşivlenmeden satıştan çekilir. Kopyalamada onay ve adı o anda düzenleme. | e2e: kapalı bölüm satış paketinde yok, menü ürünü zorunlu bölüm kapalıysa satılamaz ve nedeni söylenir. | S |
| D2-5 | Seçenek raporlarının sınırları | B·R267…R269. `maxDays` 366'dan 730'a. Seçim grubunda çoklu süzgeç. `q` araması üst kalemin ürün adına da bakar. | e2e: 700 günlük aralık kabul edilir. | S |
| D2-6 | Ürün bağında seçenek gizleme | B·REA (`override_activity` karşılığı). `PosMenuItemOptionGroup.hiddenOptionIds`; örnek: "bu üründe yulaf sütü yok". | e2e: gizlenen öğe o üründe pakette yok, başka üründe var. | S |
| D2-7 | Ürün penceresinden kısa yollar | B·P59, B·P59b. "Yeni bölüm" (açılınca ürüne kendiliğinden bağlanır) ve "Bu ürüne özel seçenek" (grubu açar ve bağlar). | Bileşen testi. | S |
| D2-8 | Bileşen KDV özellik testi | Plan, "bileşen KDV'leri toplamı = satır KDV'si" için özellik testi istiyordu; yalnız fiyat paylaştırmasında var. | `fast-check` ile 1000 rastgele menü. | XS |
| D2-9 | Belge çelişkisi | `docs/pos-2.md`, "dağıt / detayda kal"ı POS-4'e; plan §10 ise POS-2b'ye bağlıyor. Kod 2b'de. Belge düzeltilir. | Tek kaynak. | XS |

**Durum (d1c, `pos/d1c-secenekler`):** D2-2, D2-3, D2-4, D2-5, D2-6, D2-7, D2-8, D2-9,
D2-10, D2-11 **VAR** (kod yolları ve testler 1.B bloklarında ve d1c raporunda).
D2-1 **VAR**: POS-4'ün `SET_TICKET_NOTE` ve `TicketNoteDialog.tsx`'i üstüne d1c
hazır notlar, Enter kayıt, `clientOpId` e2e'si ve §6.4.1 kuralını ekledi
(`pos-ticket-note-d1c.e2e-spec.ts`, `TicketNoteD1c.test.tsx`). D2-8: `apps/api/src/pos/selection-d1c.spec.ts`
"özellik: set menü KDV ayrıştırması" (tohumlu 1000 menü; `fast-check` eklenmedi).

Diğer aşamalara bağlı olanlar:

- B·S7 (opsiyon tükendi): POS-3 birleşince kapanır. (d1c: POS-3 main'de, VAR.)
- B·S8 (marş) ve B·A1 (tek satır basımı, bileşen yönlendirmesi): POS-6.
- B·S3: D1-8 ile aynı iş.

**Kullanılabilirlik:**

- **Dokunuş:** zorunlu seçenekli üründe varsayılan seçim varsa 2 dokunuş,
  varsayılansız tek zorunlu grupta 3. Klavyeyle "ürün + 1 + Enter".
- **Pencereler:** seçenek düğmeleri 56/64 px; rol ve `aria` etiketleri yerinde.
  Yükleniyor, hata ve boş durumları ayrı. Sıralama klavyeyle yapılır ve ekran
  okuyucuya duyurulur.
- **Zayıf yer:** ürün penceresinde ve notlarda bazı düğmeler 44 px'in altında
  kalabilir. Dokunma hedefi taraması S boyutunda ayrı bir iş olarak D2-3'e
  eklenebilir.

### 2.4 POS-2b (#107, açık)

Yalnız bu dalda olanlar (main'de yok):

- koşullu grup;
- "opsiyonları adet boyunca dağıt";
- "eklemeden sonra açık kalsın";
- menüyü fişte tek satır bayrağı (yalnız veri);
- 7 dilli seçenek, grup ve bölüm adları;
- stok kartından seçenek ekleme;
- satış adetlerinde "Menü ek ücreti" sütunu.

1.A, "seçenek ve bölüm adlarında çok dil kodda yok" diyordu. Bu madde 2b'de
VAR; 1b'ye bakıldığı için orada görülmemişti.

| Kimlik | Başlık | Kapsam | Kabul ölçütü | Büyüklük |
| --- | --- | --- | --- | --- |
| D2b-1 | Profil varsayılanı | POS-3 birleşince "açık kal" ve "dağıt" için terminal profili varsayılanı (`docs/pos-2b.md:69-72`). | Bar profilinde açık kal açık, salon profilinde kapalı (e2e). | S |
| D2b-2 | B·A1'in basım tarafı | `printAsSingleLine` basımı ve bileşen kartı POS-6 kabulüne yazılır. | POS-6 kabul satırı. | XS |

**Durum (d1c):** D2b-1 **VAR** — ayarlar `keepChoiceOpen`, `splitOptionsPerUnit`
(`apps/api/src/pos/settings.ts`, `apps/web/src/lib/posFloor.ts`; satış ekranında
kasiyer tercihi yoksa profil varsayılanı geçer); e2e `pos-options-d1c` "terminal
profili varsayılanı…", web `PosScreenD1c.test.tsx`. D2b-2 **VAR** — kabul satırı
`docs/pos-plan.md` POS-6 "Kabul (Kardo çizelgesi B·A1, D2b-2)".

### 2.5 POS-3 (#106, açık)

İlk incelemede C·P3-01…19 için sonuç 10 biz, 9 Kardo idi. İlk düzeltmede 13 biz, 6 Kardo oldu. D1d devri ve POS-10c sonrasında **biz 15** (01–05, 07–08, 10–15, 17, 19), **Kardo 4** (06, 09, 16, 18). D3-4 ad klavyesi ve POS-10c telefon düzeni iki eksiği kapattı. D3-13 renk tabanını tamamladı, §6'daki gri fiş kuralı açık. [Uygulama ve denetim kaydı](pos-d1d.md) D3-1…13 ile Y-7'nin salon eşiğini kapsar. Aşağıdaki kabul tablosu ilk bulguları gösterir.

| Kimlik | Başlık | Kapsam (blok) | Kabul ölçütü | Büyüklük |
| --- | --- | --- | --- | --- |
| D3-1 | Bölüm detayında masa listesi | C·P3-03. Krokinin yanında "Masalar (n)" listesi: ad, durum (Boş / Dolu / Temizlenecek), sandalye. Sürükle ve klavye ile sıralama (`PUT /pos/areas/:id/tables/order`). Arşivli masaları göster ve geri al (ad çakışması denetimiyle). Boş ızgarada açıklamalı boş durum. | e2e: sıra satış ekranına yansır; geri alınan masa aynı adla çakışırsa 409. | M |
| D3-2 | Kroki: yuvarlak şekil ve boyut tutamağı | C·P3-04. `LayoutFixture.shape` (RECT / ROUND); panelde şekil düğmesi ve satış ekranında çizim. Seçili öğede sağ alt köşe tutamağı. | Bileşen testi: tutamakla boyut değişir; klavyeyle boyutlandırma korunur. | M |
| D3-3 | Masa renginde özel renk | C·P3-05. SwatchPicker'a "Özel renk" (`input type=color` ve hex alanı). | Bileşen testi: geçersiz hex reddedilir. | XS |
| D3-4 | Boş adisyon bırakmamak ve ad için ekran klavyesi | C·P3-10. Masaya dokunup ürün eklemeden çıkılırsa boş adisyon açık kalıyor. Gereken: 0 kalem, "sipariş bekliyor" ve kira bırakıldıysa adisyon kendiliğinden iptal; ya da ilk kalemde açılış. Dokunmatik cihazda ad alanı için ekran klavyesi. | e2e: boş adisyon kalmaz. Dokunuş sayısı: masa aç + 1 ürün + kaydet, kişi sorusu kapalıyken ≤ 3 (bugün 5, Kardo 3). | S |
| D3-5 | Başlık sayacı ve salon rehber turu | C·P3-01, P3-03. "Bölümler (n)". Üç adımlık tur: bölüm ekle → masa ekle → kroki kaydet (TourHost). | Bileşen testi: tur adımları sırayla. | S |
| D3-6 | Ayar sayfasında üç Kardo anahtarı | C·P3-06. "Ödeme tamamlanınca adisyonu kapat" (POS-5), "sipariş zil numarası" ve "hesap yazdırılınca masa rengi" (POS-6) `SETTING_META`'ya "yakında" rozetiyle girer; davranış ilgili aşamada. | Bileşen testi. | XS |
| D3-7 | Adisyona sonradan ad vermek | C·P3-09. "Ad ver" çipi, `askName` ayarından bağımsız görünür. | Bileşen testi. | XS |
| D3-8 | Tükendi ekleri | C·P3-15. Pencerede "kim, ne zaman işaretledi" gösterilir (API `setByName` ve `createdAt` döndürüyor). Tükendi ürünün adisyonda var olan kaleminin adedi artırılamaz (`docs/pos-3.md:255-256`). Tükendi düğmesi masa planı ekranına da gelir. | e2e: adet artırma `409` ile reddedilir. | S |
| D3-9 | Dar ekranda açık adisyonlar | C·P3-19. 320 px'de yan panel yerine "Açık adisyonlar" düğmesi (`FloorScreen.tsx:264`). | Bileşen testi 360 px. | S |
| D3-10 | Eksik testler | C·P3-02, P3-13: `POS_AREA_HAS_OPEN` için e2e, `isMine` için birim testi. | Testler yeşil. | XS |
| D3-11 | Çok süreçte canlı olaylar | C·P3-14. Yayın süreç içi; `events.service.ts:10`'da LISTEN/NOTIFY köprüsü yok. İkinci API süreci açılmadan önce Postgres LISTEN/NOTIFY'a geçilir. | e2e: iki süreçte bir olay iki istemciye de ulaşır. | M |
| D3-12 | Belge ile kod farkları | Planda yazanlar kodla eşleşmiyor: `/satis/salon` ayrı rota (kodda `/satis` içinde görünüm), genel `/pos/tables` ucu, "masa sürükle sıralama ve arşivi". D3-1 bunların sonuncusunu kapatır. Diğer ikisi belgede düzeltilir. | Plan ile kod aynı. | XS |

Sonraki aşamaya düşenler

| Blok | Konu | Aşama |
| --- | --- | --- |
| C·P3-06 | Ödeme sonrası kapatma, zil numarası ve fiş sonrası renk | POS-5/6 |
| C·P3-09 | Para çekmecesi | POS-6/8 |
| C·P3-16 | Hesap fişi basılınca beş dakika gri | POS-6 |
| C·P3-17 | Panel dikkat listesi, Y-7 kalanı | POS-8 |
| C·P3-18 | Müşteri ekranı, KDS, yazıcı, zil ve ÖKC köprüsü | POS-6/9 |
| C·P3-18 | Genel satış alanlarında klavye ayarı, kiosk | D1a, kiosk POS-10 sonrası |

**Kullanılabilirlik** — Kroki klavyeyle düzenlenir. Kirayı elinde tutan kişi ve devralma işlemi görünür. Akış kopunca yoklama çalışır. Varsayılan kişi sorusuyla beş, sorular kapalıyken üç dokunuş gerekir. Tükendi penceresi salondan açılır. Telefonda açık adisyonlar tek çekmecede görünür. Masa taşıma ve birleştirme POS-4 ile, telefon düzeni POS-10c ve D3-9 ile tamamlandı.

## 3. İleri aşamalar (POS-4…POS-10)

Her aşama için üç başlık var:

- **Karşılanacak sayfalar:** aşamanın karşılayacağı Kardo sayfaları. Blok
  kimlikleri 1. bölümdeki ayrıntıya götürür.
- **Fazlası:** o sayfaların oylamasını kazanmak için aşamanın içermesi
  gereken görünür fazlalar. Ölçülebilir yazıldı.
- **Plan eksiği:** `docs/pos-plan.md`'nin aşama bölümünde yazılı olmayan
  Kardo maddeleri. Bunlar plana eklenmezse aşama bitince de o sayfayı Kardo
  kazanır.

Bu belge planın aşama bölümlerini değiştirmez; onları POS-4 ajanı
güncelliyor. Aşağıdaki "plan eksiği" maddeleri o güncellemeye girdi olarak
yazıldı.

**Genel plan eksiği:** `docs/pos-plan.md`, Kardo satış ekranı incelemesinin
`K pos/11`, `K pos/12` ve `K pos/13` dosyalarına hiç atıf yapmıyor; KP maddeleri
`K pos/10`'da bitiyor. Bu üç dosyadan çıkan maddeler aşağıda aşamalarına
dağıtıldı.

### 3.1 POS-4: adisyon işlemleri, indirim, kampanya, yerinde onay

**Karşılanacak sayfalar:**

- Panel: D·P1 (onay talepleri kaydı), D·P2 (onay kuralları), D·P3…P6
  (kampanya, kampanya detayı, happy hour, süreli indirim), D·P7 (indirim
  türleri), D·A2 (Notlar ayarları), D·S7 (rol ve POS işlem yetkileri), D·S8
  (atık).
- Raporlar: D·R1…R4 (silinen ürün, fiyat değişikliği, ikram, indirim özeti).
- Satış ekranı: D·E1…E6, C·P3-09 (taşı / birleştir), A·P-58F (dinamik fiyat).

**Fazlası** (kazanmak için):

1. İndirim geri alınabilir: `REMOVE_DISCOUNT` komutu. Kardo'da kaldırma yolu
   yok (`K pos/12:32`).
2. Kalem silmede 5 sn, taşıma ve birleştirmede 10 sn "Geri al".
3. İkram, iptal, atık ve fiyat düşürmede sebep çipleri (tek dokunuş). Eşik
   üstünde yerinde PIN onayı; uzaktan onayla aynı `PosApproval` kaydına yazılır.
4. Rol limitleri: indirim %, ikram ₺/gün, iptal adedi/gün (`PosRoleLimit`,
   plan:566-567).
5. Tek promosyon motoru:
   - aktif/pasif anahtarı ve şube/kanal kapsamı;
   - kullanım sayacı ve ciro etkisi kartı;
   - sepette "neden bu indirim" açıklaması;
   - öncelik sırası sürükle-bırak;
   - kaydetmeden önce örnek sepet simülatörü.
6. Onay talebi listesinde:
   - bağlam kartı: adisyon özeti, personelin bugünkü iptal ve ikram adedi,
     şüpheli işlem bayrağı;
   - üstte medyan karar süresi kartı;
   - süzgeçler adreste.
7. Ödemeli adisyon iptal edilmez, iade akışına yönlenir. Kardo ödeme alınmış
   adisyonu tek onayla siliyor (`K pos/12:54`).

**Plan eksiği** (1.D "Plan eksikleri" 2–7, 18–20):

- Kalem menüsünün tam listesi: İkram, İptal, Atık, İndirim (tutar / yüzde /
  ön tanımlı), Ürünleri taşı.
- Gruplu satırı tek adetlere açma; satırda indirim rozeti ("-%10").
- İndirimi kaldırma; taşıma ve birleştirmede "Geri al".
- Satış ekranında elle kampanya seçimi ("kampanya seçiniz", `K pos/10:50`).
- Kampanya ve indirim türünde arşiv ve aktif/pasif anahtarı.
- Adisyon düzeyinde not (D2-1 ile bugünden yapılabilir).
- Kampanya simülatörü planda "POS-4b sonrası"; kazanmak için POS-4b'ye
  alınmalı.
- Onaycı başına bildirim kanalı seçimi (POS-10 ile ortak).
- POS-1'in `REMOVE_LINE` kaldırmalarının satış kaydına yansıması (D1-1).
- "Ödeme alabilir" kişi yetkisi.
- "Yeni siparişlerde bildirim" ve "ödeme bildirimleri" kişi tercihleri.

### 3.2 POS-5: ödeme, bölme, iade, cari, sadakat

**Karşılanacak sayfalar:**

- Panel: D·P8 ve P9 (cari ve müşteri detayı), D·P10…P13 (personel indirimi,
  ürün puanları, personel tüketimi, puanla satış), D·P14 (panelden adisyon
  detayı), D·P15 (Loyalty ürünleri), D·A1 (Ödeme ayarları), D·A3 (Servis
  ücreti), D·S1…S4 (adisyonlar, hesaplar, ödemeler, tutar hatalı adisyonlar).
- Satış ekranı: D·E7…E10, A·S-12, A·S-13, A·P-87 (ödenmez, sadakat).

**Fazlası:**

1. Kesir, kalem ve kişiye göre bölme. Kalan kuruş son paya düşer; Kardo'da
   belirsiz (`K pos/12:96`). Özellik testi `split.spec.ts`.
2. Kapanışta tutar eşitliği zorunlu (`TICKET_UNBALANCED`). Panelde "POS
   fişleri: 0 hatalı" sayacı önlemenin kanıtıdır; Kardo 0,20 ₺ eşikle
   sonradan yakalıyor.
3. Dokunuş ölçütleri:
   - tam nakit ödeme 2 dokunuş (bugünkü hâl korunur);
   - 1/2 bölme ≤ 4 dokunuş;
   - tek dokunuşla tam ödeme bütün yöntemlerde (D1-10).
4. Ödeme yöntemi iki katmanlı (tür + sağlayıcı); yeni yemek kartı
   yapılandırmayla eklenir. Bahşişin personele dağıtım kuralı.
5. Cari:
   - limit rozeti ve `422 ACCOUNT_LIMIT`, yetkili PIN'le aşılır;
   - ekstrede fişe tek tıkla geçiş;
   - cari tahsilat kasa kapanışına kalem olarak düşer.
6. Panelden adisyon detayında:
   - olay günlüğü zaman çizelgesi (`PosTicketEvent` hazır);
   - kalem kaldırma yalnız sebep, yetki ve kayıtla;
   - kasa kapanışı onaylıysa ödeme eklenemez (`409 CLOSING_LOCKED`).
7. Personel: `/m/puanim` ekranı (kalan puan, alınabilir ürünler). Personel
   tüketimi personel maliyeti raporuna eklenir.

**Plan eksiği** (1.D 8–14; 1.A):

- Ödeme ekranının bileşenleri ve kabul ölçütü:
  - ekran tuş takımı;
  - 1/2…1/n düğmeleri;
  - Seçilen / Ödenen / Kalan / Toplam satırı;
  - ödeme geçmişi paneli;
  - ödenen kalemin soluk ve üstü çizili gösterimi.
- Tek dokunuşla tam ödeme (`payAllWithPm`, `K pos/13:40`).
- Panelden "Adisyonu kapat"; kalem kaldırmada Kardo'nun 14 gün sınırı ve geri
  alma.
- Raporlar plan gövdesinde yok, yalnız §5.1'de:
  - sadakat indiriminin kalemlere dağıtılması ve Loyalty ürünleri raporu;
  - "Puan ile satışlar" raporu;
  - personel tüketimi raporu.
- Personel puanında "kategoriye uygula"; "personel ücretsiz ekstra ürün
  alamaz" ayarı.
- POS'ta cari ekranı (liste + müşteri detayı).
- Sadakat kartını barkodla okutma.
- Ödeme yöntemi sıralaması (D1-4).

**POS-5 sonrası durum (pos/05-odeme):** ayrıntı `docs/pos-5.md`, sayılar §9.

- Fazla 1 (kişi ve kalem bazlı kısmi adet, "bölme bitti" bildirimi): yapıldı.
- Fazla 2 (tutar eşitliği, "POS fişleri: 0 hatalı"): yapıldı.
- Fazla 3 (dokunuş): tam nakit 2, hızlı yöntem 1, 1/2 bölme 4 (testte), kalem bazlı 3.
- Fazla 4 (tür + sağlayıcı, bahşiş dağıtımı): yapıldı; bahşişin kasa kapanışına etkisi raporda ("kasadan nakit ödenecek"), kapanış formu POS-8.
- Fazla 5 (cari): limit, yetkili PIN, ekstrede fişe geçiş yapıldı; cari tahsilatın kasa kapanışına kalem olması POS-8.
- Fazla 6 (panelden adisyon): yapıldı (olay günlüğü, `CLOSING_LOCKED`, 14 gün).
- Fazla 7 (personel): `/m/puanim` yapıldı; personel maliyeti raporuna ekleme yapılmadı (personel tüketimi raporunda liste değeri ve reçete maliyeti var).
- Plan eksiklerinden yapılmayanlar: sadakat kartını barkodla okutma (D·E2) ve ödenmez/sadakat için hazır sistem yöntemi.

### 3.3 POS-6: mutfak, istasyon, KDS, yazıcı, fiş, numaratör, müşteri ekranı

**Karşılanacak sayfalar:**

- Panel: E·P-01 (barkod etiketleri), E·P-02 (yazıcılar), E·P-03 (istasyonlar),
  E·P-04 ve P-05 (numaratör ve TV ekranı), E·P-06 ve P-07 (fiş şablonları ve
  düzenleyiciler), E·P-08 (arka ekran slaytı), E·A-01 (Yazdırma ayarları).
- Satış ekranı: E·S-01 (mutfak ekranı), E·S-02 (müşteri ekranı), E·S-06
  (yazdırma kuyruğu), E·S-10 (garson çağırma).
- Ötekiler: B·S8 (marş), B·A1 (tek satır basımı, bileşen kartı), A·S-10
  (tartı), C·P3-18 (KDS, müşteri ekranı, yazıcı köprüsü rolleri).

**Fazlası:**

1. KDS:
   - istasyon, hedef süre, gecikme rengi, expo;
   - tek dokunuşla "hazır" ve 5 sn geri al;
   - iptal ve değişiklikte kartta kırmızı şerit ve ses;
   - gece kipi;
   - dokunma hedefi ≥ 48 px;
   - ortalama hazırlama süresi raporu.
2. Yazdırma kuyruğunda iş durumu (bekliyor / basıldı / hata) satış ekranında
   rozet olur. Köprü çevrimdışıysa "mutfağa gitmedi" uyarısı çıkar. Yeniden
   bağlanmada çift fiş olmaz (e2e).
3. Yazıcı:
   - son başarılı basım ve son hata sütunu;
   - 2 başarısız denemeden sonra yedek yazıcıya aktarma;
   - arşivlenen yazıcıya bağlı ürünleri yenisine taşıma.
4. Fiş şablonu:
   - gerçek son adisyonla ön izleme;
   - kaydedilmemiş değişiklik uyarısı;
   - şube başına etkin şablon;
   - 42 ve 48 sütun anlık görüntü testleri;
   - mutfak fişinde alerjen ve not için ayrı, büyük puntolu blok;
   - "2. MARŞ" bandı.
5. Numaratör:
   - TV bağlantısı karekodla;
   - izlenecek KDS ve kanal seçimi;
   - "son bağlantı" 2 dk'yı aşınca kırmızı rozet;
   - KDS'te "hazır" olan sipariş TV'de 2 sn içinde görünür.
6. Müşteri ekranı tanımsızken kurulum adımları ve eşleme kodu gösterir;
   Kardo'da boş mavi ekran (`K pos/11:59`).
7. Yazdırma kurallarında her satıra "bu kural şu fişleri basar" ön izlemesi ve
   senaryo setleri (kafe / restoran / paket).

**Plan eksiği** (1.E POS-6 1–10; 1.B):

- Yazıcı arşivi ve sıralaması.
- Hazır istasyon seti (`stations/seed_defaults`).
- Numaratör sayfasında "hızlı satışta ürün yazdır kapalı" uyarısı ve "en az
  bir KDS" önkoşulu.
- Fiş şablonu: aktif şablon seçimi, kopyala, "varsayılana dön", son aktif
  şablonun silinememesi, blok seçenekleri.
- Fişte Wi-Fi bilgisi ve QR bloğu; Wi-Fi şifreleri hiçbir aşamada yok.
- Arka ekran slaytı yönetim sayfası.
- KDS: Tamamlananlar sekmesi, sayaçlar, bildirim paneli, gece kipi, KDS
  seçici, boş durum.
- Müşteri ekranının boş durumu.
- Yazdırma kuyruğunda bekleyen işleri yeniden çekme ve köprü uyarısı.
- 14 yazdırma anahtarından beşi tek tek yazılı değil.
- "Etiket yazdır" tek aşamaya bağlanmalı (D1b-4).

### 3.4 POS-7: paket, gel-al, kurye, platform, QR menü

**Karşılanacak sayfalar:** E·P-09 (paket servis adresleri), E·P-10…P-12 (QR
menü, QR ayarları, QR raporları), E·P-13 (teslimat ayarları), E·P-14 (paket
siparişler), E·P-19 (mobil menü, içeriği bilinmiyor), E·S-03 (paket servis
ekranı), A·P-58F (paket ve kanal fiyatı).

**Fazlası:**

1. Arayan numara → müşteri kartı, son sipariş ve "aynısını tekrarla" (tek
   dokunuş).
2. Platform ve kendi siparişlerimiz tek panoda. Söz verilen süreyi aşan sipariş
   kırmızı ve ayrı sayaçta.
3. Platform kartında:
   - bağlantı sınaması, son sipariş zamanı, hata kılavuzu (52. aşama deseni);
   - platform menü eşleme ekranı ve eşlenmemiş ürün sayısı;
   - "N dk içinde kabul edilmezse uyarı".
4. Kanal başına fiyat ve platform komisyonuyla net ciro ve kârlılık.
5. QR menü:
   - menü katalogdan okunur, ayrı kopya tutulmaz;
   - ilk boyama ≤ 1 sn;
   - erişilebilirlik puanı ≥ 95;
   - masa QR'ı adisyon açıkken geçerlidir (kapalı masaya sipariş `403`);
   - toplu QR PDF'i;
   - "bakıldı ama alınmadı" oranı.

**Plan eksiği** (1.E 11–15, 21):

- Platform listesinde Fuudy ve Hesap Kurye yok; Delivery Hero ayrı
  yapılandırma olarak yazılı değil (`K pos/13:54`).
- Teslimat ayarları sayfası aşama metninde yok, yalnız §11 varsayımında.
- Paket panosunda sayaçlar, liste + detay düzeni ve elle yenile.
- QR menü: QR'a özel sıralama ve gizleme, alerjen, masa başına QR ve toplu
  indirme, mutfak saatleri, QR raporları, "hesap / su" istekleri.
- Donanım Wi-Fi zili.
- Mobil menü planda hiç geçmiyor.

### 3.5 POS-8: kasa oturumu, gün sonu, POS raporları

**Karşılanacak sayfalar:** D·S5 (kasa kapanışları), D·S6 (kasa açma
geçmişi), D·S2 (hesaplar), D·R5…R8 (kuver, masa, personel satış, kasa gider
özetleri), D·E11…E15 (POS'ta kasa kapanışı, giderler, raporlar, kasa başlatma,
X/Z).

**Fazlası:**

1. POS'ta kör sayım. Sayım kaydedildikten sonra yöntem başına fark gösterilir;
   fark nedeni zorunludur (`422 REASON_REQUIRED`). Kardo'da fark ekranı yok
   (`K pos/12:60`).
2. Açık adisyon varken kapanışta gerekçe ya da devretme istenir. Kardo yalnız
   uyarıyor.
3. Ölçütler:
   - kasa kapanışı ≤ 2 dk;
   - POS toplamı ile panel kapanışı birebir;
   - kapanış girişi ≤ 90 sn;
   - gider girişi ≤ 3 dokunuş + tutar.
4. POS raporları ekranında Kardo'nun 10 kartı, ayrıca personel ve saat dilimi
   kırılımı (Kardo'da yok). Kasiyerin kendi vardiyası varsayılan.
5. Kasa açma geçmişi zaman çizelgesinde açılış, ara çekim, satışsız çekmece, X
   ve Z yer alır. Satışsız çekmece günde N'den fazlaysa şüpheli işlem sayılır.
6. Z'den sonra o iş gününe satış yazılamaz (`409 DAY_CLOSED`). Açılış tutarı
   önceki kapanışta bırakılan tutardan önerilir.

**Plan eksiği** (1.D 15–17):

- POS raporlar ekranının içeriği: 05:00 gün sınırı, 10 kart, kategori ve ödeme
  tipi kırılımı, Yazdır.
- POS kasa kapanışında:
  - açık masa uyarısı ve masa adları;
  - kapanış fişi yazdırma;
  - kapanıştan sonra PIN ekranına dönüş.
- Panel kapanışında açık adisyon uyarısı da kodda yok (`finance.ts:429`).
- Banka kırılımı (`register_closing_banks`).

### 3.6 POS-9: ÖKC, TSM, satış e-belgesi

**Karşılanacak sayfalar:** E·P-15 (POS cihazları), E·P-16 (TSM), E·P-17
(e-fatura ve muhasebe aktarımı), E·P-18 ve A·P-169 (ürün KDV oranları, ÖKC
sırası), E·S-07 (ÖKC akışları).

**Fazlası:**

1. ÖKC kilidi masa kartında ve adisyonda kalıcı rozet olur, mali fiş numarası
   görünür. Kardo bunu yalnız pencereyle anlatıyor.
2. Entegrasyonsuz kapatma gerekçeli olur; gün sonunda "eşlenmemiş" listesi
   çıkar.
3. Cihaz kartında:
   - bağlantı sınaması ("cihaza ulaşıldı, sicil eşleşti");
   - son mali fiş numarası ve son Z;
   - yönetici PIN'i hiçbir uçtan dönmez.
4. TSM bağlantı durumu ve bekleyen adisyon sayısı.
5. KDV oranı değişimi tarihli olur; kullanımdaki grup silinemez.

**Plan eksiği** (1.E 16–18):

- Kapalı adisyonun muhasebe ve e-belge sistemine aktarımı: toplu, yeniden
  deneme kuyruğu, aktarılamayanlar listesi. KP-41'de var, aşama metninde yok.
- e-Adisyon ve Paraşüt / WeFact sürücü kararı.
- Beko'ya özgü fiş kontrolü.

### 3.7 POS-10: uzaktan onay, çevrimdışı, el terminali, girişler

**Karşılanacak sayfalar:**

- E·S-08 (onayın satış ekranı tarafı), D·P1 ve D·P2 (bildirim kanalları).
- E·S-09 (çevrimdışı; bugün "biz").
- E·S-11 (QR ile giriş), E·S-12 (sürüm uyarısı), E·S-13 (el terminali).
- E·S-04 ve E·S-05 (satış ekranında Görevler ve QR Mesailer).
- A·S-01 (dil seçici), A·S-15 (diller), C·P3-19 (telefon düzeni).
- E·S-14 (kiosk): aşaması yok.

**Fazlası:**

1. Çevrimdışı:
   - 30 dk çevrimdışı satış;
   - kalıcı kuyruk ve "kuyrukta N işlem" sayacı;
   - bağlantı göstergesi çevrimiçiyken de küçük simgeyle görünür (bugün yalnız
     çevrimdışıyken).
2. Onay kararı garsonun ekranına SSE ile ≤ 2 sn içinde düşer (e2e). Garson
   bekleyen talebini geri çekebilir.
3. Görevler ve mesailer bizde Kardo'dan derin: panel, `/m/gorevler`, kiosk QR
   ve giriş-çıkış tablosu var. Satış ekranı alt çubuğuna rozetle bağlanmaları
   yeter. PIN girişi "mesaiyi başlat?" sorusuyla birleşir (tek dokunuş).
4. Sürüm bandı adisyon doluyken yenilemez. Çok eski istemci `426` ile
   reddedilir.
5. El terminali:
   - 360 px'de tek elle kullanım;
   - masada sipariş → mutfağa gönder ≤ 3 dokunuş;
   - dokunma hedefi ≥ 48 px.

**Plan eksiği:**

- "Zamanlanmış onay bekliyor" durumu talep durumları listesinde yok (1.E 19).
- Kiosk siparişi ve `kiosk_sliders` bilinçli olarak plan dışı.

> **Oylama riski: kiosk.** Kiosk planda bilinçli olarak dışarıda bırakıldı
> (plan §12). Ama Kardo'da bir terminal türü olarak var. Plana aşama olarak
> yazılmazsa E·S-14 bloğu hep Kardo'nun kalır.

## 4. Oylama özeti

> **POS-5 güncellemesi (pos/05-odeme):** POS-5 bloklarının yeni oylaması ve toplam
> sayılar §9'da: 161 blokta **34 / 1 / 126** (biz / berabere / Kardo). Aşağıdaki
> sayılar ilk hâliyle duruyor. İki dalın ayrı sonuçları §8 ve §9’da.

### 4.1 Sayılar

**Çizelge:**

- 157 blok (sayfa, ekran, pencere ya da ayar grubu).
- 773 Kardo maddesi. Durum sayıları alt incelemelerin kendi sayımıdır; birinci
  etiket esas alınmıştır.

| İnceleme | Blok | Madde | VAR | KISMİ | EKSİK | PLANLI |
| --- | --- | --- | --- | --- | --- | --- |
| 1.A POS-1/1b | 30 | 185 | 89 | 35 | 20 | 41 |
| 1.B POS-2/2b | 24 | 106 | 76 | 10 | 10 | 9 (+1 doğrulanamadı) |
| 1.C POS-3 | 19 | 118 | 87 | 9 | 6 | 16 |
| 1.D POS-4/5/8 | 49 | 195 | 43 | 13 | 5 | 134 |
| 1.E POS-6/7/9/10 | 35 | 169 | 6 | 6 | 27 | 130 |
| **Toplam** | **157** | **773** | **301** | **73** | **68** | **330** |

**Örtüşen bloklar:** bazı Kardo sayfaları iki incelemede iki açıdan ele
alındı. Bu yüzden benzersiz sayfa sayısı yaklaşık 151'dir.

| Blok | Aynı konudaki blok | Konu |
| --- | --- | --- |
| A·P-169 | E·P-18 | ürün KDV oranları |
| A·S-04 | C·P3-18 | terminal ayarları |
| B·S7 | C·P3-15 | tükendi |
| C·P3-09 | D·E2 | masa ve adisyon menüsü |
| A·S-12 | D·E7 | tek dokunuşla ödeme |
| B·S4 | D·E2 | adisyon notu |

### 4.2 Bugünkü dağılım

> Bu tablo kod incelemesinden önceki sayımdır; geçerli sayılar §6.5.2'de.

| Kod durumu | biz | berabere | Kardo |
| --- | --- | --- | --- |
| Yalnız main (bugün birleşmiş kod) | 11 | 1 | 145 |
| Açık PR'lar (#105, #106, #107) birleşince | 25 | 1 | 131 |

Main'de kazandığımız bloklar:

- A·P-45 Satış ekranına git
- A·P-88 Ödeme yöntemleri arşivi
- A·P-97 Tanımlı cihazlar
- A·S-05 Hızlı satış
- B·R270, B·S1, B·S2, B·S5, B·S6 (opsiyon envanteri, seçenek penceresi, menü
  penceresi, barkod, porsiyon)
- D·E8 Nakit penceresi
- E·S-09 Çevrimdışı

Berabere olan tek blok B·P91 (notlar arşivi).

Açık PR'lar birleşince bunlara 14 blok eklenir:

- A·P-60, A·P-61, A·S-09 (1b);
- B·P59b (2b);
- C bölümünden 10 blok: P3-02, P3-07, P3-08, P3-11…P3-17 (POS-3).

Kardo'nun önde olduğu 131 bloğun nedeni:

| Neden | Blok |
| --- | --- |
| En az bir madde EKSİK | 48 |
| EKSİK yok, en az bir madde KISMİ | 24 |
| Eksiği yalnız PLANLI maddeler | 58 |
| Madde etiketi yok; blok metni EKSİK diyor (A·S-12) | 1 |

### 4.3 Bütün aşamalar bitince beklenen dağılım

| Varsayım | biz + berabere | Kardo |
| --- | --- | --- |
| Plan bugünkü hâliyle uygulanır, bu çizelgedeki işler yapılmaz | yaklaşık 84 | yaklaşık 73 |
| Plan + §2 düzeltmeleri + §3 plan eksikleri ve fazlaları | 155 hedef | 2 risk (E·S-14 kiosk, E·P-19 mobil menü) |

Birinci satırda yalnız PLANLI eksiği olan 58 blok kapanır. EKSİK ya da KISMİ
maddesi olan 73 blok planda karşılığı olmadığı için Kardo'da kalır.

İkinci satırdaki iki risk şöyle:

- **Kiosk:** plan bilinçli olarak dışarıda bırakıyor.
- **Mobil menü:** içeriği hiç görülmedi.

"berabere" olan blokların "biz"e geçmesi için her blokta en az bir görünür
fazla gerekir. §3'teki "Fazlası" listeleri bunun içindir.

### 4.4 Riskler

1. **Canlı görülemeyen Kardo ekranları.** Bu sayfalarda Kardo maddeleri yol
   adlarından ya da tanıtım metinlerinden çıkarıldı. Gerçek Kardo ekranı daha
   zengin çıkarsa oylama değişebilir.
   - Satış ekranında hiç görülemeyenler (demo veri ya da yetki yok):
     - seçenek, varyant ve menü ürünü penceresi;
     - hızlı satış ekranı;
     - kart ödemesi, bahşiş, iade, cariye yazma, ÖKC'ye gönderme;
     - KDS sipariş kartı, paket sipariş kartı, müşteri ekranının içeriği;
     - Self Servis masası;
     - kasa kapanışı sonrası raporlar.
   - Panelde görülemeyenler: teslimat ayarları, paket siparişler, TSM ve kasa
     açma geçmişi (yetkisiz), QR menünün dört sayfası (abonelik), mobil menü
     ve istasyonlar (yalnız yol adı).
   - Kaynaklar: `K ozet-pos-asamalari.md:40-43`, `K pos/12:29`, `K pos/11:65-68`.
2. **Birleşme riski.** Üç açık PR aynı dosyalara dokunuyor (§2.0). Yanlış
   çözülen bir çatışma, VAR sayılan bir maddeyi bozabilir. D0-1'in kabul
   ölçütü bu yüzden tam test.
3. **Rapor zinciri kopuk** (D1-1). Satış ekranımızın satışları panelin silinen
   ürün, ikram ve indirim raporlarına düşmüyor. POS-4 bitse bile D·R1…R4
   bloklarını Kardo kazanır.
4. **Canlı olay altyapısı.** Main'de SSE ya da WebSocket hiç yok, POS-3 ile
   geliyor. POS-3 tek süreçte yayın yapıyor (D3-11). KDS, numaratör, onay ve
   garson çağrısı buna bağlı.
5. **Planın kaynak eksiği.** Plan `K pos/11`–`13`'ü okumamış. Aşama ajanları
   yalnız planı izlerse §3'teki "plan eksiği" maddeleri yapılmaz.
6. **Belge çelişkileri.**
   - Aşama bağları uyuşmuyor: ESL:39, ESL:240 ve ESL:32 planla farklı aşamaya
     bağlı. Planın kaydı tutarlı; ESL'nin güncellenmesi o dalı yöneten kanalın
     işi.
   - Dal kopyaları eski: POS-3 dalındaki plan eski; `docs/pos-2.md` ile plan
     §10 çelişiyor (D2-9).
7. **Katı oylama kuralı.** İki blokta yorum farkı olabilir.
   - **D·E6 (adisyon iptali):** Kardo'nun ödemeli adisyonu uyarısız silmesi
     bir özellik değil, zayıflıktır.
   - **D·S5 (kasa kapanışı):** panel sayfası tek başına "biz" sayılır.

   İkisi de kural gereği Kardo sayıldı.
8. **Tarayıcı doğrulaması yok.** Kullanılabilirlik yargıları koddan çıkarıldı.
   Kontrast, gerçek dokunma alanı ve odak sırası ölçülmedi. Oylamadan önce bir
   tarayıcı turu gerekir.

## 5. Yapılmayanlar

Her madde nedeniyle yazıldı. Alt incelemelerin kendi "Doğrulanamayanlar"
listeleri 1.A…1.E içinde, olduğu gibi duruyor.

### Okunamayan kaynaklar

1. **`pos/03b-birlesim` ve `pos/04-islemler` dalları.** Neden: uzak depoda bu
   adlarla dal yok (`git fetch` "couldn't find remote ref"). Sonuç: POS-3'ün
   1b/2b ile birleşik hâli ve POS-4'ün kodu bu çizelgede yok. Gereken: dallar
   açılınca 1.C ve 1.D bloklarının yeniden sayılması.
2. **1b PR açıklaması.** Neden: 1.A incelemesinde ağ kullanılmadı. Bulgular
   koda dayandığı için sonuç etkilenmedi.

### Doğrulanamayan maddeler

3. **Canlı görülemeyen Kardo ekranları:** §4.4 madde 1'deki liste. Maddeler
   kayıttaki yol ve mesaj adlarından çıkarıldı. Dokunuş kıyasları da tahmin
   olarak işaretlendi: Kardo hızlı satışı ve Kardo seçenek penceresi.
4. **Yalnız yol adı bilinen Kardo uçları.** `product_variants/override_activity`
   ve `product_packages` (`K pos/13:49`). `override_activity` EKSİK sayıldı
   (D2-6). `product_packages` hiçbir duruma sayılmadı.
5. **Testler koşulmadı.** "VAR" kanıtı test adı ve kod satırıdır. Bu iş yalnız
   `npm run typecheck` gerektiriyordu.
6. **Ekranlara tarayıcıda bakılmadı.** Kontrast ve gerçek dokunma alanı
   ölçülmedi.
7. **Doğrulanamayan tekil iddialar:**
   - ESL 88 hedefindeki "arşivli ödeme kalemi geçmiş kapanışta görünür".
   - Katalog fiyat değişikliğinin fiyat değişiklikleri raporuna yazılıp
     yazılmadığı (D·R2).
   - S7'deki "Boss / Asistan erişimi" yetkileri.
   - Kişiler sayfasında telefonla arama.
   - `useSortable` klavye desteği; yardım metninden çıkarıldı, ayrıca test
     edilmedi.
   - Belgedeki "site şeması satır 86" atfının hangi belgeye ait olduğu.

### Karşılaştırılamayan sayfalar

8. **QR Menü › Geri Bildirimler (ESL 111).** Blok açılmadı. Neden: ESL bu
   satırı POS'a bağlı saymıyor ("POS'a bağlı olmayan 10 açık satır") ve plan
   bunu bilinçli olarak "POS dışı" diyor (plan §11).
9. **Mobil Menü (`/pos-settings/mobile-menu`).** Blok açıldı (E·P-19) ama
   içeriği hiç görülmediği için yalnız "içeriği görülmeli" işi yazılabildi.

### Bu belgede bilerek yapılmayan

10. **Planın aşama bölümleri değiştirilmedi.** POS-4 ajanı güncelliyor. Yalnız
    bu dosyaya giden tek satırlık bağlantı eklendi. §3'teki "plan eksiği"
    listeleri o güncellemenin girdisidir.
11. **ESL (`kardo-kayitlari`) güncellenmedi.** Kayıt dalına yazılmaz.
    Önerilen durum değişiklikleri ve çelişkiler §4.4 madde 6'da.

## 6. Kardo kaynak kodu incelemesiyle düzeltmeler (pos/14)

### 6.0 Bu bölümün kaynağı ve atıf biçimi

- **Kardo kodu:** `origin/kardo-canli-inceleme` dalı, commit `46bbdb4`. Kardo
  satış ekranı `pos_react` v1.94.0'ın kaynak haritasından okundu.
- **Dosya yolları:** konu raporları `docs/kardo-inceleme/kod/` altında,
  `pos/kod/` altında değil. Özet `docs/kardo-inceleme/pos/14-kod-incelemesi.md`.
- **Kardo atıfları:**
  - `K kod/A:48` = `kod/A-adisyon.md` 48. satır. B, C ve D raporları da aynı
    biçimle anılır.
  - `K pos/14:50` = `pos/14-kod-incelemesi.md` 50. satır.
  - `K kaynak:11` = `kaynak-kaydi.md` 11. satır.
  - `K özet:41` = `ozet-pos-asamalari.md` 41. satır.
  - Satır numaraları rapor dosyalarınındır. Kardo'nun kendi dosya:satır
    numaraları raporların içinde yazılı.
- **Kural:** kod incelemesi canlı gözlemle çelişirse kod incelemesi esas
  alındı. Kardo'nun sunucu kodu okunmadı. Sunucu kuralları istemcinin
  gönderdiklerinden çıkarıldı; bunlar raporlarda "çıkarım" diye işaretli.
- **Bizim kod:**
  - `(M)` = birleşik çalışma kopyası `41e5e27`: main + #105 (1b) + #107 (2b)
    + #106 (POS-3). Yollar `apps/...:satır` biçiminde.
  - Main'e özgü bir durum varsa ayrıca yazıldı.
  - Testler bu iş için koşulmadı.

### 6.1 Düzeltilen Kardo maddeleri

| Blok | Çizelgedeki eski ifade (kısa) | Kod incelemesine göre doğrusu | Kaynak | Oylamaya etkisi |
| --- | --- | --- | --- | --- |
| A·S-09 | "Kardo 25 sınırı"; "25 kalem sınırı" | Ürün penceresi `amount > 2500` denetliyor ama ileti "en fazla 25 ürün" diyor. Hızlı eklemede, yani arama çubuğuna yazılan adet × ürün yolunda, hiç denetim yok. | K kod/A:39, 48; K pos/14:96 | **değişmez (biz).** Bizde tek sabit `MAX_QTY = 9999` var ve her yolda sunucuda denetleniyor ((M) `apps/api/src/pos/money.ts:10`, `tickets.service.ts:467, 502, 578`). "Tutarlı sınır" fazlası güçlenir. |
| D·E1 | İptal: "Sebep ve yetki yok (Kardo'da da yok)"; İkram: "sebep sorulmaz" | Düğme `can_cancel_item` / `can_treat` yetkisiyle çalışır. Yetki yoksa ama onay türü açıksa düğme "Onay iste" olur; ikisi de yoksa gizlenir. Onay türü açıkken her işlemde açıklama zorunlu ve istek onaya gider. Ayrıca `note_required_on_cancel/treat/wasted_product` ayarları var. Taslak kalemi silmek kapısız ve yetkisiz. Canlıdaki gözlem, kapının kapalı ve personelin yetkili olduğu kipe aitti. | K kod/A:73-76, 81-91; K kod/C:133-142; K pos/14:95 | **değişmez (Kardo).** Bizim "İptal Et" maddemiz VAR'dan KISMİ'ye iner: `REMOVE_LINE` yetki ve sebep sormuyor ((M) `tickets.service.ts:610-617`). |
| D·E1, §3.1 | "Arayüzde indirimi kaldırma yolu yok" (`K pos/12:32`). Fazla 1: "Kardo'da kaldırma yolu yok" | Kalem indiriminde oran 0 göndermek indirimi kaldırır; bu kapısız, ama "Onay iste" kipinde yapılamaz. Adisyon indirimi `DELETE receipt_discounts/1` ile kaldırılır. İkram `DELETE treats` ile geri alınır (kapısız, yalnız `can_treat`). Zayi geri alınamaz. | K kod/A:81, 91, 94-95 | **değişmez (Kardo).** §3.1 fazla 1 yeniden yazılmalı (6.4). |
| D·E6, §3.1 fazla 7 | "Ödeme alınmış adisyonu tek onayla, uyarısız siliyor" | İptal kapısı (`receipt_cancel`) açıksa sebep ve onay isteniyor. Ödenmiş kalem (`has_paid`) arayüzde seçilemiyor ve silinemiyor ("ödeme silinmeden kaldırılamaz"). `ids` boş giderse "filtredeki bütün kalemler" silinir ve karar sunucuda kalır. Canlıda görülen tutar bazlı kısmi ödemede kalemler ödenmiş işaretli değildi; bu yüzden tek onayla silindi. | K kod/A:84-88; K kod/B:143-146 | **değişmez (Kardo).** Zayıflık daralır: "kapı kapalıyken tutar bazlı kısmi ödemeli adisyon uyarısız silinir". |
| D·A2 | 5 "not zorunlu" anahtarı, "İndirimde not zorunlu" dahil | Kodda dört bayrak var: ikram, iptal, zayi ve fiyat değişikliği. Adisyon notu varsa kalem başına not aranmıyor. Onay türü açıkken "açıklama" penceresi not sorusunun yerini alıyor. İndirim için ayrı not bayrağı görülmedi; yalnız `discount_reason` alanı gönderiliyor. | K kod/A:75, 82, 87, 91, 105; K kod/C:131 | **değişmez (Kardo; maddelerin hepsi PLANLI).** "İndirimde not zorunlu" doğrulanamadı (6.6). |
| D·P2, E·S-08 | "Zamanlanmış onay bekliyor" (madde ve §3.7 plan eksiği); onay modeli | Kodda zamanlanmış ya da süreli onay yok; talep yalnız durum değişimiyle kapanıyor. Karar sunucuda. 202 ve `pending_approval` dönerse işlem uygulanmıyor. `reason_required` dönerse açıklama sorulup istek bir kez yeniden gönderiliyor. Yerinde PIN kararı `pin_decision` ile veriliyor; 401, 429 ve 422 ayrı ele alınıyor. 7 tür: `item_cancel`, `receipt_cancel`, `treat`, `price_change` (yalnız düşürme değil), `payment_removal`, `waste`, `discount`. | K kod/C:125-183; K kod/A:73-78; K pos/14:33-39 | **değişmez (Kardo; öteki maddeler PLANLI).** "Zamanlanmış onay" maddesi silinir. Onay süre aşımı Kardo'da olmadığı için bizim fazlamız olur. |
| D·P1 | Talep durumları "(+ Süresi doldu)" | Durumlar: `pending`, `approved`, `rejected`, `withdrawn`, `canceled`, `applied`, `failed`. `failure_reason` değerleri `targets_changed`, `receipt_closed`, `apply_error`. Geri çekmeyi yalnız talep eden personel yapabilir, o da talep `pending` iken. Kapsamlar: bu adisyon / taleplerim / tüm açık talepler. "Süresi doldu" yok. | K kod/C:147-181 | **değişmez (Kardo).** "Süresi doldu" bizim fazlamız. |
| D·S7 | 24 POS yetkisi (`K pos/07`); "yeni rolde taşıma varsayılan açık" | Yetki 15'ten fazla rol bayrağına dayanıyor. Varsayılanlar tutarsız: taşı, birleştir ve kalem taşı `=== false` ile denetleniyor (anahtar yoksa izin var); ötekiler truthy (anahtar yoksa izin yok). `/running_accounts` rotası korumasız, menüsü korumalı. `restaurant_role` istemcide kullanılmıyor. Ek bayraklar: `add_can_edit_receipt` (adisyon geçmişi), `can_see_pos_reports`, `can_manage_sold_out_products`, `can_get_payment`. | K kod/C:187-218; K pos/14:72-73 | **değişmez (Kardo).** "Varsayılan açık" bir özellik değil, tutarsızlık. Bizim fazlamız: varsayılan "izin yok" ve tek denetim (6.3). |
| D·E9 | "Bahşiş — PLANLI (POS-5)" | Web istemcide bahşiş alanı, akışı ya da API alanı yok. Soketteki `tip` olayı yalnız "Bahşiş alındı" bilgi penceresi açıyor. | K kod/B:64; K kod/C:55; K pos/14:54, 97 | **değişmez (Kardo; ödenmez, mobil, QR ve iade hâlâ PLANLI).** Bahşiş Kardo maddesi olmaktan çıkar, bizim için yalnız fazla olur. |
| D·E9 | "Kapıda ödeme — PLANLI (POS-7)"; "Online ödendi — VAR" | Web POS'ta ikisi de ayrı ödeme türü değil. Yalnız platform siparişinde ham metin olarak görünüyorlar. "Online Ödendi / Kapıda Ödeme" ayrımı yalnız Delivery Hero gel-al siparişinde hesaplanıyor. | K kod/B:94; K kod/D:72 | **değişmez.** "Kapıda ödeme" maddesi E·S-03'e taşınır. |
| D·E9, A·P-87 | "Loyalty Ödeme (sadakat ödemesi) — PLANLI"; "varsayılan … Loyalty Ödeme" | `loyalty_account` yöntemleri hiç gösterilmiyor, eski sadakat ödeme ucu kaldırılmış. Sadakat indirim, ödül, cashback ve yüzde kipleriyle kullanılıyor. `loyalty_allowed = false` olan yöntemler sadakat kullanılan adisyonda pasif. | K kod/B:91, 182-191 | **değişmez.** Madde "sadakatle kullanılamayan yöntem bayrağı" olarak yeniden yazılır (6.2). |
| D·E8 | Kardo maddesi "Eksik nakitte engel — VAR" | Kardo eksik nakitte engellemiyor: "Ödemeyi Tamamla" açık kalıyor. Para üstü yalnız ekranda; alınan nakit sunucuya gitmiyor. | K kod/B:59-61; K pos/14:51-53 | **değişmez (biz).** Madde Kardo listesinden çıkar ve bizim fazlamız olur: `POS_TENDERED_SHORT`, alınan nakit ve para üstü kaydı ((M) `tickets.service.ts:648-657`). |
| D·E7, §3.2 fazla 1 | "Kalan kuruş son paya (Kardo'da belirsiz, `K pos/12:96`)" | 1/n bölmede n 2 ile 999 arasında. Pay `Math.round(kalan/n*100)/100`. Her ödemeden sonra kişi sayısı 1 azalır ve kalan yeniden bölünür; kuruş farkı son kişide kapanır (1000/3 → 333,33 + 333,33 + 333,34). Kasiyer farklı bir tutar yazarsa bölme sessizce biter. Kalem seçimi bölmeyi iptal eder. | K kod/B:27-31; K kaynak:27-29; K pos/14:50 | **değişmez (Kardo).** §3.2 fazla 1'deki "Kardo'da belirsiz" ifadesi silinir; kuruş kuralı fazla değil, eşitlik olur. |
| D·E7, A·S-13 | Ödeme ekranı maddeleri | Ödeme isteği üç biçimde gidiyor: tam (`amount = kalan`, kalem kimliği yok), kalem bazlı ve serbest tutar. Tam ödemede kalem kimliği gönderilirse sunucu indirimli adisyonu kısmi sayıyor. İstemcide fazla ödeme denetimi yok. "Masayı Kapat" yalnız `remaining === 0.0` ve taslak yokken görünüyor. Taslak kalem varken ödemeye geçilmiyor. Bekleyen marş varsa önce soruluyor. Yöntem başına F1–F12 kısayolu var. | K kod/B:12-15, 34-48; K kod/A:23-24 | **değişmez (Kardo).** |
| E·S-09 | "Kardo'da çevrimdışı satış yok; yalnız gösterge" | İki çalışma kipi var. Adres localhost ya da IP ise ve port ≥ 5000 ise yerel "KardoOffline" sunucusu kullanılıyor: API ve SignalR yerelde. Bulut gerektiren uçlar `target:'cloud'` ile ayrılıyor. Yerel sunucu internet durumunu `connectivity_changed` ile bildiriyor. İstemci kuyruğu bilinçli olarak yok (karar tarihi 2026-11-06). Göstergede üç parça var: internet, yazıcı servisi ve POS cihazı (kalp atışı 6 sn). | K kod/C:16-19, 56, 106-108, 276-287; K pos/14:62-65, 92 | **biz → Kardo** (main ve PR'lar). Bizde yerel sunucu ya da çevrimdışı satış yok (PLANLI POS-10). Gösterge KISMİ. |
| C·P3-14 | "Canlı olaylar (WebSocket `/cable`)"; bağlantı göstergesi | Bulutta ActionCable: iki abonelik var, onay mesajları tekilleştiriliyor. Yerelde SignalR: `JoinDevice` grupları, yeniden bağlanınca gruplar ve bekleyen işler yeniden çekiliyor. Yaklaşık 20 olay tek işleyicide toplanıyor. | K kod/C:13-63 | **değişmez (biz).** Yerel sunucu maddesi E·S-09'da sayıldı; çift sayım yapılmadı. Üç parçalı gösterge A·S-02 ve E·S-09'a yazıldı. |
| C·P3-11 | Kilit (POST/PUT/DELETE lock) | Kalp atışı 4000 ms. Bırakma 500 ms gecikmeli, adisyondan ödemeye geçerken kilit düşmesin diye. Ağ hatasında sunucunun süre sınırına (TTL) güveniliyor. 423 yanıtının sebebi ayrılıyor: `staff_lock` ekrandan atar; `tsm_lock` ve `receipt_closed` yalnız bilgi verir, ekranda kalınır. `can_override` sunucudan geliyor. Paket ve eve servis masaları kilitlenmiyor. Açık adisyona başka cihazdan kalem itilmiyor. | K kod/A:135-141; K kod/C:260-272; K pos/14:40-43 | **değişmez (biz).** Bizde kira 60 sn, yenileme 20 sn; `takeover` olayı SSE ile anında geliyor ((M) `apps/web/src/pages/pos/useLease.ts:16`; `tickets.service.ts:151`). `tsm_lock` POS-9'un işi, E·S-07'de sayılır. |
| C·P3-16 | "Masa açık kaldıkça eşiklerde renk değişir" | Eşik süresi **son siparişten** (`last_order_time`) sayılıyor, açılıştan değil; son eşleşen renk uygulanıyor. `color_change_on_checkout_print` açıksa hesap fişi basılınca masa 5 dk gri oluyor. | K kod/A:145; K kaynak:19 | **biz → Kardo** (PR). İlk incelemede süre en eski adisyonun açılışından sayılıyordu ((M) `apps/web/src/lib/posFloor.ts:370, 388`; `FloorScreen.tsx:418`); madde KISMİ. Gri kuralı PLANLI (POS-6). |
| C·P3-05 | Masa Renkleri: "süre → renk" | Taban son sipariş (yukarıdaki satır). | K kod/A:145 | **değişmez (Kardo).** |
| D·E3 | "Birleştirme: hedef yalnız açık masalar" | Masa taşıma yalnız **boş** masaya, birleştirme yalnız **dolu** masaya yapılıyor. Kalem taşıma ikisine de olur; kısmi adet taşınamıyor çünkü satırlar zaten birim. Yetki anahtarı yoksa izin var sayılıyor. 422 ya da 423'te sunucunun metni gösteriliyor. | K kod/A:107-113; K pos/14:88 | **değişmez (Kardo; PLANLI POS-4).** |
| C·P3-10 | "Bilgi girilmezse adisyon ilk üründe açılır" | Doğrulandı: adisyon ilk kalem eklenince sunucuda yaratılıyor. Ayar açıksa açılış penceresi zorunlu ve kapatılamıyor; kişi sayısı tam sayı ≥ 1. | K kod/A:19-21, 29 | **değişmez (Kardo)** ilk incelemede. D3-4 sonrasında kendiliğinden iptal ve ekran klavyesiyle **biz** (§1.C). |
| E·S-01 | KDS maddeleri | Sinyal 3 sn'de bir denetleniyor; 8 sn'den eskiyse bağlantı kopuk sayılıyor. Kopukken her 6 sn'de tam yoklama yapılıyor; kopukluk 5 sn'yi aşınca uyarı çıkıyor. Bağlantı gelince siparişler silinmeden birleştiriliyor. Aciliyet 5 dk uyarı, 10 dk geç; sayaç en eski `fired_at`'tan başlıyor. Mod A tek "Hazır" düğmesi, mod B kalem kalem onay. İptal edilen sipariş "İPTAL" rozetiyle kalıyor. Görünüm sırası korunuyor. Etkinlik akışında en çok 50 kayıt tutuluyor. Rota personel oturumu istemiyor. | K kod/C:302-351; K kaynak:59-61; K pos/14:75 | **değişmez (Kardo).** |
| E·S-03, E·P-09 | Paket servis maddeleri | Durum makinesi sunucuda; istemci yalnız sonraki fiili gönderiyor: `approved`, `prepared`, `handover`, `delivered`, `cancel`, `reject`. 5 grup ve `other`. Adım seti platforma ve kurye türüne göre değişiyor. Hazırlama süresi yalnız dış kuryede soruluyor (MaxiJett 5–60 dk). Ödeme türü normalize edilmiyor. Gelen çağrı (`incoming_call`) müşteri aramasını dolduruyor. Red yalnız Migros'ta ayrı fiil. | K kod/D:13-30, 56-64, 72, 78; K pos/14:76-81 | **değişmez (Kardo).** Arayan numara E·S-03'e madde olarak girer (PLANLI POS-7, `docs/pos-plan.md:719`). |
| A·S-03, A·S-11, D·E10 | "Ödenmemiş faturalar" (görevde anılan anlam) | Bu ekran Kardo'nun **kendi abonelik faturalarını** gösteriyor (iDEAL ya da Stripe ile ödeme), restoranın müşteri alacağını değil. Çizelgede bu adla madde yok; eklenmemeli. ⋮ menüsünde ayrıca yetkiyle "Cari hesaplar" ve "Yazıcıya mesaj" var. | K kod/B:177-179; K kod/C:101-103, 204; K pos/14:99 | **değişmez.** D·E10'daki "menüde değil, ödeme akışında" (`K pos/11:62`) yanlış: cari hesaplar ⋮ menüsünde yetkiyle var. |
| A·S-15, A·S-01 | "7 dil" (dil seçici ve tercihler) | Arayüzde 8 dil dosyası var: tr (varsayılan ve yedek), en, nl, ru, uz, pl, ro, sr. Yeni anahtarlar yalnız tr ve en'de; ötekiler Türkçeye düşüyor. Canlıda 7 bayrak görülmüştü; menü içeriği dilleri 7 olabilir. | K kod/D:113; K pos/14:85 | **değişmez (Kardo).** İçerikte nl var (D1b-5), arayüzde yalnız tr ve en. |
| A·S-01, E·S-11 | "Süreli dönen QR ile giriş"; "Son kullanıcılar" | QR 15 sn'de bir yenileniyor ve personelin mobil uygulamayla **mesai** başlatması için. QR ile POS'a oturum açma kodda yok. PIN alanı parola yöneticilerinin önerilerini engelliyor. İstemcide PIN deneme sınırı yok. "Son kullanıcılar" `K pos/10:95`'te öneri olarak geçiyor; Kardo özelliği değil. | K kod/C:160-161, 232-244 | **değişmez (Kardo).** E·S-11'den "Son kullanıcılar" maddesi silinir. QR maddesi "mesai QR'ı" olarak yazılır. |
| A·S-14 | Otomatik kilit, yönlendirme | Süre `auto_logout_time` (sn). Dokunuş sayacı sıfırlıyor. Açık pencere ya da tam ekran (`data-active-screen`) varken sayaç işlemiyor. Süre dolunca yalnız yerel durum temizleniyor; sunucuya çıkış isteği gitmiyor. Elle çıkış da yerel. Oturum `persist:root` ile localStorage'da tutuluyor, yenilemede sürüyor. `receipt_redirect` seçenekleri: masa ekranı, aynı adisyon, çıkış. | K kod/C:247-257; K kod/A:22; K pos/14:74 | **değişmez (Kardo).** Birleşik hâlde de Kardo kalır: "açık pencerede saymaz" bizde yok ((M) `apps/web/src/pages/pos/hooks.ts:36-50`). |
| D·E13 | "Varsayılan 05:00 → ertesi 05:00" | 05:00 kuralı istemcide yok; varsayılan aralık sunucudan geliyor. Süzgeç yalnız tarih ve saat. Ülke NL ise yalnız 4 kart gösteriliyor. | K kod/D:87-92; K pos/14:83-84 | **değişmez.** "05:00 varsayılanı" "sunucunun iş günü aralığı" olarak yazılır. |
| E·S-07, §3.6 fazla 1 | ÖKC maddeleri; fazla "kilit rozeti; Kardo yalnız pencereyle anlatıyor" | Fatura müşteri bilgisi yalnız Pavo cihazı varken soruluyor. VKN/TCKN için sağlama yok: yalnız rakam ve en çok 11 karakter. Platform siparişinin ÖKC fişinde KDV seçenekleri %1, %10, %20 (varsayılan %10). Beko TSM: gönderme ve masa kilidi; masa kartında kilit simgesi var (`Table.js:140`). `remove_from_tsm` ve `check_beko_receipt` tanımlı ama B raporuna göre arayüzde çağrılmıyor (A raporu aksini söylüyor, 6.6). Ingenico v2'de "Fiş İptal" var. X, Z, eşleme ve son fiş komutları gövdesiz gidiyor. | K kod/B:113-134; K kod/A:139; K pos/14:58-61 | **değişmez (Kardo).** §3.6 fazla 1'in gerekçesi yanlış; masa kartı rozeti fazla sayılmaz (6.4). |
| E·P-16 | TSM ayarları (içerik görülmedi) | Bayraklar `beko_cloud_enabled` ve `beko_tsm_enabled`. Paket siparişi önce `send_to_tsm: true` ile onaylanıyor; TSM'ye gönderme başarısız olursa sipariş onaylı ve açık kalıyor. Yeniden gönderme koşulları istemcide denetleniyor. | K kod/B:130-133 | **değişmez.** |
| E·S-06 | "Başarısızlıkta yeniden deneme", yazdırma onayı | İş ana uygulamaya verilir verilmez `PUT print_jobs/{id}` ile onaylanıyor. Yalnız onay isteği başarısız olursa 3 sn sonra **bir kez** yeniden deneniyor. Fiziksel yazdırma hatası geri bildirilmiyor; iş kayboluyor. Ana uygulama yoksa onay gönderilmiyor ve iş kuyrukta bekliyor. `print_job` yalnız yerel kipte var; bulutta yazdırmayı sunucu yapıyor. | K kod/C:85-98; K pos/14:98 | **değişmez (Kardo; PLANLI POS-6).** |
| C·P3-18, A·S-10 | Tartı ve köprü terminal | Üç kabuk: WebView2, CefSharp, React Native. Giden mesajlar: zil, ekranı en üstte tutma, kamera barkodu. Tartı WebView2'den `event.data.scale` ile geliyor; terazi açıksa miktar alanı doluyor. `pos_device_command` tarayıcıda çözülmeden ana uygulamaya aktarılıyor. | K kod/C:68-83, 112; K kod/A:46 | **değişmez (Kardo).** POS-6'daki tartı tarayıcı dışında bir köprü gerektirir (6.4). |
| D·A3, §3.x | "Kişi başı servis ücreti (Kardo'da yok)" | `fee_type` üç değer alıyor: `percentage`, `fixed`, `each_customer`; sonuncusunda kişi sayısı soruluyor. Servis ücretini kaldırmak kapısız. | K kod/B:65-66; K kod/A:100 | **değişmez (Kardo).** "Kişi başı" fazla olmaktan çıkar; yerine "kaldırma yetki ve sebeple" fazlası gelir. |
| D·A1 | "POS ekranı ödeme doğrulamasını kapat — PLANLI (POS-5, bilinçli ret: tutar eşitliği)" | `disable_payment_confirmation` ödemeden önceki "Emin misiniz?" onayını atlıyor. `skip_pos_validation` yöntem başına POS cihazı adımını atlıyor. İkisinin de tutar eşitliğiyle ilgisi yok. | K kod/B:51-56 | **değişmez (Kardo).** "Bilinçli ret" kaldırılır. Madde KISMİ olur: 1b'de onaysız tek dokunuş yalnız nakitte var. |
| D·E14 | "POS'ta kasa başlatma, açılış tutarı girişi" | Kod raporlarında ayrı bir kasa başlatma ekranı yok. Açılış tutarı kasa kapanışı formunda `register_start` alanına giriliyor (adet alanına tutar). | K kod/B:153-155 | **değişmez.** Ayrı ekran olup olmadığı doğrulanamadı (6.6). |
| D·E15 | "X raporu (anlık)", "Z raporu" | Kardo'nun X ve Z'si ÖKC'ye giden gövdesiz `receipts/x_report` ve `receipts/z_report` komutları; sonuç ekranda gösterilmiyor. POS'un kendi X ya da Z kaydı yok. | K kod/B:125 | **değişmez (Kardo).** Madde "ÖKC'ye X/Z komutu" olarak yazılır. |
| D·E11 | Kasa kapanışı | Doğrulandı. Küpürler `[1,5,10,20,50,100,200]`; 500 TL ve bozuk para yok. Beklenen ile sayılan farkı istemcide yok. Açık masa kapanışı engellemiyor. Başarılı kapanıştan sonra personel oturumu kapanıyor. Özel kurulumda kart toplamı nakde eşit görünüyor (hata). | K kod/B:152-160 | **değişmez.** |
| D·E10 | Cari ekranı | Cari ekranı ⋮ menüsünde yetkiyle ve ödeme akışında açılıyor. İstemcide müşteri seçimi, limit ya da bakiye denetimi yok. Tahsilat beş yöntemle yapılıyor. Rota korumasız. | K kod/B:168-171; K kod/C:204 | **değişmez.** |
| D·E5 | "POS'ta adisyona elle kampanya seçme" | Kampanyalı ürün eklenirken kampanya listesi varsa seçim zorunlu ("Kampanya seçiniz"). Happy hour satış indiriminin üzerine yazıyor. `not_applicable` gelince kampanya kipinden çıkılıyor. | K kod/A:50-51, 66 | **değişmez.** |
| D·E2 | "Başka personele ata"; müşteri sayısı | Atama, `can_assign_tables` yetkisi **ya da** adisyonun sahibi olmakla yapılabiliyor. Kişi sayısı `PUT` ile istemci doğrulaması olmadan gidiyor. "Tek fiş" ve "müşteri nüshası yazdır" anahtarları var. | K kod/A:114-116 | **değişmez.** |
| B·S2 | Menü penceresi maddeleri | Slot `min` boşsa 1 sayılıyor. Menünün tükenmesi grup farkında: bağımsız bir slotun **ya da** bir alternatif grubun bütün dallarının seçenekleri biterse menü satılamıyor. Aynı bileşen iki kez seçilirse iki kez fiyatlanıyor. | K kod/A:60-64 | **biz → Kardo.** Bizde alternatif grubun bütün dalları boşken menü pakette kalıyor ((M) `apps/api/src/pos/catalog.service.ts:633` `\|\| !!s.alternativeGroup`); eklemede `POS_SET_REQUIRED` dönüyor. Madde KISMİ. |
| B·S5 | Barkod | `barcode_search`: barkod birden çok ürüne eşleşirse seçim listesi açılıyor. Menünün bir slotu tükenmişse "menü kullanılamaz" deniyor. Market kipinde çok satırlı karekodun satırları 150 ms içinde birleştiriliyor. | K kod/A:66; K kod/D:102, 117 | **biz → Kardo.** Bizde ürün barkodu tekil; ama porsiyon barkodu birden çok üründe varsa liste yerine hata dönüyor ((M) `tickets.service.ts:485`). Madde KISMİ. Market maddesi kapsam dışı önerildi (6.2). |
| B·S1 | Seçenek penceresi | Varyant grubunun `min`'i istemcide yalnız yazılı, zorlanmıyor; `max` zorlanıyor. Tükenme durumu eklemeden hemen önce yeniden denetleniyor. | K kod/A:52-53 | **değişmez (biz).** Fazla güçlenir: bizde `min` hem istemcide hem sunucuda zorlanıyor (`POS_OPTION_REQUIRED`). |
| B·S8 | Marş: ata, ateşle, atla | Marş numarası her zaman açıkça gönderiliyor. "Atla" geri alınamıyor ve kalemin fiyatı adisyonda kalıyor. Ödemeden ve kapatmadan önce bekleyen marş için dört seçenekli soru çıkıyor. Menü bileşenleri ayrı marşlara bölünebiliyor. Hazır olan marş için `course-ready` rozeti var. Özellik yetenek başlığıyla açılıyor. | K kod/A:122-130 | **değişmez (Kardo; PLANLI POS-6).** |
| A·S-12 | "payAllWithPm" | Restoranda `fast_payment_enabled` açıksa adisyon özetinde, yöntemde `is_fast_payment_method` işaretli olan yöntemlerin düğmeleri çıkıyor. Yöntem başına kısayol tuşu (`shortcut`, F1–F12) var. | K kod/B:46-48, 90 | **değişmez (Kardo).** D1-10 yeniden yazılır (6.4). |
| A·S-02 | Bağlantı göstergesi, sürüm | Üç gösterge: internet (`navigator.onLine` ve `connectivity_changed`), servis, POS cihazı. Uyarı 60 sn kalıyor; aynı anda tek uyarı, öncelik sırasıyla. Sürüm girişte semver ile denetleniyor. | K kod/C:106-108, 227-229 | **değişmez (Kardo).** |
| A·S-06 | Taslak sepet, Geçmiş ve Sepet sekmeleri | Kalem durumu `draft` ya da `approved`; ekran bir anda tek filtreyi gösteriyor (Sepet / Geçmiş). Masadan çıkarken taslak varsa "Onayla ve çık / Sil ve çık / Vazgeç" soruluyor. Ekran klavyesi KioskBoard. Ürünün haftanın gününe göre günlük satış limiti var. | K kod/A:15-27, 41; K kod/D:116 | **değişmez (Kardo).** |
| A·S-08 | "Seçimsiz üründe eklemeden önce detay penceresi (turuncu simge)" | Ürün kartına dokununca menü, alt ürünlü, tartılı, kampanyalı ya da varyantlı ürün pencere açıyor; ötekiler doğrudan ekleniyor. Raporlarda ayrı bir "detay" simgesi yok. | K kod/A:38 | **değişmez (Kardo).** Madde doğrulanamadı (6.6). |
| A·S-11 | Önceki Adisyonlar | Liste sayfalı ve süzgeçsiz. Detayda açan ve kapatan personel, fiyat değişikliği geçmişi, ödemeler ve kalan var. Tekrar yazdırılabiliyor. "Adisyonu düzenle" adisyonu yeniden açıyor (`activate`); istemcide yetki ya da onay denetimi yok. | K kod/B:197-201 | **değişmez (Kardo).** |
| E·S-02 | Müşteri ekranı | Slaytlar resim ya da video, her birinin süresi var. Ödeme QR'ı 60 sn sonra kalkıyor. `clear` ekranı boşaltıyor. Rota korumasız. | K kod/C:364-368 | **değişmez.** |
| E·S-10 | Garson çağrısı, "Wi-Fi zili" | `waiter_call` yalnız `can_receive_waiter_call_notification` açık ve `device_ids` içinde olan cihaza gidiyor. `wifi_bell_enabled` ödeme sonrası kendiliğinden kapanmadan önce bir "zil" penceresi açtırıyor; masadaki çağrı cihazı olabilir. | K kod/C:62; K kod/B:141 | **değişmez.** Anlamı 6.6'da. |
| E·S-12 | Sürüm uyarısı | Girişte `GET version` ile semver karşılaştırması yapılıyor. Uyarı kalıcı; tıklanınca `?v=` ile sayfa yenileniyor. | K kod/C:227-229 | **değişmez.** |
| E·S-04 | Görevler | `answer_required` ise cevap zorunlu. `image_required` ise görev POS'tan tamamlanamıyor ("mobil uygulamadan onaylayın"). | K kod/D:108-109 | **değişmez.** |
| E·S-05 | QR Mesailer | Ekran salt okunur liste; giriş ve çıkış mobil tarafta QR ile yapılıyor. | K kod/D:105 | **değişmez.** |
| C·P3-15 | Tükendi ekranı | Ürün ve varyant öğesi ayrı işaretleniyor. Soket listenin tamamını gönderiyor, fark değil. Aynı anda tek işlem yapılabiliyor. Arama ebeveyn ürünün adında da eşleşiyor. | K kod/D:97-102 | **değişmez (biz).** Ürün adına göre seçenek araması ve tek işlem kilidi D3-8 kapsamında sınandı. |
| D·S4 | Tutar hatalı adisyonların kaynağı | Kardo'nun kendi yorumu: tam ödemede kalem kimliği gönderilirse indirimli ya da servisli adisyon yanlışlıkla "kısmi" işaretleniyor. | K kod/B:35 | **değişmez.** Bizim "hata oluşmaz" fazlası daha anlamlı olur. |

### 6.2 Kod incelemesinden çıkan yeni Kardo maddeleri

Durumlar `(M)` birleşik koda göredir. "Main'de" notu ayrıca yazıldı.

| Blok | Kardo maddesi | Kaynak | Bizdeki durum (kanıt) |
| --- | --- | --- | --- |
| A·S-06 | Haftanın gününe göre ürün başına günlük satış limiti; dolunca ürün kilitlenir; sayaç her ekleme ve silmede güncellenir | K kod/A:41 | **VAR** — `PosDailyLimit`, `daily-limits.service.ts`, `d1a.spec.ts`. İki terminal, 20 + 1 ve ertesi iş günü senaryoları `pos-d1a.e2e-spec.ts` içinde. |
| A·S-06 | Masadan çıkarken taslak kalem varsa "Onayla ve çık / Sil ve çık / Vazgeç" | K kod/A:26 | **PLANLI (POS-6)**: gönder modeliyle (`docs/pos-plan.md:651`). |
| A·S-06 | Çift dokunuş koruması: ekle tuşu 3 sn kilitli; adisyon yaratılırken ikinci istek yutuluyor | K kod/A:49 | **VAR** (başka yoldan). `clientOpId` tekrarı tek uygulanır ((M) `tickets.service.ts:533`; `apps/web/src/pages/pos/commandQueue.ts:6`). |
| A·S-02 | Üç parçalı durum göstergesi: internet, yazıcı servisi, POS cihazı; 6 sn kalp atışı; 60 sn öncelikli uyarı | K kod/C:106-108 | **KISMİ** — `StatusIndicator` önceliği ve kuyruk sayısı `PosD1a.test.tsx` ile sınandı. Canlı sürücüler POS-6/9, sabit süreli cihaz uyarısı bekliyor. |
| A·S-02 | Kiosk davranışı: Ctrl kombinasyonları engelli; gizli "her zaman üstte" kısayolu | K kod/C:80, 412 | **EKSİK.** Yerel kabuk yok, PWA var; planda yok. |
| A·S-03 | Yazıcıya serbest mesaj: en çok 200 karakter, etiket yazıcısı listelenmez, masa isteğe bağlı | K kod/C:101-103; K kaynak:62 | **EKSİK.** Planda yok. |
| A·S-03 | ⋮ menüsünde yetkiyle "Cari hesaplar" | K kod/C:204 | **PLANLI (POS-5)** (`POS_ACCOUNT_MANAGE`). **(POS-5 ile güncellendi)** **VAR**: ⋮ › Cari hesaplar yalnız `POS_ACCOUNT_MANAGE` ile (`TopBar.tsx` `menu`, `AccountsScreen.tsx`). |
| A·S-11 | Adisyon detayı: açan ve kapatan, fiyat değişikliği geçmişi, ödemeler, kalan | K kod/B:198 | **VAR** — `receipts.service.ts` ve `HistoryScreen.tsx`. Eski ve yeni fiyat, gerekçe ve yerel saat için `PosD1a.test.tsx`. |
| A·S-11 | Kapanmış adisyonu tekrar yazdırma | K kod/B:199 | **VAR** — `HistoryScreen.tsx` ve POS-6 `REPRINT_BILL` kuyruğu, `PosD1a.test.tsx`. |
| A·S-11 | Kapanmış adisyonu yeniden açma (`activate`) | K kod/B:200 | **VAR** — `REOPEN`, sebep, yetki ve onay kuralı. `ClosedTicketAction` geçmiş, son satışlar ve ödeme sonucunda ortaktır. |
| A·P-87, A·S-12 | Yöntem başına kısayol ve hızlı ödeme | K kod/B:46-48, 90 | **VAR** — `fastPayment`, `shortcut` ve aynı alanın `shortcutKey` adı. `posPaymentOrder.test.tsx`, `posD1a.test.ts`, `pos-d1a.e2e-spec.ts` ve `pos-payments.e2e-spec.ts`. |
| A·P-87 | "Sadakatle kullanılamaz" yöntem bayrağı (`loyalty_allowed`) | K kod/B:187 | **EKSİK.** POS-5'te sadakat ödülüyle birlikte gelmeli. **(POS-5 ile güncellendi)** **VAR**: `PosPaymentMethod.loyaltyAllowed`, 422 `METHOD_NOT_LOYALTY` (`loyalty-pay.ts` `assertMethodLoyaltyAllowed`, `payments.ts` `pay`). |
| A·S-13, D·A1 | Ödeme onay penceresini atlama ayarı (`disable_payment_confirmation`) | K kod/B:56 | **VAR** — `confirmPayment` ve `payDirectly`. Kartta onay açık ve kapalı senaryoları `PosD1a.test.tsx` içinde. |
| A·S-13 | Dörtten çok yöntemde ilk üç düğme + "Diğer ödemeler" | K kod/B:92 | **VAR** (başka yoldan). Bütün yöntemler 2 sütunlu ızgarada. |
| A·S-14 | Açık pencere ya da tam ekran varken otomatik kilit sayacı durur | K kod/C:248 | **VAR** — satışta `useIdleHold` (D1-14), bkz. A·S-14 ve `PosD1a.test.tsx`. |
| A·S-14 | Kasa kapanışından sonra personel oturumu kapanır | K kod/B:156 | **PLANLI (POS-8).** |
| A·S-15 | Sekiz arayüz dili, Hollandaca dahil; eksik anahtar Türkçeye düşer | K kod/D:113 | **KISMİ** — POS-10c Türkçe ve İngilizce. İçerik dillerinde Hollandaca D1b-5. |
| A·S-01 | PIN alanı parola yöneticisi önerisini engeller | K kod/C:160-161, 237 | **VAR.** PIN ekranında metin alanı yok; tuş takımı ve klavye olayı kullanılıyor (`PinScreen.tsx`, `<input` yok). |
| B·S2 | Alternatif grubu da hesaba katan menü tükenmesi | K kod/A:63 | **VAR** [d1c] D2-10, `selection.ts` içinde `setSellable`. İlk incelemede KISMİ. |
| B·S5 | Barkod birden çok ürüne eşleşirse seçim listesi | K kod/A:66 | **VAR** [d1c] D2-11, `barcodeCandidates` ve `BarcodeChoiceDialog.tsx`. İlk incelemede KISMİ. |
| B·S5 | Market kipinde çok satırlı karekodun birleştirilmesi (150 ms) | K kod/D:117 | Kardo’da yalnız market kipinde. Bu kip yok, ayrım `docs/pos-2.md` içinde kayıtlı. |
| B·S8 | Marş kuralları: numara her zaman açık; "atla" geri alınamaz ve fiyat kalır; ödemeden ve kapatmadan önce 4 seçenekli soru; menü bileşeni ayrı marşta; `course-ready` rozeti yalnız garson cihazında | K kod/A:122-130 | **KISMİ** [POS-6]. Komutlar ve marş adları var. Atlamayı geri alma, ödeme ve gösterim ayrıntıları için B·S8. |
| C·P3-16 | Masa rengi son siparişten sayılır; hesap fişi basılınca 5 dk gri | K kod/A:145 | Taban D3-13 ile **VAR** (timerMinutes). Gri kural **KISMİ** (POS-6 ve D1d). Beş dakika, yazdırma kuyruğuna eklenince başlıyor (`billPrintedAt`). |
| C·P3-11 | Paket ve eve servis masası kilitlenmez | K kod/C:261 | Doğrulanamadı: bizde paket akışı yok (POS-7). |
| D·E1 | İkramı geri alma (rolle, kapısız) | K kod/A:81 | **EKSİK.** Plan `TREAT` yazıyor, geri almayı yazmıyor. |
| D·E1 | Ödenmiş kalem seçilemez, silinemez; önce ödeme silinmeli | K kod/A:88; K kod/B:146 | **PLANLI (POS-5)**. Bugün ödeme adisyonu kapattığı için durum doğmuyor. **(POS-5 ile güncellendi)** **VAR**: `ticket-ops.ts` `paidGuard` (409 `LINE_PAID`); e2e `pos-payments`, `pos-panel-tickets`. |
| D·E1, D·E4 | Fiyat değişikliğinde kısmi başarı: değişen ve atlanan sayısı tek bildirimde | K kod/A:104 | **PLANLI (POS-4).** |
| D·E2 | "Tek fiş" ve "müşteri nüshası yazdır" anahtarları | K kod/A:116; K kod/B:120 | **PLANLI (POS-6, POS-9).** |
| D·E2 | Adisyonun sahibi personel, yetkisi olmadan başkasına atayabilir | K kod/A:114 | **Farklı.** Bizde yetkisiz kişi masayı yalnız kendine alabilir ((M) `tickets.service.ts:687`). Bilinçli olarak daha sıkı tutulması önerilir; belgeye "bilinçli fark" diye yazılırsa madde sayılmaz (6.6). |
| D·E2, D·A3 | Adisyonda servis ücreti ekleme ve kaldırma; kişi başında kişi sayısı sorulur | K kod/B:65-66 | **PLANLI (POS-4).** |
| D·E7 | Taslak ya da bekleyen marş varken ödemeye geçilmez | K kod/B:12 | **PLANLI (POS-6)**: gönder modeli ve marşla. **(POS-5 ile güncellendi)** **KISMİ**: taslak şartı VAR (`payRequiresSaved`, 409 `POS_DRAFT_LINES`, `payments.ts` `settleDrafts`); bekleyen marş PLANLI (POS-6). |
| D·E9 | Kart cihazında bekleyen ödeme: 10. sn "Kontrol Et", 90. sn "Kapat"; "Kapat" iptal etmez | K kod/B:70 | **PLANLI (POS-5, POS-9).** **(POS-5 ile güncellendi)** **VAR** (sahte sürücüyle): `card-terminal.ts` sabitleri, `TerminalWait.tsx`, `GET /pos/payments/pending`, gerçek iptal `cancel`; gerçek cihaz POS-9. |
| D·E9 | Halkbank QR: 500 ms'de bir sorgu; ağ hatası "bekliyor" sayılır; sunucu 60 sn'de başarısız yapar; iptal | K kod/B:72 | **PLANLI (POS-5)**, plandaki sağlayıcı yer tutucusu. **(POS-5 ile güncellendi)** **KISMİ**: BANK_QR akışı, QR görseli, yoklama ve 60 sn `QR_TIMEOUT` var; yalnız sahte sağlayıcı, gerçek banka QR yok. Yoklama kasa ekranında saniyede bir (500 ms değil). |
| D·E9 | Ödenmez yöntemi yalnız `can_give_free_items` yetkisiyle görünür | K kod/B:91 | **PLANLI (POS-5)** (`POS_UNPAID`). **(POS-5 ile güncellendi)** **VAR**: `POS_UNPAID`; yöntem yetkisizken görünmez (`paymentModel.ts` `methodStates`), sunucu 403. |
| D·E9 | İade = başarılı ödeme kaydını silme + cihazda iade (`pending_cancel`); onay kapısından (`payment_removal`) geçer | K kod/B:78-83 | **PLANLI (POS-5).** **(POS-5 ile güncellendi)** **VAR**: ödeme silme (`PAYMENT_DELETE`, kartlıda `PENDING_DEVICE_VOID`) ve iade belgesi (`REFUND`) ayrı, ikisi de onay kuralında. |
| E·S-07 | Pavo iade ön izni: onaylanan talep cihaz iptali bekler | K kod/C:171-175 | **EKSİK.** Planda yok. |
| D·E10 | Cari tahsilat (`add_balance`): nakit, kart, EFT, hesaba ödeme, diğer | K kod/B:170 | **EKSİK.** Planda yok; D·E10 "kazanmak için iş" (2)'de yazılı. **(POS-5 ile güncellendi)** **VAR**: `POST /pos/accounts/:id/collect`, `accounts.ts` `COLLECT_METHODS`. |
| D·E11 | Kart tahsilatında banka satırları | K kod/B:155 | **PLANLI (POS-8).** |
| D·E12 | Gider düzenleme ve silme (Kardo'da onaysız) | K kod/B:160 | **PLANLI (POS-8).** |
| D·S7 | `can_get_payment`, `add_can_edit_receipt`, `can_see_pos_reports`, `can_manage_sold_out_products`, `can_open_cash_drawer` | K kod/C:193-205 | **KISMİ.** Bizde `POS_SELL`, `POS_MANAGE`, `POS_TABLE_TAKEOVER`, `POS_STOCK_OUT`, `POS_ASSIGN_WAITER` var. "Ödeme alabilir" yalnız terminal rolünde var (`canTakePayment`). Ötekiler PLANLI. **(POS-5 ile güncellendi)** "Ödeme alabilir" **VAR** (`POS_TAKE_PAYMENT`); adisyon düzenleme `POS_REOPEN` ile; rapor, tükendi ve çekmece önceki gibi. |
| D·P1, E·S-08 | Talebi geri çekme; PIN kararında 401, 429 ve 422 ayrımı; iki akıştan gelen olayın `id:status` ile tekilleştirilmesi; kararın yalnız talep eden cihaza bildirilmesi | K kod/C:156-169 | **PLANLI (POS-10).** Tekilleştirmeye bizde gerek yok: SSE tek akış. |
| D·P1, E·S-08 | Kapıya takılan sepet eklemesinde ürün indirimsiz eklenir ve talep açılır | K kod/C:145 | **PLANLI (POS-4).** |
| E·S-01 | KDS mod A/B, iptal rozeti, sabit görünüm sırası, iyimser işaretleme ve geri alma onayı, etkinlik akışı (50) | K kod/C:313-351 | **PLANLI (POS-6)**, ama ayrıntıları planda yok. |
| E·S-02 | Ödeme QR'ı müşteri ekranında 60 sn | K kod/C:367 | **PLANLI (POS-5, POS-6).** **(POS-5 ile güncellendi)** QR görseli (`qrSvg`) ve süre hazır; müşteri ekranı PLANLI (POS-6). |
| E·S-03 | Platform açık/kapalı anahtarı: yeşil, sarı ya da kırmızı nokta, "açık/toplam", şube başına | K kod/D:52 | **EKSİK.** Planda yok. |
| E·S-03 | Arayan numara (`incoming_call`) → kalıcı bildirim → müşteri araması | K kod/D:78 | **PLANLI (POS-7)** (`pos-plan.md:719, 726-727`). |
| E·S-03 | Kurye çekmecesi: aktif ve günlük paket sayısı; MaxiJett hazırlama süresi 5–60 dk; Hesap Kurye | K kod/D:62-63 | **KISMİ (plan).** MaxiJett yer tutucu (`pos-plan.md:744-745`); Hesap Kurye planda yok. |
| E·S-03 | Bekleyen, ileri tarihli olmayan ve ≥ 10 dk süren sipariş kırmızı; süre 60 sn'de, sayaç 10 sn'de yenilenir | K kod/D:49-51 | **PLANLI (POS-7)** (`pos-plan.md:733`). |
| E·S-03 | Mobil uygulama siparişi iptal edilemez; POS siparişinde iptal serbest metinle; Migros'ta red ayrı fiil | K kod/D:39, 42-43, 59 | **PLANLI (POS-7)**, kısmen: red ve iptal ayrımı planda yok. |
| E·S-03 | Platform siparişi için ÖKC fişi: ürün başına KDV seçimi | K kod/D:70-71 | **PLANLI (POS-9).** |
| E·S-06 | Yeniden bağlanınca bekleyen işleri çekme; ana uygulama yoksa işi bekletme | K kod/C:87-89 | **PLANLI (POS-6)**; yeniden çekme planda yazılı değil. |
| E·S-07 | Pavo varken fatura müşterisi: bireysel ya da kurumsal; VKN ile arama (≥ 10 rakam); vergi dairesi şehre göre (~859 kayıt) | K kod/B:113-121 | **PLANLI (POS-9)**, e-Arşiv ile. VKN ve TCKN sağlama işlevi bizde var ((M) `apps/api/src/finance/ledger.ts:116-122`; `apps/api/src/personnel/validators.ts:6`) ama POS'a bağlı değil. |
| E·S-07 | Ingenico v2 "Fiş İptal" (`void_ticket`); X, Z, eşleme ve son fiş komutları | K kod/B:124-125 | **PLANLI (POS-9).** |
| E·S-07 | Masa kartında ÖKC/TSM kilit simgesi | K kod/B:133 | **PLANLI (POS-9).** |
| E·S-09 | Yerel ağ sunucusu kipi: internet yokken yerel ağda satış ve mutfak sürer; internet gerektiren ekranlar uyarı verir | K kod/C:16-19, 277-283 | **PLANLI (POS-10)**, başka mimariyle: 30 dk çevrimdışı satış (`pos-plan.md:865-869`). Yerel sunucu planda yok. |
| E·S-10 | Garson çağrısı yalnız seçili cihazlara | K kod/C:62 | **PLANLI.** POS-3'te ayar var (`waiterCalls`); davranış POS-6/7'de. |
| E·S-11 | PIN ekranında 15 sn'de dönen mesai QR'ı | K kod/C:242-243 | **KISMİ.** Giriş-çıkış kioskunda 20 sn'lik QR var (`kiosk/KioskPage.tsx`); PIN ekranında yok. |
| E·S-12 | Girişte semver sürüm denetimi | K kod/C:228 | **PLANLI (POS-10).** |
| E·S-13 | React Native kabuğu ve kamera barkodu | K kod/C:74, 81 | **PLANLI (POS-10)**, PWA ile. |
| D·E13 | Ülke NL ise 4 kartlık sade rapor | K kod/D:90 | Kapsam dışı (Türkiye). |
| D·E13 | Paket servis platformları tablosu (oran, platform, adet, tutar) | K kod/D:91 | **PLANLI (POS-8, POS-7).** |

Bu tabloda 62 yeni madde var. 6.1'de dört madde Kardo listesinden çıktı:
D·E9 bahşiş, D·E8 eksik nakit engeli, E·S-08 zamanlanmış onay ve E·S-11 son
kullanıcılar. Madde toplamı yaklaşık 773 − 4 + 62 = **831** olur. Kesin sayım
blok metinleri güncellenince yapılmalı.

### 6.3 Kardo'nun kod düzeyinde zayıflıkları → bizim fazlamız

Onur'un kuralı şöyle: "Kardo kodundan esinlenilebilir, gerekirse kurallar
aynen alınabilir, ama her sayfada üstüne fazlası eklenmeli." Bu yüzden önce
Kardo'dan **aynen alınacak** kurallar ve her birinin üstüne konacak fazla
yazıldı. Ardından Kardo'nun zayıflıkları geliyor.

#### 6.3.1 Aynen alınacak Kardo kuralları ve üstüne konacak fazla

| Kural (Kardo) | Kaynak | Aşama | Üstüne fazla (ölçülebilir) |
| --- | --- | --- | --- |
| Onay kapısı: karar sunucuda; 202 `pending_approval`; `reason_required` gelince bir kez yeniden deneme; düğme kipleri doğrudan / onay iste / gizli; taslak kalem kapı dışında | K kod/C:125-145 | POS-4 | Talebin süresi dolar (`expiresAt`, `EXPIRED`). Geri alma işlemleri de kapıdan geçer. Karar garsona SSE ile ≤ 2 sn'de düşer (e2e). |
| Masa kilidi: sebep ayrımı (personel / ÖKC / kapanmış); devralma sunucu izniyle | K kod/C:260-272 | POS-3 (var) | Kilit sahibi ve süresi rozette görünür; devralma kaydı tutulur. İkisi de bugün var. |
| 1/n bölme: 2–999, kalanı kalan kişiye böl, kuruş son kişide | K kod/B:27-31 | POS-5 | Kişi ve kalem bazlı kısmi adet. Kasiyer elle tutar yazarsa bölme sessizce bitmez, "bölme bitti" bildirimi çıkar. Özellik testi: Σ pay = kalan. |
| Ödeme isteğinin üç biçimi | K kod/B:34-38 | POS-5 | Kısmi ödeme sunucuda `paid ≥ total` ile belirlenir. Kalem kimliği gönderilse de indirimli adisyon yanlışlıkla kısmi sayılmaz (e2e). |
| KDS bağlantı sağlığı: 8 sn tazelik, 6 sn yoklama, silmeden birleştirme, aciliyet 5/10 dk | K kod/C:324-345 | POS-6 | Eşikler istasyon başına ayarlanır. Kopukken gelen sipariş kaybolmaz (e2e). Ortalama hazırlama süresi raporlanır. |
| Marş: numara her zaman açık; ödemeden önce bekleyen marş sorusu | K kod/A:125-128 | POS-6 | "Atla" 10 sn içinde geri alınabilir. Sıra uyarısı: önceki marş gönderilmeden sonraki ateşlenirse uyarı. |
| Paket: durum makinesi sunucuda, istemci yalnız sonraki fiili gönderir | K kod/D:22-30 | POS-7 | `next_actions[]` sunucudan gelir. Ödeme kanalı normalize edilir. Onayda hazırlama süresi sorulur. Red ve iptal her platformda ayrı fiildir. |
| Yazdırma: bağlanınca ve yeniden bağlanınca bekleyen işleri çek | K kod/C:89 | POS-6 | Onay köprüden gelir (6.3.2 madde 6). |
| Masa kartında son siparişten geçen süre | K kod/A:144-145 | POS-3 | Renk tabanı seçilebilir: açılış ya da son sipariş (D3-13). |

#### 6.3.2 Kardo'nun zayıflıkları

| # | Kardo zayıflığı | Kaynak | Bizde bugün (kanıt) | Gidecek iş ve kabul ölçütü |
| --- | --- | --- | --- | --- |
| 1 | Grup toplamı **ilk satırın fiyatı × adet** ile gösteriliyor; karışık indirimde yanlış | K kod/A:68; K pos/14:114 | **VAR.** Kalemin kendi adedi ve toplamı var; aynı kalemler birleşiyor; adisyon toplamı sunucuda kalemlerden hesaplanıyor ((M) `tickets.service.ts:499-503, 707-709`). | POS-4'te korunur: kalem bölme ve tek adede ikram/indirim gelince de toplam satırlardan gelir. Kabul: özellik testi, 1000 rastgele adisyonda Σ satır = adisyon toplamı ve görünen grup toplamı = Σ grup satırları. |
| 2 | İstemci satır fiyatını ondalıklı sayı olarak gönderiyor; hızlı eklemede varsayılan opsiyon fiyatı eklenmiyor | K kod/A:40, 151; K pos/14:28 | **VAR.** Komutta fiyat alanı yok; tutarlar kuruş tam sayı ((M) `apps/api/src/pos/pos.dto.ts:406-439`; `money.ts`). | POS-4 dinamik fiyat: `unitPriceKurus` yalnız `POS_PRICE_OVERRIDE` yetkisiyle kabul edilir. Kabul: yetkisiz fiyat gönderimi 403 (e2e). |
| 3 | İstemcide fazla ödeme denetimi yok | K kod/B:40; K pos/14:53 | **VAR** (bugün katı). Tutar adisyon toplamına eşit olmalı (`POS_PAYMENT_AMOUNT`, (M) `tickets.service.ts:647`). | POS-5: `amount ≤ remaining`; nakitte alınan tutar ayrı. Ödenmez ve cari kendi kuralıyla. Kabul: kalan 100 TL iken 150 TL kart ödemesi 422 `PAYMENT_EXCEEDS_REMAINING`; aynı kural istemcide (bileşen testi). **(POS-5 ile güncellendi)** Yapıldı: 422 `PAYMENT_EXCEEDS_REMAINING` sunucuda, istemcide engel (test "fazla tutar istemcide engellenir"). |
| 4 | Alınan nakit ve para üstü kaydedilmiyor; eksik nakitle ödeme tamamlanabiliyor | K kod/B:59-61 | **VAR.** `tendered` ve `change` ödeme satırına, `changeGiven` adisyona yazılıyor; eksik nakit `POS_TENDERED_SHORT` ((M) `tickets.service.ts:648-657`). | POS-8: kasa kapanışındaki beklenen nakit bu alanlardan hesaplanır. Kabul: e2e, 3 nakit satış sonrası beklenen = Σ tutar (para üstü düşülmüş). |
| 5 | Kart cihazında "Kapat" işlemi iptal etmiyor; ödeme asılı kalıyor | K kod/B:70; K pos/14:56 | **Yok** (cihaz entegrasyonu yok). | POS-5 ve POS-9: ödeme `PENDING` olarak kaydedilir. "Bekleyen ödemeler" listesi, gerçek iptal komutu, gün sonu denetimi. Kabul: asılı `PENDING` ödeme varken Z alınamaz (409 `PENDING_PAYMENTS`); 90 sn'de "Kapat" yerine "İptal et / Beklet" sorulur. **(POS-5 ile güncellendi)** Yapıldı (POS-5 kısmı): PENDING kaydı, bekleyen ödemeler listesi, gerçek iptal. Z engeli POS-8. |
| 6 | Yazdırma işi ana uygulamaya verilince onaylanıyor; fiziksel hata kayboluyor | K kod/C:88-91; K pos/14:98 | **Yok** (yazdırma yok). | POS-6: onay köprüden gelir (`printed` ya da `failed` + hata kodu). Sunucu yeniden dener; 2 hatadan sonra yedek yazıcıya aktarır; adisyonda "mutfağa gitmedi" rozeti çıkar. Kabul: sahte köprü `failed` dönünce iş `FAILED` olur ve rozet ≤ 2 sn'de çıkar (e2e). Yeniden bağlanmada çift fiş basılmaz (e2e). |
| 7 | Varsayılan izinli yetki (`=== false`) ve tutarsız varsayılanlar | K kod/C:206, 216-218 | **VAR.** İzin yoksa yetki yok. İstemcideki `can` bayrakları sunucuda aynı denetimle hesaplanıyor ((M) `apps/api/src/pos/pos.controller.ts:508-513`); sunucu ayrıca 403 dönüyor (`tickets.service.ts:687`). | POS-4/5/8 yetkileri aynı desenle eklenir. Kabul: birim test, anahtarı olmayan rol taşıyamaz ve birleştiremez. Rol şablonlarında taşıma için açık izin. |
| 8 | Korumasız rotalar: `/running_accounts`; KDS ve müşteri ekranı personel oturumsuz açılıyor | K kod/C:204, 302, 364 | **VAR.** Her POS ucu cihaz belirteci ve personel oturumu istiyor ((M) `apps/api/src/pos/pos-auth.service.ts:116-133`). | POS-5 cari ekranı yetkiyle. POS-6 KDS ve müşteri ekranı: personel oturumu yok, ama eşlenmiş ve rolü uygun terminal şart. Kabul: eşlenmemiş cihaz KDS akışında 401; rolü `KDS` olmayan terminal 403 (e2e). **(POS-5 ile güncellendi)** POS-5 kısmı yapıldı: cari ekranı `POS_ACCOUNT_MANAGE` (e2e `pos-account-limit`). |
| 9 | Çıkış ve otomatik kilit sunucuya gitmiyor; personel oturumu localStorage'da | K kod/C:249, 253, 256-257; K pos/14:74 | **KISMİ.** Oturum sessionStorage'da, sekmeyle bitiyor ((M) `apps/web/src/lib/posTerminal.ts:3, 12, 48`). Süresi 12 saat; her istekte PIN sürümü, aktiflik ve yetki denetleniyor (`pin.ts:16`; `pos-auth.service.ts:119-133`). 401 PIN ekranına döndürüyor. Ama "Kilitle" ve hareketsizlik kilidi belirteci sunucuda geçersiz kılmıyor (`PosScreenPage.tsx:53-58`). | Yeni iş **D1-13** (6.4). Kabul: kilitten sonra eski belirteçle komut 401 (e2e); hareketsizlik kilidi de aynı uca gider. |
| 10 | İstemcide PIN deneme sınırı yok (yalnız onay PIN'inde 429) | K kod/C:233 | **VAR.** 5 hatalı denemede 15 dk kilit ((M) `pin.ts:15`; `staff.service.ts:27`). | POS-4 yerinde onay PIN'i aynı sayaca bağlanır. Kabul: 5 hatalı onay PIN'inden sonra 423. |
| 11 | VKN/TCKN sağlaması yok | K kod/B:115; K pos/14:59 | **KISMİ.** İşlev var ((M) `apps/api/src/finance/ledger.ts:116-122`, `personnel/validators.ts:6`, `billing/billing.service.ts:1147`); POS'ta fatura müşterisi yok. | POS-9: fatura müşterisi formu bu işlevleri kullanır. Kabul: hatalı VKN 422 `TAX_ID_INVALID`; istemcide anında uyarı (bileşen testi). Bütün ÖKC markaları için, yalnız Pavo değil. |
| 12 | Onay talepleri süre aşımına uğramıyor | K kod/C:183; K pos/14:39 | **Yok** (onay yok). | POS-4 kaydı + POS-10: `expiresAt`, ayarla otomatik ret ya da beklet. Kabul: süre dolunca `EXPIRED`, garson ekranında ≤ 2 sn (e2e). |
| 13 | İkram geri alma, indirim kaldırma ve servis kaldırma kapının ve denetim izinin dışında | K kod/A:81, 94-95; K kod/B:65 | **Yok.** | POS-4: geri alma komutları (`REVERT_TREAT`, `REMOVE_DISCOUNT`, `REMOVE_SERVICE_FEE`) onay kuralına bağlanabilir ve `PosTicketEvent`'e yazılır. Kabul: kural açıkken indirim kaldırma 202 (e2e). |
| 14 | İndirimde istemci doğrulaması yok: yüzde > 100, tutar > toplam, eksi değer | K kod/A:98 | **Yok.** | POS-4: istemcide ve sunucuda aynı doğrulama. Kabul: 422 `DISCOUNT_INVALID`; bileşen testi aynı iletiyi gösterir. |
| 15 | Kapanmış adisyon kapısız yeniden açılıyor (`activate`) | K kod/B:200 | **Yok.** | POS-5: `REOPEN` yetki, sebep ve onay türüyle. Kabul: yetkisiz 403; açılış olay günlüğünde. **(POS-5 ile güncellendi)** Yapıldı: `REOPEN` yetki, sebep, onay; olay günlüğünde. |
| 16 | Kalem kimliği gönderilirse indirimli adisyon "kısmi" işaretleniyor | K kod/B:35 | **VAR** (bugün tek tam ödeme var). | POS-5 kabulüne özellik testi: indirimli ve servisli adisyonda üç ödeme biçiminin her biri doğru kapanır. **(POS-5 ile güncellendi)** Yapıldı: `split.spec.ts` "özellik: indirimli + servisli adisyonda üç ödeme biçimi kuruşu kuruşuna kapanır". |
| 17 | Kapatma `remaining === 0.0` ile denetleniyor (ondalıklı sayı) | K kod/A:155 | **VAR.** Kuruş tam sayı. | Korunur. |
| 18 | 2500 / 25 tutarsızlığı; hızlı eklemede sınır yok | K kod/A:48 | **VAR.** Tek sabit, her yolda (madde 6.1). | İstemci de aynı değeri paketten okusun. Kabul: birim test. |
| 19 | Varyant `min` zorlanmıyor; çoklu grupta ilk seçim `max`'tan bağımsız kabul ediliyor | K kod/A:53 | **VAR** (`POS_OPTION_REQUIRED`; `OptionDialog.tsx:520-523`). | Korunur. |
| 20 | Hata dalında yükleme perdesi kapanmıyor; başarısız yanıt başarı sayılıyor | K kod/A:30-31 | **VAR** (kısmen doğrulandı). Komut kuyruğu hata sınıflıyor ve yeniden deniyor (`commandQueue.ts:27`; test "ağ hatasında komut aynı clientOpId ile yeniden denenir"). | POS-4 ve sonrası: her yeni pencere için bileşen testi "sunucu 500 → pencere açık, hata görünür, düğme yeniden etkin". |
| 21 | Çevrimdışı kuyruk yok ve idempotency yok; Kardo'nun kendi notu çift ödül riskini anıyor | K kod/C:281; K kod/C:426 | **VAR.** `clientOpId` tekrarı tek uygulanıyor ((M) `tickets.service.ts:533`). | POS-10: kalıcı kuyruk + aynı anahtar. Kabul: 30 dk çevrimdışı satış; yeniden bağlanınca çift satış yok (e2e). |
| 22 | Bağlantı anahtarı istemci paketine gömülü (`connection_key`) | K kod/C:8; K pos/14:19 | Doğrulanmadı (paket taraması yapılmadı). Terminal anahtarı yalnız SHA-256 özetiyle saklanıyor (`docs/pos-1.md:14-19`). | CI'ye derleme çıktısında gizli anahtar taraması. Kabul: tarama yeşil, sabit belirteç yok. |
| 23 | Paket: saat dilimi elle +3 saat kaydırılıyor; Getir'de kurye bilgisi ters yorumlanıyor; sayaçlar yalnız o sayfanın siparişlerinden | K kod/D:37-38, 41, 48 | **Yok.** | POS-7: normalize sunucuda, saat dilimi şubeden. Sağlayıcı başına sözleşme testi. Sayaçlar sunucudan. Kabul: sahte Getir yükünde kurye tipi doğru; sayaç sayfadan bağımsız (e2e). |
| 24 | Ödeme türü normalize değil; hazırlama süresi yalnız dış kuryede soruluyor | K kod/D:56, 72 | **Yok.** | POS-7: `payment_channel` (online ödendi / kapıda nakit / kapıda kart); onayda süre seçimi (10/15/20/30 dk). Kabul: raporda kanal kırılımı. |
| 25 | KDS'te DOM'a bağlı süzme; kodda "TEMP DIAGNOSTIC" logları duruyor (sipariş kaybı izi) | K kod/C:9, 348 | **Yok** (KDS yok). | POS-6: seçili istasyon durumda tutulur. Kabul: kopma sırasında gelen sipariş kaybolmaz (e2e). |
| 26 | Kasa: 500 TL ve bozuk para yok; açılış tutarı adet alanında; özel kurulumda kart toplamı nakde eşit; gider silme onaysız | K kod/B:154-160 | **KISMİ.** Panel küpürleri 200 TL – 0,05 TL; **500 TL bizde de yok** ((M) `apps/api/src/finance/finance.ts:98`). | POS-8: 500 TL küpürü (panelde de); açılış tutarı tutar alanı; gider silme yetki ve iz. Kabul: birim test küpür listesi; e2e gider silme 403/ok. |
| 27 | Adisyon geçmişinde süzgeç yok | K kod/B:197 | **VAR** — tarih, masa, personel, yöntem, durum ve numara. | D1-2, A·S-11, `PosD1a.test.tsx`. |
| 28 | Taşıma ve birleştirmede geri alma yok | K kod/A:110-113 | **Yok.** | POS-4 (değişmez). |
| 29 | Masa renk kuralları dizisinin sıralı olduğu varsayılıyor | K kod/A:145 | **VAR.** Sunucu doğruluyor (1–10 kural, tekil dakika; POS-3 `settings.ts:119-133`). | Korunur. |

### 6.4 §2 ve §3 iş listelerine etkisi

#### 6.4.1 Değişmesi gereken iş kalemleri (§2)

| Kimlik | Değişiklik |
| --- | --- |
| D1-2 | Kapsama eklenir: satır detayında açan ve kapatan, fiyat değişikliği geçmişi, ödemeler (K kod/B:198). "Tekrar yazdır" (POS-6) ve "Yeniden aç" (POS-5) düğmeleri yer tutucu olarak, yetkiye bağlı. Kardo'da olmayan fazla: tarih, masa, personel ve yöntem süzgeçleri adreste. Kabule eklenir: süzgeçler adreste kalır (bileşen testi). |
| D1-3 | ⋮ öğeleri yetkiyle süzülür. "Cari hesaplar" (POS-5) ve "Yazıcıya mesaj" (POS-6) sonradan eklenir. "Ödenmemiş faturalar" **eklenmez**: Kardo'nun abonelik ekranı. Sürüm etiketi kalır. |
| D1-10 | Yeniden yazılır. "Uzun basma" yerine Kardo'nun modeli alınır: yöntemde "hızlı ödeme" bayrağı; bayraklı yöntemler adisyon panelinde tek dokunuşla tam tutarı kapatır; yöntem başına kısayol tuşu alanı (F1–F12, tekil); işletme ayarı "ödeme onayını sor / sorma". Kabul: hızlı yöntemde 1 dokunuşla `PAY` tam tutarla gider; aynı kısayol iki yönteme verilemez (409); onay kapalıyken kartta pencere açılmaz (bileşen testleri). Büyüklük S → M. |
| D1-11 | Kapsam düzeltmesi: PIN ekranındaki Kardo QR'ı **mesai** QR'ıdır; POS-10'daki "QR ile giriş" maddesi "mesai QR'ı (PIN ekranında, 15 sn)" olur. Dil seçicinin hedefi 8 dil (nl dahil) ya da bilinçli sınır. |
| D1-12 | Ek: barkod alanı klavye açmadan odaklanabilsin; dokunulunca klavye açılsın (K kod/D:116). |
| D2-1 | Kabule eklenir: adisyon notu varsa POS-4'te kalem başına not zorunluluğu karşılanmış sayılır (Kardo kuralı, K kod/A:82, 87). |
| D3-4 | Kardo'nun "ilk üründe aç" davranışı kodla doğrulandı (K kod/A:19). Açılış penceresinin kapatılamaması yalnız "kişi sayısı zorunlu" ayarı açıkken olmalı. |
| D3-6 | "Hesap yazdırılınca masa rengi" maddesinin anlamı netleşti: hesap fişi basılınca masa 5 dk gri (K kod/A:145). Davranış POS-6'da. |

#### 6.4.2 Eklenmesi gereken yeni iş kalemleri (§2)

| Kimlik | Başlık | Kapsam (blok) | Kabul ölçütü | Büyüklük |
| --- | --- | --- | --- | --- |
| D3-13 | Masa rengi tabanı seçilebilir | C·P3-16, C·P3-05. `colorBase: OPENED \| LAST_ORDER` işletme ve bölüm ayarı; varsayılan `LAST_ORDER` (Kardo ile aynı). "Hesap istendi" (`BILL`) durumunda renk zamanlayıcısı nötr olur; POS-6'da hesap fişi basımına bağlanır. | Birim: `colorFor` iki tabanla (saat sahte). Bileşen: ayar değişince kart rengi değişir. Bu iş C·P3-16'yı yeniden "biz"e çevirir: fazla, tabanın seçilebilmesi. | S |
| D2-10 | Alternatif grubun bütün dalları boşsa menü satıştan düşer | B·S2. `catalog.service.ts:633` süzgeci alternatif grubu bütün olarak değerlendirir. Tükendi işaretli bileşen de sayılır. | e2e: alternatif gruptaki iki bölümün bütün bileşenleri tükenince menü pakette yok; biri açılınca geri gelir. B·S2'yi "biz"e döndürür. | XS |
| D2-11 | Çoklu barkod eşleşmesinde seçim penceresi | B·S5. Porsiyon barkodu birden çok üründe varsa hata yerine "hangi ürün?" listesi (ad, boy, fiyat); seçilince o boyla eklenir. | Web: iki eşleşmede liste açılır, Enter ilk ürünü ekler. e2e: `POS_BARCODE_AMBIGUOUS` gövdesinde aday listesi. B·S5'i "biz"e döndürür. | S |
| D1-13 | Personel oturumunu sunucuda bitirmek | A·S-14, 6.3.2 madde 9. `DELETE /pos/session`: oturum kimliği iptal listesine ya da personel başına oturum sürümüne yazılır. "Kilitle" ve hareketsizlik kilidi bu ucu çağırır. | e2e: kilitten sonra eski belirteçle komut 401 `POS_SESSION_REQUIRED`. Ağ yokken kilit yerelde olur, ilk bağlantıda iptal gönderilir (birim). | S |
| D1-14 | Hareketsizlik kilidi açık işlemde beklesin | A·S-14 (K kod/C:248). Ödeme penceresi açıkken ya da kuyrukta komut varken sayaç durur; pencere kapanınca yeniden başlar. | Bileşen testi: sahte saatle ödeme penceresi açıkken süre dolsa da kilitlenmez. | XS |
| D1-15 | Üç parçalı durum göstergesi | A·S-02, E·S-09. İnternet (tarayıcı + SSE), yazıcı köprüsü (POS-6'da dolar), ödeme/ÖKC cihazı (POS-9'da dolar). Çevrimiçiyken küçük simge, sorun varken tek ve öncelikli uyarı. | Bileşen testi: üç durumun birleşimleri; uyarı önceliği internet > köprü > cihaz. | S |
| D1b-5 | İçerik dillerine Hollandaca | A·S-15. `I18N_LANGS` ve `LANGS` içinde `nl`. | `catalog-d1b.spec.ts`, `posCatalogD1b.test.tsx`, `pos-catalog-d1b.e2e-spec.ts` | XS · **VAR (D1b dalı)** |

#### 6.4.3 §3 iş listelerine etkiler (aşama başına)

**3.1 POS-4**

- **Fazla 1 düzeltmesi:** "Kardo'da kaldırma yolu yok" silinir. Yerine: "İndirim kaldırma, ikram geri alma ve servis ücreti kaldırma da onay kuralına ve olay günlüğüne bağlanır. Kardo'da üçü de kapısız ve izsiz (K kod/A:81, 94-95)."
- **Fazla 7 düzeltmesi:** "Kardo ödeme alınmış adisyonu tek onayla siliyor" yerine: "Kardo'da kapı kapalıyken tutar bazlı kısmi ödemeli adisyon uyarısız siliniyor; ödenmiş kalem korunuyor (K kod/A:88)."
- **Plan eksiğine eklenecekler:**
  - Onay modelinin ayrıntısı: sunucu kararı, 202, `reason_required` ile tek yeniden deneme, düğme kipleri, taslak kalemin kapı dışında olması, hedef anahtarıyla "onay bekliyor" rozeti, kapıya takılan sepet eklemesinin indirimsiz eklenip talep açması (K kod/C:125-152).
  - Tür adı `price_change` olur; yalnız fiyat düşürme değil.
  - Not zorunluluğu kuralı: adisyon notu yeterli.
  - İkram geri alma komutu.
  - Masa taşıma yalnız boş masaya, birleştirme yalnız dolu masaya, kalem taşıma ikisine.
  - İndirim doğrulaması istemcide ve sunucuda.
  - Kampanya seçimi ürün eklenirken: kampanya listesi varsa seçim zorunlu. Happy hour'ın satış indiriminin üzerine yazdığı öncelik kuralı açıkça yazılır.
  - Kişi başı servis ücreti Kardo'da var; fazla değil.
  - Fiyat değişikliğinde kısmi başarı bildirimi (değişen ve atlanan sayısı).

**3.2 POS-5**

- **Fazla 1 düzeltmesi:** "Kalan kuruş son paya; Kardo'da belirsiz" silinir. Kardo'da da son kişide. Fazla şuna dönüşür: kişi ve kalem bazlı kısmi adet; elle tutar yazıldığında bölmenin bittiğinin bildirilmesi.
- **Fazla 4 düzeltmesi:** Bahşiş Kardo'da yok; bahşiş ve personele dağıtımı saf fazladır. D·E9 maddesinden çıkar.
- **Plan eksiğine eklenecekler:**
  - Ödeme isteğinin üç biçimi ve kısmiliğin sunucuda belirlenmesi.
  - Fazla ödeme kuralı (6.3.2 madde 3).
  - Bekleyen kart ödemesi (10/90 sn) + bizim gerçek iptal ve "bekleyen ödemeler" listemiz.
  - Hızlı ödeme yöntemleri ve kısayol tuşları (D1-10).
  - Ödeme onayı ayarı: D·A1'deki "bilinçli ret" kaldırılır; tutar eşitliği zaten ayrı kural.
  - İade = ödeme silme + cihazda iade, onay kapısından.
  - Ödenmiş kalem koruması.
  - `REOPEN` yetki ve sebeple.
  - Cari tahsilatı (5 yöntem) ve ⋮ menüsünde cari.
  - Sadakat: ödeme yöntemi değil. İndirim, ödül, cashback ve yüzde kipleri. Açık adisyondaki ödülün bakiyeden ayrılması. Kademe. "Sadakatle kullanılamaz" yöntem bayrağı (K kod/B:182-191).
  - Ödenmez yöntem yalnız yetkiyle görünür.
  - Halkbank QR durumları (60 sn başarısızlık).

**3.3 POS-6**

- **Fazla 2'ye eklenir:** yazdırma onayı köprüden gelir; Kardo işi teslimde onaylıyor (6.3.2 madde 6).
- **Plan eksiğine eklenecekler:**
  - KDS: 8 sn tazelik, 6 sn yoklama, silmeden birleştirme; kalem kalem onay kipi; iptal rozeti; sabit görünüm sırası; iyimser işaretleme ve geri alma onayı; etkinlik akışı.
  - Marş kuralları (B·S8 satırı, 6.2): numara her zaman açık; ödemeden önce dört seçenekli soru; menü bileşeninin ayrı marşı; "hazır" rozeti yalnız garson cihazında. Bizim fazlamız: "atla"yı 10 sn içinde geri alma.
  - Tartı: tarayıcı tartıyı doğrudan okuyamaz. Kasa ajanı ya da yerel kabuk köprüsünden gelir (`SCALE_DRIVER` köprü sözleşmesi).
  - Yazıcıya serbest mesaj (200 karakter).
  - Müşteri ekranı: süreli resim/video slaytları; ödeme QR'ı 60 sn.
  - Hesap fişi basılınca masa rengi 5 dk nötr (D3-13 ile).
  - "Tek fiş" ve "müşteri nüshası" anahtarları.
  - Garson çağrısının yalnız seçili cihazlara gitmesi.
  - Yeniden bağlanınca bekleyen işlerin çekilmesi.

**3.4 POS-7**

- **Fazla listesine eklenecekler:**
  - `next_actions[]` sunucudan gelir.
  - Ödeme kanalı normalize edilir.
  - Onayda hazırlama süresi sorulur; Kardo yalnız dış kuryede soruyor.
  - Red ve iptal her platformda ayrı fiil.
  - Sayaçlar sunucudan gelir; Kardo yalnız o sayfanın siparişlerini sayıyor.
  - Saat dilimi sunucuda; Kardo elle +3 saat kaydırıyor.
- **Plan eksiğine eklenecekler:**
  - Platform açık/kapalı anahtarı (şube başına, üç renk).
  - Kurye çekmecesinde aktif ve günlük paket sayısı.
  - Hesap Kurye.
  - Mobil uygulama siparişinin iptal edilememesi.
  - POS siparişinde serbest metin iptal sebebi.
  - Platform siparişi için ÖKC fişi (KDV ürün kartından gelir; modal yalnız istisnada açılır).
  - Müşteri penceresinde adres ekleme, düzenleme ve silme; arama >5 karakterde kendiliğinden.
  - "Kapıda ödeme / online ödendi" E·S-03'te madde olur, D·E9'dan çıkar.

**3.5 POS-8**

- **Plan eksiği düzeltmesi:** "05:00 gün sınırı varsayılanı" yerine "iş günü aralığı sunucudan gelir ve rapor başlığında açıkça yazılır".
- **Plan eksiğine eklenecekler:**
  - Başarılı kasa kapanışından sonra personel oturumunun kapanması (kodla doğrulandı).
  - X/Z'nin ÖKC komutu olarak da gönderilmesi (POS-9 ile).
  - 500 TL küpürü: bizde panelde de yok, eklenirse fazla olur.
  - Açılış tutarının tutar alanı olması.
  - Gider silmede yetki ve iz.
  - NL 4 kart kuralı bilinçli kapsam dışı.

**3.6 POS-9**

- **Fazla 1 düzeltmesi:** "Kardo yalnız pencereyle anlatıyor" silinir; Kardo masa kartında kilit simgesi gösteriyor. Fazla şuna dönüşür: rozette mali fiş numarası ve kilit sahibi cihaz, ayrıca "TSM'den geri çek" ve "fiş durumunu sorgula" düğmeleri. Kardo'da iki uç da tanımlı ama arayüzde yok.
- **Plan eksiğine eklenecekler:**
  - Fatura müşterisi bütün ÖKC'lerde, yalnız Pavo'da değil.
  - VKN/TCKN sağlaması bizim işlevlerle (6.3.2 madde 11).
  - VKN ile müşteri arama; vergi dairesi listesi şehre göre ve sürümlü tabloda.
  - ÖKC KDV oranı ürün kartından gelir (%1/%10/%20 elle seçimi yalnız istisna).
  - Beko TSM: gönderme, kilit, 423.
  - Ingenico `void_ticket`.
  - Pavo iade ön izni.
  - Cihaz komut türleri bilinmiyor (6.6).

**3.7 POS-10**

- **Plan eksiği düzeltmesi:** "'Zamanlanmış onay bekliyor' durumu" maddesi silinir; kodda yok. Yerine fazla gelir: süre aşımı (`expiresAt`).
- **Çevrimdışı:** E·S-09 artık Kardo'nun. Kardo'nun yerel ağ sunucusu kipi var (K kod/C:16-19). POS-10'daki "30 dk çevrimdışı satış" artık fazla değil, eşitlemedir. Kazanmak için fazla gerekir:
  - kalıcı kuyruk ve "kuyrukta N işlem" sayacı (Kardo'da istemci kuyruğu yok);
  - internet gerektiren ekranlarda açık uyarı;
  - ödeme ve iade kuyruğa girmez, yalnız sipariş ve mutfak fişi girer (pos/14 önerisi 8).
  - Kabul ölçütü aynı: 30 dk çevrimdışı satış ve çift kayıt yok (e2e).
- **Plan eksiğine eklenecekler:**
  - QR'ın mesai QR'ı olarak tanımı (15 sn).
  - Semver sürüm denetimi.
  - 8 dil (nl) ya da bilinçli sınır.
  - Oturumun sunucuda bitirilmesi (D1-13).
  - PIN kararında 429.
  - Talebi yalnız talep edenin, `pending` iken geri çekebilmesi.
- **Kiosk riski değişmez.** Ek bilgi: Kardo'da kiosk ayrı bir ekran değil, `custom_instance` ve kiosk klavyesi davranışıyla geliyor (K kod/C:412; K kod/D:116).

**Aşama başına plan eksiği sayısı (yeni):** POS-4 9, POS-5 12, POS-6 9, POS-7
8, POS-8 5, POS-9 8, POS-10 6. Bu sayılar 6.4.3'teki maddelerdir; düzeltmeler
dahil değil.

### 6.5 Oylama sayılarına etkisi

#### 6.5.1 Kazananı değişen bloklar

| Blok | Önce | Sonra | Kod durumu | Neden | Geri kazanma işi |
| --- | --- | --- | --- | --- | --- |
| E·S-09 Çevrimdışı | biz | **Kardo** | main ve PR'lar | Kardo'nun yerel sunucu kipi var; bizde PLANLI (POS-10). Gösterge KISMİ. | POS-10 + D1-15 |
| B·S2 Menü penceresi | biz | **Kardo** | main ve PR'lar | Alternatif grubu hesaba katan menü tükenmesi KISMİ. | D2-10 (XS) |
| B·S5 Barkod | biz | **Kardo** | main ve PR'lar | Çoklu eşleşmede seçim listesi yok (KISMİ). | D2-11 (S) |
| C·P3-16 Masa renk zamanlayıcısı | biz | **Kardo** | yalnız PR'lar (main'de zaten Kardo) | İlk incelemede taban KISMİ idi. D3-13 ile VAR, gri kuralı PLANLI (POS-6). | D3-13 (S) + POS-6 |

Kardo'dan bize geçen blok yok. Düzeltilen maddelerin hiçbiri bir Kardo
bloğundaki son açık maddeyi kapatmıyor. En yakın aday D·E6: Kardo'nun
"uyarısız silme" maddesi daraldı ama `VOID_TICKET` hâlâ PLANLI.

Kararı yoruma bağlı iki blok:

- **C·P3-07:** "Adisyonun sahibi yetkisiz atayabilir" kuralı madde sayılırsa
  blok "biz"den Kardo'ya geçer. Önerilen: bizdeki daha sıkı kural "bilinçli
  fark" diye belgeye yazılsın. Sayıma katılmadı.
- **A·S-14:** Birleşik hâlde POS-3 ayarları maddelerin çoğunu VAR yapıyor.
  Yine de "açık pencerede saymaz" eksik olduğu için Kardo'da kalıyor.

#### 6.5.2 Yeni toplamlar (§4.2'nin yerine)

| Kod durumu | biz | berabere | Kardo |
| --- | --- | --- | --- |
| Yalnız main | 11 → **8** | 1 | 145 → **148** |
| Açık PR'lar (#105, #106, #107) birleşince | 25 → **21** | 1 | 131 → **135** |

- **Main'de kalan "biz" blokları:** A·P-45, A·P-88, A·P-97, A·S-05, B·R270,
  B·S1, B·S6, D·E8.
- **PR'larla eklenenler (13):** A·P-60, A·P-61, A·S-09, B·P59b, C·P3-02, 07,
  08, 11, 12, 13, 14, 15, 17.
- **§2.0 düzeltmesi:** "Açık üç PR birleşince 25 olur" cümlesi **21** olur.
  #106 satırı "C bölümünün 9 'biz' bloğu" olur.

**Kardo'nun önde olduğu 135 bloğun nedeni.** Yalnız bu bölümde değişen bloklar
yeniden sınıflandı:

| Neden | Önce | Sonra | Değişen bloklar |
| --- | --- | --- | --- |
| En az bir madde EKSİK | 48 | 50 | + E·S-03 (platform anahtarı), + E·S-07 (Pavo iade ön izni) |
| EKSİK yok, en az bir madde KISMİ | 24 | 30 | + E·S-09, B·S2, B·S5, C·P3-16 (yeni Kardo blokları); + D·A1 (onay ayarı KISMİ); + E·S-11 (kiosk QR'ı KISMİ) |
| Eksiği yalnız PLANLI maddeler | 58 | 54 | − E·S-03, E·S-07, D·A1, E·S-11 |
| Madde etiketi yok (A·S-12) | 1 | 1 | — |

**§4.3 için:** "Plan bugünkü hâliyle uygulanır" satırı yaklaşık 84'ten
yaklaşık **82**'ye iner: E·S-03 ve E·S-07 artık yalnız PLANLI değil. E·S-09
POS-10 ile yeniden kapanır. Hedef satırı (155) değişmez; 6.4'teki yeni işlerle
ulaşılır.

**§1.0 özet tablosu:**

- E·S-09 satırı "Kardo" olur.
- B·S2 ve B·S5 satırları "Kardo" olur, "D2-10 / D2-11 ile biz" notuyla.
- C·P3-16 satırı Kardo kalır. D3-13 tamamlandı, fiş sonrası gri için POS-6 gerekir.
- İnceleme özetleri: 1.B'de main+2b için biz 4, Kardo 19. 1.C'de biz 9,
  Kardo 10. 1.E'de biz 0, Kardo 35.

### 6.6 Kod incelemesiyle hâlâ doğrulanamayanlar

#### 6.6.1 Kardo tarafı: `pos/14` "Yapılmayanlar"

Kaynak: `K pos/14:117-122`.

1. **Oturum gerektiren panel sayfaları ve PIN sonrası ekranlar REA ile canlı
   yakalanmadı.** Giriş ve PIN gerekiyor. Ayrı bir Chrome penceresi (yerel kapı
   9334) hazır. Davranış kısmının büyük bölümünü kod incelemesi kapattı.
2. **Yeni panelin (`venue.kardopos.com`) kaynak kodu okunamadı.** Kaynak
   haritası yayınlanmıyor; okunan kısım 484 API yoluyla sınırlı kaldı.
   - Bu yüzden şu panel sayfalarının alanları hâlâ yol adlarından çıkarılıyor:
     teslimat ayarları, TSM ayarları, kasa açma geçmişi, istasyonlar, mobil
     menü (E·P-13, P-16, D·S6, E·P-03, E·P-19).
   - Onay kuralları sayfasının eşik ve SMS ayrıntısı da kodla görülmedi (D·P2).
3. **Paneldeki büyük parçanın REA anlamsal analizi yapılmadı.** Bellek ve takma
   ad sınırları aşıldı.
4. **Telefon uygulamaları (POS, Boss, HR) okunamadı.** Paketler Hermes bayt
   kodunda; çözücü kurulmadı. Bu yüzden şunlar görülmedi:
   - el terminali / mobil POS davranışı (E·S-13, C·P3-19);
   - Boss onay bildirimi (D·P2);
   - QR'ı okutan mesai akışı (E·S-11).
5. **Yerel kütüphaneler Ghidra ile incelenmedi.** Sürüm uyumsuz.
6. **`pos_device_command` türlerinin listesi çıkarılamadı.** Liste
   Windows/Android ana uygulamasında. Bu yüzden şunlar bilinmiyor:
   - ÖKC komutlarının tam kümesi (E·S-07);
   - tartı ve çekmece komut ayrıntısı (A·S-10).

#### 6.6.2 Kardo tarafı: bu okumada görülemeyenler

7. **Sunucu kodu yok.** Şunlar yalnız istemciden çıkarıldı:
   - kısmi ödemenin işaretlenmesi, `auto_close`;
   - onay eşiğinin değerlendirilmesi;
   - kilit süre sınırı (TTL);
   - 05:00 iş günü kuralı;
   - PIN girişinde sunucu tarafı deneme sınırı. İstemcide yok; onay PIN'inde
     429 var.
8. **Raporlar arası çelişki: TSM'den geri çekme ve fiş sorgulama.**
   - A raporu: masaya girerken bir cihaz tipinde "iptal edip düzenlemeye devam"
     (`remove_from_tsm`) ve "adisyonu sorgula" (`check_<cihaz>_receipt`) var
     (K kod/A:139).
   - B raporu ve pos/14: iki uç arayüzde çağrılmıyor (K kod/B:134;
     K pos/14:61).
   - Kaynak Mac'te; bu oturumdan açılamadı.
9. **Raporlar arası çelişki: `tip` olayı.**
   - B raporu: yalnız bilgi mesajı (K kod/B:64).
   - C raporu: "Bahşiş alındı" penceresi (K kod/C:55).
   - İkisi de bahşiş girişi olmadığını söylüyor. Bahşişin platformdan gelip
     gelmediği bilinmiyor.
10. **"Wi-Fi zili"nin anlamı.** `wifi_bell_enabled` ödeme sonrası bir zil
    penceresi açtırıyor (K kod/B:141). Masadaki çağrı düğmesi mi, sipariş çağrı
    cihazı (pager) mı, belli değil. Bu yüzden E·S-10'daki "donanım Wi-Fi zili —
    EKSİK" maddesi yoruma açık.
11. **A·S-08'deki "turuncu detay simgesi" kodda görülmedi.** Rapor yalnız
    dokunma dallarını anlatıyor (K kod/A:38). Madde canlı gözleme dayanıyor.
12. **Dil sayısı: 7 mi 8 mi.** Arayüz dili 8 (kod). Menü içeriği dillerinin
    7 mi 8 mi olduğu panel kodu okunmadığı için bilinmiyor.
13. **Ayrı bir "kasa başlatma" ekranı var mı** (D·E14)? Kod raporlarında yok.
    `pos/10:71`'deki ileti adı başka bir ekrana ait olabilir.
14. **İndirimde not zorunluluğu bayrağı** (D·A2) kod raporlarında görülmedi.
15. **"Ödenmemiş faturalar"** çizelgede hiçbir blokta geçmiyor (grep boş).
    Görevde anılan "yanlış anlam" yalnız ileride eklenmemesi için 6.1'e yazıldı.
16. **Kardo satır numaraları denetlenemedi.** Kod raporlarındaki satır
    numaraları (ör. `ProductSummary.js:427-430`) Kardo kaynağının kendi
    satırları. Kaynak depoda değil; bu çalışmada denetlenemedi.
17. **Yerel sunucunun (KardoOffline) çevrimdışı kapsamı bilinmiyor.** Kendi
    veritabanı mı tutuyor, bulutla nasıl eşitleniyor, internetsiz ödeme ve ÖKC
    yapılabiliyor mu? E·S-09 oylaması yalnız kipin varlığına dayanıyor.
18. **Paket ve eve servis masalarının kilitlenmemesi** bizde karşılaştırılamadı:
    paket akışı yok (POS-7).

#### 6.6.3 Bizim tarafımız

19. **Testler koşulmadı.** `(M)` kopyasında testler başka bir işte koşuyordu;
    bu çalışma yalnız okudu. "VAR" kanıtları dosya:satır ve test adlarıdır.
20. **Tarayıcıda bakılmadı.** Gösterge, kilit ve hareketsizlik davranışları
    koddan çıkarıldı.
21. **Kalanlar:**
    - İstemci paketinde gizli anahtar taraması yapılmadı (6.3.2 madde 22).
    - Bütün pencerelerde hata dalının doğru kapandığı (madde 20) yalnız komut
      kuyruğu için doğrulandı.
    - `useIdleLock`'un rol ekranlarında (KDS, müşteri ekranı) da kilitlediği
      okunarak çıkarıldı (`TerminalApp.tsx:59`); test edilmedi.

## 7. Canlı yakalama ve telefon uygulamalarıyla düzeltmeler (pos/15, pos/16, kod/E, kod/F)

### 7.0 Kaynak ve atıf biçimi

- **Kardo kaynağı:** `origin/kardo-canli-inceleme` dalı, commit'ler `8eac59e`
  (pos/15, kod/E, kod/F) ve `dc5a96d` (pos/16). Fark `git diff 46bbdb4
  origin/kardo-canli-inceleme`: 7 dosya, +587 satır. Okunan dosyaların hepsi
  baştan sona okundu: `pos/15-canli-ve-mobil.md` (63 satır),
  `kod/E-mobil-pos.md` (170), `kod/F-boss-hr.md` (170),
  `pos/16-canli-adisyon-ve-panel.md` (95), `ozet-pos-asamalari.md` (yeni
  satırlar 51–68), `kaynak-kaydi.md` (yeni satırlar 73–139) ve
  `pos/14-kod-incelemesi.md`'ye eklenen iki satır (117).
- **Kardo atıfları** (satır numaraları rapor dosyalarınındır):
  - `K pos/15:28` = `pos/15-canli-ve-mobil.md` 28. satır.
  - `K kod/E:31` = `kod/E-mobil-pos.md` (Android POS kabuğu, KardoPOS 2.2.0).
  - `K kod/F:33` = `kod/F-boss-hr.md` (Boss ve HR uygulamaları).
  - `K pos/16:20` = `pos/16-canli-adisyon-ve-panel.md`.
  - `K özet:52` = `ozet-pos-asamalari.md`; `K kaynak:131` = `kaynak-kaydi.md`.
  - Kardo'nun kendi satırları (`pos.js:391896`, `boss.js:517335`,
    `hr.js:912703`) raporların içinde yazılı; bu çalışmada denetlenemedi.
- **Bizim kod:**
  - `(M)` = `origin/main` `1666d69`. #108 birleşti; POS-1b, POS-2b ve POS-3
    main'de. Yollar `apps/...:satır`.
  - `(P4)` = `origin/pos/04-islemler` `0f6ff3d` (bu bölüm yazılırken birleşmemişti; sonra #111 ile
    main'e girdi), `git show` ile okundu.
  - **plan** = main `docs/pos-plan.md` (bugün 1271 satır). §1–§6'daki plan
    satır numaraları daha eski bir sürüme aittir. #108 planı değiştirdi;
    aynı madde bugün yaklaşık 20–30 satır aşağıda. Bu bölümdeki plan
    satırları bugünkü main'e göredir.
  - **P4 plan** = POS-4 dalındaki `docs/pos-plan.md` (1783 satır). Yalnız
    "dalda karşılığı var" notu için anıldı; PLANLI etiketi main plana göre
    verildi.
  - Testler koşulmadı, tarayıcıda bakılmadı.
- **Hangisi esas:**
  - Kod incelemesi (pos/14, kod/A–F) ve canlı yakalama (pos/15, pos/16)
    birlikte esastır. Aynı konuda çelişirlerse en yeni kaynak geçerlidir:
    pos/16 > pos/15 = kod/E, kod/F > pos/14 ve kod/A–D > pos/10–13.
  - Bir istisna var: canlı yakalama istemcinin **ne gönderdiğini** gösterir,
    sunucunun ne yaptığını göstermez. İkisi farklı şey söylüyorsa sunucu
    davranışı "doğrulanamadı" sayılır (7.7).
- **Açık çelişkiler ve kararı:**
  1. **Bahşiş.** pos/14:54, 97, `K pos/15:37`, `K kod/F:85` ve `K özet:44`
     "bahşiş yok" diyor. `K pos/16:70, 76`'ya göre `mobile_app_tips` ayarı
     var, yani **müşteri mobil uygulamasında bahşiş var**. Karar: "yok"
     bulgusu yalnız satış ekranı, Boss ve HR için doğru. `K özet:71` bahşişi
     "görülemedi" listesinde tutuyor; tutarlı.
  2. **Çevrimdışı.** `K pos/15:52` ve `K özet:57`: "hiçbir istemcide
     çevrimdışı kuyruk yok". `K kod/C:16-19` ise yerel ağ sunucusu kipini
     (KardoOffline) gösteriyor; `K pos/16:69, 77`'ye göre de sunucuda
     `offline_configuration` ve `offline_test_active` var. Karar: "kuyruk
     yok" doğru, "çevrimdışı çalışma yok" yanlış. Windows kabuğu hiç
     incelenmedi (`K pos/15:61`); yerel sunucu büyük olasılıkla orada.
  3. **`pos_device_command`.** pos/14 "ana uygulamada" diyordu. `K kod/E:51`'e
     göre Android kabuğunda tanımlı değil. Karar: komut, varsa Windows
     kabuğunda.
  4. **Yazdırma onayı.** pos/14 ve §6.1 E·S-06: "iş ana uygulamaya verilince
     onaylanıyor". `K pos/15:41` ve `K kod/E:31-32`: Android kabuğu işi hiç
     işlemiyor. Karar: Android'de fiş sessizce kaybolabilir. Fişin bulut ya
     da ağ yazıcısından basıldığı bir çıkarım (`K kod/E:48`).
  5. **Satır fiyatı.** `K kod/A:40`: istemci satır fiyatını gönderiyor; pos/14
     "sunucu tarafı tutar" diyor. `K pos/16:19, 74` canlıda gördü: `price`
     istemciden gidiyor. Karar: sunucunun bu fiyatı kullanıp kullanmadığı
     bilinmiyor (`K pos/16:93`).
  6. **Onayın uygulanamama sebepleri.** `K kod/C:147-150` üç değer sayıyor.
     `K kod/F:33` hata sözlüğünde on kod sayıyor. Karar: on kod geçerli.
  7. **İndirimde not zorunluluğu.** §6.6 madde 14: "bayrak görülmedi". `K
     pos/16:61`: `note_required_on_discount` var. Karar: madde kapanır.
  8. **"Her sayfada yeni soket".** REA her ekrana tam sayfa yüklemesiyle
     gitti; gözlem yöntemden doğdu (`K pos/15:24`). Kardo davranışı
     sayılmadı.
  9. **Karar kanalları.** D·P2 "Boss push, POS push, SMS" diyordu. `K
     kod/F:32`'ye göre beş kanal var: `boss_app`, `sms_link`, `pos_pin`,
     `shop_panel` ve `venue_panel`. Karar: beş kanal geçerli.
  10. **`wifi_bell`.** Adisyonda bir alan (`K pos/16:39`) ve bir ayar
      (`K pos/16:68`) olarak var. Anlamı hâlâ belirsiz (§6.6 madde 10).

### 7.1 Düzeltilen maddeler

| Blok | Eski ifade (kısa) | Yeni doğrusu | Kaynak | Oylamaya etkisi |
| --- | --- | --- | --- | --- |
| D·E9; §6.1 bahşiş satırı; §6.4.3 3.2 Fazla 4 | "Bahşiş Kardo'da yok; bizim için saf fazla" | Satış ekranında bahşiş girişi yok; **müşteri mobil uygulamasında var** (`mobile_app_tips`). POS'ta bahşiş girişi ve personele dağıtımı Kardo POS'una göre fazla olmayı sürdürür, ama "Kardo'da hiç yok" denemez. Madde E·P-19'a yazıldı (7.2). | K pos/16:70, 76; K kod/F:85; K pos/15:37 | **değişmez (Kardo).** Fazla 4'ün gerekçesi yeniden yazılır (7.5). |
| E·S-09; §6.1 E·S-09 satırı | "İstemci kuyruğu bilinçli olarak yok" | Doğru, ama eksik. Android kabuğunda çevrimdışı katman yok; yalnız HTTP önbelleği var, `NetInfo` kullanılmıyor (K kod/E:124-126). Sunucuda `offline_configuration` ve `offline_test_active` ayarları var. Yerel sunucu kipi (K kod/C:16-19) duruyor. | K pos/15:52; K pos/16:69, 77; K kod/E:124-126 | **değişmez (Kardo).** Blokta iki yeni EKSİK madde var (7.2); nedeni KISMİ'den EKSİK'e geçer. |
| E·S-06; §6.1 E·S-06 satırı; §6.3.2 madde 6 | "İş ana uygulamaya verilince onaylanıyor; fiziksel hata kayboluyor" | Android kabuğu `print_job`, `pos_device_command`, `toggle_top_most` ve `new_order` mesajlarını **hiç işlemiyor**; bu adlar pakette hiç geçmiyor. Web işi verince başarılı saydığı için fiş basılmadan kaybolabilir. Yazıcı SDK'sı, ESC/POS üretimi ve USB ya da Bluetooth izni yok. | K pos/15:28, 41; K kod/E:7, 31-32, 45-48 | **değişmez (Kardo; PLANLI POS-6).** Fazla güçlenir (7.2.2 madde 30). |
| C·P3-18, A·S-10; §6.1 C·P3-18 satırı | "Üç kabuk; giden mesajlar zil, en üstte tutma ve kamera barkodu; tartı WebView2'den" | Android kabuğu yalnız `ring_bell` ve `scan_barcode` mesajını işliyor. Web'e bildirilen tek yerel yetenek `barcodeScanner`. Tartı, kiosk ve ÖKC kodu yok. WebView2 ve CefSharp kabukları incelenmedi. | K kod/E:23, 28-33, 54-56, 71, 97-98 | **değişmez (Kardo).** |
| E·S-07; §6.6 madde 6 | "`pos_device_command` türleri ana uygulamada; liste çıkarılamadı" | Android'de bu komut tanımlı değil. Liste yalnız Windows kabuğundan çıkarılabilir. | K kod/E:51; K pos/15:40, 61 | **değişmez.** §6.6 madde 4 ve 6 Android için kapanır, Windows için açık kalır. |
| D·P1, E·S-08; §6.1 D·P1 satırı | "`failure_reason`: `targets_changed`, `receipt_closed`, `apply_error`" | Hata sözlüğünde on kod var: `not_approver`, `already_decided`, `targets_changed`, `receipt_closed`, `receipt_locked` (adisyon ÖKC'ye kilitli), `paid_amount_exceeded`, `note_required` (zayi), `price_change_failed`, `payment_removal_failed`, `apply_error`. Talep bir **snapshot** taşıyor. Karar ve uygulama ayrı aşamalar: `approved` → `applied` ya da `failed`. | K kod/F:25, 31, 33 | **değişmez (Kardo; PLANLI POS-10).** |
| D·P2 | Kanallar: Boss push, POS cihazına push, SMS yedeği | Karar beş kanaldan verilebiliyor: `boss_app`, `sms_link`, `pos_pin`, `shop_panel`, `venue_panel`; kanal `decided_via` alanına yazılıyor. Karar notu isteğe bağlı, en çok 500 karakter. Reddetmede ek onay penceresi var. Boss'ta süre sayacı yok. Onay politikası Boss'ta görünmüyor. | K kod/F:26-27, 32, 62 | **değişmez (Kardo).** |
| E·S-07 (§6.2 "Pavo iade ön izni") | "Pavo iade ön izni: onaylanan talep cihaz iptali bekler" | Kural genel: **kartlı her ödemenin** silinmesi onaylanınca durum `awaiting_pos_cancel` olur. Onay ÖKC'deki iptali kendiliğinden yapmaz; kasiyerin cihazda iptal etmesi beklenir. | K kod/F:34; K kod/C:171-175 | **değişmez (EKSİK kalır).** Madde adı "kartlı ödeme silmede cihazda iptal bekleniyor" olur. |
| D·A2; §6.1 D·A2 satırı; §6.6 madde 14 | "Dört bayrak; indirim için not bayrağı görülmedi" | Sunucu ayarında beş bayrak var: `note_required_on_cancel`, `_discount`, `_price_change`, `_treat` ve `_wasted_product`. Ayrıca `note_visible_on_print` var. | K pos/16:61 | **değişmez (Kardo; main'de beşi de PLANLI POS-4, plan:582-583).** (P4)'te altı anahtar var: `noteOnTreat`, `noteOnVoid`, `noteOnWaste`, `noteOnCancel`, `noteOnDiscount`, `noteOnPriceChange` ((P4) `apps/api/src/pos/settings.ts:79-84`). |
| C·P3-17 | "Kardo'da işaret yok" | Satış ekranında işaret yok, bu doğru. Ama panel ana sayfasının `dashboard_alerts` ucu eşiği ayarlanabilen **uzun açık masa** uyarısı veriyor. | K pos/16:55 | **değişmez (biz), yoruma bağlı.** Madde F·P-01'de sayıldı. C·P3-17'ye yazılırsa blok Kardo'ya geçer: bizde eşik 12 saate sabit ((M) `apps/web/src/lib/posFloor.ts:421`) ve rozet panele düşmüyor. Geri kazanma işi Y-7. |
| C·P3-14 | "Bulutta ActionCable, iki abonelik" | Canlıda doğrulandı: abonelikler şube anahtarıyla ve `terminal_id` ile kuruluyor; sunucu 3 sn'de bir ping atıyor. Abonelik kimliğinde bağlantı anahtarı ve erişim anahtarı WebSocket çerçevesinde düz metin gidiyor. | K pos/15:20-21 | **değişmez (biz).** Fazla güçlenir: bizde kimlik çerçevede değil başlıkta ((M) `apps/api/src/pos/pos.controller.ts:564-565`; `apps/web/src/pages/pos/liveStream.ts:99`). |
| E·S-01 | KDS yoklaması (kod) | Canlıda doğrulandı: `kitchen_displays/:id` ve `activities` 6 sn içinde ikişer kez çağrılıyor. Canlı kanal açıkken de yoklama sürüyor. | K pos/15:18, 23 | **değişmez.** |
| D·E11 | "Gider listesi + Gider Ekle" | Canlıda doğrulandı: kasa kapanışı ekranı `register_closings` ve `expenses`'i birlikte yüklüyor. | K pos/15:15 | **değişmez.** |
| D·E13 | "Varsayılan aralık sunucudan" | Canlıda doğrulandı: tarih boş giderse sunucu varsayılan aralığı uyguluyor. | K pos/15:16 | **değişmez.** |
| §6.3.2 madde 2; A·S-06 | "İstemci satır fiyatını ondalıklı gönderiyor" | Canlıda doğrulandı (`POST receipt_items`, alanlar `product_id`, `table_id`, `amount`, `price`, `receipt_item_options_attributes`). Sunucunun bu fiyatı kullanıp kullanmadığı bilinmiyor. pos/14'teki "sunucu tarafı tutar" kesin değil. | K pos/16:19, 74, 93 | **değişmez.** Bizde komutta fiyat alanı yok ((M) `apps/api/src/pos/pos.dto.ts:405-440`). |
| D·A1; §6.1 D·A1 satırı | "`skip_pos_validation` yöntem başına POS cihazı adımını atlıyor" | Bu bayrağı istemci **her ödeme isteğinde** (`restaurant_transactions` gövdesi) boolean olarak gönderiyor. Karar istemcide. | K pos/16:25, 73 | **değişmez.** Kardo zayıflığı olarak yazıldı (7.2.2 madde 38). |
| D·E7 | "Ödeme isteğinin üç biçimi" | Canlıda doğrulandı. Kalem bazlı ödemede `receipt_item_ids` gidiyor. `amount` metin, `total_amount` sayı olarak ayrı alanlar. Ödemeden hemen sonra `DELETE receipts/:id {from_summary: true}` çağrılıyor; anlamı bilinmiyor. | K pos/16:21-26 | **değişmez (Kardo).** |
| E·S-02 | Müşteri ekranı | Android'de harici ekran varsa ikinci bir WebView açılıyor (`/pos_react/customer-display?v=`). Bu ekranda dokunma ve kaydırma kapalı. İki ekran arasında yerel bağ yok. Ödeme ekranına girerken ve çıkarken `POST receipts/:id/back_screens {show}` çağrılıyor; müşteri ekranına sinyal olduğu bir çıkarım. | K kod/E:74-77; K pos/16:27 | **değişmez.** |
| E·S-13 | "React Native kabuğu ve kamera barkodu — PLANLI (POS-10), PWA ile" (§6.2) | Kardo APK'sı ince bir WebView kabuğu. Ayrıntı F·K-01'de. Main planda "kamera" geçmiyor; kamera barkodu planda yok. | K kod/E:7, 61-68 | **değişmez.** §6.2'deki "PLANLI" kamera için yanlış; F·K-01'de KISMİ. |
| E·P-17 | "e-Adisyon — EKSİK" | Adisyonda `etab_status` ve `etab_doc_id` alanları var: e-Adisyon POS adisyonuna bağlı. | K pos/16:35 | **değişmez (EKSİK).** |
| C·P3-06 | "Kardo'da ayarlar işletme geneli, yaklaşık 30 anahtar" | `restaurant_settings` 127 alan taşıyor; satış ekranına dokunanların eşlemesi 7.2'de. | K pos/16:60-70 | **değişmez.** Profil kalıtımı fazlası sürer. |
| A·P-129 | Satış ekranı PIN'i panelden | PIN, HR uygulamasında personel eklenirken de atanıyor; personel kendi profilinden değiştirebiliyor. | K kod/F:90 | **değişmez (Kardo).** Web daveti ve Hesabım tamamlandı (`posPinExtras.test.tsx`). Kayıtlı PIN geri okunamaz. Ücretsiz içecek POS-5 kapsamında. |
| E·S-11, E·S-05 | "PIN ekranındaki QR mesai içindir" (§6.1) | Doğrulandı. HR'ın tek kamera ekranı QR önekine göre dallanıyor: `shift-qr`, `shift-qr-break-mode` ve `car-plate:`. İstek `POST staffs/shift_check` ve `staffs/break_with_qr`, gövde `{uuid, access_<jeton>}`. `qr_break_only` açıksa mola yalnız QR ile alınabiliyor. | K kod/F:73-75 | **değişmez.** HR bloğu yalnız not (F·H-01). |

### 7.2 Yeni Kardo maddeleri

Durumlar `(M)`'ye göredir; `(P4)` notu ayrıca yazıldı. Yeni bloklardaki
(F·…) maddeler 7.3'te blok biçiminde de duruyor; sayımda bir kez sayıldı.

#### 7.2.1 Madde tablosu

| Blok | Kardo maddesi | Kaynak | Bizdeki durum (kanıt) |
| --- | --- | --- | --- |
| C·P3-06 | Satışta stoktan düş (`drop_stock_on_sale`) | K pos/16:68 | **VAR.** İşletme ayarı `StockSettings.saleDeduction` (`apps/api/prisma/schema.prisma:5656`). POS satışı da aynı yoldan düşülür (`apps/api/src/pos/mirror.ts:1-4`, `apps/api/src/stock/stock-sales.service.ts:2-10`). |
| C·P3-06 | İş günü başlangıç ve bitiş saati (`work_start_hour` / `work_end_hour`) | K pos/16:68; K kod/F:57 | **VAR.** Şube iş günü kesim saati `Branch.dayCutoffHour` (`schema.prisma:371-372`, panel `DayRulePage`). Açılış ve kapanış saati `openHour`/`closeHour` olarak ciro hedefinde (`schema.prisma:2128-2129`). |
| C·P3-06 | Adisyon numarasını göster (`show_receipt_id`) | K pos/16:65 | **VAR** (her zaman açık). `Adisyon #n` adisyon başlığında ve açık adisyon satırında (`apps/web/src/pages/pos/TicketPanel.tsx:120`, `FloorScreen.tsx:558`). |
| C·P3-11 | Masaya girerken önceki masanın kilidi bırakılır (`DELETE tables/:id/lock`, ardından `POST`) | K pos/16:14-18 | **VAR.** Adisyondan çıkınca kira bırakılır (`POST /pos/tickets/:id/unlock`, `pos.controller.ts:538-542`; `useLease.ts`). |
| C·P3-14 | Terminale özel canlı kanal (şube aboneliğine ek `terminal_id` aboneliği) | K pos/15:20 | **VAR.** `takeover` olayı yalnız kaybeden terminale gidiyor (§1.C C·P3-11; e2e `pos-stream`). |
| D·E2 | Adisyonda sahip (`owner_staff_id`) ve son işlemi yapan (`staff_id`) ayrı | K pos/16:34 | **VAR.** Açan, garson ve kilit sahibi ayrı alanlar (`schema.prisma:7309-7336`); her komutun yapanı olay günlüğünde (`PosTicketEvent`, `schema.prisma:7450`; yazım `tickets.service.ts:713-715`). |
| D·A1 | Ücretsiz ürün sınırı (`free_item_limit`) | K pos/16:62 | **PLANLI (POS-4)**, plan:584-585 (rol limiti "ikram ₺/gün"). (P4)'te `PosRoleLimit.maxTreatDaily` var. Kardo alanının anlamı doğrulanamadı (7.7). |
| D·E7 | Ödeme penceresinde varsayılan tutar ayarı (`default_payment_amount`) | K pos/16:64 | **KISMİ.** Boş tutar tam tutar sayılıyor, ama bu sabit bir davranış; ayar yok (`PaymentDialog.tsx:42, 90`). Planda yok. **(POS-5 ile güncellendi)** **VAR**: ayar `defaultPaymentAmount` (`REMAINING` | `EMPTY`). |
| D·E9 | Personel alımı QR'la: POS QR gösterir, personel telefonundan okutup puanıyla onaylar (`shoppings/new`, `pay_with_staff_points`); "Gerekli / Mevcut / Yetersiz puan" | K kod/F:89 | **PLANLI (POS-5)**, plan:641-642 ("personel puanıyla ürün"). QR ve telefondan onay adımı planda yazılı değil (7.4). **(POS-5 ile güncellendi)** **VAR**: `PosStaffPurchase`, `POST /pos/tickets/:id/staff-purchase`, `/m/puanim/onay/:token`; e2e `pos-staff-points` "QR yolu…". |
| D·P11 | Şubeler personel puanını kendisi belirleyebilir (`branches_can_set_staff_points`) | K pos/16:67 | **PLANLI (POS-5)**, plan:641-642. Şube düzeyi yetki yazılı değil. **(POS-5 ile güncellendi)** **KISMİ**: ayar `branchStaffPoints` ve API var; panelde şube puanı arayüzü yok. |
| D·P1 | Uygulanamama ve hata kodlarının sözlüğü (10 kod) | K kod/F:33 | **PLANLI (POS-10)**, plan:914-915 yalnız "sürüm değişti" ve "ÖKC'ye kilitli"yi yazıyor. Öteki 8 kod planda yok. (P4) `PosApproval.status` yalnız `APPROVED` ve `PIN_FAILED` alıyor (P4 `schema.prisma:8017-8018`). |
| E·S-08 | Onaylanan talebi POS uygular ve sonucu bildirir (`applied` / `failed`) | K kod/F:31; K pos/15:34 | **PLANLI (POS-10)**, plan:912-915. |
| E·A-01 | Fiş kopya sayısı (`receipt_print_count`) | K pos/16:63 | **EKSİK.** Plan:702-704'teki kural tablosunda kopya sayısı yok. |
| E·A-01 | Gel-al siparişinde yazdır (`take_away_print_enabled`) | K pos/16:63 | **PLANLI (POS-6)**, plan:702-704 (olay × hedef × **kanal**). |
| E·A-01 | Yeni kuver eklenince yazdır (`print_on_new_couvert`) | K pos/16:63 | **PLANLI (POS-6)**, plan:702-704. "Kuver" olayı yazılı değil (1.E plan eksiği 10 ile aynı aile). |
| E·A-01 | Ürünün kendi yazıcısı istasyon yönlendirmesinden önce gelir (`use_own_printers_on_products`) | K pos/16:63 | **PLANLI (POS-6)**, plan:696 ("ürün ve kategori başına çoklu yazıcı"). |
| E·A-01 | Adisyon fişini kendiliğinden yazdır (`print_receipt`) | K pos/16:63 | **PLANLI (POS-6)**, plan:702-703. Anlam doğrulanamadı (7.7). |
| B·S8, E·A-02 | Marş adları işletmeye göre (`course_names`, `courses_enabled`) | K pos/16:66 | **PLANLI (POS-6)**, plan:697-698. Marş adlarının özelleştirilmesi yazılı değil. |
| E·S-02 | Ödeme ekranına giriş ve çıkışta müşteri ekranına göster/gizle sinyali (`back_screens {show}`) | K pos/16:27 | **PLANLI (POS-6)**, plan:707-708 (müşteri ekranında canlı adisyon). Altyapı hazır: `SET_STAGE PAYING` ((M) `tickets.service.ts:696-700`). |
| E·S-07 | ÖKC'ye gönderme kararı sipariş onayında verilir (`POST receipts/:id/approvals {send_to_tsm}`) | K pos/16:20, 75 | **PLANLI (POS-9)**, plan:830-832. Kararın onay (kayda geçirme) adımında verilmesi yazılı değil. |
| E·S-07 | Kısmi ödemede tek ÖKC fişi (`single_pos_receipt_on_partial_payment`) | K pos/16:64 | **EKSİK.** Planda yok. **(POS-5 ile güncellendi)** **KISMİ**: ayar `singleFiscalReceipt` saklanıyor; mali fiş POS-9. |
| E·S-07 | ÖKC kilidinin sahibi adisyonda (`tsm_locked_by`; ayrıca `pavo_id`) | K pos/16:35 | **PLANLI (POS-9)**, plan:848-850 ("kilit nedeni ve belge numarası adisyonda görünür"). |
| E·S-07 | Ödeme isteğinde cihaz doğrulamasını atlama (`skip_pos_validation`) | K pos/16:25 | **PLANLI (POS-9)**, plan:859-861: bizde entegrasyonsuz kapatma yöntem bayrağı, yetki ve zorunlu nedenle olur. İstemci bayrağı kabul edilmez; bu Kardo'ya göre fazla. |
| E·S-09 | Sunucuda çevrimdışı yapılandırma ayarı (`offline_configuration`) | K pos/16:69 | **EKSİK.** Kodda ve planda (plan:881-940) yok. → **VAR (POS-10a):** işletme ayarı `offline {enabled, maxMinutes, allowCash}`. |
| E·S-09 | Çevrimdışı test kipi (`offline_test_active`) | K pos/16:69, 87 | **EKSİK.** Kodda ve planda yok. → **VAR (POS-10a):** "Çevrimdışını dene", eşitleme günlüğü ve sunucuya rapor. |
| E·P-13 | En az sepet tutarı (`minimum_cart_amount`) | K pos/16:68 | **EKSİK.** Planda yok (POS-7). Kapsamı (paket mi, QR mi, mobil mi) doğrulanamadı. |
| E·P-19 | Müşteri mobil uygulamasında bahşiş (`mobile_app_tips`) | K pos/16:70, 76 | **EKSİK.** Müşteri mobil uygulamamız yok; planda müşteri uygulaması yok. Bizim Kardo bağlantı adaptörü Kardo açık API'sindeki `tip_amount` alanını okuyor ((M) `apps/api/src/pos-hub/adapters/kardo.ts:296`) ve fiş detayında "Bahşiş (toplama girmez)" diye gösteriyor (`apps/web/src/pages/panel/sales-reports/ReceiptDepth.tsx:31`). |
| F·P-01 | Ortalama adisyon | K pos/16:48 | **VAR.** "Sepet ortalaması" (`apps/web/src/pages/panel/pano/PanoSection.tsx:152`); "Ortalama sepet" (`DailyOverview.tsx:330`). |
| F·P-01 | Açık masa sayısı ve tutarı | K pos/16:48 | **EKSİK** panelde. Veri var: açık adisyon her komutta `Sale` (durum OPEN) olarak yazılıyor ((M) `tickets.service.ts:716-735`). Gösterge yok; satış ekranında açık toplam var (C·P3-06). Planda panel göstergesi yok. |
| F·P-01 | Ödenmemiş tutar | K pos/16:48 | **EKSİK.** Kısmi ödeme yok (POS-5); panel göstergesi planda yok. |
| F·P-01 | Karşılaştırma aralığı | K pos/16:48 | **VAR.** "Önceki döneme göre" (`PanoSection.tsx:142-146`); dün ve geçen hafta aynı saate kadar (`DailyOverview.tsx:121-122`). |
| F·P-01 | Kanal kırılımı: doğrudan satış ile pazar yerleri ayrı (`dashboard_channel_breakdown`) | K pos/16:49 | **KISMİ.** `Sale.channel` alanı ve rapor süzgeci var (`SalesReportPage.tsx:224`). POS satışları `channel: 'Satış ekranı'` ile yazılıyor (`mirror.ts:98`). Ana sayfada kırılım yok. |
| F·P-01 | Saatlik dağılım ve en yoğun saat (`dashboard_hourly_sales`) | K pos/16:50 | **VAR.** Ana sayfada "Saatlere göre ciro" (`DailyOverview.tsx:146-148`; `apps/api/src/overview/overview.service.ts:164`; test `overview.test.tsx:180`). En yoğun hücreler Satışlar › Saatler ve yoğunluk'ta (`SalesInsights.tsx:74`). |
| F·P-01 | En çok satanlar (`dashboard_top_products`) | K pos/16:51 | **VAR.** `PeriodSales.tsx:133-135` (ana sayfada `DailyOverview.tsx:448`; test `overview.test.tsx:497`). |
| F·P-01 | Ödeme kırılımı (`dashboard_payment_breakdown`) | K pos/16:52 | **VAR.** "Ödeme dağılımı" (`PeriodSales.tsx:167-170`). |
| F·P-01 | Stok nabzı: kritik stok | K pos/16:53 | **VAR.** `PanoSection.tsx:326`; dikkat listesinde `STOCK_CRITICAL` (`apps/api/src/overview/attention.ts:34`). |
| F·P-01 | Stok nabzı: fire sayısı ve değeri | K pos/16:53 | **VAR.** "Bu hafta n zayi · ₺" (`PanoSection.tsx:327`). |
| F·P-01 | Stok nabzı: stok takibi olmayan ürün sayısı | K pos/16:53 | **KISMİ.** "Reçetesiz satılan ürünler" stok düşümü sayfasında var (`apps/web/src/pages/panel/stock/SaleDeductionPage.tsx:227`); ana sayfada yok. |
| F·P-01 | İzin talepleri (`dashboard_leave_requests`) | K pos/16:54 | **VAR.** Dikkat listesinde `LEAVE_REQUESTS` (`attention.ts:32`). |
| F·P-01 | Uyarı: uzun süre açık masa (eşik ayarlı) | K pos/16:55 | **EKSİK** panelde. POS'ta 12 saatlik sabit rozet var (`posFloor.ts:421, 433`); ayar ve panel uyarısı yok. `docs/pos-3.md`'de POS-8 adayı; aşama metninde yok. |
| F·P-01 | Uyarı: ikram oranı eşikleri (`treat_rate_min_points`, `treat_rate_relative_margin_pct`) | K pos/16:55 | **EKSİK.** Şüpheli işlem türleri yalnız iptal, kapanış sonrası iptal, iade ve yüksek indirim (`apps/api/src/sales/suspicious.ts:15`). Planda yok. |
| F·M-01 | Bekleyenler ve Geçmiş sekmeleri; geçmiş 30 gün | K kod/F:21 | **PLANLI (POS-10)**, plan:892-894 (mobilde "Onay bekleyenler"), 916-917 (panel süzgeci). |
| F·M-01 | Liste kartı: işlem tipi, tutar, özet, şube ve masa, durum, "İade izni verildi" | K kod/F:23 | **PLANLI (POS-10)**, plan:916-919. |
| F·M-01 | Detay: talep eden, zaman, sebep, istenen indirim, kalemler, yeni birim fiyat, adisyon indirimi, ödeme, karar veren, kanal, zaman, not ve sonuç | K kod/F:24 | **PLANLI (POS-10)**, plan:917-919 (bağlam kartı). |
| F·M-01 | Onay ve ret düğmeleri yalnız `pending` iken | K kod/F:26 | **PLANLI (POS-10)**, plan:897, 916-917. |
| F·M-01 | Karar notu (isteğe bağlı, ≤ 500 karakter) | K kod/F:26 | **EKSİK.** Planda yok. |
| F·M-01 | Reddetmede ek onay penceresi ("POS'ta uygulanmayacak") | K kod/F:26 | **EKSİK.** Planda yok. |
| F·M-01 | Tipli push (`pos_action_request` + `id`) doğrudan detaya açılır; aynı id 3 sn içinde yok sayılır | K kod/F:38 | **PLANLI (POS-10)**, plan:882, 908. Altyapı var: mobilde tür ve kimlikle yönlendirme (`apps/mobile/src/lib/usePush.ts:48`). |
| F·M-01 | Ön planda gelen push açık listeyi yeniler | K kod/F:22, 39 | **PLANLI (POS-10)**, plan:908. |
| F·M-01 | İki aşamalı durum: karar (`pending`, `approved`, `rejected`, `withdrawn`, `canceled`), ardından uygulama (`applied`, `failed`) | K kod/F:31 | **PLANLI (POS-10)**, plan:912-915. |
| F·M-01 | Karar kanalı kaydı: beş kanal (`decided_via`) | K kod/F:32 | **PLANLI (POS-10)**, plan:890 (`method REMOTE`), 898-899 ("onay veren ve yöntem rapora girer"). (P4)'te `method` yalnız `PIN` ve `REMOTE` alıyor. |
| F·M-01 | Kartlı ödeme silme onayında "POS'tan iptal bekleniyor" ara durumu | K kod/F:34 | **EKSİK.** Planda yok (§6.2 E·S-07 "Pavo iade ön izni" ile aynı iş; orada sayıldığı için buradaki madde rozet ve gösterim içindir). |
| F·M-01 | Çok şubede her talep şube adıyla; "Tüm şubeler" seçici | K kod/F:100 | **PLANLI (POS-10).** Yönetici uygulamasında şube seçimi başka ekranlarda var (`apps/mobile/src/screens/manager/SalesSummaryScreen.tsx`). |
| F·M-02 | Özet: ciro, adisyon sayısı, ortalama hesap | K kod/F:52, 56 | **VAR.** Mobil yönetici "Satış özeti" (`SalesSummaryScreen.tsx`, `useDailyOverview`); panel ana sayfası. |
| F·M-02 | Açık adisyon sayısı ve tutarı, açık adisyon listesi | K kod/F:52 | **EKSİK** (mobilde ve panelde; F·P-01 ile aynı iş). |
| F·M-02 | İptal, zayi, indirim ve ikram kartları; kişi bazlı listeler (`removed_by`, atık notu, indirim sebebi, personel alımı) | K kod/F:52, 54 | **KISMİ.** Panelde satış derinliği raporları kasa ajanı verisiyle var (D·R1, D·R3, D·R4). Mobilde yok. POS kaynaklı indirim ve ikram main'de 0 yazılıyor (`mirror.ts:90, 103-104`; (P4)'te düzeltildi). |
| F·M-02 | Paket siparişleri listesi | K kod/F:46, 52 | **PLANLI (POS-7).** |
| F·M-02 | Adisyon detayında ödeme geçmişi (başarılı ve başarısız, maskeli kart no), servis ücreti, personel alımı | K kod/F:53 | **PLANLI (POS-5)**, plan:619-621 (ödeme durumu ve terminal yanıtı). |
| F·M-02 | Satış kanalı raporu (`pos`, Yemeksepeti, Getir, Trendyol, Migros) | K kod/F:55 | **KISMİ.** Kanal alanı ve süzgeci var, kanal kırılımı raporu yok (F·P-01 ile aynı). |
| F·M-02 | Tarih süzgeci: Bugün, Dün, Hafta, Ay, özel aralık (≤ 45 gün) | K kod/F:57 | **VAR.** Pano dönem düğmeleri ve `DateRangeField maxDays` (`PanoSection.tsx:443-484`). |
| F·M-02 | İş günü başlangıç saati | K kod/F:57 | **VAR.** `Branch.dayCutoffHour` (`schema.prisma:371-372`). |
| F·M-02 | Şube seçici ve "Tüm şubeler" | K kod/F:100 | **VAR.** `BranchSelect allLabel="Bütün şubeler"` (`PanoSection.tsx:487`). |
| F·K-01 | Web'e yerel yetenek bildirimi (`window.KardoNative.barcodeScanner`) | K kod/E:23 | **EKSİK.** Yerel kabuk yok; planda yok. |
| F·K-01 | Kamerayla barkod okuma: 12 tür, fener, 8 dilde izin ekranı, "Ayarları Aç", çift okuma kilidi, 80 ms titreşim | K kod/E:61-68 | **KISMİ.** Tarayıcının kamera okuyucusu stok ekranlarında var (`apps/web/src/pages/panel/stock/common.tsx:458-460`, `apps/web/src/lib/qr.ts:43`). Satış ekranında yok; satış ekranında yalnız HID okuyucu var (`useBarcode.ts`). Planda "kamera" geçmiyor. |
| F·K-01 | Zil (`ring_bell` → `bell.wav`) | K kod/E:28, 80 | **PLANLI (POS-6)**, plan:728-729. `orderBell` ayarı saklanıyor, davranışı yok ((M) `apps/api/src/pos/settings.ts:72`). |
| F·K-01 | Yeni sipariş push bildirimi (FCM, uygulama kapalıyken; aynı `messageId` bir kez gösterilir) | K kod/E:84-87 | **EKSİK.** POS cihazına push yok, planda yok. Personel ve yönetici mobil uygulamasında push var. |
| F·K-01 | Aynı cihazın harici ekranında müşteri ekranı (dokunmasız ikinci görünüm) | K kod/E:74-77 | **PLANLI (POS-6)**, plan:707-708 (müşteri ekranı ayrı terminal rolüyle: `CUSTOMER_DISPLAY`, `settings.ts:11`). Aynı cihazın ikinci ekranı yazılı değil. |
| F·K-01 | Ekranı açık tutma (`FLAG_KEEP_SCREEN_ON`) | K kod/E:90 | **EKSİK.** Satış ekranında Wake Lock kullanımı yok (grep boş); planda yok. |
| F·K-01 | Tablette serbest yön | K kod/E:91-93 | **KISMİ.** Tarayıcı sekmesinde serbest. Kurulu PWA dikeye kilitli ve `/m` adresine açılıyor (`apps/web/public/manifest.webmanifest:6, 9`). |
| F·K-01 | Eşleştirme bekleme ekranı ("Cihaz Eşleştiriliyor" + "Yenile") | K kod/E:107 | **VAR.** `apps/web/src/pages/pos/PairScreen.tsx` (A·P-97). |
| F·K-01 | Kalıcı cihaz kimliği | K kod/E:103-106 | **VAR**, daha iyi. Eşleme anahtarı başlıkta gidiyor ve sunucuda yalnız özetle saklanıyor (`docs/pos-1.md:14-19`). Kardo'da kimlik User-Agent'ta ve yeniden kurulumda değişiyor. |

Sayım: 27 madde mevcut bloklarda, 44 madde yeni bloklarda (F·P-01 14,
F·M-01 12, F·M-02 9, F·K-01 9); toplam **71**. Silinen madde yok. D·E9'dan
§6.1'de çıkan bahşiş E·P-19'a farklı bir anlamla girdi.

#### 7.2.2 Kardo'nun yeni zayıflıkları → bizim fazlamız

§6.3.2'nin devamı (numara 30'dan).

| # | Kardo zayıflığı | Kaynak | Bizde bugün (kanıt) | Gidecek iş |
| --- | --- | --- | --- | --- |
| 30 | Android kabuğu `print_job`, `pos_device_command`, `toggle_top_most` ve `new_order`'ı sessizce düşürüyor; web teslimde onaylıyor | K kod/E:31-32; K pos/15:28 | **Yok** (yazdırma yok, PLANLI POS-6). | Y-1, Y-2 |
| 31 | Yetenek bildirimi yalnız `barcodeScanner`; bilinmeyen mesaja cevap yok; uygulamadan web'e onay ya da durum dönmüyor | K kod/E:23, 31, 37 | **Yok.** | Y-1 |
| 32 | Ön plana her dönüşte WebView yeniden yükleniyor; açık sepet kaybolabilir | K kod/E:38; K pos/15:32 | **VAR.** Adisyon ilk komutta sunucuda açılıyor ve her komutta sunucuya yazılıyor (`commandQueue.ts:1-12`; `tickets.service.ts:712-735`). Yenilemede kaybolmaz. | Y-16'ya bileşen testi: yenilemeden sonra açık adisyon "Bekleyenler"de. |
| 33 | Sürüm derlemesinde WebView hata ayıklaması açık; `mixedContentMode: compatibility`; gezinme beyaz listesi yok | K kod/E:21, 138 | Yerel kabuk yok; ilke yazılı değil. | Y-17 (kabuk kararı) kabul ölçütüne girer. |
| 34 | Cihaz kimliği User-Agent'ta, yeniden kurulumda değişiyor; FCM jeton kaydı başarısız olursa yeniden denenmiyor; `onError` yalnız konsola yazıyor | K kod/E:25, 103-113 | **VAR** (kimlik). Eşleme anahtarı başlıkta ve özetle saklanıyor (A·P-97). Push yok. | Y-15 |
| 35 | Soket aboneliğinde bağlantı anahtarı ve erişim anahtarı düz metin | K pos/15:21 | **VAR.** SSE kimliği `Authorization` ve `x-pos-session` başlıklarında (`pos.controller.ts:564-565`; `liveStream.ts:4-5, 99`). | Korunur. |
| 36 | Kasa ekranı her sayfa için GA4'e `page_view` ve `scroll` gönderiyor (adres, çözünürlük) | K pos/15:22 | **VAR.** Üçüncü taraf analitik yok. Yalnız isteğe bağlı, kendi barındırılabilen hata raporu var; DSN boşsa hiçbir şey gitmiyor (`apps/web/src/lib/error-reporting.ts:2-5`). | Y-16: güvence testi ve CSP. |
| 37 | İstemci satır fiyatını gönderiyor | K pos/16:19 | **VAR.** Komutta fiyat alanı yok (`pos.dto.ts:405-440`). | Korunur (§6.3.2 madde 2). |
| 38 | İstemci her ödemede `skip_pos_validation` gönderiyor | K pos/16:25 | **Yok** (cihaz entegrasyonu yok). Plan sunucu kuralı diyor (plan:859-861). | Y-11 kabulüne: istemciden gelen atlama alanı `400`. |
| 39 | Boss'taki bildirim ayarları sahte: sabit kodlu, yerel durum, API'ye yazılmıyor | K kod/F:41 | **VAR.** Tercihler sunucuda (`PUT /notifications/preferences`, `apps/mobile/src/screens/NotificationSettingsScreen.tsx:36`). | Korunur. |
| 40 | Boss'ta canlı akış yok; veri 2 dk önbellekli; elle yenileme dakikada en çok 2 | K kod/F:47-49 | **KISMİ.** Yönetici uygulamasında çekip yenileme sınırsız; canlı akış yok. | Y-5 |
| 41 | Boss'ta kasa kapanışı, Z ya da gün sonu ekranı yok | K kod/F:58 | **Yok** (mobilde). Panelde kasa kapanışı var. | Y-14 |
| 42 | HR erişim jetonunu sorgu dizesinde ve gövdede taşıyor | K kod/F:98 | **VAR.** Mobilde `Authorization: Bearer` (`apps/mobile/src/api/client.ts:85`). | Korunur. |
| 43 | Panelin `profile` ucu banka hesabı, kan grubu, eğitim ve engellilik durumu taşıyor | K pos/16:58 | **VAR.** Özlük ayrı kayıtta; sağlık verisi bilerek tutulmuyor; kimlik no ve IBAN şifreli, ayrı izinle açık (`schema.prisma:3308-3312`; `apps/api/src/access/permissions.ts:47-49`). | Korunur. |

### 7.3 Yeni bloklar

Yeni harf **F** = pos/15 ve pos/16 kaynaklı bloklar. Alt önekler: `P` panel,
`M` yönetici (Boss) uygulaması, `K` kabuk, `H` HR. F·H-01 yalnız nottur;
oylamaya ve sayıma girmez.

#### F·P-01 Venue paneli ana sayfası (8 gösterge ucu)

- **Kaynak:** K pos/16:42-55; K özet:65. Kanıt `ev_463fef39` (K kaynak:139).
- **Kardo özellikleri ve durum** (14 madde; ayrıntı 7.2.1):
  - `dashboard_overview`: ortalama adisyon **VAR**; açık masa sayısı ve
    tutarı **EKSİK**; ödenmemiş tutar **EKSİK**; karşılaştırma aralığı **VAR**.
  - `dashboard_channel_breakdown`: **KISMİ**.
  - `dashboard_hourly_sales`: **VAR**.
  - `dashboard_top_products`: **VAR**.
  - `dashboard_payment_breakdown`: **VAR**.
  - `dashboard_stock_pulse`: kritik stok **VAR**; fire sayısı ve değeri
    **VAR**; stok takibi olmayan ürün **KISMİ**.
  - `dashboard_leave_requests`: **VAR**.
  - `dashboard_alerts`: uzun açık masa eşiği **EKSİK**; ikram oranı eşiği
    **EKSİK**.
- **Satış ekranı verisi göstergelere düşüyor mu:**
  - Evet: ciro, fiş, sepet ortalaması, saatlik, ödeme ve en çok satan.
    Satış ekranı adisyonu kasadan gelen fişle aynı yoldan `Sale` olarak
    yazılıyor (`mirror.ts:1-4`; yazım her komutta,
    `tickets.service.ts:716-735`).
  - Eksik kalanlar: main'de indirim, ikram, servis ve bahşiş 0 yazılıyor
    (`mirror.ts:90, 103-104`; (P4)'te indirim, servis ve ikram düzeltildi,
    (P4) `mirror.ts:111, 127-128`). Açık adisyonlar `Sale` tablosunda OPEN
    durumda duruyor ama hiçbir göstergede kullanılmıyor.
- **Bizdeki fazlası (kodda):**
  - ciro hedefi ve "şu saate kadar beklenen" (`DailyOverview.tsx:126-137`);
  - personel maliyetinin ciroya oranı ve "şu an içeride"
    (`DailyOverview.tsx:344-359`);
  - haftalık eğilim, kasa verisi tazeliği, faturalar, durum akışı
    (`PanoSection.tsx:253-432`);
  - 12 türlü dikkat listesi (`attention.ts:16-40`);
  - şubelere göre tablo.
- **Bugün kazanan: Kardo.** Açık masa, ödenmemiş tutar ve iki uyarı EKSİK;
  kanal ve stok takibi KISMİ.
- **Kazanmak için iş:** Y-6, Y-7, Y-8, Y-9 (7.5). Ölçüt: açık adisyon
  göstergesi satış ekranındaki açık toplamla kuruşu kuruşuna aynı (e2e).
- **Kullanılabilirlik:** ana sayfa iki bölümlü: günlük özet ve dönem
  panosu. Göstergeler kart, rozet ve tablo görünümüyle sunuluyor; saatlik
  grafiğin tablo karşılığı var (`overview.test.tsx:186`).

#### F·M-01 Yönetici uygulaması: POS onayları (Kardo Boss "POS Onayları")

- **Kaynak:** K kod/F:13-41; K pos/15:33-35; K özet:53.
- **Kardo özellikleri ve durum** (12 madde): bekleyen ve geçmiş sekmeleri,
  liste kartı, detay, düğmeler, tipli push, push'la yenileme, iki aşamalı
  durum, karar kanalı ve çok şube **PLANLI (POS-10)**. Karar notu, ret onay
  penceresi ve "POS'tan iptal bekleniyor" ara durumu **EKSİK** (7.2.1).
- **Bizdeki karşılık:**
  - Mobil yönetici uygulamasında onaylar ekranı var, ama yalnız İK talepleri
    için (`apps/mobile/src/screens/manager/ApprovalsScreen.tsx`,
    `LeaveApprovalsScreen.tsx`).
  - Tipli push yönlendirmesi var (`usePush.ts:48`).
  - POS-4 dalında yerinde PIN onayı ve `PosApproval` kaydı var ((P4)
    `schema.prisma:8004-8034`); uzaktan onay yok.
- **Bizdeki fazlası (kodda):** gerçek bildirim tercihleri (7.2.2 madde 39);
  İK onaylarıyla aynı uygulama.
- **Bugün kazanan: Kardo.**
- **Kazanmak için iş:** Y-3 ve Y-5. Fazla olarak:
  - süre sayacı (`expiresAt`; Kardo'da yok, K kod/F:27);
  - liste canlı: push ve SSE ile kendiliğinden yenilenir, elle yenileme
    sınırı yok;
  - bağlam kartı.
- **Kullanılabilirlik:** ekran yok (POS için).

#### F·M-02 Yönetici uygulaması: canlı satış ve kayıp raporları (Kardo Boss özet ve satış sekmeleri)

- **Kaynak:** K kod/F:43-58, 100-110.
- **Kardo özellikleri ve durum** (9 madde):
  - özet **VAR**;
  - açık adisyon **EKSİK**;
  - kayıp kartları ve kişi bazlı listeler **KISMİ**;
  - paket **PLANLI (POS-7)**;
  - ödeme geçmişi **PLANLI (POS-5)**;
  - kanal raporu **KISMİ**;
  - tarih süzgeci, iş günü başlangıcı ve şube seçici **VAR**.
- **Bizdeki fazlası (kodda):**
  - mobilde hedef ilerlemesi ve dün ve geçen haftayla kıyas
    (`SalesSummaryScreen.tsx:16-30`);
  - "Canlı durum" ekranı (`LiveStatusScreen.tsx`);
  - panelde Kardo'nun 45 günlük sınırından uzun dönem (`PANO_MAX_DAYS`);
  - personel maliyeti.
- **Bugün kazanan: Kardo.**
- **Kazanmak için iş:**
  - Y-6: açık adisyon göstergesi mobilde de.
  - POS-4 birleşince kayıp kartları POS verisiyle dolar.
  - Mobil yönetici uygulamasına iptal, zayi, ikram ve indirim kartı.
  - Y-14: Z ve kapanış özeti (Boss'ta yok; fazla).
- **Kullanılabilirlik:** mobil özet çekip yenilemeli; elle yenileme sınırı
  yok (Kardo'da dakikada 2).

#### F·K-01 Android POS kabuğu ve yerel köprü

- **Kaynak:** K kod/E (tamamı); K pos/15:27-32; K özet:52.
- **Kardo özellikleri ve durum** (9 madde): yetenek bildirimi **EKSİK**;
  kamera barkodu **KISMİ**; zil **PLANLI (POS-6)**; yeni sipariş push'u
  **EKSİK**; harici ekranda müşteri ekranı **PLANLI (POS-6)**; ekranı açık
  tutma **EKSİK**; tablette serbest yön **KISMİ**; eşleştirme bekleme ekranı
  **VAR**; kalıcı cihaz kimliği **VAR**.
- **Çakışma notu:** "Android kabuğu (APK)" maddesi E·S-13'te sayılı; burada
  tekrar sayılmadı. Tartı (A·S-10), yazdırma (E·S-06) ve ÖKC (E·S-07)
  kendi bloklarında.
- **Bizdeki karşılık:**
  - PWA: manifest ve uygulama kabuğu önbelleği (`apps/web/public/sw.js:16`,
    test `pwa.test.ts`).
  - Kasa ajanında diske yazan kalıcı kuyruk (`apps/kasa-ajani/src/queue.js:1-2`).
    Bu kuyruk bugün satış verisi içindir, yazdırma için değil.
- **Bizdeki fazlası (kodda):** kimlik başlıkta; açık adisyon yenilemede
  kaybolmuyor; üçüncü taraf analitik yok (7.2.2 madde 32, 34, 36).
- **Bugün kazanan: Kardo.**
- **Kazanmak için iş:** Y-1, Y-2, Y-15, Y-17, Y-18, Y-19. Ölçüt: yetenek
  bildirmeyen ortamda yazdırma isteği köprüye gitmez ve terminalde "yazıcı
  köprüsü yok" uyarısı çıkar (bileşen testi).

#### F·H-01 HR personel uygulaması (yalnız not; oylamaya girmez)

- **Kaynak:** K kod/F:64-94, 112-116.
- **Kardo'da olanlar ve bizdeki karşılığı** (satış ekranı dışı; durum
  etiketi verilmedi):
  - QR ile mesai ve mola, şube `uuid`'li QR: bizde kiosk QR'ı 20 sn'de bir
    dönüyor, ayrıca mola kipi var (E·S-05).
  - `qr_break_only` ("mola yalnız QR'la"): bizde karşılığı yok. Bizde konum
    sınırı (`Branch.geofenceRadiusM`, `schema.prisma:369`) var.
  - Mola hakkı ve aşımı: bizde `BreakAllowance` ve mola kuralları var.
  - Görevler (fotoğraf ve cevap zorunluluğu; bireysel, ekip ya da rol
    hedefi): bizde görevler daha derin (E·S-04).
  - Kademeli satış primi (`bonus_steps`): bizde `BonusPlan.tiers`,
    ürün, kategori ve ödeme tipi hedefi, puan kuralları
    (`schema.prisma:2762-2815`; mobil `BonusScreen.tsx`).
  - Personel puanıyla alım: POS-5 (D·E9 satırı, 7.2.1).
  - Satış ekranı PIN'inin HR'dan atanması: A·P-129 (7.1).
  - Vardiya planlama, hızlı stok sayımı: bizde var (mobil
    `ShiftPlanScreen.tsx`, `CountScreen.tsx`).
  - Servis aracı ve davetle IBAN ödülü: bizde yok, kapsam dışı.
  - Biyometrik giriş: bizde `apps/mobile/src/lib/lock.tsx` var.
- **İlgili ayarlar:** `staff_break_active`, `remind_unapproved_shifts`,
  `bonus_percentage` (K pos/16:67). Satış ekranını etkilemiyor; madde
  yazılmadı.

### 7.4 Plan eksikleri

Plan satırları main `docs/pos-plan.md`'ye göredir. "P4 planında var" =
POS-4 dalındaki plan bu maddeyi kapsıyor; birleşince eksik kapanır.

**POS-4** (plan:552-609)

1. Onay kaydının ileride uzaktan onaya göç gerektirmeden genişleyebilmesi.
   Gereken alanlar: karar durumu, uygulama durumu (`applied` / `failed`),
   hata kodu, snapshot, karar kanalı. Plan:559-561 yalnız "durum" ve
   "yöntem PIN/uzaktan" diyor; (P4) `PosApproval.status` iki değer alıyor.
   K özet:53 iki aşamayı POS-4'e koyuyor.
2. Not zorunluluğuyla `note_visible_on_print`'in bağı. Plan:582-583 notu
   yazıyor ama fişte görünmesini yazmıyor; POS-6 fiş tasarımcısındaki
   "Notları göster" (E·A-01 madde 14) ile bağlanmalı.
3. `free_item_limit`: işletme geneli ücretsiz ürün sınırı. Plan:585 rol
   başına ikram ₺/gün diyor; anlamı doğrulanınca yazılır.

**POS-5** (plan:611-667)

4. Kısmi ödemede tek ÖKC fişi seçeneği (`single_pos_receipt_on_partial_payment`).
5. Ödeme penceresinin varsayılan tutarı ayarı (`default_payment_amount`):
   kalan mı, boş mu.
6. Personel alımı QR akışı: POS QR gösterir, personel telefonundan onaylar,
   puan yetmezse uyarı. Ayrıca personel puanının şube düzeyinde belirlenmesi
   yetkisi. Plan:641-642 yalnız "personel puanıyla ürün" diyor.
7. Kartlı ödeme silme onayında "cihazda iptal bekleniyor" görevi. §6.4.3'teki
   "Pavo iade ön izni" genelleşir (K kod/F:34).
8. Kabul ölçütü: ödeme isteğinde istemciden gelen cihaz doğrulamasını atlama
   alanı reddedilir. Plan:646-649 bunu ilke olarak yazıyor ama kabulü yok.
9. Plan dışı karar: müşteri mobil uygulamasında bahşiş. Planda müşteri
   uygulaması yok (plan:614 bahşişi POS'a yazıyor); §12:1268-1271'e "plan
   dışı" diye yazılmalı.

**POS-6** (plan:669-731)

10. Cihaz köprüsü sözleşmesi: yetenek bildirimi (yazdırma, ÖKC, tartı,
    barkod, müşteri ekranı, sürüm), `{id, type, payload}` → `{id, ok, error}`
    yanıtı, bilinmeyen türe `unsupported`, zaman aşımı. Plan:678-681 ve
    729-730'da yok. P4 planı:1036-1038 yalnız "komutlar tipli" diyor.
11. Yazdırma onayının fiziksel baskıdan sonra gelmesi. Plan:683-685 yalnız
    "basılamayan iş yeniden denenir" diyor. P4 planında var (1015-1017).
12. Cihaz tarafında kalıcı yazdırma kuyruğu (kasa ajanının `FileQueue`
    deseni). Plan:676 yalnız sunucu `PosPrintJob`'unu yazıyor.
13. Yazdırma kural tablosuna olaylar: kuver eklendi, gel-al; ayrıca kopya
    sayısı ve "ürünün kendi yazıcısı önce" önceliği. Plan:702-704'te bunlar
    yok.
14. Marş adlarının özelleştirilmesi (`course_names`). Plan:697-698 yalnız
    marşı yazıyor.
15. Müşteri ekranı: ödeme kipine geçiş sinyali ve aynı cihazın ikinci
    ekranında açılma. Plan:707-708 yalnız "canlı adisyon, boşta slayt"
    diyor.
16. Uygulama kapalıyken zil ya da yeni sipariş bildirimi (push). Plan:728-729
    yalnız ekrandaki sesli bildirimi yazıyor.
17. KDS'te canlı kanal ve yedek yoklama: §6.4.3 3.3'te zaten var; P4
    planında var (1025-1027). Yeni değil, tekrar edildi.

**POS-7** (plan:733-783)

18. En az sepet tutarı (`minimum_cart_amount`).
19. Yeni paket siparişinde POS cihazına push (uygulama kapalıyken).
20. `validate_product_request` ve `show_request_price` (QR ya da mobil
    siparişte istek onayı ve fiyat gösterimi olabilir). Anlamı doğrulanınca
    plan:764-770'e bağlanır.

**POS-8** (plan:785-827)

21. Panel ana sayfasında açık adisyon göstergesi: sayı, tutar, ödenmemiş
    tutar ve en uzun açık adisyon. Plan:801-802 yalnız gün sonu bildirimi
    diyor.
22. Uyarı eşikleri: uzun açık masa (ayarlı; bugün sabit 12 sa) ve ikram
    oranı. Planda yok; `docs/pos-3.md` uzun açık eşiğini yalnız "POS-8
    adayı" diye anıyor.
23. Ana sayfada kanal kırılımı: satış ekranı, kasa ve pazar yerleri.
24. Yönetici mobil uygulamasında Z ve kasa kapanışı özeti. Boss'ta yok
    (K kod/F:58); fazla olur.
25. Ana sayfa stok nabzında "stok takibi olmayan (reçetesiz) satılan ürün"
    sayısı.

**POS-9** (plan:829-879)

26. ÖKC'ye gönderme kararının sipariş onayında, yani kayda geçirmede
    verilmesi (Kardo `send_to_tsm`). Plan:830-832 zamanlamayı yazmıyor.
27. Cihazın desteklediği komutların bildirilmesi ve yanıt kodu sözlüğü.
    Plan:838-839 yalnız arayüz yöntemlerini sayıyor.
28. `pos_device_command` komut kümesi: Windows kabuğu incelenmeden
    bilinemez (7.7).

**POS-10** (plan:881-940)

29. Çevrimdışı yapılandırma ayarı (açık mı, en çok süre, nakit izni) ve
    çevrimdışı test kipi.
30. İki aşamalı onayın ayrıntısı:
    - 10 kodlu hata sözlüğü (plan:914-915 yalnız ikisini yazıyor);
    - beş kanallı karar kaydı (plan:890 `PIN/REMOTE`);
    - karar notu (≤ 500);
    - ret onay penceresi;
    - "Tüm şubeler" süzgeci;
    - tipli push ve 3 sn tekrar engeli.
31. Yerel kabuk kararı. Plan:884 ve 904 PWA diyor. Yazdırma, ÖKC, tartı ve
    kamera köprüsünün kasa ajanında mı yerel kabukta mı olacağı yazılı
    değil. Kabuk olursa ilkeler de yazılmalı: hata ayıklama kapalı,
    gezinme beyaz listesi, ön plana dönüşte körlemesine yenileme yok.
32. Satış ekranı için ayrı PWA manifesti (`start_url=/satis`, yön serbest),
    ekranı açık tutma (Wake Lock) ve satış ekranında kamera barkodu. Planda
    "kamera" hiç geçmiyor. §6.2'nin E·S-13 satırındaki "PLANLI (POS-10),
    PWA ile" bu yüzden kamera için tutmuyor.
33. Kasa ekranında üçüncü taraf analitik yok ilkesi. §3 mimari kararlarına
    ya da §12'ye yazılmalı.
34. §11:1243 ve §12:1253 "Kardo'da çevrimdışı yok" diyor; bu satırlar
    güncellenmeli. Yerel sunucu kipi var (K kod/C:16-19), sunucu ayarı var
    (K pos/16:69); kuyruk yok.

**Aşama başına yeni plan eksiği sayısı:** POS-4 3, POS-5 6, POS-6 7 (madde 17
tekrar, sayılmadı), POS-7 3, POS-8 5, POS-9 3, POS-10 6.

### 7.5 İş listelerine etki

**Kimlik:** `Y-n` = bu bölümün yeni işleri. Aşamasına göre §2'ye ya da §3'e
girer.

#### 7.5.1 Değişen iş kalemleri

| Kimlik | Değişiklik |
| --- | --- |
| D1-15 (üç parçalı gösterge) | Kapsam eki: yazıcı ve cihaz parçaları Y-1'in yetenek ve yanıt bilgisiyle dolar; çevrimdışıyken "kuyrukta N işlem" (§3.7 fazla 1). Kabul eki: yetenek bildirilmemişse yazıcı parçası "köprü yok" gösterir. Büyüklük S kalır. |
| §3.2 POS-5 Fazla 4 (bahşiş) | Metin: "Bahşiş Kardo'nun satış ekranında yok, müşteri mobil uygulamasında var (`K pos/16:70`). POS'ta bahşiş girişi, personele dağıtım kuralı ve kasa kapanışına etkisi fazladır." |
| §3.3 POS-6 Fazla 2 | Gerekçe eki: Kardo'nun Android kabuğu yazdırma işini hiç işlemiyor (`K kod/E:31`). Kabule Y-1'in ölçütleri eklenir. |
| §3.7 POS-10 Fazla 1 (çevrimdışı) | Ek: sunucu ayarıyla açılan çevrimdışı kip ve test kipi (Y-10). Kardo'da ayar var; test kipinin içeriği bilinmiyor. Bizde fazla: sınama raporu. |
| §3.7 POS-10 Fazla 2 (onay) | Ek: iki aşamalı durum, hata sözlüğü, karar kanalı ve süre sayacı (Y-3, Y-5). |
| §6.3.2 madde 12 (süre aşımı) | Kabul eki: süresi dolan talep `expired` olur. Uygulama aşaması `failed` ve hata koduyla ayrı görünür. |
| §6.4.3 POS-9 plan eksiği "Pavo iade ön izni" | "Kartlı ödeme silme onayında cihazda iptal bekleniyor" olarak genelleşir (Y-4). |

#### 7.5.2 Yeni iş kalemleri

| Kimlik | Aşama | Başlık | Kapsam (blok) | Kabul ölçütü | Büyüklük |
| --- | --- | --- | --- | --- | --- |
| Y-1 | POS-6 (POS-9 ortak) | Cihaz köprüsü sözleşmesi | F·K-01, E·S-06, C·P3-18. Köprü (kasa ajanı ya da yerel kabuk) bağlanınca yeteneklerini bildirir: `print[]`, `ecr[]`, `scale`, `barcode`, `customerDisplay`, `version`. Her mesaj `{id, type, payload}`, her yanıt `{id, ok, error}`. Bilinmeyen türe `unsupported`. Yazdırmada yanıt fiziksel baskıdan sonra gelir: `printed` ya da `failed` + kod. | Birim (sahte köprü): yetenek yoksa iş köprüye gönderilmez ve terminalde uyarı çıkar. Bilinmeyen tür ≤ 1 sn'de `unsupported` alır. 5 sn yanıtsızlıkta iş `FAILED` olur ve rozet ≤ 2 sn'de görünür (e2e). | M |
| Y-2 | POS-6 | Köprüde kalıcı yazdırma kuyruğu | E·S-06. Kasa ajanının `FileQueue` deseni (`apps/kasa-ajani/src/queue.js`) yazdırmada kullanılır. Durumlar: bekliyor, gönderildi, basıldı ya da hata. Artan beklemeyle yeniden dener. | Birim: ajan yeniden başlatılınca bekleyen iş kaybolmaz. e2e: yeniden bağlanmada aynı iş iki kez basılmaz (iş kimliği idempotent). | M |
| Y-3 | POS-10 (veri POS-4) | İki aşamalı onay durum makinesi | D·P1, E·S-08, F·M-01. `PosApproval`'a karar durumu (`pending`, `approved`, `rejected`, `withdrawn`, `canceled`, `expired`) ve uygulama durumu (`applied`, `failed`) eklenir. Ayrıca `failureCode` (Kardo'nun 10 kodu + `expired`), `snapshot` (kalemler, adet, fiyat, ödemeler, sürüm), `decidedVia` (`APP`, `SMS_LINK`, `POS_PIN`, `PANEL`) ve karar notu (≤ 500). | e2e: onaydan önce kalem eklenirse `failed/targets_changed`; ödenmişi aşan iptal `paid_amount_exceeded`; ikinci karar `409 already_decided`; onaycı olmayan `403 not_approver`; zayide notsuz karar `422 note_required`. Bileşen: ret onay penceresi. | L |
| Y-4 | POS-5 / POS-9 | Kartlı ödeme silmede "cihazda iptal bekleniyor" | E·S-07, F·M-01. Onaylanan silme ödemeyi `PENDING_DEVICE_VOID` yapar. Kasiyer terminalinde görev çıkar. Cihaz iptali gelince ödeme `VOIDED` olur. | e2e: bekleyen iptal varken Z alınamaz (`409`). Bileşen: görev rozeti. | M **(POS-5 ile güncellendi)** POS-5 kısmı yapıldı: `PENDING_DEVICE_VOID` → `VOIDED`, cihaz reddederse ödeme kalır (`PAYMENT_VOID_FAILED`). Z engeli POS-8, gerçek cihaz POS-9. |
| Y-5 | POS-10 | Yönetici mobil uygulamasında POS onayları | F·M-01. Var olan `ApprovalsScreen` yapısına POS sekmesi eklenir. Push `kind=POS_APPROVAL` + kimlikle derin bağlantı açar; 3 sn tekrar engeli. Liste push ve SSE ile canlı yenilenir. Süre sayacı görünür. | Mobil bileşen testi: push açılınca detay açılır; aynı push 3 sn içinde ikinci kez açılmaz. e2e: karar ≤ 2 sn'de garson ekranında. | M |
| Y-6 | POS-8 (bugün yapılabilir) | Açık adisyon göstergesi (panel ve mobil) | F·P-01, F·M-02. Açık masa sayısı, açık tutar, en uzun açık adisyon; POS-5'ten sonra ödenmemiş tutar. Kaynak `PosTicket OPEN`. Tıklayınca açık adisyon listesine gider. | e2e: gösterge satış ekranındaki açık toplamla aynı. Bileşen: sıfır açık adisyonda boş durum. | S |
| Y-7 | POS-8 (ikram POS-4'ten sonra) | Uzun açık masa ve ikram oranı uyarıları | F·P-01, C·P3-17. `STALE_MINUTES` işletme ayarına çevrilir (varsayılan 12 sa). Dikkat listesine `POS_LONG_OPEN` eklenir. Şüpheli işlem kurallarına ikram oranı eklenir: en az puan ve son 4 haftaya göre yüzde sapma. | Birim: eşik hesabı (saat sahte). e2e: eşiği aşan adisyon dikkat listesinde. C·P3-17 yoruma bağlılıktan çıkar. | S |
| Y-8 | POS-8 | Ana sayfada kanal kırılımı | F·P-01, F·M-02. Satış ekranı, kasa ve pazar yeri (platform) ayrı. Kaynak `Sale.channel` / `orderType`. | Bileşen: üç kanal ve yüzdeleri. e2e: POS satışı "Satış ekranı" diliminde. | S |
| Y-9 | POS-8 | Stok nabzında reçetesiz satılan ürün sayısı | F·P-01. `stock_sale_syncs` içindeki `NO_RECIPE` satırları sayılır ve stok düşümü sayfasına bağlanır. | Bileşen: sayı ve bağlantı. | XS |
| Y-10 | POS-10 | Çevrimdışı ayarı ve test kipi | E·S-09. İşletme veya profil ayarı: çevrimdışı açık mı, en çok süre, nakit izni. "Çevrimdışı sınama" anahtarı terminalde istekleri kuyruğa yönlendirir ve sonunda rapor verir. | e2e: test kipinde 10 komut kuyruğa yazılır; kip kapanınca sırayla gider; çift kayıt yok. Bileşen: "kuyrukta N işlem" sayacı. | M |
| Y-11 | POS-9 | Kayda geçirmede ÖKC'ye gönder kararı | E·S-07. Profil ayarı `fiscalOnSend`: `auto`, `skip` ya da `ask`. İstemciden gelen cihaz doğrulaması atlama alanı kabul edilmez. | e2e (sahte ÖKC): `auto` profilde kaydedince ÖKC'ye gider; `skip`'te gitmez ve adisyonda "ÖKC'ye gönderilmedi" rozeti çıkar; istemciden `skipDeviceValidation` gelirse `400`. | S |
| Y-12 | POS-5 / POS-9 | Kısmi ödemede tek ÖKC fişi | E·S-07, D·E7. Ayar açıksa mali fiş adisyon kapanınca bir kez kesilir. | e2e: 3 kısmi ödeme → 1 mali fiş, 3 ödeme satırı. | S **(POS-5 ile güncellendi)** Ayar saklanıyor (`singleFiscalReceipt`); uygulama POS-9. |
| Y-13 | POS-6 | Yazdırma kural tablosuna eksik satırlar | E·A-01, B·S8. Kuver eklendi ve gel-al olayları; kopya sayısı; ürünün kendi yazıcısının önceliği; marş adları. | Birim: kural tablosu (her yeni satır bir fiş üretir, kopya sayısı kadar). | S |
| Y-14 | POS-8 | Mobilde Z ve kasa kapanışı özeti (Kardo Boss'ta yok) | F·M-02. Günün kapanışları, kasa farkı ve onay bekleyen kapanış. | Mobil bileşen testi; e2e uç. | S |
| Y-15 | POS-7 | Uygulama kapalıyken yeni sipariş ve çağrı bildirimi | F·K-01. Web push ya da yerel kabuk push'u. Jeton yenilenince yeniden kayıt; başarısızsa yeniden deneme; aynı kimlik bir kez gösterilir. | e2e (bellek sürücüsü): yeni paket siparişi terminale push olur; jeton kaydı hatasında 3 deneme. | M |
| Y-16 | D1 (POS-1 eki) | Kasa ekranında üçüncü taraf betik yok güvencesi | A·S-02, 7.2.2 madde 32 ve 36. `/satis` için CSP `script-src 'self'` (hata raporu kendi alanında). Ek test: sayfa yenilenince açık adisyon "Bekleyenler"de. | Birim: CSP başlığı. Bileşen: yenileme testi. | XS |
| Y-17 | POS-10 | Yerel kabuk kararı ve ilkeleri | F·K-01, E·S-13. Karar belgesi: PWA + kasa ajanı köprüsü ya da yerel kabuk. Kabuk olursa: hata ayıklama kapalı, gezinme beyaz listesi, ön plana dönüşte yenileme yok, cihaz anahtarı güvenli depoda. | Plan satırı ve `docs/` karar notu; kabuk varsa derleme denetimi (debug kapalı). | S |
| Y-18 | POS-10 | Satış ekranı manifesti ve ekranı açık tutma | F·K-01. Ayrı manifest (`start_url=/satis`, yön serbest); terminal ayarıyla Wake Lock. | Birim: manifest alanları. Bileşen: ayar açıkken `wakeLock.request` çağrılır, sekme gizlenince bırakılır. | XS |
| Y-19 | POS-10 | Satış ekranında kamera barkodu | F·K-01, B·S5. Stoktaki `BarcodeDetector` yolu satış ekranına alınır. Çift okuma kilidi, titreşim ve fener; desteklenmeyen tarayıcıda gizlenir. | Bileşen (sahte dedektör): aynı kod 1 sn içinde iki kez eklenmez. | S |
| Y-20 | POS-5 | Personel alımı QR akışı | D·E9, D·P11. POS'ta "Personel alımı" QR'ı gösterilir. Personel `/m` ya da mobil uygulamada okutur ve puanla onaylar. Şube düzeyinde puan yetkisi ayarı eklenir. | e2e: yetersiz puan `422`; onay sonrası adisyon kapanır ve personel tüketimi raporuna düşer. | M **(POS-5 ile güncellendi)** Yapıldı; şube puanı arayüzü eksik (yalnız API). |

**D1a durumu (ikinci tur, dal `pos/d1a-satis-ekrani`):**

- D1-15 eki **VAR** — çevrimdışıyken gösterge "Çevrimdışı · kuyrukta N işlem" (bekleyen komut sayısı `useTicket.pendingCount`); köprü yetenek bildirmedikçe yazıcı parçası "köprü yok" (`apps/web/src/lib/posD1a.ts` `statusSummary`); birim `posD1a.test.ts` "öncelik internet > köprü > cihaz…", bileşen `PosD1a.test.tsx` "çevrimdışıyken göstergede kuyruktaki işlem sayısı; köprü yeteneği yoksa \"köprü yok\"". Yetenek/yanıt bilgisi Y-1 (POS-6) ile dolar.
- Y-16 **VAR** — üretimde `/satis` yanıtına Caddy `Content-Security-Policy: script-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'` (`deploy/Caddyfile` `@pos`); uygulama kabuğunda satır içi betik yok, hata raporu adresi kendi alanından (`/runtime-config.js`); birim `apps/web/src/pages/pos/posCsp.test.ts`; bileşen `PosD1a.test.tsx` "sayfa yenilenince açık adisyon \"Bekleyenler\"de".
- POS-4 ile sınır: ödeme yöntemi kısayollarından F4 (kalem işlemleri) ve F6 (adisyon işlemleri) çıkarıldı (göç `20270301000801_pos_d1a_kisayol_pos4` eski kayıtları temizler, satış ekranı ayrılmış tuşu yönteme vermez); e2e `pos-d1a` F4/F6 → 400. ⋮ menüde açık adisyonda "Adisyon işlemleri" (F6, yetkiyle) ve yöneticiye "İşlem günlüğü".

### 7.6 Oylama sayılarına etkisi

**Taban:** #108 birleşmiş main = 157 blokta **21 / 1 / 135** (biz /
berabere / Kardo); §6.5.2'deki "açık PR'lar birleşince" satırı.

#### 7.6.1 Kazananı değişen bloklar

Mevcut 157 bloğun hiçbirinin kazananı değişmedi. Bu bölümün yeni maddeleri
ve düzeltmeleri hep zaten Kardo'da olan bloklara düşüyor. "Biz" blokları
tek tek denetlendi (A·P-97, C·P3-08, 11, 12, 13, 14, 17); hepsinde ya yeni
madde yok ya da yeni madde VAR.

| Blok | Önce | Sonra | Neden |
| --- | --- | --- | --- |
| — | — | — | Kazananı değişen mevcut blok yok. |
| F·P-01 (yeni) | — | **Kardo** | Açık masa, ödenmemiş tutar, uzun açık ve ikram oranı uyarıları EKSİK. |
| F·M-01 (yeni) | — | **Kardo** | 9 madde PLANLI (POS-10), 3 madde EKSİK. |
| F·M-02 (yeni) | — | **Kardo** | Açık adisyon EKSİK; kayıp kartları ve kanal KISMİ. |
| F·K-01 (yeni) | — | **Kardo** | Yetenek bildirimi, push ve ekranı açık tutma EKSİK. |

**Yoruma bağlı:** C·P3-17. Panel uyarısı F·P-01'de sayıldı. C·P3-17'ye
yazılırsa blok "biz"den Kardo'ya geçer (eşik sabit, panelde yok). Y-7 bu
riski kapatır.
(d1d geriye dönük: eşik artık işletme ayarı `staleMinutes`; kalan panel dikkat
listesi POS-8. Satış ekranı bloğu C·P3-17 **biz**.)

#### 7.6.2 Yeni toplamlar

| Kod durumu | Blok | biz | berabere | Kardo |
| --- | --- | --- | --- | --- |
| Main (#108 birleşik), bu bölümden önce | 157 | 21 | 1 | 135 |
| Main, bu bölümle | **161** | **21** | **1** | **139** |

- **Madde:** yaklaşık 831 (§6.2) + 71 (7.2.1) = **yaklaşık 902**. Kesin
  sayım blok metinleri güncellenince yapılmalı. F·H-01 sayılmadı.
- **Kardo'nun önde olduğu 139 bloğun nedeni** (§6.5.2 tablosunun
  güncellemesi):

  | Neden | Önce | Sonra | Değişen bloklar |
  | --- | --- | --- | --- |
  | En az bir madde EKSİK | 50 | 56 | + E·S-09 (çevrimdışı ayarı ve test kipi); + E·A-01 (fiş kopya sayısı); + F·P-01, F·M-01, F·M-02, F·K-01 |
  | EKSİK yok, en az bir madde KISMİ | 30 | 29 | − E·S-09 |
  | Eksiği yalnız PLANLI maddeler | 54 | 53 | − E·A-01 |
  | Madde etiketi yok (A·S-12) | 1 | 1 | — |

- **§4.3 için:** "Plan bugünkü hâliyle uygulanır" satırı yaklaşık 82'den
  yaklaşık **81**'e iner (E·A-01 artık yalnız PLANLI değil). Dört yeni
  blok planla kapanmıyor: F·M-01 en yakın aday; 3 EKSİK maddesi plana
  yazılırsa POS-10 ile kapanır. Hedef satırı 155'ten **159**'a çıkar.
  Kiosk (E·S-14) ve E·P-19 (müşteri uygulaması) bilinçli olarak dışarıda.
- **§1.0 özet tablosu:** 158–161. satırlar eklenir:
  - F·P-01 Venue ana sayfası (8 gösterge);
  - F·M-01 Yönetici uygulaması: POS onayları;
  - F·M-02 Yönetici uygulaması: canlı satış ve kayıp;
  - F·K-01 Android POS kabuğu ve yerel köprü.

  Aşama sütunu sırasıyla POS-8, POS-10, POS-8, POS-6/10; dördünde de
  kazanan "Kardo".
- **POS-4 birleşince:** hesaplanmadı (7.7).

### 7.7 Yapılmayanlar / doğrulanamayanlar

**Kardo tarafı**

1. **Windows kabuğu incelenmedi** (`K pos/15:61`). WebView2 ve CefSharp
   kabukları ile yerel sunucu orada olmalı. Bu yüzden şunlar hâlâ
   bilinmiyor:
   - `pos_device_command` komut kümesi;
   - ÖKC ve yazıcı mantığı;
   - KardoOffline'ın kapsamı (§6.6 madde 17 sürüyor).
2. **Anlamı doğrulanamayan çağrılar:** `DELETE receipts/:id {from_summary}`
   ve `back_screens {show}` (`K pos/16:26-27, 92`). Gereken: kaynak
   haritasında bu çağrıların bileşenini okumak.
3. **Sunucunun istemci fiyatını kullanıp kullanmadığı** test edilmedi
   (`K pos/16:93`). Ajan istek üretmiyor.
4. **`restaurant_settings` eksik görüldü.** 127 alanın yalnız yaklaşık 75'i
   pos/16'da adıyla yazılı; kalan yaklaşık 52 alan ve hiçbir alanın değeri
   görülmedi (`K pos/16:60, 91`). Eşleme yalnız adlara dayanıyor.
5. **Anlamı belirsiz ayarlar:** `allow_cash_installation` (madde
   yazılmadı), `validate_product_request`, `show_request_price` (madde
   yazılmadı; plan eksiği 20 olarak not), `free_item_limit`, `print_receipt`
   ve `minimum_cart_amount` (madde yazıldı ama kapsamı belirsiz).
   `wifi_bell` (§6.6 madde 10) da hâlâ belirsiz.
6. **`offline_configuration` ve `offline_test_active`'in içeriği** görülmedi.
7. **Müşteri mobil uygulamasında bahşiş:** yalnız ayar adı görüldü. Akış,
   personele dağıtım ve kasaya etkisi bilinmiyor; müşteri uygulamasının kodu
   incelenmedi. Bizim Kardo adaptörünün `tip_amount` okuması Kardo'nun açık
   API belgesine dayanıyor; gerçek veride doğrulanmadı.
8. **Boss'un "maliyet" ve "hesap başı ürün" kartları** karşılaştırılmadı.
   Bizde birebir karşılık doğrulanamadı, madde yazılmadı.
9. **Panelin satış ekranı dışı bulguları** madde yazılmadı: ayrı alanda API,
   JSON:API benzeri zarf, CORS ön isteği, Cloudflare RUM, `guide/states`,
   yapay zekâ kredisi ve `ai_byok_active`, `subscription`, `tickets`
   (`K pos/16:42-46, 56-57`). Yalnız `profile` ucundaki kişisel veri
   zayıflık olarak yazıldı (7.2.2 madde 43). Gezilmeyen panel sayfaları ve
   kapsam dışı 204 istek görülmedi (`K pos/16:94`).
10. **Android kabuğunun öteki ayrıntıları** madde yazılmadı; Kardo maddesi
    değil, yapılandırma: geri tuşu, derin bağlantı şemaları, izin listesi,
    `SYSTEM_ALERT_WINDOW`, güncelleme denetiminin olmaması (`K kod/E:94,
    115-121`). Güvenlik yanları 7.2.2'de.
11. **HR** yalnız not olarak yazıldı (F·H-01); durum etiketi ve oylama yok.
12. **Kardo satır numaraları** (`pos.js`, `boss.js`, `hr.js`) denetlenemedi;
    kaynak depoda değil.
13. **Bu oturumun anlık kanal çerçeveleri** görülmedi (`K pos/16:28, 95`).
    Kanal yapısı pos/15'e dayanıyor.

**Bizim tarafımız**

14. **Testler bu bölüm için koşulmadı.** (P4) yalnız `git show` ile okundu. "VAR" kanıtları
    dosya:satır ve test adlarıdır.
15. **Tarayıcıda bakılmadı.** Ana sayfa göstergeleri, PWA manifesti ve
    satış ekranı davranışı koddan çıkarıldı.
16. **POS-4 birleşince oluşacak dağılım hesaplanmadı.** (P4) D·A1 (izinli
    oranlar, yalnız tanımlı indirim), D·A2 (altı not anahtarı), D·A3
    (servis ücreti, kişi başı dahil), D·E1…E6 ve D·P1'in bir kısmını
    karşılıyor ((P4) `schema.prisma:7924-7949`, `settings.ts:79-84`,
    `docs/pos-4.md`). Bu blokların yeniden oylanması POS-4 dalının ayrı
    incelemesini ister.
17. **Plan satır numaraları farklı sürümlerden.** §1–§6'daki plan satırları
    eski sürüme göre; bu bölümdekiler bugünkü main'e göre (1271 satır).
    İki sürüm arasında madde yerleri yaklaşık 20–30 satır kaymış. §1–§6'nın
    atıfları bu bölümde düzeltilmedi.
18. **Mobil yönetici uygulamasının ekranları** yalnız dosya adı ve sorgu
    düzeyinde okundu (`SalesSummaryScreen`, `LiveStatusScreen`,
    `ApprovalsScreen`). Görsel ve davranış ayrıntısı doğrulanmadı.

## 8. POS-4 ve POS-4b birleşince POS-4 blokları

### 8.0 Kaynak ve kapsam

**D1d birleşim notu.** Aşağıdaki değerlendirme POS-4b sürümüne aittir.
C·P3-09 ve D·E2'de sonradan ad verme artık **VAR**. D3-7 ile “Ad ver”
işlemi açılış ayarından bağımsız çalışır (`TableContext.tsx`, `SaleScreen.tsx`,
`PosSalonExtras.test.tsx`). İki blokta da diğer eksikler nedeniyle sonuç
**Kardo** olarak kaldı. C·P3-10 ve C·P3-19 için güncel kanıtlar §1.C'de.

- **Kod:** `pos/04b-islem-ekleri` dalı (`9e81b5f`): main'deki POS-4 (#111) +
  POS-4b'nin üç API ve iki web dalı. Atıflar `api/` = `apps/api/src/pos/`,
  `web/` = `apps/web/src/pages/pos/`, `panel/` = `apps/web/src/pages/panel/pos/`,
  `e2e/` = `apps/api/test/`. Belgeler: `docs/pos-4.md`, `docs/pos-4b.md`.
- **Bloklar:** §3.1'in "Karşılanacak sayfalar" listesindeki 23 blok (A·P-58F
  hariç; o POS-1 bloğu ayrıca oylanmadı, 8.4). Her bloğa §6.1, §6.2, §7.1 ve
  §7.2'de eklenen maddeler katıldı.
- **Kural:** §0 "Oylama kuralı" aynen. Tek KISMİ, EKSİK ya da PLANLI madde
  bloğu Kardo'ya verir. Başka aşamaya (POS-5/6/8/9/10) bağlı madde kalan blok
  bugün Kardo'dadır; o aşama bitince yeniden oylanır.
- **Yöntem:** kod ve test adları okundu. Testler bu bölüm için ayrıca
  koşulmadı; tarayıcıda bakılmadı (8.4).

### 8.1 Blok blok

##### C·P3-09 Masa / adisyon ⋮ menüsü
- Masalara dön — **VAR** (değişmedi).
- Müşteri adı ve sayısı / müşteri sayısı tanımla — **VAR** (değişmedi).
- Adisyona isim ver — **KISMİ** — hâlâ yalnız `askCustomerName` açıkken ya da adisyonda ad varken (`web/SaleScreen.tsx:678, 1147`). İş D3-7 yapılmadı.
- Başka personele ata — **VAR** (değişmedi).
- Masa taşı — **VAR** — `MOVE_TABLE` (`api/ticket-ops.ts:626`); masa menüsünde, sağ tıkla ve sürükle-bırakla (`web/TableMoveDialogs.tsx`, `web/FloorMoves.tsx`). Test: e2e `pos-merge-move` "masa taşıma: yetkili taşır…"; web `PosTicketOps.test.tsx` "masa taşıma: boş masaya taşınır…", "sağ tıkla masa menüsü…".
- Masa birleştir — **VAR** — `MERGE` (`api/ticket-ops.ts:654`). Test: e2e "birleştirme: kalemler ve kişi sayısı hedefe geçer…"; web "birleştirme: hedef masa seçilir…".
- Para çekmecesini aç — **PLANLI (POS-6, POS-8)**.
- Görünür fazlamız: 30 dk "Geri al" (kalıcı), sürükle-bırak, onay özeti, "Hesap iste".
- **Bugün kazanan: Kardo.** Kalan: isim verme (D3-7, aşamasız XS iş) ve çekmece (POS-6/8).

##### D·P1 POS Onay Talepleri
- Talep listesi (geçmiş + bekleyen) — **KISMİ** — geçmiş VAR: `GET /pos/ops/approvals` (`api/ops-approvals.service.ts`), `panel/PosApprovalsPage.tsx` (`/panel/satis-ekrani/onaylar`). Bekleyen talep yok: **PLANLI (POS-10)**. Test: e2e `pos-approvals` "onay geçmişi: iki onay + bir hatalı PIN…"; web `posApprovals.test.tsx` "özet kartları, uzaktan onay notu ve satır bağlam kartı".
- Süzgeçler: durum, işlem, talep eden, zaman — **VAR** — `status`, `action`, `requester`, `approver`, `from`, `to`; adreste. Test: web "süzgeçler adreste durur ve isteğe gider…".
- Bekleyen talebe panelden karar — **PLANLI (POS-10)**.
- Talepten sonra adisyon değiştiyse uygulanmaz — **PLANLI (POS-10)**. Yerinde PIN eşzamanlı; durum doğmuyor. `snapshot` ve `applyStatus` alanları hazır.
- Talep durumları (7) — **PLANLI (POS-10)**. Bugün `APPROVED`, `PIN_FAILED`.
- (§6.2) Geri çekme; PIN kararında 401/429/422 ayrımı — **PLANLI (POS-10)**.
- (§6.2) Kapıya takılan eklemede ürün indirimsiz eklenir, talep açılır — **PLANLI (POS-10)**. Bizde ekleme kapıya takılmıyor (promosyon onaysız); talep açma uzaktan kanalla.
- (§7.2) 10 uygulanamama kodu — **PLANLI (POS-10)**.
- Görünür fazlamız: bağlam kartı (adisyon, kalem görüntüsü, isteyenin günlük iptal/zayi/ikramı, şüpheli işaretler), medyan karar süresi, en çok onaylayanlar, türe dağılım, hatalı PIN kaydı.
- **Bugün kazanan: Kardo.** Kalan: bekleyen talep ve uzaktan akışın bütün maddeleri (POS-10).

##### D·P2 POS Onayları ayarı
- 7 işlem × aç/kapa — **VAR** — `PosApprovalRule` (`schema.prisma:8001`); `PUT /pos/ops/rules`; `panel/PosOpsRulesPage.tsx`. Test: e2e `pos-ticket-ops` "onay kuralı: eşik ve üstü onay ister…"; web `posOps.test.tsx` "onay kurallarında eşik TL olarak…".
- Eşik (≥, 0 = her zaman) — **VAR** — `ops-policy.spec.ts` "onay kuralı: eşik eşit ya da büyükse…".
- Onaycı kendi işleminde muaf; taslak ve otomatik promosyon muaf — **VAR** — `ops-policy.spec.ts` "onaycı kendi işleminde kural ve limitten muaf…"; `approvals.spec.ts` "taslak kalem işlemleri ve tutarsız olaylar sayılmaz".
- Onaycı seçimi (kişi, çoklu) — **KISMİ** — onaycı rolden (`POS_APPROVE` + işlem yetkisi; `api/ticket-ops.ts:200` `approversFor`). Kişi listesi **PLANLI (POS-10)**.
- Boss push, POS cihazına push, SMS yedeği — **PLANLI (POS-10)**.
- Onaycı başına kanal seçimi — **PLANLI (POS-10)** — POS-4b'de plana yazıldı (`docs/pos-plan.md` POS-4 "POS-4b ekleri", "Aşamaya bırakılanlar").
- (§7.1) Beş karar kanalı ve `decided_via` — **PLANLI (POS-10)**; `PosApproval.decidedVia` alanı hazır.
- Görünür fazlamız: şube başına kural ve "işletme kuralına dön"; onaycısız kural 422 `APPROVER_REQUIRED`; 30 gün önizlemesi; ayrı iade kuralı; rol limitleri aynı sekmede. Test: e2e `pos-approvals` "şube kuralı…", "onaycı yoksa kural kaydedilmez…", "önizleme…"; web `posOps.test.tsx` "işletme kapsamında şube kuralı görünür…", "önizleme taslak değişince…".
- **Bugün kazanan: Kardo.** Kalan: kişi olarak onaycı seçimi ve kanallar (POS-10).

##### D·P3 Kampanyalar
- Liste: başlık, açıklama, tarih aralığı, günlük saatler, göz/düzenle/sil — **VAR** — `GET /pos/ops/promotions` (`display {period, hours, days}`); `panel/PosPromotionsPage.tsx`. Sil yerine arşiv. Test: web `posPromos.test.tsx` "listede durum rozeti, kullanım ve ciro etkisi…".
- Ekle/düzenle: başlık, açıklama, başlangıç/bitiş tarih+saat, gece yarısını aşan saat — **VAR** — `panel/PromotionEditor.tsx`; `api/promo-admin.ts`. Test: `promotions.spec.ts` (gece yarısı); web "tarih ve saat işletmenin saat diliminde…".
- "Arşivi Göster" — **VAR** — `includeArchived=true`, arşivden çıkarma. Test: e2e `pos-promotions` "aktif/pasif tek dokunuş; arşiv ve arşivden çıkarma…"; web "\"Arşivi göster\" includeArchived ister…".
- POS'ta otomatik uygulama — **VAR** — `api/promotions.ts`. Test: e2e `pos-ticket-ops` "promosyon motoru: öncelikli promosyon uygulanır…".
- Görünür fazlamız: aktif/pasif anahtarı, şube ve sipariş türü kapsamı, durum rozeti ("Başlamasına 3 sa 20 dk"), kullanım ve ciro etkisi, bitiş özeti, tek saat dilimi biçimleyicisi (`promotions-4b.spec.ts` "liste ve detay aynı biçimleyici…").
- **Bugün kazanan: biz.**

##### D·P4 Kampanya detayı (koşullar)
- Koşul listesi ("n birincil → m ikincil", indirim rozeti) — **VAR** — `effectType: CONDITIONS` (`api/promotions.ts`). Test: `promotions-4b.spec.ts` "2 burger alana 1 kola %50; tekrar eder…"; e2e "kampanya koşulları: 2 burger alana 1 kola %50 (tekrarlı)…".
- Kural kurucu: birincil/ikincil ürün-kategori + miktar, Tutar/Yüzde (0 kabul edilmez) — **VAR** — `panel/PromotionEditor.tsx`; 0 reddi `api/promo-admin.ts:62-63`. Test: web "elle kampanya şablonu: kural kurucuda birden çok koşul".
- Kampanya başına birden çok koşul — **VAR** — en çok 20. Test: `promotions-4b.spec.ts` "kampanya başına birden çok koşul; tutar ve sabit fiyat etkisi…".
- Görünür fazlamız: sabit fiyat etkisi, örnek sepet simülatörü, öncelik sırası (sürükle-bırak ve klavye), adisyonda "neden" açıklaması. Test: e2e "örnek sepet simülatörü…", "öncelik sırası (sürükle-bırak)…".
- **Bugün kazanan: biz.**

##### D·P5 Happy Hour
- Liste: başlık, tarih aralığı, indirim rozeti, gün rozetleri; düzenle/sil — **VAR** — tek motorda "Happy hour" şablonu; liste `display.days`.
- Form: tarih aralığı, Yüzde/Tutar, ürün/kategori, 7 günlük program (gün başına saat) — **VAR** — `schedule` (`api/promo-admin.ts`). Test: `promotions-4b.spec.ts` "schedule doluysa weekdays/dailyStart/dailyEnd yerine geçer…"; e2e "gün başına saat programı; aynı gün başlayıp biten aralık kabul…"; web "gün başına saat programı ve \"her gün aynı\" kısayolu".
- Onaydan muaf — **VAR** — otomatik promosyon kapıya girmez (`docs/pos-4.md`, "Promosyon motoru").
- Görünür fazlamız: satış yoğunluk haritasından saat seçimi (web "satış yoğunluk haritasından hücre seçip programa aktarır…"), aynı gün kabul (Kardo reddediyor, `KK 02:110`), aktif/pasif, elle indirimle çakışmada açıklama (e2e "happy hour ile elle indirim çakışması…").
- **Bugün kazanan: biz.**

##### D·P6 Süreli İndirimler
- Liste: başlık, dönem, indirim, ürün/kategori rozeti — **VAR** — "Süreli indirim" şablonu.
- Form: başlangıç/bitiş tarih+saat, Yüzde/Tutar, ürün/kategori — **VAR**.
- Görünür fazlamız: bitişte otomatik özet (`endSummary`; e2e "kullanım sayacı ve ciro etkisi… bitince otomatik özet"), "başlamasına X" rozeti (`promotions-4b.spec.ts` "etkin şimdi / zamanı gelmedi…"), tek motor.
- **Bugün kazanan: biz.**

##### D·P7 İndirim Türleri (+ arşiv)
- Liste: adı, türü, miktar; düzenle, arşivle — **VAR** — `panel/OpsLists.tsx:74-180`; `PosDiscount` (`schema.prisma:7911`). Test: web `posOps.test.tsx` "indirim türü eklenir, düzenlenir (yalnız değişen alan) ve arşivlenir".
- "Arşivi Göster" — **VAR** — `ArchiveToggle`, arşivden geri al. Test: e2e `pos-ops-kalem` "indirim türü: … arşivli tür adıyla kalır, arşivden çıkar".
- POS'ta tanımlı türden seçme — **VAR** — `web/DiscountDialog.tsx`. Test: e2e `pos-ticket-ops` "tanımlı indirim türü, izinli oranlar…"; web "indirim türleri: pasif/arşivli görünmez…".
- Görünür fazlamız: kapsam (kalem/adisyon/ikisi), üst sınır, açıklama zorunlu, rol kısıtı (yerinde onaya düşer), aktif/pasif, son 30 gün kullanımı. Test: web "indirim türünde üst sınır, kısıtlar, son 30 gün kullanımı…".
- **Bugün kazanan: biz.**

##### D·S7 Roller — POS işlem yetkileri
- Satış ekranına git / satış — **VAR**.
- Ödeme alabilir — **KISMİ** — terminal rolüyle (sipariş terminali ödeme alamaz); kişi yetkisi `POS_TAKE_PAYMENT` **PLANLI (POS-5)**.
- İkram, İndirim, Fiyat değiştir, Ürün iptali, Atık — **VAR** — `POS_TREAT`, `POS_DISCOUNT`, `POS_PRICE_OVERRIDE` (+ `POS_PRICE_INCREASE`), `POS_VOID`, `POS_WASTE` (`apps/api/src/access/permissions.ts:131-137`). Test: e2e `pos-ticket-ops` "kalem iptali…", "zayi ayrı işlem ve ayrı yetki…"; e2e `pos-ops-kalem` "fiyat artırma ayrı yetki…".
- Ödeme iptal, Ödenmez ödeme, Ödeme düzenle, Cari hesap yönetimi — **PLANLI (POS-5)**.
- Para çekmecesi, POS raporları — **PLANLI (POS-8)**.
- Tükendi, masa taşı, birleştir, ürün taşı, personele ata, masa devral — **VAR** — `POS_STOCK_OUT`, `POS_MOVE_TABLE`, `POS_MERGE_TABLE`, `POS_MOVE_LINES`, `POS_ASSIGN_WAITER`, `POS_TABLE_TAKEOVER` (`permissions.ts:124-130`).
- Sadakat işlemi — **KISMİ** — `LOYALTY_OPERATE` var, POS'ta bağlı değil; `POS_LOYALTY` **PLANLI (POS-5)**.
- Kasa kapanışı onay/düzenle/sil — **VAR** (değişmedi).
- Yeni siparişlerde bildirim / ödeme bildirimleri (kişi tercihi) — **EKSİK** — planda aşaması yok.
- Boss / Asistan erişimi — **KISMİ** (değişmedi; POS kapsamı dışında doğrulanmadı).
- Yeni rolde taşıma/birleştirme/ürün taşıma varsayılan açık — **VAR** — hazır rollerde (vardiya sorumlusu) açık; göç var olan hesaplara ekler (`docs/pos-4.md`, "Yetki…").
- (§6.2) `can_get_payment`, `add_can_edit_receipt`, `can_see_pos_reports`, `can_open_cash_drawer` — **PLANLI (POS-5, POS-8)**.
- Görünür fazlamız: rol limitleri (indirim %, ikram ₺/gün, iptal adet/tutar, fiyat düşürme %), artırma/düşürme ayrı, varsayılan kapalı tek denetim, karşılaştırma tablosu, kişiye özel ezme.
- **Bugün kazanan: Kardo.** Kalan: ödeme ve cari yetkileri (POS-5), çekmece ve rapor yetkileri (POS-8), kişi bildirim tercihleri (EKSİK, plana yazılmalı).

##### D·S8 Atık ürünler
- Panel atık listesi ve toplu atık — **VAR** (değişmedi).
- POS kaleminden atık, stoktan düşme — **VAR** — `WASTE_LINE` (`api/ticket-ops.ts:403`); reçeteyle stok zayi hareketi; `StockWaste.posTicketNumber` (`schema.prisma:4937`); nedenler stokla ortak (`api/ticket-ops.ts:143` `wasteReasonOptions`). Test: e2e `pos-ticket-ops` "zayi edilen kalem reçeteyle stoktan \"zayi\" hareketi olarak düşer…"; e2e `pos-ops-kalem` "zayi stok zayi kaydına adisyon no ve seçilen nedenle yazılır…"; web `stock-levels.test.tsx` "satış ekranından gelen zayide adisyon no görünür…".
- Görünür fazlamız: stok listesinde adisyon no, POS kaydı stoktan iptal edilemez, 15 sn geri alma (hareket ters kayıtla düzelir), ortak neden listesi, depo ve fotoğraf.
- **Bugün kazanan: biz.** Mutfak fişinde "ZAYİ" (POS-6) bizim fazla işimiz; Kardo maddesi değil.

##### D·R1 İptal edilen (silinen) ürünler raporu
- Silinen kalem listesi — **VAR** (değişmedi).
- Bizim POS'ta silinen kalemin rapora düşmesi — **VAR** — kayda geçmiş kalem yalnız iptal ya da zayi ile çıkar (`REMOVE_LINE` 400 `POS_LINE_SENT`); ikisi de `SaleRemovedItem` olur (`api/mirror.ts:130, 206`). Taslak çıkarma bilerek yazılmaz (`docs/pos-4.md`). Test: e2e `pos-ticket-ops` "taslak kalem serbestçe çıkar; kayda geçen kalem REMOVE_LINE… çıkmaz", "zayi ayrı işlem… satış kaydında zayi olarak görünür"; e2e `pos-ops-kalem` "kısmi iptal geri alınır… satış kaydı ve silinen kalem eski hâline döner".
- Görünür fazlamız: sebep, zayi işareti, mutfağa gitti mi; kişiye/ürüne/sebebe göre; şüpheli işaretleri işlem günlüğünde.
- **Bugün kazanan: biz.**

##### D·R2 Fiyat değişiklikleri raporu
- Fiyat değişikliği listesi — **VAR** (değişmedi).
- POS'ta adisyonda fiyat değiştirmenin rapora düşmesi — **VAR** — `PRICE_OVERRIDE` → `recordPriceChanges` (`api/ticket-ops.ts:576`); açık fiyat farkı da (`api/tickets.service.ts:639`). Test: e2e `pos-ops-kalem` "açık fiyatlı ürün önerilenden farklı fiyatla eklenince fiyat değişikliği kaydı…", "çoklu kalemde fiyat değişikliği…".
- Katalog fiyat değişikliğinin rapora düşmesi — **VAR** (önce KISMİ) — ürün düzenleme (`api/catalog.service.ts:460, 539`), toplu ve ileri tarihli fiyat (`api/price-schedule.ts:36, 56`). Test: e2e `pos-catalog-extras` "toplu fiyat ve KDV: … değişen fiyat raporlanır…", "ileri tarihli fiyat: … fiyat değişikliği yazılır…".
- Görünür fazlamız: 7 günlük adet etkisi sütunu (e2e `pos-ops-kalem` "fiyat değişiklikleri raporu: değişiklikten önceki ve sonraki 7 günün…"; web `salesReportsQty.test.ts`), fark sütunu, arama.
- **Bugün kazanan: biz.**

##### D·R3 İkramlar raporu
- İkram listesi — **VAR** (değişmedi).
- Bizim POS'tan ikramın rapora düşmesi — **VAR** — satırda `treat: true` ve liste değeri, fişte `treatTotal` (`api/mirror.ts:128, 158`). Test: e2e `pos-ticket-ops` "ikram: kalem 0 ₺, liste değeri ikram toplamında; satış kaydında ikram satırı…".
- Görünür fazlamız: garsona ve güne göre kırılım; ikramın reçete maliyeti (kalemde, olayda, işlem günlüğünde; e2e `pos-ops-kalem` "ikramın reçete maliyeti kaleme ve olaya yazılır…"); günlük ikram ₺ limiti.
- **Bugün kazanan: biz.** Maliyetli ayrı ikram raporu sayfası POS-8 (bizim işimiz, Kardo maddesi değil).

##### D·R4 İndirim özeti
- Toplam, sebep sayısı, uygulama sayısı, sebebe göre dağılım, kalem listesine geçiş — **VAR** (değişmedi).
- Bizim POS indirimlerinin rapora düşmesi — **VAR** — `discountTotal`, `discountName`, `discountReason`; promosyon adıyla (`api/mirror.ts:113, 160`). Test: e2e `pos-ticket-ops` "rol limiti: … indirim kaldırılır ve izi kalır", "tanımlı indirim türü…".
- Görünür fazlamız: yüksek indirim şüpheli işareti; indirim türü kullanım sayısı.
- **Bugün kazanan: biz.**

##### D·A1 İşletme ayarları — "Ödeme" (7)
- İzinli indirim oranları — **VAR** — `allowedDiscountRates` (`schema.prisma:7955`); `PUT /pos/ops/policy`. Test: e2e "tanımlı indirim türü, izinli oranlar ve \"yalnız tanımlı indirim\"…"; web "yükler; servis ücreti ve indirim ayarını değiştirip…".
- "Sadece tanımlı indirimler" — **VAR** — `onlyDefinedDiscounts` (`schema.prisma:7957`); aynı test.
- "POS ekranı ödeme doğrulamasını kapat" — **KISMİ** — onaysız tek dokunuş yalnız nakitte (POS-1b); geri kalanı **PLANLI (POS-5)**.
- Cari hesap aktif — **PLANLI (POS-5)**.
- Ortalamadan cariyi / ikramı hariç tut — **PLANLI (POS-8)**.
- POS entegrasyon tipi — **PLANLI (POS-9)**.
- (§7.2) Ücretsiz ürün sınırı (`free_item_limit`) — **VAR** (yoruma bağlı) — `PosRoleLimit.maxTreatDaily` (`schema.prisma:7981`); Kardo alanının anlamı doğrulanamadı (7.7).
- Görünür fazlamız: indirim oranları ve "yalnız tanımlı" uyarısı türler sekmesinde; rol limitleri.
- **Bugün kazanan: Kardo.** Kalan: ödeme doğrulaması ve cari (POS-5), ortalama ayarları (POS-8), entegrasyon tipi (POS-9).

##### D·A2 İşletme ayarları — "Notlar" (5)
- İkramda, atıkta, iptalde, indirimde not zorunlu; fiyat değiştirmede sebep zorunlu — **VAR** — `noteOnTreat`, `noteOnWaste`, `noteOnVoid`, `noteOnDiscount`, `noteOnPriceChange` (+ `noteOnCancel`) (`api/settings.ts:79-84`). Test: e2e `pos-ticket-ops` "açıklama zorunluluğu: ayar açıkken ve \"Diğer\" sebebinde açıklamasız işlem 422 NOTE_REQUIRED"; web "ayar açıkken (iptalde açıklama zorunlu) açıklama baştan zorunludur".
- (§7.1) İşlem notunun fişte görünmesi (`note_visible_on_print`) — **PLANLI (POS-6)** — POS-4b'de plana yazıldı.
- Görünür fazlamız: altıncı anahtar (adisyon iptali), her işlemde listeden sebep, "Diğer" açıklama ister, indirim türünde ayrıca "açıklama zorunlu".
- **Bugün kazanan: Kardo.** Kalan tek madde `note_visible_on_print` (POS-6). Yoruma bağlı: §7.1 bu anahtarı "ayrıca" diye anıyor; madde sayılmazsa blok **biz** olur. Katı kural gereği sayıldı.

##### D·A3 İşletme ayarları — "Servis Ücreti" (3)
- Servis ücreti tipi (yüzde/tutar) — **VAR** — `serviceChargeType` (`schema.prisma:7949`).
- Tutar — **VAR**.
- Otomatik uygula — **VAR** — sipariş türüne göre.
- (§6.1, §6.2) Kişi başı (`each_customer`), kişi sayısı uygularken sorulur — **VAR** — POS-4b: 400 `POS_GUEST_COUNT_REQUIRED`, `needsGuestCount` (`api/ticket-ops.ts:521-530`); `web/GuestCountDialog.tsx`. Test: e2e `pos-ops-kalem` "kişi başı serviste kişi sayısı…"; `pricing.spec.ts` "kişi sayısı yokken kişi başı servis ücreti 0 kalır…"; web "kişi başı servis: kişi sayısı yoksa tuş takımıyla sorulur…".
- Görünür fazlamız: kaldırma indirim yetkisi, sebep ve kurala tabi (Kardo'da kapısız); KDV'nin oranlara paylaştırılması. Test: e2e "servis ücreti: kişi başı ve otomatik; kaldırmak indirim yetkisi ister…".
- **Bugün kazanan: biz.**

##### D·E1 Kalem menüsü
- İkram — **VAR** — `TREAT` (`api/ticket-ops.ts:375`). Test: e2e "ikram: kalem 0 ₺…"; web "ikram: kalemde \"İkram\" rozeti…".
- İptal et — **VAR** (§6.1'de KISMİ'ydi) — taslakta sebepsiz; kayda geçmişte `VOID_LINE` yetki, sebep, kural ve yerinde onay (`api/ticket-ops.ts:403`). Test: e2e "kalem iptali: sebep zorunlu; yetkisiz garson yönetici onayı ister…".
- Atık — **VAR** — `WASTE_LINE`.
- İndirim yap: tutar / yüzde / ön tanımlı, tuş takımı, rozet — **VAR** — `web/DiscountDialog.tsx`. Test: web "indirim penceresi: izinli oranlardan seçilir… tutar sekmesi tuş takımıyla".
- Ürünleri taşı (boş masada yeni adisyon) — **VAR** — `MOVE_LINES` (`api/ticket-ops.ts:705`). Test: e2e "kalem taşıma: kısmi adet; boş masaya taşıyınca yeni adisyon açılır…".
- Gruplu satırı tek tek açma — **VAR** — kısmi adet seçimi (kalem ikiye ayrılır). Test: web "kayda geçmiş kalemde eksi iptal/zayi penceresini 1 adetle açar…", "ürün taşıma özeti adet ve kalemi ayrı yazar…".
- (§6.2) İkramı geri alma — **VAR** — `UNTREAT` (`api/ticket-ops.ts:394`). Test: e2e "ikram: … ikram kaldırılabilir".
- (§6.2) Ödenmiş kalem seçilemez, silinemez — **PLANLI (POS-5)** — kısmi ödeme yok; bugün ödeme adisyonu kapatıyor.
- (§6.2) Fiyat değişikliğinde kısmi başarı tek bildirimde — **VAR** — POS-4b. Test: e2e `pos-ops-kalem` "çoklu kalemde fiyat değişikliği…"; web "çoklu fiyat: … tek bildirimde \"N kalem değişti, M atlandı (neden)\"…".
- Görünür fazlamız: silmede 5 sn "Geri al" ve Ctrl+Z (`UNDO_REMOVE`; web "taslak kalem silinince 5 sn \"Geri al\" bildirimi…"), uzun basış / sağ tık / Shift+F10 (`web/useLongPress.ts`; web "kalem satırı: uzun basış…"), indirim kaldırma her kipte, rol limitleri.
- **Bugün kazanan: Kardo.** Kalan tek madde: ödenmiş kalemin korunması (POS-5).

##### D·E2 Adisyon menüsü
- Adisyona isim ver — **KISMİ** — C·P3-09 ile aynı (D3-7).
- Masa taşı, Masa birleştir — **VAR** — C·P3-09'daki dayanaklar.
- Başka personele ata — **VAR** — `SET_WAITER` (POS-3).
- Para çekmecesini aç — **PLANLI (POS-6, POS-8)**.
- Müşteri sayısı tanımla — **VAR** — `SET_INFO guestCount` (POS-3); kişi başı serviste ayrıca `GuestCountDialog`.
- Adisyon notu — **VAR** (önce EKSİK) — `SET_TICKET_NOTE`. [d1c] Başlık düğmesi, hazır not ve açıklama kuralı B·S4 altında. Test: e2e "adisyon notu yazılır, değiştirilir, kaldırılır…"; web "adisyon notu: adisyon menüsünden yazılır…".
- Loyalty kullan — barkod okut — **KISMİ** — telefon ya da kart koduyla üye bağlanır; kart barkodu ve ödül kullanımı **PLANLI (POS-5)**.
- (§6.2) "Tek fiş" ve "müşteri nüshası yazdır" — **PLANLI (POS-6, POS-9)**.
- (§6.2) Servis ücreti ekleme/kaldırma, kişi başında kişi sayısı — **VAR** — D·A3'teki dayanaklar.
- (§7.2) Sahip ve son işlemi yapan ayrı — **VAR** (değişmedi).
- (§6.2) Sahibin yetkisiz ataması — **bilinçli fark**, sayılmadı (6.5.1).
- Görünür fazlamız: kalıcı taşıma "Geri al", sağ tıkla masa menüsü, "Kampanya / kupon" düğmesi, maskeli müşteri numarası, bekletme.
- **Bugün kazanan: Kardo.** Kalan: isim verme (D3-7), çekmece (POS-6/8), sadakat barkodu ve ödül (POS-5), tek fiş ve müşteri nüshası (POS-6/9).

##### D·E3 Taşıma / birleştirme akışı
- Masa taşı: hedef seçimi, vazgeç, "Masa taşındı" bildirimi — **VAR** — hedef seçimi + onay özeti + bildirim (`web/TableMoveDialogs.tsx`). Test: web "masa taşıma: boş masaya taşınır ve \"Geri al\" eski masaya taşır…".
- Birleştirme: hedef yalnız açık (dolu) masalar; taşıma yalnız boş masaya (§6.1) — **VAR** — dolu masaya taşımada 409 `TABLE_OCCUPIED` ve birleştirme önerisi (`api/ticket-ops.ts:636`). Test: e2e `pos-merge-move` "masa taşıma: … dolu masaya taşıma 409 TABLE_OCCUPIED…".
- Ürün taşıma, boş masada yeni adisyon — **VAR** — D·E1'deki dayanak.
- Kilit/devralma ile etkileşim — **VAR** — hedefin kirası başkasındaysa 409 `TICKET_LOCKED`. Test: e2e "birleştirme hedefi başka personelin kirasındaysa 409 TICKET_LOCKED…".
- Görünür fazlamız: 30 dk geri alma (birleştirme, masa ve ürün taşıma; ekran yeniden açılınca da: `web/undoStore.ts`; e2e `pos-ops-kalem` "masa taşıma geri alınır…", "ürün taşıma geri alınır…"), masa planında sürükle-bırak (web "sürükle-bırak: boş masaya bırakınca masa taşıma özeti…"), kısmi adet, kilitlenmesiz eşzamanlılık (e2e "eşzamanlılık: …").
- **Bugün kazanan: biz.** Taşıma fişi yazdırma (POS-6) bizim fazla işimiz; Kardo maddesi değil.

##### D·E4 Fiyat değişikliği (satış ekranında)
- Kalem fiyatını değiştirme (yetkili) — **VAR** — `PRICE_OVERRIDE` (`api/ticket-ops.ts:552`). Test: e2e `pos-ticket-ops` "fiyat değiştirme: düşüş kuralla onaya düşer…".
- Açık fiyatlı ürün — **VAR** — `ADD_ITEM unitPrice`, 400 `POS_PRICE_REQUIRED`. Test: web "açık fiyatlı ürün eklenmeden önce fiyat sorar…".
- (§6.2) Kısmi başarı tek bildirimde — **VAR** — D·E1'deki dayanak.
- Görünür fazlamız: artırma ayrı yetki (`POS_PRICE_INCREASE`; e2e "fiyat artırma ayrı yetki…"), düşürme yüzdesi rol limiti, atlanma nedeni kalem kalem, rapora 7 günlük adet etkisi.
- **Bugün kazanan: biz.**

##### D·E5 Kampanya seçimi (satış ekranında)
- Adisyona elle kampanya seçme — **VAR** (önce EKSİK) — `APPLY_PROMOTION` / `REMOVE_PROMOTION` (`api/promo-ops.ts:86, 120`); `GET /pos/terminal/promotions`; `web/PromoDialogs.tsx`. Test: e2e `pos-promotions` "elle kampanya: seçilmeden uygulanmaz…"; web "kampanya / kupon: uygun kampanya seçilir…".
- (§6.1) Kampanyalı ürün eklenirken "Kampanya seçiniz" — **VAR** — `campaignChoices` (`api/tickets.service.ts:455-465`). Test: web "ürün eklerken \"Kampanya seçiniz\": seçilen kampanya APPLY_PROMOTION ile gider; \"Kampanyasız ekle\" komut göndermez".
- Görünür fazlamız: kupon kodu ve kullanım sınırı (e2e "kupon: … 400 POS_COUPON_INVALID ve nedeni"), uygun olmayan kampanyada neden, "Kampanyasız ekle", açık öncelik (Kardo'da happy hour satış indiriminin üstüne yazıyor, `K kod/A:51`).
- **Bugün kazanan: biz.**

##### D·E6 Adisyon iptali (çöp kutusu)
- Tüm kalemleri tek onayla silme, adisyonu iptal — **VAR** — kalemsizse `DISCARD`; kayda geçmişse `CANCEL_TICKET` sebep, yetki ve kuralla (`api/ticket-ops.ts:597`). Test: e2e "adisyon iptali: kayda geçmiş adisyon sebep ve yetki ister…"; web "kayda geçmiş kalemi olan adisyonda \"Temizle\" sebepli adisyon iptaline gider…".
- Kısmi ödemeli adisyonda iptal (iade akışına yönlendirme) — **PLANLI (POS-5)** — bugün ödemeli adisyon 409 `POS_TICKET_PAID` (`api/ticket-ops.ts:599`); kısmi ödeme ve iade POS-5'te.
- Görünür fazlamız: satış kaydı ürünleriyle "iptal" olarak kalır; stok geri alımı; ödemeli adisyon korunur.
- **Bugün kazanan: Kardo.** Kalan tek madde: kısmi ödeme ve iade (POS-5). Yoruma bağlı: Kardo'nun bu davranışı zayıflık (§6.1); madde sayılmazsa blok **biz** olur.

### 8.2 Yeni dağılım

**POS-4 blokları (23):**

| Sonuç | Sayı | Bloklar |
| --- | --- | --- |
| biz | **14** | D·P3, D·P4, D·P5, D·P6, D·P7, D·S8, D·R1, D·R2, D·R3, D·R4, D·A3, D·E3, D·E4, D·E5 |
| berabere | **0** | — |
| Kardo | **9** | C·P3-09, D·P1, D·P2, D·S7, D·A1, D·A2, D·E1, D·E2, D·E6 |

**Kazananı değişen bloklar** (hepsi Kardo → biz):

| Blok | Önce | Sonra | Son kapanan madde | Aşama |
| --- | --- | --- | --- | --- |
| D·P3 Kampanyalar | Kardo | **biz** | arşivi göster, otomatik uygulama | POS-4 + 4b |
| D·P4 Kampanya detayı | Kardo | **biz** | "n birincil → m ikincil", çoklu koşul | POS-4b |
| D·P5 Happy Hour | Kardo | **biz** | gün başına program | POS-4b |
| D·P6 Süreli indirimler | Kardo | **biz** | liste ve form (şablon) | POS-4 |
| D·P7 İndirim türleri | Kardo | **biz** | arşiv, POS'ta seçme | POS-4 |
| D·S8 Atık ürünler | Kardo | **biz** | POS'tan atık | POS-4 |
| D·R1 Silinen ürünler | Kardo | **biz** | iptal/zayi `SaleRemovedItem` | POS-4 |
| D·R2 Fiyat değişiklikleri | Kardo | **biz** | POS ve katalog fiyatı rapora | POS-4 (+1b) |
| D·R3 İkramlar | Kardo | **biz** | POS ikramı rapora | POS-4 |
| D·R4 İndirim özeti | Kardo | **biz** | POS indirimi rapora | POS-4 |
| D·A3 Servis ücreti | Kardo | **biz** | kişi başında kişi sayısı | POS-4b |
| D·E3 Taşıma / birleştirme | Kardo | **biz** | taşı, birleştir, ürün taşı | POS-4 |
| D·E4 Fiyat değişikliği | Kardo | **biz** | çoklu kalemde tek bildirim | POS-4b |
| D·E5 Kampanya seçimi | Kardo | **biz** | elle kampanya, "Kampanya seçiniz" | POS-4b |

**Kardo'da kalan 9 blok:**

| Blok | Kalan madde(ler) | Etiket | Kapanacağı yer |
| --- | --- | --- | --- |
| C·P3-09 | adisyona sonradan isim; para çekmecesi | KISMİ; PLANLI | D3-7 (XS); POS-6/8 |
| D·P1 | bekleyen talep, panelden karar, durumlar, geri çekme, uygulanamama kodları | KISMİ; PLANLI | POS-10 |
| D·P2 | kişi olarak onaycı seçimi; push, SMS ve kanallar | KISMİ; PLANLI | POS-10 |
| D·S7 | ödeme ve cari yetkileri; çekmece ve rapor yetkileri; kişi bildirim tercihleri | KISMİ; PLANLI; EKSİK | POS-5, POS-8; bildirim tercihi plana yazılmalı |
| D·A1 | ödeme doğrulaması, cari; ortalama ayarları; entegrasyon tipi | KISMİ; PLANLI | POS-5, POS-8, POS-9 |
| D·A2 | `note_visible_on_print` | PLANLI | POS-6 |
| D·E1 | ödenmiş kalemin korunması | PLANLI | POS-5 |
| D·E2 | isim verme; çekmece; sadakat barkodu ve ödül; tek fiş / müşteri nüshası | KISMİ; PLANLI | D3-7; POS-5, POS-6/8, POS-9 |
| D·E6 | kısmi ödemeli adisyonda iptal / iade | PLANLI | POS-5 |

Bu dokuz bloktan yalnız C·P3-09 ve D·E2'nin bir maddesi (D3-7) bir aşamaya
bağlı değil. Ötekiler o aşamalar bitmeden kapanamaz. D·E1, D·E6 (POS-5) ve
D·A2 (POS-6) tek maddeye bağlı; o aşamalarla ilk dönecek bloklar bunlar.

**161 blokluk genel toplam** (taban §7.6.2):

| Kod durumu | Blok | biz | berabere | Kardo |
| --- | --- | --- | --- | --- |
| Main (#108, #111, #112), §7.6.2 | 161 | 21 | 1 | 139 |
| `pos/04b-islem-ekleri` birleşince | 161 | **35** | **1** | **125** |

§7.6.2'deki taban POS-4'ü saymıyordu (7.7 madde 16). 14 blokluk değişimin
bir kısmı main'deki POS-4'ten, bir kısmı POS-4b'den gelir. Son maddesi
POS-4b'de kapanan bloklar: D·P4, D·P5, D·A3, D·E4, D·E5 ve (arşiv göster ile)
D·P3. Ötekilerin (D·P6, D·P7, D·S8, D·R1…R4, D·E3) maddeleri POS-4'te
kapanmıştı; POS-4b bunlara yalnız fazla ekledi. POS-4'ün tek başına oylaması
ayrıca yapılmadı (8.4).

**Kardo'da kalan 9 POS-4 bloğunun nedeni:**

| Neden | Bloklar |
| --- | --- |
| En az bir madde EKSİK | D·S7 |
| EKSİK yok, en az bir madde KISMİ | C·P3-09, D·P1, D·P2, D·A1, D·E2 |
| Eksiği yalnız PLANLI maddeler | D·A2, D·E1, D·E6 |

§7.6.2'nin bütün bloklar için "neden" tablosu yeniden hesaplanmadı; POS-4
bloklarının oradaki eski sınıfları bilinmiyor (8.4).

### 8.3 §1.0 özet tablosu

§1.0'da 63, 74–80, 95–100 ve 105–113. satırların "Bugün kazanan" sütunu bu
bölüme göre güncellendi (not: "§8").

### 8.4 Yapılmayanlar / doğrulanamayanlar

1. **Testler bu bölüm için koşulmadı.** "VAR" dayanağı kod ve test adıdır.
   POS-4b testlerinin sonucu `docs/pos-4b.md`'de.
2. **Tarayıcıda bakılmadı.** Ekran davranışı bileşen kodu ve testinden.
3. **A·P-58F (dinamik fiyat)** §3.1 listesinde ama POS-1 bloğu; açık fiyatlı
   ürün eklendi, blok yeniden oylanmadı.
4. **Başka bloklara dokunan POS-4/4b işleri sayılmadı:** E·S-08 (onayın satış
   ekranı tarafı), F·M-01 ve F·M-02 (yönetici uygulaması; POS kaynaklı indirim
   ve ikram artık 0 yazılmıyor). Hepsi başka maddeler yüzünden Kardo'da kalır.
5. **D·A1 `free_item_limit`** anlamı doğrulanamadı; rol limitiyle VAR sayıldı.
   Farklı çıkarsa D·A1 zaten Kardo'da.
6. **Yoruma bağlı iki blok:** D·A2 (`note_visible_on_print` madde sayılmasa
   biz) ve D·E6 (Kardo'nun ödemeli adisyon davranışı zayıflık sayılsa biz).
   İkisi de katı kuralla Kardo'da bırakıldı.
7. **POS-4'ün tek başına etkisi** ayrıca oylanmadı (8.2).
8. **§2–§4'teki eski sayılar ve 1.D blok metinleri** yeniden yazılmadı; bu
   bölümdeki hâl geçerlidir.

## 9. POS-5 sonrası durum (pos/05-odeme)

Tarih: 14 Aralık 2026. Dal: `pos/05-odeme` (POS-5 kodu bitmiş, birleşmemiş).
Ayrıntı `docs/pos-5.md`. Bu bölüm POS-5'e düşen blokları **koda bakarak**
yeniden oyladı: her VAR için dosya yolu ve işlev ya da test adı blokta
yazılı. Testler bu bölüm için koşulmadı; ekranlara tarayıcıda bakılmadı.

**Taban:** §7.6.2, main (#108 birleşik) = 161 blokta **21 / 1 / 139**
(biz / berabere / Kardo). POS-4'ün (#111) etkisi §7.7 madde 16'daki gibi hâlâ
ayrıca sayılmadı; yalnız POS-5 bloklarında POS-4 maddeleri (izinli oranlar,
POS-4 yetkileri, satış kaydında indirim) kodda görüldüğü için VAR yazıldı.

### 9.1 Blok bazında

| Blok | Önce | Sonra | Neden |
| --- | --- | --- | --- |
| A·S-12 Tek dokunuşla tam ödeme | Kardo | **biz** | Hızlı ödeme bayrağı ve yöntem başına F1–F12 VAR; fazla: sunucuda tekil kısayol, yüklenmeden tetiklenmez. |
| A·S-13 Ödeme penceresi | Kardo | **biz** | Tuş takımı, 1/n, kalem bazlı, Seçilen/Ödenen/Kalan/Toplam, geçmiş, ödenmez, onay ayarı VAR; fazla: kısmi nakit, para üstü kaydı, bahşiş. |
| A·P-87 Ödeme yöntemleri | Kardo | Kardo | Hazır ve adı kilitli sistem yöntemi EKSİK; panel sırası iki ekranda VAR, yöntem başına çıktı KISMİ. |
| A·P-88 Arşiv | biz | biz | Değişmedi. |
| D·P2 POS onayları ayarı | Kardo | Kardo | Ödeme silme, iade, düzeltme, yeniden açma kuralda; kanallar ve onaycı seçimi POS-10. |
| D·P8 Cari / müşteriler | Kardo | **biz** | Eksi bakiye, limit, POS'tan cariye satış VAR; fazla: yetkili PIN'le aşma, vade. |
| D·P9 Müşteri detayı | Kardo | **biz** | POS bakiyesi ve fişe bağlı ekstre VAR; fazla: ekstre yazdırma, vadesi geçmiş. |
| D·P10 Personel indirimleri | Kardo | **biz** | Kalan/günlük puan, alınabilir ürünler, "ekstra alamaz" ayarı VAR; fazla: `/m/puanim`, QR onayı. |
| D·P11 Personel ürün puanları | Kardo | Kardo | Satır içi, süzgeç, kategoriye uygula VAR; şube puanı yalnız API (KISMİ). |
| D·P12 Personel tüketimi | Kardo | **biz** | Rapor VAR; fazla: kırılım, reçete maliyeti. |
| D·P13 Puan ile satışlar | Kardo | **biz** | Rapor VAR; fazla: fiş bağlantısı, liste değeri. |
| D·P14 Adisyon detayı (panel) | Kardo | **biz** | Ödeme ekle, kapat, kalem kaldır + 14 gün geri al VAR; fazla: `CLOSING_LOCKED`, olay günlüğü. |
| D·P15 Loyalty ürünleri | Kardo | **biz** | Sadakat indirimi kaleme dağıtılıyor, rapor VAR; fazla: ciroya oran. |
| D·S1 Adisyonlar | Kardo | **biz** | Masa/kişi (POS-3) ve indirim (POS-4) birleşti; fazla: panelden düzeltme, açık kısmi ödeme yanlış uyarı vermez. |
| D·S2 Hesaplar (günlük özet) | Kardo | **biz** | POS-4 yansıtması + POS-5 (ödenmez/personel ikram, sadakat indirim, bahşiş). |
| D·S3 Ödemeler | Kardo | **biz** | Bekleyen/başarısız/silinen durumları satış kaydında ve raporda. |
| D·S4 Tutar hatalı adisyonlar | Kardo | Kardo | Tür / uzlaştırma süzgeci KISMİ; "POS fişleri: 0 hatalı" fazlası eklendi. |
| D·S7 Roller | Kardo | Kardo | POS-5 yetkileri VAR; çekmece ve rapor yetkisi POS-8, bildirim tercihi EKSİK. |
| D·A1 Ödeme ayarları | Kardo | Kardo | Onay ayarı ve cari VAR; ortalama ayarları raporda POS-8 (KISMİ), entegrasyon tipi POS-9. |
| D·E7 Ödeme ekranı | Kardo | Kardo | Bloğun maddeleri VAR; bekleyen marş şartı POS-6 (taslak şartı VAR). |
| D·E8 Nakit penceresi | biz | biz | Değişmedi; kısmi nakit eklendi. |
| D·E9 Diğer ödeme türleri | Kardo | Kardo | Ödenmez, mobil, iade, sadakat bayrağı, personel QR, bekleyen kart VAR; banka QR yalnız sahte sağlayıcıyla (KISMİ). |
| D·E10 Cari ekranı | Kardo | **biz** | Liste, detay, 5 yöntemli tahsilat VAR; fazla: yetkili ekran, limit rozeti. |

**POS-5 bloklarında:** önce 2 / 0 / 21, sonra **15 / 0 / 8** (biz / berabere /
Kardo; 23 blok: yukarıdaki satırlar).

### 9.2 Toplam

| Kod durumu | Blok | biz | berabere | Kardo |
| --- | --- | --- | --- | --- |
| Main (#108 birleşik), §7.6.2 | 161 | 21 | 1 | 139 |
| `pos/05-odeme` (POS-5 bloklarıyla) | 161 | **34** | **1** | **126** |

- 13 blok Kardo'dan bize geçti; bizden Kardo'ya geçen yok.
- D·S1 ve D·S2'nin geçişinde POS-3 ve POS-4 birleşmesinin de payı var; ikisi
  POS-5 olmadan da (satış kaydında ödeme durumları dışında) yeniden
  oylanabilirdi.
- POS-4'ün kendi blokları (D·P1, D·P3…P7, D·A2, D·A3, D·E1…E6, D·R1…R8) bu
  bölümde yeniden oylanmadı; §7.7 madde 16 sürüyor.

**Kardo'da kalan 8 POS-5 bloğunun nedeni** (§4.2 sınıflarıyla):

| Neden | Blok |
| --- | --- |
| En az bir madde EKSİK | A·P-87 (sistem yöntemi), D·S7 (kişi bildirim tercihi) |
| EKSİK yok, en az bir madde KISMİ | D·P2 (onaycı başına kanal), D·P11 (şube puanı arayüzü), D·S4 (tür süzgeci), D·A1 (ortalama ayarları raporda), D·E9 (banka QR) |
| Eksiği yalnız PLANLI maddeler | D·E7 (bekleyen marş, POS-6) |

Bütün Kardo blokları için §7.6.2'deki sınıf sayımı yeniden yapılmadı; kesin
sayım POS-4 blokları da yeniden oylanınca yapılmalı.

### 9.3 Kardo'da kalan POS-5 blokları ve neden

| Blok | Kalan madde | Durum | Nerede kapanır |
| --- | --- | --- | --- |
| A·P-87 | Hazır "Ödenmez" sistem yöntemi, adı kilitli; yöntem başına bağımsız çıktı | EKSİK / KISMİ | Sonraki tur, POS-6 |
| D·P2 | Boss / POS cihazı / SMS kanalları, onaycı seçimi | PLANLI | POS-10 |
| D·P11 | Şube personel puanı arayüzü | KISMİ | Sonraki tur (API hazır) |
| D·S4 | Tür ve uzlaştırma süzgeci | KISMİ | POS-8 ya da sonraki tur |
| D·S7 | Çekmece ve rapor yetkisi; kişi bildirim tercihleri | PLANLI / EKSİK | POS-8; planda yok |
| D·A1 | Ortalamadan cari/ikram hariç (raporda); POS entegrasyon tipi | KISMİ / PLANLI | POS-8; POS-9 |
| D·E7 | Bekleyen marş varken ödemeye geçilmez | PLANLI | POS-6 |
| D·E9 | Gerçek banka QR sağlayıcısı | KISMİ | Banka sağlayıcısı (POS-9 ya da sonrası) |

D·A1 ve D·E7 yalnız başka aşamaya bağlı maddeler (POS-8/9, POS-6) yüzünden
Kardo'da; D·P2 ve D·S7'de başka aşamaya bağlı maddelerin yanında planda
olmayan madde de var. Başka aşamaya bağlı madde VAR sayılmadı; o aşama
bitmeden bu bloklara "biz" yazılmadı.

## 10. POS-8 ve POS-9 birleşimi

§6.1'deki ÖKC komutları düzeltmesi dikkate alındı. Aşağıdaki karşılaştırma deneme sağlayıcısı içindir. Gerçek cihaz ve PostgreSQL koşusu doğrulanana kadar genel oy sayıları korunur.

| Blok | Birleşik akış ve görünür fazlamız | Kanıt |
| --- | --- | --- |
| D·E11, D·S5 | Kör sayım, yöntem farkı ve gerekçesi, açık adisyon ve bekleyen ödeme engeli, eşlenmemiş adisyonların gerekçesi, kapanış fişi ve PIN'e dönüş. Sayım farkı ile mali fark ayrı görünür. | `drawer/Drawer.tsx`, `drawer/Report.tsx`, `Drawer.test.tsx`, `pos-day-end.e2e-spec.ts` |
| D·E15, E·P-15 | Panelde ÖKC X komutu, terminalde vardiya X'i, gün sonunda cihaz başına Z komutu. Kardo komut sonucunu göstermiyor (K kod/B:125). Bizde cihaz, numara, POS ve ÖKC toplamı, işaretli fark, kesinti nedeni ve yetkili yeniden deneme var. | `FiscalPanel.check`, `FiscalEnd.close`, `FiscalService.zReport`, `drawer/fiscal.spec.ts`, `pos-device-health.e2e-spec.ts`, `pos-day-end.e2e-spec.ts` |
| E·S-07 | Gerekçeli kesintiyle kapanan adisyon, gün sonu listesinde numarasıyla görünür. Eşlemeden sonra listeden çıkar. Eksik belge Z farkında görünür. | `DrawerService.state`, `pos-fiscal-fake.e2e-spec.ts`, `Drawer.test.tsx` |
