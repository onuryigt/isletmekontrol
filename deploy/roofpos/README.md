# Roof POS giriş adresleri

Bu ek, üretim uygulamasının 8110 numaralı yerel HTTP girişini kullanır. Çalışan kasa, test kurulumu ve CRM için mevcut yayın sözleşmesi korunur. DNS yönetimi ve dış HTTPS vekili, Docker web imajının dışındadır.

Sunucunun dış HTTPS kapısı **nginx**'tir (certbot ile). Çalışan kasa, CRM, test sitesi ve başka işletmelerin siteleri aynı nginx'i kullanır. Kullanılacak dosyalar:

| Dosya | Ne işe yarar |
| --- | --- |
| `nginx_kur.py` | Sunucuda çalıştırılan tek betik: kontrol, kurulum, geri alma |
| `nginx/` | nginx kuralları. Elle kopyalanmaz, betik yerleştirir |
| `status/index.html` | Durum sayfası |
| `Caddyfile`, `Caddyfile.site` | **Sunucuda kullanılmaz.** `check_nginx.py` nginx'i bunlarla karşılaştırır; dış kapısı Caddy olan başka bir sunucuya geçilirse de kullanılır. Bir kural değişirse ikisi birlikte değişir, test farkı yakalar |

## nginx kurulumu

Betik var olan hiçbir nginx dosyasını değiştirmez, yalnız yeni dosya ekler. Beklenmeyen bir durum görürse başlamadan durur. Asıl klasöre yazmadan önce ayarı bir kopyada dener. nginx yeniden başlatılmaz, yalnız ayarı yeniden okur. Her değişiklikten sonra sunucudaki bütün siteleri öncekiyle karşılaştırır, kasa, CRM ve test sitesinin sağlık yanıtını arar; biri bozulursa eski hale kendisi döner.

Dosyaları çalışma kopyasına dokunmadan alın (`--no-write-fetch-head` gereklidir, test sitesinin güncelleyicisi o kaydı kullanır):

```sh
cd /opt/isletmekontrol
git fetch --no-write-fetch-head origin <dal>
install -d -m700 /root/roofpos-kur
git archive <incelenen tam commit> deploy/roofpos deploy/Caddyfile deploy/docker-compose.yml | tar -x -C /root/roofpos-kur
cd /root/roofpos-kur/deploy/roofpos
```

1. **Kontrol.** Hiçbir şeyi değiştirmez, parola yazmaz. Engel varsa sonunda yazar.

   ```sh
   sudo python3 -IB nginx_kur.py
   ```

2. **80 numaralı kapı.** DNS'ten önce çalıştırılır; yoksa DNS döndüğü an adreslerde başka bir işletmenin sitesi görünür. Adlar "BEKLİYOR, DNS kaydı yok" yazar.

   ```sh
   sudo python3 -IB nginx_kur.py --kur alt
   ```

3. **DNS.** 11 ad için A kaydı bu sunucuya açılır. nginx IPv6 dinlemiyorsa AAAA kaydı açılmaz (kontrol çıktısında yazar).
4. **Sertifika ve 443.** 2. adımdaki komut yeniden çalıştırılır. DNS'i hazır her ad için ayrı sertifika alınır ve yalnız o ad açılır. Eksik adlar ötekileri etkilemez; tamamlanınca komut yine çalıştırılır.
5. **Ana adres ve www** ayrı adımdır (aşağıda): `--kur ana`.

Yenilemeyi sunucudaki mevcut certbot zamanlayıcısı yapar. Yeni sertifika gelirse nginx'e ayarını bir kez yeniden okutur. Denemek için: `certbot renew --dry-run --cert-name app.roofpos.com`.

**Geri alma:** `sudo python3 -IB nginx_kur.py --geri-al` hepsini, `--geri-al ana` yalnız ana adresi ve www'yu kaldırır. Yarıda kesilmiş bir kurulumu da bu komut toplar. Başka bir sitenin diskte bekleyen, nginx'in henüz okumadığı değişikliği varsa kurulum da geri alma da durur; çünkü reload onu da açardı. Yedekler `/var/backups/roofpos-nginx` içindedir. Kurulu bir adın sertifikasını `certbot delete` ile silmeyin; önce geri alın, yoksa nginx bir sonraki açılışta başlamaz.

HTTP/2 bilerek açılmadı: aynı kapıyı kullanan bütün siteler için birden açılır. Kontrol çıktısı "HTTP/2: yok" derse tarayıcı bir adrese en çok altı bağlantı açar ve canlı akış kullanan her sekme birini tutar. Açmak ayrı bir karardır.

