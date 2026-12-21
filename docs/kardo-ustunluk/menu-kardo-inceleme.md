# Kardo menü alanı inceleme notları (yalnız okuma)

Kapsam: `venue.kardopos.com` → Menü Yönetimi, Fiyat Versiyonları, Ürün Opsiyonları, Menü Slotları, Ürün Satış Durumu ve bunlardan açılan alt ekranlar.
Yöntem: kendi sekmemde gezinme, pencereleri yalnız alanlarını görmek için açıp İptal/Esc ile kapatma; sayfanın kendi yaptığı GET isteklerinin yanıt **şeklini** (yalnız alan adları) sayfa içinde okuma; sayfanın kendi JS dosyalarında uç nokta listesi, doğrulama iletileri ve durum anahtarlarını arama. Hiçbir şey kaydedilmedi, anahtar çevrilmedi, sürüklenmedi, dosya yüklenmedi/indirilmedi.
REA notu: REA web araçları CDP uç noktası istiyor; bu makinede `127.0.0.1:9222` açık değildi, bu yüzden REA çalıştırılamadı. Aynı bilgiyi (uç nokta listesi, doğrulamalar, seçenek listeleri) tarayıcı içinden, sayfanın zaten yüklediği betiklerde salt-okuma aramasıyla topladım. Ortak REA haritasındaki rota listesi kullanıldı.
Ürün adı, fiyat, kişi verisi yazılmadı; gerektiğinde "örnek ürün" denildi.

Genel kabuk davranışları (her sayfada): başlıkta sayaç (ör. "Menü Yönetimi (9)"), sayfa içi etkileşimli rehber düğmesi ("Rehber · N dk", bitmemiş rehber işareti), "Arşivi Göster" anahtarı (arşivlenenleri listeye katar, yalnız görünüm süzgeci), satır sonunda "…" menüsü (Düzenle / Kopyala / Arşivle — silme yok, arşivleme var), sürükle-bırak tutamağı ile sıralama, ekle/düzenle işlemleri sağdan açılan çekmece (drawer) içinde, altta İptal + Kaydet/Oluştur. Ad alanlarının yanında dil seçici (TR, İngilizce, Rusça, Özbekçe, Lehçe, Romence, Sırpça) → her ad için çeviri (`name_translations`).

---

## 1. Menü Yönetimi — `/products/categories`

### (a) Ekran yapısı
- Başlık + kısa açıklama + rehber düğmesi.
- Görünüm değiştirici: **Liste** | **POS** (POS görünümü `/products/categories/pos?parent=<id>`: kasadaki gibi üstte renkli/baş harfli kök kategori sekmeleri, altında alt kategori satırı, "Yeni Kategori" ve "Yeni Alt Kategori" kutuları, alt kategori kartları, kategori arama).
- **İşlemler** açılır menüsü:
  - Değişiklikleri POS'a Aktar (kasalara menü önbelleğini yeniletme; `POST product_categories/reset_cache`, durum için `GET product_categories/cache_status`)
  - Excel'e Aktar (`GET product_categories/export`, ayrıca `export_prices`)
  - Toplu Fiyat Düzenle → `/products/categories/all-products`
  - Excel ile Toplu Fiyat Güncelleme → `/products/categories/bulk-update-prices`
  - Barkod Etiketleri → `/products/barcode-labels`
  - Tekrarlanan Barkodlar → `/products/recurring-barcodes`
  - Ürün Rapor Grupları → `/products/report-groups`
