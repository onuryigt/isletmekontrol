# Kardo'da var / bizde durum tablosu

> **Güncel liste:** `final-hedef-listesi.md` (13 Aralık 2026). Kardo canlı envanteri ve JustGıda
> incelemesiyle genişletilmiş, faz planlı tek hedef listesi oradadır. Bu dosya ilk özet olarak
> saklanıyor; uygulama sırası için final listeye bakın.

Hazırlanış: 12 Aralık 2026. Kaynaklar: `kardo-panel-modul-haritasi.md` (panel
menüleri) ve uygulama incelemesinden çıkan yetenek listesi (özet). Bizim taraf
`onuryigt/isletmekontrol` ana dalı (41f8a65) ve `docs/asama-*.md` ile
karşılaştırıldı. Kardo'dan kod ya da ekran kopyalanmadı; yalnızca "hangi
yetenek var" düzeyinde.

Durum: **VAR** = bizde çalışıyor · **KISMEN** = temeli var, eksiği yazıldı ·
**YOK** = bizde hiç yok.

## 1. Personel (İnsan Kaynakları)

| Kardo'daki yetenek | Bizde | Not |
|---|---|---|
| Yönetici ve personel, roller | VAR | Faz 1-2, izin kapsamlı roller |
| Mesai yönetimi, personel takip | VAR | Faz 3, 30 (puantaj, fazla mesai) |
| Mesai / mola QR | VAR | Faz 28-29 (dönen imzalı QR) |
| Mola süreleri | VAR | Faz 29 |
| Görevler (fotoğraflı, role göre) | VAR | Faz 31 |
| Hedefler | VAR | Faz 9-10 (şube), 35 (kişi) |
| Personel ürün puanları, kademeli prim | VAR | Faz 35 |
| Vardiya çakışma diyaloğu | KISMEN | Çakışmayı engelliyoruz ama ayrıntı ve seçenek sunmuyoruz |
| Personel bildirimleri (yöneticiden duyuru) | KISMEN | Sistem bildirimleri var; yöneticinin yazdığı duyuru ve okundu takibi yok |
| Operasyon denetim soruları ve anketi | YOK | Şube denetim formu, puanlama |
| Mobil sözleşme / belge imzası | YOK | Personelin belgeyi telefonda okuyup onaylaması |
| Personel ödemeleri (maaş, avans kaydı) | KISMEN | Bordro özeti ve prim ödemesi var; maaş/avans ödeme kaydı yok |
| Personel indirimleri | YOK | Personele tanımlı indirim hakkı (POS'a bağlı) |
| Personel alımı raporu | YOK | İşe giriş/çıkış, devir oranı |

## 2. Satış denetimi

| Kardo'daki yetenek | Bizde | Not |
|---|---|---|
| Günlük, saatlik satış; ödeme tipi; ürün satışları | VAR | Faz 7-8 |
| Tutarı hatalı adisyonlar, Z mutabakatı | VAR | Faz 34 |
| Kasa kapanışı | KISMEN | Kör sayım ve Z raporu var; kapanış gideri dökümü yok |
| Şüpheli işlem bildirimi | YOK | İptal, iade, yüksek indirim, mesai dışı işlem uyarısı |
| Adisyon listesi (fiş fiş arama) | KISMEN | Veri var, fiş listesi ekranı yok |
| İndirim raporları | YOK | |
| Personel kategori / ürün satış raporu | KISMEN | Garson eşlemesi var, rapor ekranı yok |
| Kategori satış sayıları, ürün rapor grupları | KISMEN | Kategori eşlemesi var, grup raporu yok |
| Kuver ve masa raporları | YOK | Masa verisi kendi POS'la gelir |

## 3. Muhasebe ve gider

| Kardo'daki yetenek | Bizde | Not |
|---|---|---|
| Tedarikçiler (+KDV raporu) | YOK | |
| Müşteri işletmeler (cari, +KDV raporu) | YOK | |
| Faturalar ve fatura kalemleri | YOK | |
| Sabit maliyetler (kira, fatura vb.) | YOK | |
| Diğer ödemeler | YOK | |
| Hesaplar (kasa, banka) | YOK | |
| Birim maliyetler | YOK | Stokla birlikte |
| Gelir / gider grafikleri | KISMEN | Gelir var, gider yok |
| Ürün KDV oranları | KISMEN | Kasa eşlemesinde var |

## 4. Stok

| Kardo'daki yetenek | Bizde | Not |
|---|---|---|
| Depolar, depo transferi | YOK | |
| Stok birimleri, stoklu ürün ve kategorileri | YOK | |
| Stok girişi, stok durumu, stok kartları | YOK | |
| Atık ürünler (zayi) | YOK | |
| Stok tüketimi raporu (reçeteden düşme) | YOK | |

## 5. Kendi POS (satış ekranı)

Kardo kasayı kendisi çalıştırıyor. Bizde müşterinin kasasından veri çekme var
(Faz 34); kendi satış ekranımız yok. Aşağıdakilerin hepsi **YOK** ve ayrı,
büyük bir iş kolu:

- Satış ekranı, adisyon, masa ve bölümler, masa renkleri
- Menü yönetimi, opsiyonel ürünler, zorunlu seçim grupları, menü slotları
- Ödeme yöntemleri, indirim türleri, ön tanımlı notlar
- Kampanyalar, happy hour, süreli indirimler
- QR menü
- Paket servis adresleri, müşteriler
- Cihazlar, terminaller, yazıcılar, arka ekran
- POS onayları: indirim, ikram, iptal, zayi, iade yönetici onayına düşer;
  adisyon yazarkasaya gidince sunucuda kilitlenir
- Ürün raporları: silinen ürün, fiyat değişiklikleri, opsiyon raporları
- Yazarkasa (ÖKC) cihaz bağlantısı

## Özet

Yaklaşık 60 başlıktan: 13'ü VAR, 10'u KISMEN, geri kalanı YOK. YOK olanların
yarıdan fazlası kendi POS'a bağlı.

## Uygulama sırası

1. Faz 36: vardiya çakışma diyaloğu
2. Faz 37: şüpheli işlem bildirimi + adisyon listesi + indirim raporu
3. Faz 38: belge ve sözleşme onayı (web + telefon)
4. Faz 39: operasyon denetimi (soru bankası, denetim, puan)
5. Faz 40: personel duyuruları (okundu takibi)
6. Faz 41: gider ve muhasebe (tedarikçi, fatura, sabit maliyet, diğer ödemeler,
   personel ödemeleri/avans, hesaplar, gider grafiği)
7. Faz 42: stok (depo, ürün, giriş, transfer, atık, reçete, tüketim, birim maliyet)
8. Faz 43 ve sonrası: kendi POS (menü, masa, adisyon, ödeme, indirim, kampanya,
   POS onayları ve adisyon kilidi, yazıcı, QR menü, paket servis, müşteriler)
