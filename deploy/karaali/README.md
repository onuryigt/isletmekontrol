# Hostinger test yayını

Yalnız test.theroofoffice.com ve mevcut isletme projesi için. Sunucu GitHub'a mevcut okuma yetkisiyle bağlanır. Sunucuya yeni port açılmaz. GitHub'a SSH anahtarı yüklenmez.

1. GitHub Actions, test/karaali-updates dalındaki her gönderimde API, web, mobil ve Docker denemelerini çalıştırır. Tümü geçince sadece güncel commit için release/karaali-ci dalını ileri taşır. Bu iki dalı koruyun. Yayın dalına elle yazmayın. Her iki dala yazabilen kişi sunucuya kod dağıtabilir. Ana dalın yayın iş akışı ayrıdır.
2. VPS'te /opt/isletmekontrol içinde git fetch origin test/karaali-updates çalıştırın. Kurulumu incelenmiş commit kimliği ile yapın. Örneğin SHA değişkenine kimliği atadıktan sonra aşağıdaki komutları kullanın. Zamanlayıcı yalnız başarılı ön kontrolden sonra etkinleşir.

       git show "$SHA:deploy/karaali/install.sh" | bash -s -- "$SHA"
       systemctl status karaali-test.timer
       journalctl -u karaali-test.service -n 20 --no-pager

3. Zamanlayıcı beş dakikada bir iki dalın ucunu karşılaştırır. Sürüm değiştiğinde ayrı klasörde derler. Yedek alınamazsa geçiş yapılmaz. Önce migration çalışır. Yalnız API ve web yenilenir. Yerel ve HTTPS sürüm kontrolü başarısızsa eski uygulama imajlarına dönülür. Veritabanı otomatik geri sarılmaz. Geriye uyumsuz şema değişikliklerini önceden ayrıca planlayın.
4. Eşzamanlı olarak eski guncelle-demo.sh betiğini veya latest imajlarıyla compose up çalıştırmayın. Zamanlayıcı ana dalı, .env dosyasını, test Caddyfile dosyasını, PostgreSQL ve yedek servislerini değiştirmez. Manuel compose işlemleri için çalışan IMAGE_TAG değerini kullanın. Eski imajlar otomatik silinmez.
5. Durdurmak için systemctl disable --now karaali-test.timer çalıştırın. Devam eden yayını kesmeyin. /opt/isletmekontrol-test/karaali-ci içindeki previous ve current önceki ve son başarılı sürümü gösterir. failed aynı hatalı sürümün tekrarını, pending yarıda kalmış yayında yeni işlemleri engeller. Günlük, yedek ve sağlık kontrolünü incelemeden kayıtları kaldırmayın. Zamanlayıcı kodu yalnız açıkça yeniden kurulduğunda güncellenir.
