# Mobil şube erişimi

Ana ekranda **Şube erişimim** seçeneğini açın. Uygulama etkin hesap veya denemede, kullanıcının şube kapsamlı satış, rapor, POS yönetimi veya hesap yönetimi izinlerinden biri varsa seçeneği gösterir. Yetkili şubeler izinlere göre `GET /me/branches` üzerinden alınır. Tek şube otomatik seçilir. Çoklu listede işletme ve şube birlikte gösterilir.

Şube seçilince mevcut oturumla `GET /modules/branches/:branchId/runtime` çağrılır. Sürüm 1 yanıtı hesap, işletme ve şube ile eşleşmelidir. Uygulama SHA-256 biçimindeki revizyonu, UTC zamanını, izinleri ve ekran tutarlılığını denetler. Revizyon yapılandırma kimliğidir. Yetki kanıtı olarak kullanılamaz. Telefon saatini otomatik ayarlayın. Sunucu ile bir dakikadan fazla fark varsa kontrol başarısız olur.

- Yönetim ekranı rapor veya yönetim yetkisi gerektirir. Satış raporu izni tek başına kasa yetkisi vermez.
- Garson satış iznini, kasa ayrıca ödeme iznini gerektirir. Kurye ekranı için sunucunun kurye atamasını da doğrulaması gerekir.
- Ekran listesi bilgilendirme amaçlıdır. Yeni satış veya ödeme işlemi başlatmaz. Mevcut yönetici ekranları ve API yetki denetimleri korunur. Yapay zekâ yetkisi kullanılabilir kredi veya sağlayıcı bağlantısı garantisi vermez.
- Açık kontrol 30 saniyede bir sunucudan yenilenir. Arka plana geçişte sonuç kapatılır. Ön plana dönüşte, hesap, üyelik veya kapsam değiştiğinde önceki kontrol kullanılmaz. Yeni çevrimdışı yetki üretilmez. İstek başarısız olduğunda veya tekrar denenirken önceki ekran listesi gizlenir. Bağlantı kesintisi ancak yeni istekle anlaşılabilir.
- Kayıtlı terminal anahtarı, sağlayıcı anahtarı veya yerel yetki dosyası gerekmez. Şube seçimi ve yanıt yalnız bellekte tutulur.

## Şube cirosu

Satış yetkisi olan yönetici bir şubeyi seçtiğinde açık iş gününün net cirosu, fiş sayısı ve şube saatine göre dönem sınırları görünür. Hesap, seçili şube ve işletme eşleşmelidir. Şube hem SALES_VIEW sorgusuyla dönen listede bulunmalı hem de güncel yanıtta rapor izni, yönetim ekranı, SALES ve POS açık olmalıdır. POS_REPORTS_VIEW tek başına ciro erişimi vermez.

`GET /pos-admin/mobile/:id/summary` sunucuda şube ve SALES_VIEW iznini kontrol eder. İş gününü şubenin saat dilimi ve gün başlangıcı belirler. Sunucu yalnızca kapsam kimliklerini, tarih sınırlarını, kuruş cinsinden net ciroyu ve fiş sayısını döndürür. Uygulama yanıttaki hesap, şube ve işletme kimliklerini yeniden doğrular. Şube değişikliğinde veya uygulama arka plana geçtiğinde özet kaldırılır. Sonradan gelen eski istek sonucu kullanılmaz. Hata durumunda sıfır ciro gösterilmez.

## Kontrol

`apps/mobile` dizininde `npm run typecheck` ve `npm test -- --runInBand branch-access` komutlarıyla mobil derleme tiplerini ve ekranın şube değişimi davranışını sınayın.

Node 24 üzerinde `node apps/mobile/test/runtime-check.mjs` doğrulama kurallarını ve istek sözleşmesini sınar. Expo cihazında ayrıca hesap değişimini, şube değişimini, arka plan dönüşünü, çevrimdışı başlatmayı ve yetki iptalini sınayın.
