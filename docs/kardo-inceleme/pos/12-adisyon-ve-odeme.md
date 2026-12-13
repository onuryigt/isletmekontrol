# 12 · Adisyon, işlem ve ödeme akışları (deneme kaydıyla canlı inceleme)

Tarih: 2026-12-13, 22:30–22:45. Ortam: Kardo demo hesabı, satış ekranı `pos_react` v1.94.0, Mac'teki Chrome.
Yetki: işletme sahibi doğrudan onay verdi: deneme adisyonlarında her akış (ödeme ve kasa kapanışı dahil) denenebilir, sonunda açık deneme kaydı kalmayacak.
Sınır: yalnız nakit; kart cihazı, yazdırma, ÖKC/mali gönderim yok; önceden açık olan Teras – Masa 1 adisyonuna dokunulmadı. Kod kopyalanmadı; kişisel veri ve kimlik yazılmadı.

## Açılan ve kapanan deneme kayıtları

| # | Masa | Ürünler | Açılış | Kapanış |
|---|---|---|---|---|
| A | DENEME - SİL Masa → İç Alan Masa 1 (taşındı) | Çay, 2× Oralet (notlu), Tiramisu | 22:32 (sipariş 22:33) | 22:39–22:40, üç nakit ödemeyle (₺9,25 + ₺5 + ₺4,25) |
| B | İç Alan Masa 2 (no 003) | Çay | 22:36 | A ile birleştirildi (ayrı kapanış yok) |
| C | İç Alan Masa 3 (no 004) | Oralet (A'dan ürün taşımayla) | ~22:37 | ₺5 nakitle ödendi, masa kapandı |
| D | Kasa kapanışı | Nakit ₺23 (1 TL ×3, 20 TL ×1) | — | 22:44 |

- A üzerinde: 1 Oralet iptal edildi, 1 Çay ikram yapıldı, Tiramisu'ya %10 indirim uygulandı.
- Toplam nakit tahsilat: ₺23,50. Sayılan nakit ₺23; 0,50 TL küpürü sayım tablosunda yok.
- Mutfağa gönderim: "Adisyona Ekle" siparişi onayladı (approvals POST). Yazdırma görülmedi, KDS daha önce boştu; fiziksel fiş basılıp basılmadığı bilinmiyor.
- Kalan izler: Önceki Adisyonlar'da 2 kapalı adisyon (A, C), iptal/ikram/indirim satırları, 4 nakit hareketi, 1 kasa kapanışı. Açık deneme adisyonu yok. Kasa kapanışı sonrası raporlar PIN gerektirdiği için kontrol edilemedi.

## Akışlar ve pencereler

**Masa açma.** Boş masanın ⋮ menüsü: Masalara Dön, Müşteri Adı ve Sayısı Ekle, Masa Taşı, Masa Birleştir, Para Çekmecesini Aç. Müşteri bilgisi penceresinde (Adisyon Adı + Müşteri Sayısı, ekran klavyesi) kaydetmek adisyonu oluşturur. Bilgi girilmezse adisyon ilk üründe kendiliğinden açılır.

**Adisyon başlığı.** Kişi Sayısı, Açılış, Masa Süresi, Son sipariş, Ürün adedi. Sağ panelde Geçmiş/Sepet sekmeleri ve yazdır, not, sadakat, ⋮ simgeleri.

**Ürün ekleme.** Karta dokunmak ürünü taslak sepete (sarı) atar. Turuncu simge detay penceresini açar: not, ön tanımlı notlar, adet, Ekle. Anlık arama ekran klavyesiyle çalışır. "Adisyona Ekle" siparişi gönderir ve masalara geri döner; alt düğme "Ödeme Al" olur.

**Seçenekli ürün.** Demo menüde seçenek, varyant ya da menü ürünü yok; seçenek penceresi görülemedi.

**Kalem menüsü:** İkram, İptal Et, Atık, İndirim Yap, Ürünleri Taşı.
- İndirim: Tutar / Yüzde / Ön Tanımlı, tuş takımı, onay. Kalemde "-%10" rozeti çıkar. Arayüzde indirimi kaldırma yolu yok.
- İkram: yalnız onay; sebep sorulmaz. "İkram" etiketiyle ₺0 gösterilir.
- İptal: "Sil" onayı; sebep sorulmaz, satır tamamen kaybolur.
- Atık: yalnız onay (Vazgeç'e basıldı).
- Gruplu satır ("2 x Oralet") tıklanınca tek tek açılır.

**Adisyon menüsü (açık adisyonda):** Masalara Dön, Adisyona İsim Ver, Masa Taşı, Başka personele ata, Masa Birleştir, Para Çekmecesini Aç, Müşteri Sayısı Tanımla. Adisyon notu ve "Loyalty Kullan — Barkod Okut" pencereleri ayrıca açılıyor.

**Taşıma ve birleştirme.**
- Masa Taşı: sarı şerit ("İşlemden Vazgeç" / "Bu masaya taşı"), onay sorulmuyor, "Masa taşındı" bildirimi.
- Birleştirme: hedef olarak yalnız açık masalar sunuluyor, onay sorulmuyor.
- Ürünleri Taşı: boş masaya taşınınca orada yeni adisyon açılıyor.

**Ödeme ekranı.**
- Ekranda tuş takımı, 1/2, 1/3, 1/4, 1/n kesir düğmeleri, tutar alanı ve Ödeme Geçmişi var.
- Ödeme türleri: Nakit, Kredi Kartı, Ödenmez.
- Nakit penceresi: Tutar, Para Üstü, Ödenecek Tutar, 100/150/200 hızlı düğmeleri, "Ödemeyi Tamamla".
- Hesap bölme kesirle yapılabiliyor: 1/2 ₺9,25 hesapladı ve geçmişe "Kısmi Ödeme · Başarılı" olarak düştü.
- Kalem bazlı da bölünebiliyor: sağdan kalem seçilince tutar o kaleme iniyor, ödenen kalem soluk ve üstü çizili kalıyor.
- Alt satırda Seçilen, Ödenen, Kalan ve Toplam görünüyor.
- Kalan sıfırlanınca masa kendiliğinden kapanıyor ("Ödeme alındı ve Masa Kapatıldı").

**Adisyon iptali (çöp kutusu).** Kısmi ödeme alınmış adisyonda bile yalnız "Tüm ürünler adisyondan silinecektir. Emin misiniz?" onayı çıkıyor; sebep sorulmuyor ve alınmış ödemenin ne olacağı söylenmiyor. Vazgeç'e basıldı.

**Kasa kapanışı.**
- Alanlar: Açılış tutarı, Nakit tutar, Kredi kartı, Mobil ödeme; solda gider listesi ve "Gider Ekle"; açık masa uyarısı.
- Nakit alanı küpür sayım tablosu açıyor (1, 5, 10, 20, 50, 100, 200 TL); satır seçilip tuş takımıyla adet giriliyor. Bu, pos/11'deki "küpür sayımı yok" notunu **düzeltir**.
- Kuruş küpürü yok.
- Beklenen–sayılan farkı gösterilmiyor.
- Açık masa varken engellemeden kapattı ("Kasa Kapanışı Oluşturuldu"), ardından oturum kendiliğinden PIN ekranına döndü.

## API sırası (yalnız yöntem ve yol; kimlikler çıkarıldı)

| İşlem | Çağrı |
|---|---|
| Masa aç | GET tables/:id · POST tables/:id/lock · PUT lock (canlı tutma) · çıkışta DELETE lock |
| Müşteri bilgisi | POST receipts |
| Sepete ürün | POST receipt_items |
| Adisyona Ekle | POST receipts/:id/approvals |
| Kalem indirimi | POST receipts/:id/discounts |
| İkram | POST receipts/:id/treats |
| Kalem iptali | DELETE receipts/:id/removals/:id |
| Taşı / birleştir / ürün taşı | POST tables/:id/operations/move · merge · move_receipt_item |
| Ödeme ekranı | POST receipts/:id/back_screens (müşteri ekranı) |
| Kısmi ödeme | POST receipts/:id/restaurant_transactions |
| Son ödeme | POST restaurant_transactions · DELETE receipts/:id · DELETE lock |
| Kasa kapanışı | GET register_closings · GET expenses · POST register_closings (yolda çift eğik çizgi: `api//register_closings`) |

## REA ile yineleme (araç kuruldu, 2026-12-13)

- REA 7.1.0 Mac'e kuruldu: Claude Code kaydı, skill ve Hopper (deneme modu). Node 26 Homebrew'dan kullanıldı.
- `analyze-javascript-application` satış ekranı paketinde (index.html + main.js 3,9 MB + css) çalıştırıldı. Evidence: `ev_4eeadf19…` (tam), `ev_aaad835d…` (yalnız yapı).
- Sonuç zayıf:
  - Tek parça webpack paketinde üye-değişimi analizi sınırı aştı (524 288 takma ad durumu), anlamsal grafik boş kaldı.
  - REA 0 modül ve 0 rota buldu. Bu, olmadıkları anlamına gelmiyor; REA bunu "yokluk değil, kapsam dışı" diye işaretliyor.
  - Paket bir kaynak haritası dosyasına başvuruyor; kopyalama yasağı nedeniyle indirilmedi.
- Yukarıdaki akış ve çağrı haritası canlı tarayıcı gözleminden geliyor. REA'nın tarayıcı yakalama araçları (capture_browser_scenario) MCP ile ancak Claude Code yeniden başladıktan sonra kullanılabilir.

## Zayıflıklar → bizim önerimiz

1. İptal, ikram, atık ve adisyon iptali sebep sormuyor, yetki istemiyor → sebep listesi zorunlu, eşik üstünde yönetici onayı ve denetim kaydı.
2. Kalem indirimi geri alınamıyor → indirim kaldırma/değiştirme, kim yaptı izi.
3. Taşıma ve birleştirme onaysız, geri alınamıyor → tek dokunuşla "Geri al" bildirimi.
4. Ödeme alınmış adisyon tek onayla silinebiliyor → ödemesi olan adisyonda iptal engeli ya da iade akışı.
5. Kasa kapanışında beklenen/sayılan farkı yok, kuruş küpürü yok, açık masa engellemiyor → fark gösterimi, kuruş satırı, açık masada zorunlu gerekçe.
6. Kesirli bölmede kalan kuruş dağıtımı belirsiz → kalan kuruşu son pay alır; kişi bazlı bölme.
7. Adisyon ilk üründe sessizce açılıyor → isteğe bağlı kişi sayısı sorusu (raporlarda kişi başı ortalama için).
