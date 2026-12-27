# Test geçmişi

Tam CI içindeki API birim ve veri tabanı testleri, web testleri ve mobil testler bitince mevcut işin son adımı tek bir JSON özeti saklar. Yeni makine, ek iş, yazma yetkisi veya dış hizmet gerekmez. İptal edilmiş koşular ve dış depolardan gelen PR’lar özet yüklemez. Derleme, kurulum, atlama ve iptal durumları için GitHub iş sonucunu kullanın.

## Kayıt

- GitHub Actions çalışmasında `history-<run>-<attempt>-<job>-<index>` çıktısını açın. Saklama süresi 30 gündür. Uzun dönem için süresi dolmadan özel arşive alın.
- `head` değişiklik sürümünü, `tested` GitHub’ın sınadığı sürümü, `base` karşılaştırma sürümünü gösterir. Değişen dosyalar bu sürümlerden bulunur. PR’ın geçici birleşimi silinebilir.
- `outcome` kayıt öncesindeki işlemin durumudur. Rapor üretilememişse `report` alanı `missing` veya `invalid` olur. Test sayısını sıfır veya başarılı varsaymayın. Testlerin tamamı geçse bile işlem başka bir hatayla bitebilir.
- `started` Unix zamanını milisaniye olarak, `ms` test süresini gösterir. Ölçüm yoksa değer boş kalır. Kimlik, depoya göre dosya yolu, tam test adı ve aynı adı taşıyanlar arasındaki sıra üzerinden üretilir. Ad veya yol değişirse kimlik değişir. Tekrarları çalışma, deneme, uygulama, grup ve test kimlikleriyle ayırın.
- `category` yalnızca belirti sınıfıdır. Kesin hata nedeni için ilgili işi inceleyin. Dosya yüklenirken alınan hata dosya üzerinde, test sırasında alınan hata test üzerinde yer alır.

## Gizlilik ve doğrulama

Özeti herkesin görebileceğini varsayın. Ham rapor geçici klasörde işlenir ve silinir. Yalnız özet dosyası yüklenir. Test adları, hata metinleri, beklenen ve alınan değerler, ortam bilgileri ve günlükler özete girmez. Kimlikler eşleştirme içindir. Test adlarına veya yollarına hassas bilgi koymayın.

Yalnız kayıt adımı hataya toleranslıdır. Asıl Jest ve Vitest işlemleri kendi çıkış kodlarını korur. Kayıtlar test seçimini veya birleştirme kararını değiştirmez. Yerel doğrulama için depo kökünde `node --test .github/ci/history.test.mjs` çalıştırın.
