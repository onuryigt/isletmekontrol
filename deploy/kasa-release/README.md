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

## Tek seferlik geçiş: PR 156 ve 212

Bu iki değişiklik `deploy/docker-compose.yml` ve `deploy/Caddyfile` dosyalarını değiştirir. Araç yalnız iki dosya kümesini kabul eder: şimdiki küme ve PR 212'nin son hali (`4dea534f`). Kabul, dosya içeriğinin Git kimliğiyle yapılır, birleştirme biçimine bağlı değildir. Başka her içerik, yalnız PR 156 dahil, "Kurulum sözleşmesi değişmiş" diye reddedilir. Yeni kümede sunucunun kendi dosyaları hazır değilse yayın başlamaz.

`sunucu_dosyalari.py` sunucunun kendi dosyalarına yalnız eksik satırları ekler, yerel farkları korur. Tanımadığı bir biçimde durur. nginx, DNS, sertifika ve GitHub dallarına dokunmaz, nginx yeniden yüklenmez.

| Hedef | Değişen dosyalar | Yenilenen |
| --- | --- | --- |
| `test` | depo kopyasındaki `docker-compose.yml` ve `Caddyfile` (incelenmiş sürümün aynısı), `/opt/isletmekontrol-test/Caddyfile`, `deploy/.env` | yalnız test web |
| `kasa` | `/opt/kasa-canli/deploy` içindeki `docker-compose.yml`, `Caddyfile`, `.env` | yalnız kasa web, aynı sürümle |

`apply` sırasında ilgili site birkaç saniye yanıt vermez. Kasada tahsilat olmayan bir an seçin.

### Sıra

1. **Hazırlık (salt okunur sayılır, yalnız Git kayıtlarını indirir).** `ARAC`, bu dalın incelenmiş tam commit'idir.

   ```bash
   cd /opt/isletmekontrol
   git fetch --no-write-fetch-head origin ops/kasa-release-2 refs/pull/212/head
   d=$(mktemp -d /root/roofpos.XXXXXX)
   for f in release.py sunucu_dosyalari.py; do git show "$ARAC:deploy/kasa-release/$f" > "$d/$f"; done
   python3 -IB "$d/sunucu_dosyalari.py" test
   python3 -IB "$d/sunucu_dosyalari.py" kasa
   ```

   `--no-write-fetch-head` gereklidir: test sitesinin güncelleyicisi o kaydı kullanır. `KONTROL_OK` görünmeden sürmeyin. Çıktı, değişecek satırları yazar.
2. **Test dosyaları:** `python3 -IB "$d/sunucu_dosyalari.py" test apply`. Geri dönüş: `test undo`.
3. **PR 156 ve 212'yi birlikte `test/pos` dalına alın.** Birleştirme iletisinde `[skip ci]` kalmamalı: PR 156'nın eski kayıtlarında bu yazı var. Tek kayıtta toplama (squash) iletiyi oradan kopyalar ve CI hiç çalışmaz.
4. CI geçince `release/pos-ci` kendiliğinden ilerler, `pos-test.timer` en geç beş dakikada test sitesini yeniler. Test sitesini deneyin.
5. **Kasa dosyaları:** `python3 -IB "$d/sunucu_dosyalari.py" kasa apply`. Geri dönüş: `kasa undo`.
6. **Yayın aracı:** önce denetim, sonra kurulum.

   ```bash
   git show "$ARAC:deploy/kasa-release/install.sh" | bash -s -- "$ARAC" check
   git show "$ARAC:deploy/kasa-release/install.sh" | bash -s -- "$ARAC" install
   ```

   Geri dönüş aynı komutun `undo` halidir, önceki aracı geri koyar. Yarım kalan yayın varken ve kurulu araç kayıttaki commit ile eşleşmiyorken çalışmaz. Eski araç yeni sürümü yayınlayamaz ama geri dönüş yapabilir.
7. **Canlı onayı.** Bu sürümde yeni tablo var (`20270301181000_roofpos_portals`), bu yüzden önce `kasa-db-` etiketi, sonra onay dalı gönderilir (yukarıdaki iki komut). Onayı 6. adımdan önce vermeyin: eski araç sürümü başarısız işaretler ve sonra `retry` gerekir.

