# Kardo'da açılan deneme kayıtları (birleşik liste)

Kural: adı "DENEME - SİL" ile başlar. HİÇBİRİ silinmedi, arşivlenmedi, onaylanmadı, kimseye gönderilmedi; silme için Onur'a ayrıca sorulacak.
Saatler Türkiye saatiyle, 13 Aralık 2026 gecesi. Kaynak: her ajanın kendi günlüğü (yeni-panel/99-deneme-*.md); bu dosya onların birleşimidir.

## Önce bunlara bak: istemeden oluşan veya canlı kullanımı etkileyebilecek kayıtlar

| # | Ne | Nerede | Neden önemli | Öneri |
|---|---|---|---|---|
| 1 | Açık adisyonda (Adisyon 1) bir kalem "silindi" durumunda | Muhasebe › Adisyonlar › adisyon detayı | Büyük olasılıkla (çıkarım, kesin değil) eski paneldeki menü dışı sayfa taraması yaptı: eski panelin hesap detayında her kalemin yanında onay sormayan, düz bağlantı olan bir "silindi işaretle / geri al" simgesi var ve tarama bu bağlantıyı bir kez açtı. Onur'un bunu satış ekranında kendisinin silmiş olması da mümkün; panel kimin sildiğini ayırt ettirmiyor. | Onur bakıp söylesin; istenirse aynı satırdaki "Kalemi geri al" ile tek tıkla geri alınır. Ben dokunmadım. |
| 2 | DENEME - SİL Adisyon Şablon ve DENEME - SİL Mutfak Şablon "Aktif" | POS Ayarları › Fiş Şablonları | Türlerinin tek şablonu oldukları için otomatik etkin oldular, Sil pasif. İçerikleri fabrika ayarı (hiç kaydedilmedi), ama adisyon ve mutfak fişi artık bu şablonla basılıyor olabilir. | Onur bir deneme fişi basıp baksın; istemezse Kardo desteğinden silinmesini isteyebilir. |
| 3 | DENEME - SİL Şablon (Rapor Fişi) "Aktif", alt metninde "DENEME" yazıyor | POS Ayarları › Fiş Şablonları | Gün sonu / rapor fişinin altında "DENEME" satırı çıkabilir. | Alt metin kapatılsın veya şablon silinsin. |
| 4 | DENEME - SİL Sabit Maliyet | Muhasebe › Sabit Maliyetler | Aylık, ayın 1'i: ilk kez 1 Ocak'ta DENEME - SİL Tedarikçi adına tutarsız bir alış faturası açması bekleniyor (ilişki turunda henüz fatura üretmediği görüldü). | 1 Ocak'tan önce silinsin/arşivlensin. |
| 5 | Bugünün sayım kartları: Ana Depo ve DENEME - SİL Depo | Stok › Stok Kartları | "Yeni Sayım" form sormadan tüm depolar için kart açtı. Ana Depo kartı boş; DENEME Depo kartında 1 kg sayım girildi (-1 fark). İkisi de eşitlenmedi, stok değişmedi. | Kartlar silinsin/arşivlensin; "Stokları Eşitle"ye basılmasın. |
| 6 | Adsız operasyon anketi oturumu | Personel › Operasyon Anketleri | "Yeni Anket" form sormadan oturum açtı. Soru yok, yanıt yok, kimseye gitmedi. | Arşivlensin. |
| 7 | DENEME - SİL KDS (Mutfak Ekranı türü yazıcı), DENEME - SİL Yazıcı | POS Ayarları › Yazıcılar | Ürün yönlendirmesinde ve mutfak ekranı akışında seçenek olarak görünür. | Arşivlensin. |
| 8 | DENEME - SİL İndirim Türü (%1), DENEME - SİL KDV (%0), DENEME - SİL Not, DENEME - SİL Bölüm/Masa | POS ve muhasebe ayarları | Satış ekranında seçilebilir durumda; aktif/pasif anahtarları yok. | Satış başlamadan silinsin/arşivlensin. |
| 9 | DENEME - SİL Hammadde stok durumu | Stok › Stok Durumu | Şu an Ana Depo'da 0, DENEME - SİL Depo'da 2 kg (atık kaydı Ana Depo'dan düşmüştü, 1 kg girişle sıfırlandı). | Ürün silinince kapanır. |

Ayrıca kaydedilmeden geri alınan iki dokunuş: POS Onayları ayarında bir anahtar açılıp kaydedilmeden kapatıldı; DENEME - SİL Ürün fiyatı 1→2→1 yapıldı. Kalıcı etkileri yok.

## Eski panel (kardopos.com/isletme)

| sayfa | kayıt adı | saat | not |
|---|---|---|---|
| Stok › Stoklu Ürün Kategorileri | DENEME - SİL Kategori | 03:14 | Kaydet sonrası listeye döner, üstte yeşil "başarıyla oluşturuldu" şeridi; satırda sürükleme tutamağı, kalem (düzenle) ve çarpı (sil/arşiv) simgeleri |

## Yeni panel — POS menü

| sayfa | kayıt adı | saat | not |
|---|---|---|---|
| Menü Yönetimi (/products/categories) | DENEME - SİL Menü Kategori | 03:24 | kök kategori, tip Ana Ürünler, POS Ekranında Göster kapalı açıldı |
| Menü Yönetimi › kategori detayı › Yeni Ürün | DENEME - SİL Ürün | 03:25 | DENEME - SİL Menü Kategori içinde, fiyat 1, Adet, KDV yok, Stoka Ekle/Menü Ürünü/Dinamik kapalı |
| Ürün detayı › ⋯ › Kopyala | DENEME - SİL Ürün - Kopya | 03:26 | Kopyala onay sormadan anında kopya oluşturdu ('Ürün kopyalandı') |
| Ürün detayı › Opsiyonlar › Opsiyon Ekle | DENEME - SİL Ekstra | 03:27 | DENEME - SİL Ürün'e bağlı ürün opsiyonu, ek fiyat 0, stoklu ürün DENEME - SİL Hammadde 1 kg |
| Ürün detayı › Ham Maddeler › Ham Madde Ekle | reçete satırı: DENEME - SİL Hammadde 1 kg (DENEME - SİL Ürün içinde) | 03:28 | 'Ham madde eklendi' |
| Kategori detayı › ⋯ › Düzenle | DENEME - SİL Ürün - Kopya (düzenlendi) | 03:30 | Menü Ürünü açıldı, kaydedildi ('Ürün güncellendi'); listede 'Menü' rozeti |
| Ürün detayı (Menü Ürünü) › Menü Slotları › Yeni Slot | DENEME - SİL Slot | 03:30 | manuel bileşen: DENEME - SİL Ürün, ek fiyat 0, min 1 max 1; 'Menü slotu oluşturuldu' (ürüne otomatik bağlanmadı) |
| Ürün detayı (Menü Ürünü) › Menü slotu ekle | DENEME - SİL Slot → DENEME - SİL Ürün - Kopya'ya bağlandı | 03:31 | 'Menü slotu eklendi' |
| Ürün Opsiyonları (/products/product-variants) › Opsiyon Ekle | DENEME - SİL Opsiyon (öğe: DENEME - SİL Öğe) | 03:32 | Zorunlu, Çoklu Seçim, min 1 max 1, öğe ek fiyat 0 aktif; 'Ürün opsiyonu oluşturuldu' |
| Ürün Opsiyonu detayı › öğe kartı › + (Malzeme ekle) | DENEME - SİL Öğe reçetesi: DENEME - SİL Hammadde 1 kg | 03:33 | 'Malzeme eklendi' |
| Ürün detayı › Zorunlu Opsiyonlar › Bağlı anahtarı | DENEME - SİL Opsiyon → DENEME - SİL Ürün'e bağlandı | 03:34 | 'Opsiyon bağlandı' (anında, onaysız) |
| Personel Ürün Puanları (/products/staff-points) › satır içi puan alanı | DENEME - SİL Ürün: kaç puanla ücretsiz = 1 | 03:35 | Tab ile otomatik kayıt, 'Güncellendi' |
| Personel Ürün Puanları › Personel alabilir mi anahtarı | DENEME - SİL Ürün: açık | 03:36 | anında kayıt, 'Güncellendi'; Kategoriye Uygula penceresi açılıp İptal edildi |
| Menü Yönetimi › POS görünümü › Yeni Alt Kategori | DENEME - SİL Alt Kategori (üst: DENEME - SİL Menü Kategori) | 03:37 | POS Ekranında Göster kapatıldı; 'Kategori oluşturuldu' |
| Toplu Fiyat Düzenle (/products/categories/all-products) › satır içi fiyat | DENEME - SİL Ürün fiyatı 1→2→1 | 03:38 | odak çıkınca anında kayıt, alan yanında yeşil tik; geri 1'e alındı |
| Ürün Rapor Grupları (/products/report-groups) › Rapor Grubu Ekle | DENEME - SİL Rapor Grubu | 03:39 | Rapor Türü: Ürün Sayısı, Grup Kodu boş; 'Rapor grubu oluşturuldu' |

## Yeni panel — POS satış ayarları

| sayfa | kayıt adı | saat | not |
|---|---|---|---|
| Bölümler / Masalar | DENEME - SİL Bölüm | 03:23 | Bölüm Ekle çekmecesi; varsayılan 5×10 ızgara ile listenin başına geldi |
| Bölüm detayı (DENEME - SİL Bölüm) | DENEME - SİL Masa | 03:24 | Masa Ekle çekmecesi; durum 'Boş' |
| Kampanyalar | DENEME - SİL Kampanya | 03:28 | tarih aralığı bugün 00:00–01:00 (geçmişte kalan pencere, fiilen etkisiz); formda aktif/pasif anahtarı yok |
| Kampanya detayı | DENEME - SİL Koşul | 03:30 | kampanya koşulu; birincil ve ikincil ürün yalnız DENEME - SİL Ürün, indirim tutarı 1 |
| Happy Hour | DENEME - SİL Happy Hour | 03:32 | yalnız DENEME - SİL Ürün, %1; tarih 13–14 Ara, gün yalnız Salı (aralıkta Salı yok → fiilen etkisiz); aktif anahtarı yok |
| Süreli İndirimler | DENEME - SİL Süreli İndirim | 03:34 | yalnız DENEME - SİL Ürün, %1; dönem bugün 00:00–01:00 (geçmiş pencere); aktif anahtarı yok |
| İndirim Türleri | DENEME - SİL İndirim Türü | 03:45 | Yüzde, miktar 1; aktif/pasif anahtarı yok |
| Ön Tanımlı Notlar | DENEME - SİL Not | 03:55 | aktif/pasif anahtarı yok |

## Yeni panel — Cihaz, yazıcı, fiş şablonu

| sayfa | kayıt adı | saat | not |
|---|---|---|---|
| Yazıcılar (/pos-settings/printers) | DENEME - SİL Yazıcı | 03:25 | Tür Yazıcı, Termal Fiş, USB, bağlantı adı 'DENEME', 48 karakter |
| Fiş Şablonları (/pos-settings/receipt-templates) | DENEME - SİL Şablon | 03:27 | Tür: Rapor Fişi (Adisyon yerine bilerek rapor türü seçildi, canlı adisyon baskısını etkilemesin diye). Oluşturulunca sağ üstte 'Aktif' rozetiyle geldi — Onur kontrol etsin |
| Fiş Şablonları editörü | DENEME - SİL Şablon (düzenleme) | 03:28 | Alt Metinler açıldı, satıra 'DENEME' yazıldı, kaydedildi |

## Yeni panel — Ek tur: KDS, numaratör, adisyon ve mutfak şablonu

| sayfa | kayıt adı | saat | not |
|---|---|---|---|
| Yazıcılar (/pos-settings/printers) | DENEME - SİL KDS | 03:49 | Tür: Mutfak Ekranı (KDS); başka alan yok |
| Numaratör Ekranları (/pos-settings/order-status-boards) | DENEME - SİL Numaratör | 03:49 | Tema Mavi/Turuncu (varsayılan), süre 10 dk, ses açık, Aktif KAPALI olarak kaydedildi |
| Fiş Şablonları (/pos-settings/receipt-templates) | DENEME - SİL Adisyon Şablon | 03:51 | Tür Adisyon Fişi; oluşunca 'Aktif' rozetli (türün tek şablonu) — canlı adisyon baskısını etkileyebilir; editörde Kaydet'e basılmadı |
| Fiş Şablonları (/pos-settings/receipt-templates) | DENEME - SİL Mutfak Şablon | 03:53 | Tür Mutfak Fişi; 'Aktif' rozetli oluştu (türün tek şablonu) — canlı mutfak fişini etkileyebilir; editörde Kaydet'e basılmadı |

## Yeni panel — Personel

| sayfa | kayıt adı | saat | not |
|---|---|---|---|
| Personel Rolleri (/settings/staff-roles) | DENEME - SİL Rol | 03:27 | Anasayfa + Satış Raporları menü yetkisi açık; varsayılan 3 işlem yetkisi açık kaldı. Sonra düzenlendi: Ciro eklendi (3 menü yetkisi). Silinmedi. |
| Personel Görevleri (/staff/tasks) | DENEME - SİL Görev | 03:35 | Her Gün 09:00, Hedef Rol Tabanlı → yalnızca DENEME - SİL Rol (0 personel); acil/yanıt/fotoğraf kapalı; kimseye gitmez. Silinmedi. |
| Anket Soruları (/staff/restaurant-questionnaires) | DENEME - SİL Soru | 03:37 | Ağırlık 1 (varsayılan). Personel seçimi/gönderim yok. Silinmedi. |
| Operasyon Anketleri (/staff/questionnaires) | (adsız) anket oturumu — başlık 'Anket Detayı — <bugünün tarihi>' | 03:38 | KASITSIZ: 'Yeni Anket' formsuz, tek tıkla anında oturum oluşturdu (toast 'Yeni anket başlatıldı'); ad verilemiyor, DENEME adı konamadı. Personel seçimi/gönderim yok. Soru yok (0), yanıt verilmedi. Silinmedi/arşivlenmedi — Onur'un arşivlemesi gerekebilir. |

## Yeni panel — Muhasebe kayıtları

| sayfa | kayıt adı | saat | not |
|---|---|---|---|
| Ürün KDV Oranları (/accounting/product-pos-types) | DENEME - SİL KDV | 03:26 | yalnızca Ad dolu; vergi oranı ve POS sırası boş bırakıldı |
| Ürün KDV Oranları | DENEME - SİL KDV (düzenleme) | 03:27 | Vergi Oranı 0 yapıldı, kaydedildi; Sil onayı açılıp İptal edildi |
| Sabit Maliyetler (/accounting/fixed-costs) | DENEME - SİL Sabit Maliyet | 03:29 | tedarikçi DENEME - SİL Tedarikçi; Aylık, Değişken fiyat (tutar yok), ayın 1. günü; sözleşme yüklenmedi |

## Yeni panel — Cari ve fatura

| sayfa | kayıt adı | saat | not |
|---|---|---|---|
| Tedarikçiler (/accounting/suppliers) | DENEME - SİL Tedarikçi | 03:24 | yalnız Ad dolduruldu; bildirim 'Tedarikçi oluşturuldu' |
| Tedarikçi detayı > Cari Hareketler > Yeni Gider Faturası | DENEME-SIL-001 (Alış/Gider faturası, DENEME - SİL Tedarikçi, 1 kalem DENEME - SİL Hammadde, miktar 1, birim fiyat 1, KDV %0, toplam 1) | 03:25 | formda taslak seçeneği yok; kayıt 'Fatura oluşturuldu'; Onay sütunu boş (onaylanmadı); stok miktarına etki edip etmediği ayrıca kontrol edilecek |
| Müşteri İşletmeler (/accounting/invoice-customers) | DENEME - SİL Müşteri İşletme | 03:28 | yalnız Ad; toast 'Müşteri oluşturuldu' |
| Müşteri İşletme detayı > Cari Hareketler > Yeni Gelir Faturası | DENEME-SIL-002 (Satış/Gelir, Satış Faturası, DENEME - SİL Müşteri İşletme, kalemsiz, Genel Toplam 1) | 03:29 | Fatura No zorunlu; kalemsiz kaydedilebildi; taslak (Onay boş) |
| Etiketler (/accounting/tags) | DENEME - SİL Etiket | 03:35 | Yön varsayılan 'Gelir ve Gider', renk varsayılan yeşil; toast 'Etiket oluşturuldu.' |
| Cari Hesap / Müşteriler (/customers) | DENEME - SİL Müşteri — AÇILMADI | 03:35 | Telefon zorunlu ('Telefon zorunludur'); kural gereği kaydedilmedi, form İptal edildi |

## Yeni panel — Stok

| sayfa | kayıt adı | saat | not |
|---|---|---|---|
| Stoklu Ürünler (/stock/stock-items) | DENEME - SİL Hammadde | 03:24 | kategori DENEME - SİL Kategori, birim kg, tip Hammadde |
| Depolar (/warehouses) | DENEME - SİL Depo | 03:24 | Satış Deposu anahtarı kapalı |
| Stok Birimleri (/stock/stock-units) | DENEME - SİL Birim | 03:26 | kısaltma dsb, temel birim Adet; ilk kayıtta oran yanlışlıkla 11 oldu, aynı dakikada düzenlenip 1 yapıldı |
| Stoklu ürün detayı › Maliyet Geçmişi | DENEME - SİL Hammadde için maliyet kaydı (1, kg) | 03:27 | test ürününe bağlı alt kayıt |
| Stoklu Ürünler (/stock/stock-items) | DENEME - SİL Yarı Mamül | 03:29 | tip Yarı Mamül, birim adet; reçete alanı paket dışı (kilitli), reçete eklenemedi |
| Stok Girişi (/stock/stock-inputs) | DENEME - SİL Hammadde için stok girişi, 1 kg, Ana Depo | 03:33 | tedarikçi/marka/fatura no boş; ilk deneme kaydedilmedi (form kapandı) |
| Depo Transferleri (/warehouse-transactions/new) | Transfer: DENEME - SİL Hammadde 1 kg, Ana Depo → DENEME - SİL Depo, açıklama "DENEME - SİL Transfer" | 03:34 | Faturalı anahtarı KAPALI; listede çıkan 'Faturalandır' düğmesine basılmadı |
| Stok Kartları | Günlük sayım kartları (13 Ara 2026): DENEME - SİL Depo **ve Ana Depo** | 03:36 | "Yeni Sayım" formsuz, tek tıkla tüm depolar için bugünün kartını açtı (bildirim "Bugünün stok kartları oluşturuldu"). Ana Depo kartı istemeden oluştu; doldurulmadı, eşitlenmedi, silinmedi/arşivlenmedi. Adı "DENEME - SİL" ile başlamıyor — Onur'a bildirilmeli. |
| Atık Ürünler | DENEME - SİL Hammadde 1 kg, açıklama "DENEME - SİL Atık" | 03:39 | Formda depo alanı yok; hangi depodan düştüğü Stok Durumu'nda kontrol edildi (aşağıya bkz. 07-stok.md). |

## Yeni panel — İlişki doğrulama turu (yalnız deneme kayıtları üzerinde hareket)

| sayfa | kayıt adı | saat | not |
|---|---|---|---|
| Stok Durumu (/stock/stock-statuses) › Düzenleme Modu | DENEME - SİL Hammadde, depo DENEME - SİL Depo: miktar 1 kg → 2 kg | 03:50 | satır içi alan + ✓; toast 'Stok güncellendi'; yalnız bu depo/ürün |
| Stok Girişi (/stock/stock-inputs) › Stok Girişi Ekle | DENEME - SİL Hammadde 1 kg → Ana Depo (tedarikçi/marka/fatura no boş) | 03:51 | toast 'Stok girişi oluşturuldu'; amaç Ana Depo'daki -1 kg'ı 0'a çekmek |
| Stok Kartları › 13 Ara DENEME - SİL Depo kartı › Hızlı Sayım | DENEME - SİL Hammadde sayımı 1 kg | 03:53 | stok kodu barkod alanına yazılıp Enter → Miktar+Birim alanı → Kaydet; toast '<ürün> kaydedildi'; eşitleme YAPILMADI |

Raporlar ve üst düzey (Loyalty, Kardo AI, Ayarlar) turlarında hiç kayıt açılmadı.

Toplam satır: 57 (bir kısmı aynı kaydın düzenlemesi veya alt kaydıdır; ayrı adla açılan kayıt sayısı 45 kadar).
