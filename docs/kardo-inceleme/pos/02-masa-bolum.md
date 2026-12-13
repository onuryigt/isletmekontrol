# 02 · Bölümler, masalar, masa planı tasarımcısı, masa renkleri

Kaynak: `/venue/sections`, `/venue/sections/:id`, `/venue/sections/:id/designer`, `/pos-settings/table-color-timers`. Yalnız Chrome ile incelendi.

## Bölümler
- Bölüm (oturma alanı) listesinde ad ve "Satır × Sütun" ızgara boyutu var; örnekte 5 × 10. Arşivleme ve "Bölüm Ekle" düğmesi mevcut.
- Bölüm detayında yerleşim kartı (grid boyutu, "Tasarımı düzenle") ve **"POS'ta tasarım modu"** anahtarı var. Anahtar açıkken POS düz masa listesi yerine çizilmiş ızgarayı gösteriyor.
- Masa listesinde ad ("İç Alan - Masa 1") ve **durum** (Boş/Dolu) var; "Toplu Ekle" ve "Masa Ekle" düğmeleri mevcut.

## Masa planı tasarımcısı
- Izgara tabanlı (hücre koordinatı sütun/satır), serbest koordinat değil. Masalar paletten sürüklenip hücreye bırakılıyor.
- **Aksesuarlar** paleti: şemsiye, kasa, açık ve kapalı kapı, havuz, yangın söndürücü, palet, yatay ve dikey bölücü, tuvalet.
- Üst çubukta "Ayarlar", "POS'ta tasarım modu" ve "Tasarımı kaydet" var.

## Masa renk zamanlayıcıları
Masa açık kaldıkça belirli süre eşiklerinde rengi değişiyor (ör. 30 dk sarı, 60 dk kırmızı). Liste ve "Zamanlayıcı Ekle" var.

## İşletme ayarlarındaki masa davranışları (bkz. 06)
Masalı satışı aç; ödeme tamamlanınca masayı kapat; açık masaları göster; "Benim masalarım" sekmesi; masa kartında personel adı; masa açılışında müşteri adı ve kişi sayısı sor; **çoklu adisyona izin ver** (bir masada birden çok adisyon); hesap yazdırılınca masa renk değiştirsin.

## Yetkiyle bağlı masa işlemleri (bkz. 07)
Masa taşıma, masa birleştirme, masalar arası ürün taşıma, masayı başka personele atama, **başka personelin kilitlediği masayı devralma**. Masa kilidi personel bazlı.

## Zayıf yanlar
- Izgara tabanlı tasarım: döndürme, masa boyutu ve yuvarlak/dikdörtgen biçim görünmüyor.
- Masa durumu yalnız Boş/Dolu. "Hesap istendi", "rezerve", "temizleniyor" ara durumları panelde görünmüyor; hesap yazdırılınca renk değişimi bunun kısmi karşılığı.

## Biz nasıl daha iyi yaparız
- Serbest yerleşimli (sürükle, boyutlandır, döndür) plan; ızgaraya yapıştırma opsiyonel.
- Zengin masa durumları: boş, açık, sipariş bekliyor, hazır, hesap istendi, ödeniyor, temizlenecek, rezerve. Her durumun süresi ve rengi ayarlanabilir.
- Masa kartında canlı özet: tutar, kişi sayısı, geçen süre, son siparişten beri süre, garson.
- Rezervasyonla entegre plan ve masa birleştirmede görsel bağ.
