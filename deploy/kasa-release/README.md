# Kasa ve CRM yayın kılavuzu

Bu araç yalnızca srv572545 üzerindeki `kasa` projesini yönetir. Kasa ve CRM aynı uygulamanın iki adresidir. Test projesi `isletme` ayrı kalır. Araç `main` dalını veya sunucunun Git çalışma kopyasını değiştirmez.

## Yetki ve onay

`release/kasa-approved` dalını değiştirebilen kişi canlı yayını tetikleyebilir. Depo yöneticisi bu dalı, `release/pos-ci` dalını ve `kasa-db-*` etiketlerini GitHub ruleset ile korumalı. Dal silmeyi ve zorla göndermeyi engelleyin. Onay dalına yalnızca yayın sorumlularına yazma izni verin. Sunucunun GitHub anahtarı yalnızca okuma yapar. Kurulum kodu her sürümde uzaktan yenilenmez.

1. `test/pos` kontrolleri tamamlanır. CI, `release/pos-ci` dalını aynı kayda ilerletir. Test sitesinde senaryoları ve sürüm numarasını doğrulayın.
2. Şema değişikliklerinden önce migrasyonları ve eski uygulamanın yeni şemayla çalışabildiğini inceleyin. Veriyi geri döndürülemez biçimde silen, kesintili veya eski sürümle uyumsuz değişiklikleri otomatik geçişe sokmayın. Yeni zamanlayıcılar ve altyapı sözleşmesi ayrı inceleme gerektirir.
3. Tahsilatların tamamlandığı bir aralık seçin. GitHub’a yazma yetkisi olan operatör, onaylanan **tam commit** ile aşağıdaki komutu kendi bilgisayarından çalıştırır. Sunucuda işlem gerekmez.

```bash
git push origin "$SHA:refs/heads/release/kasa-approved"
```

İlk onaylanan `df9c700fad6b → 8b24934a428d` geçişi dışında yeni migrasyon varsa, yukarıdaki komuttan **önce** ek olarak o commit için hafif etiket gerekir.

```bash
git push origin "$SHA:refs/tags/kasa-db-${SHA:0:12}"
```

Sadece test dalındaki değişiklikler canlıya ulaşmaz. Önceki onay yeni bir sürüm için kullanılamaz. Sunucu üç dalı, test sürümünü ve imaj kimliklerini kontrol eder. Test değişmişse onay geçersiz kalır. Onayı geri almak için acil durumda zamanlayıcıyı duraklatın. Başlayan bir migrasyonu kesmeyin.

## Sunucu davranışı

- Üç dakikada bir kontrol yapılır. Aynı anda tek yayın çalışır. Proje adı, Docker dosyaları, uygulama sürümü, adresler, 8110 portu ve üretim ile test veritabanlarının ayrılığı doğrulanır.
- Testte doğrulanmış imajlar yeniden derlenmeden yerel olarak etiketlenir. Sunucunun Compose dosyaları, veritabanı, anahtarları ve özel ayarları korunur. Sadece sürüm etiketi ve incelenmiş Caddy kuralları güncellenir. Yeni Compose zamanlayıcıları bu geçişle açılmaz.
- Önce yapılandırma kopyaları alınır. Veritabanı yedeği geçici veritabanına geri yüklenir. Yüklenen dosyaların arşiv özeti kontrol edilir. Herhangi bir adım başarısızsa yayın başlatılmaz.
- Migrasyon sonrası API ve web yeniden başlatılır. Kasa ve CRM üç ardışık kontrolden geçmezse önceki ayarlar ve uygulama imajları geri getirilir. Yedekten canlı veritabanına otomatik dönüş yapılmaz.
- Başarısız sürüm otomatik olarak tekrar denenmez. Yarım kalan işlem `pending` kaydıyla sonraki yayınları durdurur. Veritabanı sahibi hatayı incelemeden bu kaydı silmeyin.

## Durum ve müdahale

Sunucuda yönetici oturumundan:

```bash
systemctl status kasa-release.timer
journalctl -u kasa-release.service -n 35 --no-pager -o cat
python3 -IB /var/lib/kasa-release/release.py status
```

`KASA_OTOMASYON_KURULDU` zamanlayıcının kurulduğunu gösterir. Gerçek geçişin işareti `KASA_YAYINDA` ve ardından gelen sürüm numarasıdır. Geçmiş `/var/lib/kasa-release/history.log` dosyasındadır. Aynı dizindeki ayar yedekleri sır içerir. Bu dizini paylaşmayın. Yedek saklama ve disk kullanımını izleyin.

- `pause` ve `resume` yeni yayınları duraklatır ve sürdürür.
- `retry` yalnızca kök neden çözüldükten sonra aynı onaylı sürümü tekrar dener. Yarım kalan migrasyon varsa çalışmaz.
- `rollback` elle uygulama geri dönüşü yapar ve otomasyonu duraklatır. Şema uyumluluğunu, önceki etiketi, son yedek ve mevcut canlı işlemleri önce doğrulayın.

İşlem seçimi için `status` yerine ilgili adı kullanın. Tam veritabanı geri yüklemesi gerekirse kesinti planı ve kayıt mutabakatı yapın. Yedekten sonra oluşan satışların kaybolmaması için öncelikle ayrı alana geri yükleyin.
