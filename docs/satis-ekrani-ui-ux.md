# Kasa satış ekranı • RoofPOS, Kardo ve Simpra

28 Aralık 2026 · [Satış ekranı karşılaştırması](ustunluk.md#1-satış-ekranı) · `satis-ui-ux-1` · **Genel UI/UX sonucu bilinmiyor**

**Kasiyer ürünü bulup yanlış adedi düzeltebiliyor ve doğru tutarı kolayca tahsil edebiliyor mu?** Üçünde de ürünler ve adisyon aynı anda görülebiliyor. RoofPOS’ta hesabı bölme kısayolu toplamın hemen altında. İlk denemede özellikle adet düzeltmeyi izleyeceğiz. Kapalı satırda düğmeler görünmediği için yeni bir kasiyer satıra dokunması gerektiğini fark etmeyebilir.

## Görüntülerdeki farklar

| İşlem | RoofPOS | Kardo | Simpra |
|---|---|---|---|
| Ürün bulma | Kategoriler solda, arama üstte. Fotoğraflı ve yazılı kartlar aynı listede. | Kategoriler ve arama üstte. Dört sütunda koyu ürün adları, altında fiyatlar var. | Sağdaki açık renkli alanda üstte kategori sekmeleri, altta ürün adları, fiyatlar ve küçük renkli işaretler var. |
| Adisyonu izleme | Sağdaki adisyonda masa, sepet ve toplam birlikte. Açık masalar ürünlerin üzerinde. | Sağda adisyon, altında seçilen, ödenen, kalan ve toplam tutarlar yan yana. | Soldaki koyu adisyon açık renkli ürün alanından ayrılıyor. Toplam ve ödeme seçenekleri aşağıda. |
| Yanlış girişi düzeltme | İncelenen sürümde satıra dokununca adet ve çıkarma düğmeleri açılıyor. | Görselde artı ve çöp kutusu simgeleri var. Tek kalemi azaltmanın adımları görünmüyor. | Yardım belgesinde iptal için menü veya sola kaydırma anlatılıyor. Gönderilmemiş bir ürünün adedini azaltma ayrıca denenmeli. |
| Ödeme alma | Toplamın altında Nakit, Kredi kartı ve Böl kısayolları ile sarı Ödeme al düğmesi var. | Ana işlem sağ altta belirgin bir Ödeme Al düğmesi. Nakit penceresinde tutar ve para üstü yan yana. | Ödeme görünümünde hesap, ürünler ve sayısal tuşlar yan yana. Ödeme türleri renklerle ayrılıyor. |

**Öneri** · “Böl” kısayolunu görünür tutalım. Satırı açmayı fark etmeyen kasiyer olursa küçük bir açma işaretiyle aynı işi yeniden deneyelim. İşaretin faydasını ilk denemede yardım isteyen kişi sayısı ve yanlış silme sayısıyla kontrol edelim.

## Görsel ve inceleme kayıtları

- **RoofPOS** · [Satış](https://github.com/onuryigt/isletmekontrol/blob/5d6e1309471858ce3b1da55fc314285498b3ef3c/apps/site/dosya/ekran/satis-1000.webp) · [Koyu tema](https://github.com/onuryigt/isletmekontrol/blob/5d6e1309471858ce3b1da55fc314285498b3ef3c/apps/site/dosya/ekran/satis-koyu-1000.webp) · [Ödeme alanı](https://github.com/onuryigt/isletmekontrol/blob/5d6e1309471858ce3b1da55fc314285498b3ef3c/apps/site/dosya/ekran/hesap-odeme-754.webp). Bunlar tanıtım görselleri. Görselde birden çok satırda adet düğmeleri açık. Güncel davranış için [satış kodu](https://github.com/onuryigt/isletmekontrol/blob/5d6e1309471858ce3b1da55fc314285498b3ef3c/apps/web/src/pages/pos/SaleScreen.tsx) ve [adisyon testi](https://github.com/onuryigt/isletmekontrol/blob/5d6e1309471858ce3b1da55fc314285498b3ef3c/apps/web/src/pages/pos/TicketPanel.test.tsx#L54-L80) esas alındı.
- **Kardo** · [Satış](https://play-lh.googleusercontent.com/TckBXIARQ65QeK5dt3KJas-8n27TQ3jxwwMqcQqCt4TRE-A0NGr0JN51htfd0aVzf2wtMCVYYQIs5UNtFuCi=w526-h296) · [Nakit](https://play-lh.googleusercontent.com/pw5MVlVu2vdbDEPEY-fkv_peZgt55EHIPHU7o_iWU8n1C2RnrAfSjhB15-HEZUK0-kkZwg0lNNzZz76BTRKvPg=w526-h296) · [Google Play](https://play.google.com/store/apps/details?id=com.kardoapp.KardoPOS&hl=tr). [Önceki incelemede](rc3-kardo.md) 20 görsel kaynak gösteriliyor. [REA haritası](kardo-ustunluk/00-rea-harita.md) işletme paneline ait. [Canlı kasa incelemesi](pos-kardo-cizelge.md) PIN ekranında kaldı.
- **Simpra** · [Satış](https://play-lh.googleusercontent.com/1RjB8K2oDdyhsnorjXZ5PmcOSgjY_7a4AHjZJMyJsQMKPCO0eZYosJ5NQLDmBQsapr36yAg3BvkaDX88Gvo6Uw=w526-h296) · [Masa planı](https://play-lh.googleusercontent.com/tzPaTqvF8jkATGgV4CGWR0iZDUxS5x6B4HR8JhrYKawh-I7g2VF37wCuq8dFSaUkAIE7ybdN6DliSOjRK67DOQ=w526-h296) · [Ödeme](https://play-lh.googleusercontent.com/W8DkiZbszMqi439WnOk1jDJYq2LwmPoKyeo1F3IFF7Q1UX-DSqaleFQCTzedQweIX-ctDVQhJrBG4B_cLXXP=w526-h296) · [Google Play](https://play.google.com/store/apps/details?id=com.protein.rms.pos&hl=tr) · [İptal ve iade](https://atlas.simprasuite.com.tr/bilgi-bankasi/simpra-pos/acik-cek-icerisindeki-urunler-nasil-iptal-iade-edilir/). [Önceki çalışma](rc3-simpra.md) mağaza görsellerini ve [REA ile incelenen Windows paketlerini](pos-rc2-kiyas.md) kapsıyor. [Çek bölme](https://atlas.simprasuite.com.tr/bilgi-bankasi/simpra-pos/cek-bol-islemi-nasil-yapilir/) ürünleri ayırıyor. Eşit tutarlı ödeme ayrıca doğrulanmalı.

Kardo görseli self servis, Simpra görseli tablet, RoofPOS görseli masa servisi örneği. Görsellerden okunabilirlik sıralaması, gerçek dokunma alanı, işlem süresi veya hata oranı çıkarılmadı.

## Aynı koşullarda yapılacak kasa denemesi

Aynı dokunmatik kasada, 1366 × 768 çözünürlükte, aynı menü ve kasiyer yetkisiyle deneme hesabı kullanın. Her kasiyer üç sistemi farklı sırada denesin. İlk denemede yardım gerekip gerekmediğini kaydedin. Ardından her akışı üç kez tekrarlayın.

1. Masa listesinden boş 12 numaralı masayı açın. Seçili masa numarasının satış boyunca göründüğünü kontrol edin.
2. İki çay ve bir tost ekleyin. Çay 15 TL, tost 60 TL. Sepette 90 TL görünmeli.
3. Siparişi göndermeden çayı bire indirin. Tost yerinde kalmalı ve toplam 75 TL olmalı.
4. Hesabı iki eşit tutara bölün. İlk payı nakit alın. Tahsil edilen ve kalan tutarlar ayrı ayrı 37,50 TL olmalı.

Her adım için ortanca süreyi, dokunuşları, klavye girişlerini, yanlış seçimleri ve yardımı ayrı kaydedin. Uzun ürün adının, adedin ve kalan tutarın kesilip kesilmediğini kontrol edin. Farklı cihazları ayrı raporlayın. Ölçülemeyen sonuçları boş bırakın. Üç sistemde de aynı iş doğrulanana kadar genel sonuç **bilinmiyor** kalsın.

**RoofPOS doğrulaması** · `5d6e1309` sürümünde [masa](https://github.com/onuryigt/isletmekontrol/blob/5d6e1309471858ce3b1da55fc314285498b3ef3c/apps/web/src/pages/pos/PosTables.test.tsx), [katalog](https://github.com/onuryigt/isletmekontrol/blob/5d6e1309471858ce3b1da55fc314285498b3ef3c/apps/web/src/pages/pos/CatalogNavigation.test.tsx), [adisyon](https://github.com/onuryigt/isletmekontrol/blob/5d6e1309471858ce3b1da55fc314285498b3ef3c/apps/web/src/pages/pos/TicketPanel.test.tsx) ve [ödeme](https://github.com/onuryigt/isletmekontrol/blob/5d6e1309471858ce3b1da55fc314285498b3ef3c/apps/web/src/pages/pos/payment/PaymentScreen.test.tsx#L370-L388) dosyalarındaki 82 test geçti. Hazır 75 TL’lik hesaptan ilk payı alma testi üç tıklama ve bir Enter tuşuyla 37,50 TL tahsilatı doğruladı. Testte sunucu yanıtları taklit edildi. Gerçek kasiyer süresi ölçülmedi.