## Geçiş sırası

Başlamadan önce sunucunun durumunu okuyun. Betik hiçbir şeyi değiştirmez, parola ve anahtar yazmaz:

```sh
sudo bash deploy/roofpos/sunucu-kontrol.sh
```

`docker-compose.yml` ya da `Caddyfile` değiştiğinde test sitesinin otomatik güncelleyicisi bilerek durur ("Dağıtım dosyası değişti. Elle inceleyin"). Bu dosyalar sunucuda elle güncellenene kadar test sitesi yeni sürüm almaz.

Dosyaları güncelledikten sonra iki adım daha gerekir; yoksa güncelleyici "Çalışan ayarlar farklı: web" ya da "Başarısız sürüm tekrar denenmedi" diyerek durmayı sürdürür. Önce zamanlayıcıyı durdurun:

- Yeni ayarların çalışan web konteynerine geçmesi için web'i **şu an çalışan** `IMAGE_TAG` ve sitenin bütün compose dosyalarıyla yeniden oluşturun: `up -d --no-build --no-deps web`. Yeni sürümün etiketini vermeyin. Sağlık adresini kontrol edin.
- Günlükteki hata yalnız "Dağıtım dosyası değişti" ise `pos-ci/failed` kaydını kaldırın. Başka bir hata varsa önce onu çözün.

Ardından `update.py check` çalıştırın. `SUNUCU_OK` yazarsa zamanlayıcıyı yeniden açın.

1. API ve web sürümlerini birlikte test edin. Veritabanı geçişini ve uygulama izinlerini standart yayın süreciyle uygulayın. Yeni tek satırlık sahip tablosu başlangıçta boştur. Bu durumda eski yönetim adresi çalışır, yeni HQ ve Team erişimi kapalıdır.
2. DNS bölgesini yedekleyin. Aşağıdaki 11 adı üretim HTTPS sunucusuna bağlayın. Mevcut MX, TXT, kök, www ve özel kayıtları koruyun. Kök ve www aşağıdaki ayrı adımda taşınır. Çakışan adresleri elle inceleyin. Her iki kurumsal alan adının posta alımını doğrulayın.
3. Dış kapıyı yukarıdaki "nginx kurulumu" bölümüyle hazırlayın. Asıl Host başlığının API’ye kadar korunduğunu ve TLS sertifikalarını doğrulayın. İstemciden gelen yönlendirme başlıkları ile portal seçilmez.

   Uygulamanın kendi Caddy'si (8110) de yeni adları tanımalı. Bizim sunucuda bunu elle yapmayın: `ops/kasa-release-2` dalındaki `deploy/kasa-release/sunucu_dosyalari.py` adresi ölçer, iki ayarı yazar ve sorun olursa geri alır. Başka bir kurulumda `deploy/Caddyfile` kullanılıyorsa `deploy/.env` dosyasına ekleyin; ayrı bir Caddyfile varsa aynı iki ayarı ona uygulayın:

   ```sh
   EXTRA_SITE_ADDRESSES="http://hq.roofpos.com http://team.roofpos.com http://app.roofpos.com http://pos.roofpos.com http://menu.roofpos.com http://api.roofpos.com http://status.roofpos.com"
   TRUSTED_PROXY_ADDRESSES=<dış vekilin web konteynerinden görünen adresi>/32
   ```

   Kasalar ile personel uygulaması yeni adrese **birlikte** geçmeli. Kasa pos.roofpos.com'dan, çalışan eski adresten açıksa uygulama içi tarayıcı kasanın alışveriş ve giriş kodlarını okumaz; mesai kodları her adreste çalışır.

   Tanınmayan ad **boş gövdeyle 200** döner; bu yüzden kontrolde `{"status":"ok","database":"ok"}` gövdesini arayın. `TRUSTED_PROXY_ADDRESSES` boş kalırsa bütün ziyaretçiler dış vekilin adresiyle görünür: IP başına giriş ve parola yenileme sınırları ortak olur, işlem kaydına yanlış IP yazılır. Değeri tahmin etmeyin; `nginx_kur.py` kontrolü adayı yazar. Web konteynerinin erişim günlüğündeki `remote_ip` alanı da aynı olmalı; yalnız o adresi yazın. Bu ayar kasa ve CRM için de geçerlidir: kontrol çıktısı bu iki sitede "X-Forwarded-For yazılmıyor" uyarısı veriyorsa önce o düzeltilmeli. Sonra kendi bağlantınızla bir istek yapıp aynı kayıttaki `client_ip` alanının gerçek adresiniz olduğunu doğrulayın.