- **Kategori Ekle** düğmesi; tek arama kutusu "kategori veya ürün ara".
- Kategori ağacı: kök kategoriler ve girintili alt kategoriler (iç içe küme modeli: `lft/rgt/depth`), her satırda sürükleme tutamağı, göz simgesi (POS'ta görünürlük göstergesi) ve "…" menüsü.
- Alt kategoriye tıklayınca `/products/categories/<kategoriId>`: "<Kategori> - Ürünler (n)", "Değişiklikleri POS'a Aktar", **Yeni Ürün**, ürün adı arama, Arşivi Göster; ürün satırları: tutamak, ad, fiyat, göz simgesi, "…" (Düzenle / Kopyala / Arşivle).
- Ürün adına tıklayınca ürün detay sayfası `/products/categories/<kId>/products/<pId>` (aşağıda).

### (b) Alanlar

**Kategori ekle/düzenle çekmecesi**
| Alan | Tür | Zorunlu / doğrulama |
|---|---|---|
| Kategori adı | metin + dil seçici | zorunlu ("Kategori adı" boş olamaz) |
| Yazıcılar | çoklu seçim (işletmenin yazıcıları) | isteğe bağlı |
| Üst Kategori | ağaç seçici, varsayılan "Üst Seviye (Kök)" | — |
| Kategori Tipi | seçim: Ana Ürünler / Ekstralar / Dahil Edilmeyecekler (`main_products`, `extras`, `excluded`) | varsayılan Ana Ürünler |
| Etiket Yazdır | üç durumlu: boş (miras) / Hayır / Evet | — |
| Rapor Grubu | seçim, "Rapor Grubu Yok" dahil | — |
| POS Ekranında Göster | anahtar | — |
| Kategori Fotoğrafı | görsel seç (dosya) | — |
Modelde formda görünmeyen ek alanlar: `available_on_mobile`, `available_on_qr_menu`, `display_on_kiosk`, `course_no` (servis sırası; toplu `POST product_categories/apply_course`), `children_count`.

**Ürün ekle/düzenle çekmecesi** (Yeni Ürün ile Düzenle aynı form)
| Alan | Tür | Zorunlu / doğrulama |
|---|---|---|
| Ürün Adı | metin + dil seçici | zorunlu ("Ürün adı zorunludur") |
| Yazıcılar | çoklu seçim | — |
| Fiyat | metin (ondalık) | zorunlu; geçersiz fiyat iletisi; sıfırdan küçük olamaz |
| Paket Servis Fiyatı | metin (ondalık) | isteğe bağlı (`delivery_price`) |
| Ürün Tipi | seçim: Adet / Kilogram (KG) / Konaklama (`unit`, `weight`, `accommodation`) | varsayılan Adet |
| KDV Grubu | seçim (işletmenin KDV grupları, "—" seçeneği) | — |
| Kategori | ağaç seçici | zorunlu ("Kategori zorunludur") |
| Etiket Yazdır | boş / Hayır / Evet | — |
| Menü Ürünü | anahtar (set/bundle ürün → slot bağlanır) | — |
| Stoka Ekle | anahtar | — |
| Dinamik Fiyatlandırma | anahtar | — |
Modelde formda görmediğim alanlar: `description` (+çeviri), `allergens`, `daily_limits` (nesne), `favorite`, `badge_reward`, `course_no`, `available_on_mobile`, `available_on_qr_menu`, `show_on_pos`, `barcode`, `recipe`, `report_group_id`, `image`, `kiosk_image` (ayrı kiosk görseli; silme uç noktaları var). Bunlar başka ekranlardan (QR menü, kiosk vb.) yönetiliyor olabilir — **belirsiz**.

**Ürün detay sayfası** (kartlı düzen, iki sütun)
- Üst özet: birim rozeti (Adet/KG) + fiyat; **Maliyet → / Brüt Kâr** şeridi (maliyet reçeteden hesaplanıyor; `GET product_costs/<id>` → `cost`, `min_cost`, `max_cost`, `approximate_cost`, `profit`).
- **Fiyat Geçmişi** kartı: her değişiklik tutar + kaynak rozeti ("İlk fiyat" vb.) + tarih (`GET products/<id>/price_history` → `price`, `recorded_at`, `source`).
- **Opsiyonlar** kartı (ürüne özel ek seçenek) + "Opsiyon Ekle" çekmecesi: Malzeme adı, Ek fiyat, Varsayılan anahtarı, Stoklu Ürün (isteğe bağlı stok kalemi bağlama).
- **Ham Maddeler** (reçete) kartı + "Ham Madde Ekle": Stok Kalemi (seçim), Miktar (ondalık, ör. 0,25), Birim (seçim; ürünün ölçü türüne uygun birim zorunlu). Reçete sürümlü: `products/<id>/product_consumables/staged_version` → `recipe_version_number`, `recipe_version_status`, `header_changes`, `line_changes` (taslak reçete → yayın).
- **Ek Barkodlar** kartı + "Ek Barkod Ekle": barkod metni + yanında **rastgele barkod üret** düğmesi (`POST products/generate_barcode`).
- **Görseller** kartı: "Ürün Görseli" (POS ve menü listeleri), kiosk görseli ayrı alan.
- **Zorunlu Opsiyonlar** kartı: işletmedeki zorunlu opsiyon gruplarının listesi, her birinin yanında "Bağlı" anahtarı (ürüne bağla/çöz anında).
- **İsteğe Bağlı Opsiyonlar** kartı: aynı yapı; boşsa "Opsiyonları yönet →" bağlantısı.
- Başlıkta geri oku, kategori adı, "…" (Düzenle / Kopyala / Arşivle).

### (c) Satır işlemleri, toplu işlemler, süzgeç, sıralama, durumlar
- Satır: Düzenle, Kopyala (`POST products/<id>/copy`, `POST product_categories/<id>/copy`), Arşivle (`PATCH …/archive_toggle`); silme ön planda değil.
- Sıralama: sürükle-bırak (kategori `POST product_categories/move`, ağaç yeniden kurma `rebuild`).
- **Toplu ürün işlemleri** (metin anahtarlarından): çoklu seçim → Taşı (hedef kategori seçimi), Arşivle, Arşivden çıkar; "n ürün seçildi" sayacı; merkez (HQ) yönetimli öğeler toplu işlemde atlanır uyarısı. Seçim kipini ekranda tetiklemedim — **nasıl açıldığı belirsiz**.
- Kategori taşıma penceresi: hedef "Kök" ya da başka kategori; alt kategorisi olanlar için uyarı.
- **Toplu Fiyat Düzenle** (`all-products`): tüm ürünler kategori başlıkları altında tablo (Ürün | Barkod | Fiyat | KDV Oranı), fiyat ve KDV hücre içinde düzenlenir, her kategori başlığında "KDV Oranını Güncelle" (kategoriye toplu KDV: `POST product_categories/update_vat_rates`), ad/barkod araması, arşiv anahtarı; set ürünler "Menü" rozetli ve KDV'siz.
- **Excel ile Toplu Fiyat Güncelleme**: Kategori seç → .xlsx sürükle-bırak (en çok 25 MB) → Devam Et (sütun eşleme adımı: `select_excel_fields`, sonra `<kategori>/update_prices`). Ayrı ürün içe aktarma: `import_products`.
- **Barkod Etiketleri**: "Ara ve Seç" veya "Barkod Listesi Yapıştır" sekmeleri, seçilen ürünler listesi, etiket boyutu (A4 çoklu vb.), PDF indir.
- **Tekrarlanan Barkodlar**: aynı barkodu paylaşan ürünleri listeler, düzenleme sayfasına yönlendirir; boş durum iletisi var.
- **Ürün Rapor Grupları**: tablo (Ad | Rapor Türü | Grup Kodu | Ürün Sayısı | İşlemler), Rapor Grubu Ekle, arşiv anahtarı.
- Boş durumlar: her kartta "Henüz … eklenmemiş." tek satır; 404 sayfası "Geri Dön / Ana Sayfaya Dön".

### (d) Davranış notları
- Menü değişiklikleri kasalara otomatik gitmiyor gibi görünüyor: "Değişiklikleri POS'a Aktar" ile önbellek sıfırlanıyor; önbellek durumu sorgulanıyor.
- Kategori tipi "Ekstralar" ve "Dahil Edilmeyecekler" raporlama/ciro ayrımı için (yorum).
- Fiyat değişikliği ürün fiyat geçmişine kaynaklı kaydediliyor.

### (e) API alan şekilleri
- `GET product_categories?page[size]=1000&sort=removed,lft&include=printers,image,kiosk_image` (liste: `id,name,parent_id,lft,rgt,depth,removed,image`).
- `GET product_categories/:id`: `id, restaurant_id, name, name_translations, parent_id, category_type, report_group_id, show_on_pos, available_on_mobile, available_on_qr_menu, display_on_kiosk, print_label, course_no, lft, rgt, depth, children_count, removed, created_at, updated_at`.
- `GET products/:id`: `id, restaurant_id, name, name_translations, description, description_translations, product_category_id, product_pos_type_id, report_group_id, parent_id, price, delivery_price, vat_rate, product_type, bundle, print_label, course_no, available_on_mobile, available_on_qr_menu, badge_reward, add_to_stock, show_on_pos, favorite, dynamic_pricing_enabled, barcode, allergens, daily_limits, recipe, lft, rgt, depth, removed, created_at, updated_at, printers, product_barcodes, image`.
- `GET product_pos_types` (KDV grupları): `id, name, index, vat, vat_group`.
- `GET stock_units`: `id, name, abbr, rate, relative_rate, unit_type, is_base, is_default, relative_stock_unit_id, co_stock_unit_id`.
- Diğer uçlar: `products/:id/barcodes` (POST/DELETE), `products/barcode_search`, `products/recurring_barcodes`, `products/:id/product_items` (set ürünün slotları; CRUD + `move`), `products/:id/product_variant_relations` (opsiyon bağları CRUD), `products/:id/product_consumables` (reçete CRUD), `report_groups` CRUD + `toggle`, `barcode_labels`, `product_categories/remove_demo_resources` (demo veriyi silme).
- Yanıt zarfı: `{ data, meta{code,status,title,detail,pagination}, links }`; sayfalama `page[number]`, `page[size]`.

---

## 2. Fiyat Versiyonları — `/products/price-versions`

### (a) Ekran yapısı
- Açıklama: fiyat değişiklikleri bir taslakta birikir, yayınlanınca bütün kasalara aynı anda geçer.
- Düğmeler: **Ayarlar**, **Fiyat değişikliği ekle** (özellik kapalıyken pasif).
- Bilgi bandı: özellik kapalıysa fiyatların kaydedildiği anda geçtiği, açmak için Ayarlar'a gidilmesi.
- Durum süzgeci: Tümü / Taslak / Zamanlandı / Yayınlanıyor / Yayında / Başarısız.
- Liste sütunları (anahtarlardan): Versiyon (numaralı), Durum, Değişiklik sayısı, Zaman. Boş durum: "henüz versiyon yok, ilk değişiklikle taslak açılır" + saat simgesi.
- Detay sayfası `/products/price-versions/$id`.

### (b) Alanlar
- **Ayarlar çekmecesi**: tek anahtar "fiyatları versiyonla yayınla" + üç maddelik açıklama (ürün formu, şube fiyatları ve Excel toplu güncelleme taslağa yazar; yayınlanınca kasalar menüyü kendiliğinden yeniler, diğer cihazlar bir sonraki açılışta alır; eski paneldeki fiyat alanları ve **opsiyon fiyatları** versiyona girmez, hemen geçer).
- **Fiyat değişikliği ekle çekmecesi** (metin anahtarlarından; özellik kapalı olduğu için açamadım): ürün seçici, şube seçici, canlı fiyatlar gösterimi, hedef: kendi fiyatı / şube fiyatı, Fiyat, Paket servis fiyatı, "miras al" yer tutucusu (şube boş bırakırsa merkez fiyatını alır), geçersiz fiyat iletisi.
- **Yayınla penceresi**: "Şimdi yayınla" ya da "Zamanla" (tarih + saat + dakika; ileri bir zaman zorunlu, en çok N gün sonrası), özet "n değişiklik bütün kasalara birlikte geçer (m şube fiyatı)".
- **Yayın öncesi denetimler (etki analizi)**: son N günün satışlarıyla ciro etkisi tahmini; kendi işletmenin fiyatı değişmiyorsa bildirim; başka şubelerin etkilenmesi uyarısı; "büyük değişiklik" (large_change) uyarısı. Uç: `GET price_versions/:id/impact`.

### (c) Satır işlemleri / süzgeç
- Versiyon üzerinde: Yayınla, Şimdi yayınla, Zamanlamayı kaldır (`unschedule`), Taslağı at (`discard`, onaylı), kalem silme (`DELETE price_versions/:id/items/:id`), kalem arama.
- Detayda kalem satırı: ürün, kapsam (temel / şube), canlı (önceki) → yeni fiyat, paket servis fiyatı, ekleyen kişi, miras bilgisi.
- Kapsam sekmeleri: temel fiyatlar / şubeler.

### (d) Davranış notları
- Kapalıyken: fiyat kaydedildiği anda kasaya gider (bizdeki gibi).
- Açıkken: her fiyat girişi tek bir açık taslağa düşer (`GET price_versions/draft`, `POST price_versions/draft/items`), yayınlanana kadar hiçbir kasaya gitmez.
- Zaman, şube ve kanal: zaman kuralı **yalnız yayın anı** (saat aralığına göre fiyat değil; o ayrı "Happy Hour/Süreli indirim" sayfalarında). Şube bazlı fiyat var (merkez/şube kalıtımı). Kanal ayrımı yalnız salon fiyatı + paket servis fiyatı ikilisi.
- Ürün bazında versiyon geçmişi: `GET price_versions/product_history`.

### (e) API
`GET price_versions`, `GET price_versions/:id`, `GET price_versions/draft`, `POST price_versions/draft/items`, `GET price_versions/:id/items`, `DELETE price_versions/:id/items/:id`, `PATCH price_versions/:id`, `DELETE price_versions/:id`, `POST price_versions/:id/publish`, `POST price_versions/:id/unschedule`, `GET price_versions/product_history`, `GET price_versions/:id/impact`, `GET|PATCH price_versions/setting`. Versiyon alanları (anahtarlardan): numara, durum (`draft|scheduled|publishing|published|failed`), `effective_at` (zamanlanan an), `published_at`, oluşturan, kalemler (ürün, şube, eski/yeni fiyat, paket fiyatı, miras). Tam yanıt şekli görülmedi (veri yok).

---

## 3. Ürün Opsiyonları — `/products/product-variants`

### (a) Ekran yapısı
- Başlık sayaçlı; üstte "Aktif" / "Arşivlenenler dahil" geçişi, **Opsiyon Ekle**.
- Sekmeler: Tümü / Zorunlu / Opsiyonel.
- Tablo: Ad (sıralanabilir) | Seçim (Tekli/Çoklu rozet) | Tür (Zorunlu/Opsiyonel rozet) | Min / Maks | İşlemler (reçete simgesi "Reçeteleri yönet" + "…" Düzenle / Kopyala / Arşivle).
- Detay `/products/product-variants/$id`: başlık + müşteriye gösterilen soru metni; "Bu seçim grubunu kullanan ürünler" kartı (ürün bağlantıları); her öğe için ayrı **reçete kartı** ("+" ile malzeme ekle; boş durum "Henüz malzeme yok").

### (b) Alanlar — "Yeni Ürün Opsiyonu" çekmecesi
| Alan | Tür | Zorunlu / doğrulama |
|---|---|---|
| Grup Türü | radyo kartı: Zorunlu (en az bir seçim şart) / Opsiyonel (atlanabilir) | varsayılan Zorunlu |
| Gösterim Adı | metin + dil (ör. "Boyut") | zorunlu ("Opsiyon adı zorunludur") |
| Opsiyon Adı (müşteriye soru) | metin + dil (ör. "Boyutunuzu seçin") | — |
| Seçim Durumu | Tekli Seçim / Çoklu Seçim (`single`, `multi`) | zorunlu |
| Minimum Seçim Sayısı | sayı (yalnız Çoklu'da görünür), varsayılan 1 | maks < min olamaz |
| Maksimum Seçim Sayısı | sayı (yalnız Çoklu'da) | maks ≥ min |
| Öğeler (Öğe Ekle ile tekrarlı satır) | her satır: sürükle tutamağı, Sil, Öğe Adı (+dil), Ek Fiyat (0.00), Varsayılan Seçim anahtarı, Aktif anahtarı | öğe adı ve fiyat zorunlu |
- Öğe reçetesi "Malzeme ekle" çekmecesi: Stok ürünü, Miktar, Birim, **"Aynı opsiyonun tüm öğelerine uygula"** anahtarı.

### (c) İşlemler
- Grup: Düzenle, Kopyala (`clone`), Arşivle, etkin/pasif (`toggle`), sıralama (`move`), öğe etkin/pasif (`product_variant_items/:id/toggle`), öğe etkinliğini ürün bazında geçersiz kılma (`override_activity`, `variant_item_override`).
- Ürüne bağlama iki yönlü: ürün detayındaki Zorunlu/İsteğe bağlı opsiyon kartlarındaki "Bağlı" anahtarları ya da `product_variant_relations`.

### (d) Davranış notları
- Opsiyon grubu ile set slotu **aynı tablo** (`product_variants`), `kind` alanıyla ayrılıyor.
- `allow_duplicates` (aynı öğe birden çok kez), `source_category_id` (öğeleri bir kategoriden otomatik doldurma) opsiyonlarda da modelde var.
- Opsiyon fiyatları fiyat versiyonuna girmez, hemen geçer.

### (e) API
- `GET product_variants`: `id, name, detail, restaurant_id, name_translations, detail_translations, selection_type, kind, source_category_id, required, min, max, allow_duplicates, course_no, order, removed, created_at, updated_at`.
- `GET product_variants/:id?include=product_variant_items,product_variant_items.variant_item_override`: yukarıdakiler + `product_variant_items[ id, name, name_translations, product_id, additional_price, default, active, order, removed ]`.
- Uçlar: `POST/PUT/DELETE product_variants`, `PATCH …/toggle`, `POST …/clone`, `POST product_variants/move`, `POST product_variants/override_activity`, `PATCH product_variant_items/:id`, `PATCH …/toggle`, `product_variant_items/:id/variant_consumables` CRUD.

---

## 4. Menü Slotları — `/products/bundle-slots`

### (a) Ekran yapısı
- Açıklama: set (bundle) ürünlerde kullanılan slot tanımları. Arşivi Göster, **Slot Ekle**.
- Tablo: tutamak | Ad | Bileşenler (n ürün) | Min / Maks | Tekrar Seçim (Evet/Hayır) | Durum (Aktif rozet) | İşlemler (göz = detay, "…" Düzenle / Kopyala / Arşivle).
- Detay `/products/bundle-slots/$id`: başlık + açıklama, özet rozetleri (n ürün, min/maks, tekrar seçim, aktif), "Bileşenler" kartı (ürün adı + ek fiyat), "Bileşenleri yönet".

### (b) Alanlar — "Yeni Menü Slotu" çekmecesi
| Alan | Tür | Zorunlu / doğrulama |
|---|---|---|
| Ad | metin + dil (ör. "Ana Yemek") | zorunlu |
| Açıklama | metin + dil | isteğe bağlı |
| Kaynak Kategori | seçim; "Manuel bileşenler" varsayılan. Kategori seçilirse bileşenler o kategorideki ürünlerden otomatik oluşur | — |
| Minimum / Maksimum Seçim Sayısı | sayı (number), varsayılan 1/1 | maks ≥ min |
| Aynı bileşen birden fazla kez seçilebilsin | anahtar | — |
| Bileşenler (Bileşen Ekle ile tekrarlı) | her satır: tutamak, Sil, Bileşen Ürünü (ürün seçici), Ek Fiyat, Aktif | bileşen ürünü zorunlu; ek fiyat geçerli sayı |

### (c) İşlemler
Düzenle, Kopyala, Arşivle, sürükle-bırak sıralama, bileşen bazında aktif/pasif.

### (d) Davranış
- Slot = `product_variants` kaydı (`kind` slot türü); bileşen = `product_variant_items` (`product_id` + `additional_price`).
- Set ürün: ürün formunda "Menü Ürünü" anahtarı (`bundle=true`); slotlar ürüne `products/:id/product_items` ile bağlanıyor (sıralanabilir). Toplu fiyat ekranında set ürün "Menü" rozetli.
- Raporlarda ayrı "set bileşen satışları" raporu var (`reports/bundle-item-sales`).

### (e) API
`GET product_variants/:id?include=product_variant_items,product_variant_items.variant_item_override`; `products/:id/product_items` CRUD + `move`.

---

## 5. Ürün Satış Durumu (tükendi) — `/products/sold-outs`

### (a) Ekran yapısı
- Açıklama: bugün tükenen ürün/opsiyonu satışa kapat, gelince geri aç; kapatma **gün sonunda kendiliğinden kalkar**; kasa ve QR menü aynı listeyi görür.
- Sekmeler: **Ürünler** / **Opsiyonlar** (`?tab=options`).
- Arama: "ürün veya opsiyon ara"; anahtar: **Yalnızca satışa kapalılar**.
- Liste: kategori yolu başlıkları ("ÜST › ALT" büyük harf), satır: ad | durum rozeti (Satışta / Kapalı) | düğme "Satışa kapat" ya da "Satışa aç". Opsiyonlar sekmesinde grup adı başlığı altında öğeler.
- Kapalı satırda "ne zamandan beri" bilgisi (`since`).

### (b) Alanlar — kapatma penceresi (metin anahtarlarından; düğmeye basmadım)
- Başlık "<ürün> neden satışa kapatılıyor?", sebep **isteğe bağlı**: Malzeme gelmedi / Bitti / Makine arızası / Birleşik menü / Kalıcı kapalı; ayrıca "Sebep belirtmeden kapat". Açıklama: genel merkezin "bugün satışa kapalı ürünler" raporu sebebe göre gruplar.
- Süre alanı yok: kapanış her zaman gün sonuna kadar.

### (c) Süzgeç / durumlar
- Boş durumlar: kapatılabilecek ürün yok; opsiyon grubu yok; aramaya uyan yok; bugün kapalı bir şey yok. Hata: yüklenemedi / kapatılamadı / açılamadı.
- Kategorisiz ürünler "Kategorisiz" başlığında.

### (d) Davranış
- Gün sonu otomatik sıfırlama (sayfa metni açıkça söylüyor).
- Şube bazlı: kayıtlar işletme (restoran) kapsamında; merkez raporu şubeleri topluyor. Şube seçici ekranda yok.
- Ürün ve opsiyon öğesi ayrı ayrı kapatılabiliyor.

### (e) API
- `GET products?page[size]=1000&sort=lft&include=children`, `GET product_categories?…&sort=order`.
- `GET|POST product_sold_outs`, `DELETE product_sold_outs/:id`.
- `GET|POST variant_item_sold_outs`, `DELETE variant_item_sold_outs/:id`.
- Kayıt alanları (anahtarlardan): ürün/öğe kimliği, sebep (`not_delivered|sold_out|machine_fault|merged_menu|closed_permanently`), başlangıç zamanı. Tam şekil görülmedi (kayıt yok).

---

## Açılamayan / belirsiz
- Tüm beş sayfa açıldı; giriş/PIN ekranına düşülmedi.
- Fiyat versiyonu ekleme çekmecesi: özellik kapalı olduğu için düğme pasifti; alanlar yalnız metin anahtarlarından çıkarıldı.
- Satışa kapat penceresi: tıklama anında kayıt riski nedeniyle açılmadı; alanlar metin anahtarlarından.
- Ürün formunda görünmeyen model alanlarının (alerjen, günlük limit, favori, açıklama, kiosk görseli, servis sırası) hangi ekranda düzenlendiği belirsiz (muhtemelen QR menü/kiosk sayfaları veya eski panel).
- Toplu ürün seçim kipinin nasıl açıldığı görülmedi (metinlerde var).
- Ürün formundaki "Dinamik Fiyatlandırma" ve "Menü Ürünü" anahtarlarının açınca gösterdiği ek alanlar görülmedi (anahtar çevirmedim).
- Form alanlarında uzunluk sınırı (maxLength) DOM'da tanımlı değildi; yalnız zorunluluk ve sayı doğrulamaları bulundu.
