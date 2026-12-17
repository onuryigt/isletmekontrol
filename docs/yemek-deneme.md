# Yemek platformlarını deneme

## Kasada beş dakikalık prova

Yeni yerel Kasa paketini boş bir klasöre açın. Kasa sorumlusu olarak girin. Bu deneme örnek işletmeye özeldir. Gerçek müşteri bilgisi veya API anahtarı girmeyin.

1. **Paket servis → Platform siparişi dene** ekranında **Kaynak** listesinden bir kanal seçin.
2. **Gel-al** seçin, bir ürün ekleyin. **Dış sipariş no** alanına DENEME-1 yazın. İlk ürünün platform kodunu boş bırakın.
3. **Deneme siparişini al** düğmesine basın. Kabulden önce mutfakta ürün olmamalı. Kabul ettiğinizde tek kayıt oluşmalı.
4. Aynı kanalda aynı numarayı yeniden deneyin. İkinci adisyon açılmamalı. Kabul edilen siparişi geçerli bir gerekçeyle iptal edin. Mutfakta aktif kalmamalı.
5. Yeni numara ile ikinci siparişi reddedin. Mutfak ve tahsilat oluşmamalı. Diğer kanallarda tekrarlayın.

Dört seçenek aynı yerel simülatörü kullanır. Bu prova platformların mesaj biçimini, imza kontrolünü, kuryelerini veya gerçek ödeme mutabakatını doğrulamaz.

## Resmî test erişimi

| Kanal | Doğrulanan bilgi | Sıradaki işlem |
|---|---|---|
| Trendyol Go Yemek | [Test hesabı ve IP yetkisi](https://developers.tgoapps.com/docs/canli-test-ortam-bilgileri/index.html) canlıdan ayrı. [Sipariş oluşturma](https://developers.tgoapps.com/docs/trendyol-go-yemek-entegrasyonu/siparis-entegrasyonu/ymk-test-siparisi-olusturma/index.html) ve [webhook testi](https://developers.tgoapps.com/docs/trendyol-go-yemek-entegrasyonu/webhook-entegrasyonu/servisler/ymk-webhook-test-siparisi-olusturma/index.html) belgelenmiş. | 0850 210 75 55 üzerinden satıcı bildirimi açarak test hesabı ve test sunucusunun çıkış IP'si için yetki isteyin. Yalnız stage kullanın. |
| GetirYemek | [Geliştirici portalı](https://developers.getir.com/) yeni API başvurularını kapatıp Uber Eats Trendyol Go'ya yönlendiriyor. | GetirYemek siparişlerinin hangi test mağazası ve kanal kimliğiyle geleceğini ayrıca teyit edin. |
| Yemeksepeti | [Açık mağaza belgeleri](https://developer.yemeksepeti.com/en/documentation/introduction) restoranları ayrı portala yönlendiriyor. [Delivery Hero](https://developers.deliveryhero.com/documentation/pos.html#integration-process) test işletmesi bilgilerini yerel temsilcinin verdiğini açıklıyor. | Türkiye restoran erişimini ve [POS üzerinden kabul ve ret yetkisini](https://developers.deliveryhero.com/documentation/pos.html#direct-flow) temsilciden doğrulayın. |
| Migros Yemek | Herkese açık resmî restoran test ortamı doğrulanamadı. | Entegrasyon ekibinden test restoranı ve sertifikasyon koşullarını isteyin. |

## Sağlayıcıya iletilebilecek talep

Restoran POS entegrasyonumuzu canlı satışlara dokunmadan test etmek istiyoruz. Test restoranı, ayrı API erişimi, IP yetkilendirmesi, HTTPS bildirim adresi ve imza doğrulama koşullarını paylaşabilir misiniz? Menü eşleme, yeni sipariş, tekrar bildirim, POS'tan kabul ve ret, müşteri iptali, hazır, teslim ve çevrim içi ödeme mutabakatı için test senaryolarınızı ve onay sürecinizi öğrenmek istiyoruz. Mevcut POS bağlantısında değişiklik yapılmasını istemiyoruz.

## Saha öncesi

Her kanal için gelen sipariş numarası, POS adisyonu, mutfak kaydı ve platformdaki son durum karşılaştırılmalı. Kesintiden sonra tekrarlanan olaylar çift adisyon veya tahsilat oluşturmamalı. Test hesabı ile canlı hesap ayrı tutulmalı. Erişim bilgileri sohbet veya Git üzerinden paylaşılmamalı.
