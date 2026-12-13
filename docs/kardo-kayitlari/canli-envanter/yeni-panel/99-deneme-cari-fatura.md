# Deneme kayıtları günlüğü — cari/fatura ajanı

| sayfa | kayıt adı | saat (TR, UTC+3) | not |
|---|---|---|---|
| Tedarikçiler (/accounting/suppliers) | DENEME - SİL Tedarikçi | 03:24 | yalnız Ad dolduruldu; bildirim 'Tedarikçi oluşturuldu' |
| Tedarikçi detayı > Cari Hareketler > Yeni Gider Faturası | DENEME-SIL-001 (Alış/Gider faturası, DENEME - SİL Tedarikçi, 1 kalem DENEME - SİL Hammadde, miktar 1, birim fiyat 1, KDV %0, toplam 1) | 03:25 | formda taslak seçeneği yok; kayıt 'Fatura oluşturuldu'; Onay sütunu boş (onaylanmadı); stok miktarına etki edip etmediği ayrıca kontrol edilecek |
| Müşteri İşletmeler (/accounting/invoice-customers) | DENEME - SİL Müşteri İşletme | 03:28 | yalnız Ad; toast 'Müşteri oluşturuldu' |
| Müşteri İşletme detayı > Cari Hareketler > Yeni Gelir Faturası | DENEME-SIL-002 (Satış/Gelir, Satış Faturası, DENEME - SİL Müşteri İşletme, kalemsiz, Genel Toplam 1) | 03:29 | Fatura No zorunlu; kalemsiz kaydedilebildi; taslak (Onay boş) |
| Etiketler (/accounting/tags) | DENEME - SİL Etiket | 03:35 | Yön varsayılan 'Gelir ve Gider', renk varsayılan yeşil; toast 'Etiket oluşturuldu.' |
| Cari Hesap / Müşteriler (/customers) | DENEME - SİL Müşteri — AÇILMADI | 03:35 | Telefon zorunlu ('Telefon zorunludur'); kural gereği kaydedilmedi, form İptal edildi |
