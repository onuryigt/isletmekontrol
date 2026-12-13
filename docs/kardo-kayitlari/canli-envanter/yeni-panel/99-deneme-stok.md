# Stok ajanı — açılan deneme kayıtları

| sayfa | kayıt adı | saat (TR, UTC+3) | not |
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