4. Şirket sahibinin doğrulanmış kurumsal adresiyle tek bir etkin ADMIN kaydı bulunmalı. Kullanıcı henüz yoksa mevcut platform-admin.js olustur akışını güvenli yönetim terminalinde kullanın. Parola belirleme bağlantısını günlüğe veya sohbete yazmayın. Eski CRM girişinde hesap sahibinin parolası ve iki adımlı doğrulaması ile giriş yaptığını doğrulayın. Yeni çalışanlara müşteri hesabı açılması gerekmez. İşletmesiz personel de platform-admin.js ile oluşturulabilir.
5. Üretim projesinin migrate konteynerinde aşağıdaki kontrolü çalıştırın. HQ adresi yalnızca ilk kurulumda verilir. Uygulama rolü bağlamayı yazamaz.

```sh
node scripts/roofpos-owner.js check "$OWNER_EMAIL"
```

`check` hem hesabı hem adresleri denetler. Her iki adreste:

- giriş sayfası (`/giris`) ve çağırdığı kod dosyası gelmeli,
- `/runtime-config.js` içindeki web sürümü, migrate konteynerinin `APP_RELEASE` değeriyle aynı olmalı (`latest` kabul edilmez),
- veritabanı hazır olmalı ve API adresi kendi adıyla tanımalı.

Biri eksikse hangisi olduğunu yazar. Sahip zaten bağlıysa da aynı denetimleri yapar. Migrate konteynerinin bu iki adrese HTTPS ile çıkabilmesi gerekir. Sunucuda ayrı bir compose dosyası varsa migrate hizmetine `APP_RELEASE: ${IMAGE_TAG:-latest}` satırını ekleyin.

6. HQ ve Team sertifikaları, giriş sayfası, web sürümü, /api/health/ready ve gelen host eşleşiyorsa geçişi tamamlayın. Betik aynı denetimleri yineler; biri geçmezse hiçbir şey yazmaz ve eski yönetim adresi çalışmaya devam eder.

```sh
node scripts/roofpos-owner.js activate "$OWNER_EMAIL"
```

Bu işlem yönetim oturumlarını ve süreli destek görünümlerini kapatır. Satış terminalleri etkilenmez. Başka bir adrese yeniden bağlama reddedilir. Sorun halinde önce kullanıcı kimliğini, postayı, yönetici rolünü, doğrulayıcıyı ve vekil başlığını inceleyin. Tabloyu elle değiştirmeyin.

HQ kısa sürede düzeltilemiyorsa geri dönün. Komut yalnız bağlı sahibin adresiyle çalışır, bütün yönetim oturumlarını kapatır, HQ ve Team girişini durdurur ve eski yönetim adresini yeniden açar. Kişi ve rol kayıtları değişmez, işlem kaydına yazılır. Düzelince `activate` yeniden çalıştırılır.

```sh
node scripts/roofpos-owner.js deactivate "$OWNER_EMAIL"
```

Önceki bir uygulama sürümüne dönmek gerekirse önce dış vekilde tüm yönetim API yollarını kapatın. Eski sürümler sahip kuralını bilmez.

Sahip bağlandıktan sonra `platform-admin.js`, hiçbir kapıdan giremeyecek kişiyi reddeder: ikinci bir yönetici ya da @roofpos.com dışındaki bir adres eklenemez.

7. HQ’da yalnızca kurulumda sabitlenen kimlik, doğrulanmış e-posta ve aktif ADMIN ile oturum açılabildiğini sınayın. HQ → Ekip bölümünde doğrulanmış @roofpos.com hesaplarına Teknik destek veya Müşteri operasyonları rolü atayın. İki hesapla ayrı ayrı giriş yaparak doğrudan sayfa erişimini, rolü kaldırmayı ve oturumun kapanmasını sınayın. Eski CRM ile müşteri adreslerinde yönetim API’sine erişilememeli.

## Ana adres ve www (ayrı adım)

Alt adresler çalıştıktan sonra yapın. Bu adım alt adreslere, çalışan kasaya ve postaya dokunmaz.

