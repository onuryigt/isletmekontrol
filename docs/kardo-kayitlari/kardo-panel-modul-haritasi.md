# Kardo Yönetici Paneli — Tam Modül Haritası (canlı, girişli)
Kaynak: kardopos.com/isletme yönetici paneli, VERSION 0.1507.0 (Copyright 2018).
Onur'un kendi Chrome'undan girişli okundu (Berat/Kardo sahibi izni var, fikir amaçlı, kod kopyalanmaz).
Not: işletme/kişi/özel veriler kaydedilmedi; yalnızca ürün yapısı (menü/route adları).

## POS Ayarları (POS yapılandırma — Kardo kendi POS'u)
- POS Ayarları
- Menü Yönetimi (/kategoriler)
- Kampanyalar (/kampanyalar)
- Happy Hour (/happy-hour)
- Süreli İndirimler (/sureli-indirimler)
- QR Menü (/qr/menu)
- Bölümler / Masalar (/oturma-alanlari)
- Paket Servis Adresleri (/paket-servis-adresleri)
- Müşteriler (/musteriler)
- Opsiyonel Ürünler (/opsiyonel-urunler)
- Zorunlu Seçim Grupları (/urun-opsiyonlari)
- Menü Slotları (/menu-slotlari)
- Ödeme Yöntemleri (/odeme-yontemleri)
- Tanımlı Cihazlar (/cihazlar)
- Terminaller (/terminaller)
- Yazıcılar (/yazicilar)
- Arka Ekran Slider (/ekran-slider)
- Masa Renkleri (/masa-renkleri)
- İndirim Türleri (/indirim-turleri)
- Ön Tanımlı Notlar (/on-tanimli-notlar)
- POS Onayları (/pos-onay-talepleri)
- Ayarlar (/ayarlar)

## Personel Yönetimi
- Yönetici & Personel (/personeller)
- Hedefler (/hedefler)
- Personel Bildirimleri (/personel-bildirimleri)
- Mesai Yönetimi (/mesai-yonetimi)
- Mola Süreleri (/mola-sureleri)
- Personel Takip (/personel-saat)
- Personel Rolleri (/personel-rolleri)
- Personel Ürün Puanları (/personel-urun-puanlari)
- Görevler (/gorevler)
- Operasyon Denetim Soruları (/operasyon-anket-sorulari)
- Operasyon Denetim Anketi (/operasyon-anketi)

## Mesai / Mola QR (/mesai-qr)  ← Kardo'da QR giriş-çıkış VAR

## Muhasebe Kayıtları
- Hesaplar, Adisyon Listesi (/adisyonlar), Satılan Ürünler, Ödemeler,
  Tutar Hatalı Adisyonlar, Ürün KDV Oranları (/urun-pos-tipleri),
  Tedarikçiler (+KDV Raporları), Müşteri İşletmeler (+KDV Raporları),
  Faturalar (/muhasebe-islemleri), Fatura Kalemleri, Birim Maliyetler,
  Kasa Kapanışları (/kasa-kapanisi), Sabit Maliyetler,
  Personel Ödemeleri (/maas-bilgileri), Diğer Ödemeler

## Stok
- Depolar, Depo Transfer, Stok Birimleri, Stoklu Ürün Kategorileri,
  Stoklu Ürünler, Stok Girişi, Stok Durumu, Stok Kartları, Atık Ürünler

## Raporlar
- Satış: Günlük Satışlar, Satış Sayıları, Saatlik Satış/Ciro, Satış Grafikleri,
  Kategori Satış Sayıları, Kuver Raporları, Masa Raporları
- Ürün: Opsiyonel Ürün, Zorunlu Seçim Grubu, Silinen Ürün, Fiyat Değişiklikleri,
  Personel Kategori Satış, Personel Ürün Satış, Ürün Rapor Grupları
- Stok: Stok Tüketimi
- Finans: Gelir Grafiği, Ödeme Tipi Grafiği, Gider Grafiği,
  Kasa Kapanış Giderleri, İndirim Raporları
- Çalışan: Personel Alımı Raporu

## Üst menü
- Abonelik (/kardo-faturalari), Personel İndirimleri, Kardo Destek,
  "Satış Ekranına Git" (/pos_credentials — Kardo'nun KENDİ POS satış ekranını açar)

## İlk çıkarımlar
1. Kardo POS-first: kasayı KENDİSİ çalıştırıyor (kendi POS'u, terminaller, yazıcılar,
   masa düzeni). Bizim farkımız doğrulandı: biz POS'u opsiyonel yapıp müşterinin
   MEVCUT kasasından veri çekeceğiz; Kardo kendi POS'unu dayatıyor.
2. Kardo'da Mesai/Mola QR VAR (önceki notta "yok" demişiz — YANLIŞ, düzeltildi).
3. Mola Süreleri, Mesai Yönetimi, Personel Takip, Hedefler, Görevler,
   Operasyon Denetim Anketi onlarda da var.
4. Çok güçlü oldukları alanlar: muhasebe (tedarikçi/müşteri KDV, kasa kapanışı,
   birim maliyet), stok (depo transfer, atık, maliyet), detaylı satış/finans raporları.
5. "POS Onayları" (/pos-onay-talepleri): kasada yönetici onayı gereken işlemler.
6. "Operasyon Denetim Anketi": şube denetim/checklist özelliği — fikir.