### Dış vekilin adresi nasıl ölçülür

`TRUSTED_PROXY_ADDRESSES`, uygulamanın Caddy'sinin nginx'i hangi adresle gördüğüdür. nginx `127.0.0.1:8110` adresine bağlanır, Docker bağlantıyı kendi ağından yeniden kurduğu için Caddy `127.0.0.1` görmez. Betik değeri şöyle okur:

1. Her adrese `https://` üzerinden işaretli bir istek gönderir ve içine uydurma `X-Forwarded-For: 203.0.113.7` koyar.
2. Aynı işareti web konteynerinin erişim günlüğünde bulur, `remote_ip` alanını okur. Değer konteynerin Docker ağ geçidiyle aynı, tek ve özel bir adres değilse durur.
3. Günlükteki `X-Forwarded-For` zincirinin son adresi sunucunun kendi adresi olmalı. Uydurma adres sonda kalıyorsa nginx göndereni eklemiyor demektir. O durumda vekile güvenmek ziyaretçinin kendi IP'sini seçmesine izin verir, betik durur. Çözüm nginx'te `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` satırıdır. `--vekil-bos` ayarı boş bırakıp sürer, davranış bugünkü gibi kalır.
4. Değişiklikten sonra isteği yineler, `client_ip` gerçek göndereni göstermiyorsa her şeyi geri alır.

Yayın aracı her yayında adresi Docker ağ geçidiyle yeniden karşılaştırır. Ağ yeniden oluşturulursa durur.

### Yarım kalırsa

Betik kesilirse `pending` kaydı kalır ve yayınlar durur. Aynı hedefle `undo` çalıştırın. Yayın sırasında kalan `pending` kaydına bu betik dokunmaz.

`rollback` bu geçişten önceki sürüme de döner. O sürüm HQ ve Team kurallarını bilmez: Roof POS adresleri açıldıysa önce nginx'te bu adresleri kapatın.

### Ana adres (roofpos.com), daha sonra

Alt adresler çalıştıktan sonra uygulamaya ana adresi de tanıtın: `python3 -IB "$d/sunucu_dosyalari.py" kasa apply --ana-adres`. Kasa web birkaç saniye yenilenir. Seçenek verilmezse ana adres eklenmez, daha önce eklenmişse kalır. `.env` elle değiştirilmez: çalışan web ile dosya ayrışırsa yayın aracı durur.

### Roof POS adreslerini izleme

Yayını yalnız kasa ve CRM kontrolü belirler. Roof POS adresleri açılıp denendikten sonra izlemeye alınır:

```bash
python3 -IB /var/lib/kasa-release/release.py roofpos hq.roofpos.com team.roofpos.com app.roofpos.com pos.roofpos.com menu.roofpos.com
python3 -IB /var/lib/kasa-release/release.py roofpos kapat
```

İzlenen adres yeni sürümle yanıt vermezse `ROOFPOS_UYARI` yazılır, çalışan kasa geri alınmaz.

### Test sitesi neden güncellenmiyor

`pos-test.timer` beş dakikada bir `test/pos` ile `release/pos-ci` dallarına bakar ve ikisi aynı değilse "CI bekleniyor" deyip başarılı biter. `be86cc29` için CI, günün saatine bağlı bir test yüzünden başarısız oldu (`overview-team.e2e-spec.ts`), dal ilerlemedi. Düzeltmesi PR 156'dadır. Bu yüzden zamanlayıcı sağlam görünürken site `1c2601e0` sürümünde kalır. PR 156'dan sonra ikinci engel dağıtım dosyalarıdır, onu 2. adım kaldırır.

### Denemeler

```bash
cd deploy/kasa-release
python3 -B test_release.py
CADDY=/yol/caddy python3 -B test_sunucu.py
```

İkincisi geçici bir dizinde sahte Docker, curl ve systemctl ile gerçek Git ve Compose kullanır. Gerçek sunucuda, gerçek nginx ve Docker ağıyla denenmedi.
