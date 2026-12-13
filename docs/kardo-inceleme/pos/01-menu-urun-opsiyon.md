# 01 · Menü yönetimi, ürün, opsiyon, menü slotu

Kaynak: `/products/categories`, `/products/categories/pos`, ürün detay sayfası, `/products/product-variants`, `/products/bundle-slots`. Yalnız Chrome ile incelendi. Düzenleme diyaloğu açılıp "İptal/Esc" ile kapatıldı.

## Menü ağacı
- İki görünüm var. **Liste** (sürükle-bırak sıralı ağaç): kategori, alt kategori ve ürün; her satırda göz (POS'ta göster/gizle) ve "…" işlem menüsü. **POS görünümü**: kategorinin satış ekranındaki ızgarasını gösteriyor, üst kategori `parent` parametresiyle seçiliyor.
- Üst düzeyde "Kategori Ekle", "İşlemler" (toplu işlemler) ve "Kategori veya ürün ara…". Arşiv anahtarı var; silme yerine arşivleme kullanılıyor.
- Kategori sayfasında **"Değişiklikleri POS'a Aktar"** düğmesi var. Menü değişiklikleri POS'a anında gitmiyor, elle yayınlanıyor (taslak/yayın modeli).

## Ürün detay sayfası (kartlar)
- Başlık alanında ad, kategori, birim ("Adet") ve fiyat var. Maliyet ve brüt kâr kartında maliyet stok reçetesinden geliyor.
- **Fiyat geçmişi** kartında her fiyat değişikliği tarihiyle görünüyor ("İlk fiyat").
- **Opsiyonlar** (ekstra, sos vb.) ürüne bağlanıyor.
- **Ham maddeler (reçete):** satışta stoktan düşülecek kalemler.
- **Ek barkodlar:** bir ürüne birden çok barkod.
- **Görseller:** POS, kiosk ve müşteri menüsü için ürün görseli.
- **Zorunlu opsiyonlar** ve **isteğe bağlı opsiyonlar** iki ayrı kartta, her birinde "Bağlı" anahtarı var.
- "İşlemler" menüsünde Düzenle, Kopyala ve Arşivle var.

## Ürün düzenleme formu alanları
Çok dilli ürün adı (dil sekmesi), **yazıcılar** (çoklu seçim; ürün hangi yazıcıya/KDS'e gidecek), fiyat, **paket servis fiyatı** (ayrı kanal fiyatı), ürün tipi (Adet / Kilogram / Konaklama), **KDV grubu** (%0/%1/%10/%20 ya da özel), kategori, etiket yazdır (evet/hayır), **menü ürünü** (bundle), stoğa ekle, **dinamik fiyatlandırma**.

## Ürün opsiyonları (seçenek grupları)
Liste sütunları: ad, seçim (tekli/çoklu), tür (zorunlu/opsiyonel), min/maks adet. Zorunlu ve opsiyonel filtreleri var. Detay sayfasında seçenek öğeleri (`/products/product-variants/:id`) bulunuyor.

## Menü slotları (set menü bileşenleri)
Sütunlar: ad, bileşenler (ürün sayısı), min/maks, **tekrar seçim** (aynı ürün iki kez seçilebilir mi), durum. Menü ürünü slotlardan oluşuyor; örnek: "1 ana yemek + 1 içecek".

## İşletme ayarlarıyla bağı (bkz. 06)
- "Menü ürünlerini yazdırmada tek satırda birleştir"
- "distribute options across quantity": opsiyonların adet başına dağıtılması
- "Ürün eklendikten sonra ürün detayında kalma opsiyonu"
- **Mutfak yönlendirme (KDS):** menü bileşenleri kendi mutfaklarına ayrı kart olarak gidiyor.

## Zayıf yanlar
- Taslak ve yayın ayrımı var ama yayın düğmesi kategori sayfasında; neyin yayınlanmadığını gösteren bir fark ekranı görünmüyor.
- Porsiyon (yarım/tam) ayrı bir kavram değil; opsiyonla ya da ayrı ürünle çözülüyor.
- Paket servis fiyatı tek alan. Kanal başına (salon, paket, platform) fiyat listesi yok.
- Opsiyon fiyatlarının kanal bazında farklılaşması görünmüyor.

## Biz nasıl daha iyi yaparız
- **Kanal başına fiyat listesi:** salon, paket, gel-al ve her platform için ayrı fiyat; varsayılan kalıtımla.
- **Porsiyonu birinci sınıf kavram yapmak:** porsiyon başına fiyat, reçete katsayısı ve barkod.
- **Yayın öncesi fark ekranı** ve zamanlanmış yayın ("yarın 06:00'da yeni menü").
- Opsiyon grubunda koşullu kurallar ("A seçilirse B grubu açılır"), öğe başına stok ve tükendi durumu.
- Menü slotunda slot başına fiyat farkı ("premium içecek +20 ₺") ve varsayılan seçim.