1. Uygulamanın kendi Caddy'sine ana adresi tanıtın. Bizim sunucuda: `sunucu_dosyalari.py kasa apply --ana-adres`. Başka bir kurulumda `EXTRA_SITE_ADDRESSES` değerinin sonuna `http://roofpos.com` ekleyin. `www` eklenmez, onu dış vekil yönlendirir. Eklenmezse ana adres boş gövdeyle 200 döner.
2. `sudo python3 -IB nginx_kur.py --kur ana` çalıştırın. Alt adresler ya da uygulama hazır değilse başlamaz.
3. DNS'te yalnız kök ve `www` kayıtlarını (A, varsa AAAA) bu sunucuya çevirin. Önce eski değerlerini not edin. MX, TXT ve diğer kayıtlar değişmez. Hemen ardından 2. adımdaki komutu yeniden çalıştırın; sertifika o zaman alınır. Bu birkaç dakikada ana adres açılmaz.
4. Kontrol edin: `https://roofpos.com/api/health/ready` gövdesi `{"status":"ok","database":"ok"}` olmalı. `https://www.roofpos.com/fiyatlar` ana adrese gitmeli. `https://roofpos.com/sitemap.xml` yalnız roofpos.com adreslerini yazmalı. Kurumsal posta alımını yeniden deneyin.

Ana adreste giriş, kayıt, parola, davet, hesap seçimi, `/panel` ve personel ekranı (`/m`) app.roofpos.com'a, `/satis` pos.roofpos.com'a gider. Oturum ve kasa anahtarı tarayıcıda adrese bağlı saklandığı için bu ekranlar tek adreste kalmalı.

Geri dönüş: kök ve `www` kayıtlarını eski değerlerine çevirin, `sudo python3 -IB nginx_kur.py --geri-al ana` çalıştırın.

`SITE_ADDRESS` bu adımda değişmez. E-postalardaki doğrulama ve davet bağlantıları `APP_URL` üzerinden bu adresi kullandığı için eski adresi açmayı sürdürür. Yeni adresten kayıt alınmaya başlamadan önce bu değişiklik ayrı planlanmalı, çünkü çalışan kasanın adresi de odur.

## Adresler

| Alt alan | İşlev |
| --- | --- |
| hq | Tek şirket sahibi |
| team | Rol atanmış çalışanlar |
| app | İşletme paneli |
| pos | Satış terminali, /satis |
| menu | QR menü, /menu ve /menu/işletme |
| market | İşletme panelinde market |
| support | İşletme panelinde destek |
| partners | İş ortaklığı başvurusu için mevcut destek formu. Bağımsız bayi paneli içermez. |
| developers | İşletmenin API erişimi ve anahtar yönetimi |
| api | Sadece /v1/ altındaki veri API’si |
| status | API ve veritabanı için anlık sağlık kontrolü |

Pazaryeri, destek, iş ortaklığı ve geliştirici bağlantıları app.roofpos.com oturumunu kullanır. QR menüye doğrudan erişim için işletmenin geçerli bağlantısı gerekir. Mevcut Windows ve tarayıcı terminallerini alan adı değiştirerek otomatik taşımayın. Tarayıcı depolaması adrese bağlıdır.

## Doğrulama

Rota testi iki bölümdür: dış vekilin kuralları (ana adres ve www dahil) ve dış vekil ile `deploy/Caddyfile` arka arkaya. `caddy` PATH'te değilse yolunu `CADDY` ile verin.

`check_nginx.py` aynı istekleri gerçek nginx'e ve Caddy'ye gönderip yanıtları karşılaştırır; canlı akış, büyük yükleme, WebSocket ve uygulamanın Caddy'siyle zinciri de dener. `test_nginx_kur.py` kurulum betiğini sahte bir sunucu kökünde, araya hata sokarak dener. nginx yolu `ROOF_NGINX` ile verilir; Ubuntu 22.04'ün 1.18 sürümüyle ve güncel bir sürümle çalıştırın.

```sh
python3 deploy/roofpos/check_routes.py
python3 deploy/roofpos/check_nginx.py --uzun
python3 deploy/roofpos/test_nginx_kur.py
npm run test:db -w apps/api -- --runTestsByPath test/roofpos-portals.e2e-spec.ts test/rls-coverage.e2e-spec.ts
npm test -w apps/web -- src/pages/platform/roof src/pages/platform/staffSite
```

Veritabanı testleri için yalnızca atılabilir bir PostgreSQL örneğini TEST_ADMIN_URL ile verin. Rota testi yerel HTTP ile yapılır ve gerçek DNS, TLS veya posta teslimatını doğrulamaz.
