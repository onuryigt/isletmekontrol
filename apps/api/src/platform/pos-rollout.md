# POS özelliklerini kademeli açma

Bu denetim, kimliği doğrulanan kasalarda yüklü kodun desteklediği üç görünüm seçeneğini yönetir. Yazılım dosyası indirmez, uygulama yüklemez, siparişlere müdahale etmez ve kasayı yenilemez. Ödeme veya yetkilendirme kuralları bu seçeneklerle değiştirilemez.

## Uygulama ve izin

1. Kontrollü test veritabanında 20270301003300_pos_rollout geçişini ve apply-app-role.js izinlerini uygulayın. Yeni yapılandırma duraklatılmış başlar.
2. İki faktörlü platform oturumu açın. SUPPORT ve ADMIN yayın özetini ve son durumunu bildiren cihazları görebilir. Yalnız ADMIN değişiklik yapar. Okumalar ve değişiklikler platform denetim günlüğüne eklenir.
3. Sürüm etiketini, pilot hesapları ve açık olacak ipuçları, kuyruk durumu ve sürüm duyurusu seçeneklerini belirleyin. Etiket bilgilendirme amaçlıdır. Pilot kademesi en az bir mevcut hesap gerektirir.
4. Önce pilotta deneyin. %10 aşaması tüm pilot hesaplarını ve hesap kimliğine göre kalıcı olarak seçilen yaklaşık onda birlik grubu içerir. Bir hesabın kasaları aynı gruptadır. Son aşama %100’dür. Yeni hedef sürüm pilotta veya duraklatılmış durumda girilir. Daha dar kapsama ve duraklatmaya doğrudan dönülebilir.
5. Sorunda yayını duraklatın. Çevrimiçi cihazlar sonraki bildirim yanıtında kapalı seçenekleri alır. Bu adım uygulamanın kurulu sürümünü değiştirmez. Otomatik geri dönüş yoktur.

## Kapsam

- GET ve PUT /platform/pos-rollout için platform oturum başlığı gerekir. Güncellemede mevcut revision değeri gönderilir. 409 durumunda yeniden okuyup değişikliği inceleyin.
- GET /platform/pos-rollout/terminals?page=1 en son bildirimden başlayarak sayfada 50 cihaz gösterir. Eşlemesi kaldırılan cihazlar ve henüz bildirim yapmayanlar sayılmaz. Sürüm özetinde recent son 15 dakika içinde bildirenlerin sayısıdır. errors bu süre içinde son durumunu error olarak bildirenlerin sayısıdır. Cihazın kendi beyanı fiziksel sağlık testi sayılmaz.
- POST /pos/terminal/rollout cihazın mevcut terminal yetkisini doğrular. İstek gövdesinde yalnız version ve health alanları kabul edilir. Örnek gövde {"version":"pilot-1","health":"ok"}. Hesap ve şube, cihaz oturumundan belirlenir. Son durum öncekinin üzerine yazılır. Hata metni, işlem veya müşteri verisi iletilmez.
- Genel test kasası ve bağımsız paketler bu kimlik doğrulamalı kontrolün dışında kalır.
