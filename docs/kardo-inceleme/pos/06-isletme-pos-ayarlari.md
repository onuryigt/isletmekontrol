# 06 · İşletme ayarları (POS davranışı)

Kaynak: `/settings/restaurant-settings`. Akordeon bölümleri açılıp okundu; hiçbir anahtar değiştirilmedi, "Kaydet"e basılmadı. Yalnız Chrome ile incelendi.

Bölümler (sayı = ayar adedi): Tercihler (2), Genel (30), Yazdırma (14, bkz. 05), Ödeme (7, bkz. 04), Notlar (5), Servis Ücreti (3), Vardiya kuralları.

## Tercihler
Varsayılan dil ve etkin diller: Türkçe, İngilizce, Rusça, Özbekçe, Lehçe, Romence, Sırpça. POS çok dilli.

## Genel (POS akışı)
- **Satış modları:** masalı satışı aç; **hızlı satışı aç**. Hızlı satış, masasız tezgâh satışı.
- **Masa:** ödeme tamamlanınca masayı kapat; açık masaları göster; "Benim masalarım" sekmesi; masa kartında personel adı; masa açılışında müşteri adı ve sayısı sor (ve sayı penceresini açılışta göster).
- **Akış ve kilit:**
  - **Sipariş sonrası yönlendirme:** şifre ekranı / masa ekranı / adisyon içinde kal
  - **paroladan sonra yönlenecek sayfa:** masalar / hızlı satış
  - **otomatik şifre ekranına dönme süresi** (sn)
  - otomatik kapatma
  - Paylaşımlı terminalde her işlem PIN'le başlıyor ve süre dolunca kilitleniyor.
- **Adisyon:** **çoklu adisyona izin ver**; ödeme tamamlanınca adisyonu kapat; **sipariş zil numarası tanımla** (çağrı cihazı ya da numara).
- **Paket ve teslimat:** **telefondan sipariş alma aktif**; **siparişe kurye atama aktif**; "Kardo servisi gerekli".
- **Stok:** satışta stok düşüşü aktif; personel ücretsiz ekstra ürün alamaz.
- **Müşteri ekranı:** arka ekranda adisyon göster.
- **Ürün ekleme:** ürün eklendikten sonra detayda kalma opsiyonu; opsiyonları adet boyunca dağıt.
- **Donanım:** **POS cihazı kontrol et** (terminal sağlık/eşleşme denetimi); **tartı entegrasyonu aktif** (kg'lık ürünler için).
- **Mesai:** mola kullanımı aktif; onaylanmamış vardiyalar için de hatırlat.
- **Mutfak:** mutfak yönlendirme (KDS); **marş (kurs) sistemi**.

## Notlar (5)
İkramda not zorunlu; atıkta (zayi) not zorunlu; iptalde not zorunlu; indirimde not zorunlu; **fiyat değiştirmede sebep zorunlu**.

## Servis ücreti (3)
Servis ücreti tipi (yüzde/tutar), tutar, **otomatik uygula**.

## Vardiya kuralları
Haftalık en fazla 45 saat, günlük en fazla 11 saat, iki vardiya arası en az 11 saat dinlenme, üst üste en fazla 6 gün; her biri "Uyar" kipinde.

## Zayıf yanlar
- 30 anahtarlık düz liste. Bazı etiketler çevrilmemiş ve iç anahtar adı olarak görünüyor ("open customer count modal on init", "distribute options across quantity", "exclude treats from average"). Bu, i18n eksikliği.
- Ayarlar işletme genelinde. Terminal ya da kanal bazında farklılaştırma görünmüyor (ör. bar terminali hızlı satış, salon terminali masalı).

## Biz nasıl daha iyi yaparız
- **Terminal profilleri:** ayarları işletme, terminal profili ve terminal katmanlarında kalıtımla yönetmek (bar, salon, kasa, el terminali).
- Ayar arama ve "bu ayar neyi değiştirir" önizlemesi; senaryo şablonları (kafe, fine dining, paket mutfağı).
- Her ayar değişikliği için denetim kaydı (kim, ne zaman, eski ve yeni değer).
