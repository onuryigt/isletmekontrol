# Canlıya çıkış: sunucu, alan adı ve yedek

Bu belge ürünü boş bir sunucuya kurup bir alan adıyla HTTPS üzerinden açmayı
anlatır. Sunucu kiralamak, alan adı almak ve dış hesap açmak (e-posta servisi,
ödeme, yedek deposu) Onur'un kararıdır; aşağıdaki adımlar bunlar hazır
olduğunda uygulanır.

Kurulum `deploy/` klasöründedir:

| Dosya | Ne işe yarar |
| --- | --- |
| `deploy/docker-compose.yml` | Bütün servisler, tek komutla |
| `deploy/.env.example` | Alan adı, veritabanı parolaları, zamanlayıcılar, yedek ayarları |
| `deploy/api.env.example` | API ayarları (JWT, e-posta, ödeme, bildirim) |
| `deploy/Caddyfile` | HTTPS, web arayüzü, `/api` yönlendirmesi, güvenlik başlıkları |
| `deploy/api.Dockerfile`, `deploy/web.Dockerfile` | API ve web imajları |
| `deploy/backup/` | Günlük yedek servisi (`yedek` komutu) |
| `deploy/smoke-test.sh` | Bütün kurulumun uçtan uca denemesi (CI'da her PR'da çalışır) |
| `deploy/deploy.sh` | Yayın ve geri alma (`docs/otomatik-yayin.md`) |
| `deploy/docker-compose.kayit.yml` | İsteğe bağlı kayıt toplama (Grafana Alloy → Loki) |

## Servisler

```
İnternet ──80/443──> web (Caddy: HTTPS + web arayüzü)
                       └── /api/* ──> api (NestJS, port 3000, dışarı açık değil)
                                       └──> postgres (PostgreSQL 16, dışarı açık değil)
                     migrate (her açılışta bir kez: rol, migration, yetkiler)
                     backup  (her gün 03:30 yedek, isteğe bağlı şifreleme ve sunucu dışı kopya)
```

- **Tek komut:** `docker compose up -d --build`. Sıra kendiliğinden işler:
  veritabanı hazır olunca `migrate` çalışır; o başarıyla bitince API açılır;
  API sağlıklı olunca web açılır.
- **HTTPS:** Caddy, alan adı sunucuyu gösterdiği anda Let's Encrypt
  sertifikasını alır ve süresi dolmadan yeniler. Ayrı bir işlem gerekmez.
  HTTP istekleri HTTPS'e yönlendirilir.
- **Sağlık kontrolü:** `GET /api/health` (süreç ayakta mı) ve
  `GET /api/health/ready` (veritabanına ulaşıyor mu, ulaşamazsa 503). Docker
  bunlara bakar; dış izleme de aynı adresi kullanabilir.
- **Veritabanı rolleri:** migration ve yedek tablo sahibi rolüyle
  (`POSTGRES_USER`) çalışır. API yalnızca kısıtlı `isletme_app` rolüyle
  bağlanır (satır düzeyi güvenliğe tabi); bu rolü ve parolasını `migrate`
  servisi her açılışta kurar. Sahip parolası API'ye hiç verilmez.
- **Zamanlayıcılar** (`.env`, dakika): ciro hedefi kontrolü 15, bildirim ve
  e-posta kuyruğu 5, hesap silme taraması 60. Abonelik yenilemesi 0 (kapalı):
  gerçek ödeme sağlayıcısı bağlanınca 60 yapılır (iyzico ayarları:
  `docs/asama-16.md`). Tek API kopyası çalıştığı
  için hepsi bu sunucuda açıktır.
- **Redis yok:** bugünkü kod Redis kullanmıyor (istek sınırı bellek içinde, tek
  sunucu için yeterli). İkinci bir API sunucusu eklendiğinde istek sınırı için
  Redis bağlanmalı (`apps/api/src/common/rate-limit.ts`).

## 1. Sunucu

Öneri: Ubuntu 24.04 LTS, en az 2 vCPU, **4 GB RAM**, 40 GB disk. (2 GB
RAM'de web arayüzünün derlenmesi belleği aşabilir; o durumda 2 GB takas
alanı açın.)

Yeni bir sunucu olmalı: eski sistemin (`yönetim.theroofoffice.com`) çalıştığı
sunucuda 80 ve 443 portları dolu, ikisi aynı makinede çakışır.

```bash
# 1) Sistem güncel, saat dilimi
sudo apt update && sudo apt -y upgrade
sudo timedatectl set-timezone Europe/Istanbul

# 2) Güvenlik duvarı: yalnızca SSH, HTTP, HTTPS
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw enable

# 3) Docker (resmi depodan): https://docs.docker.com/engine/install/ubuntu/
#    Kurulumdan sonra deneyin:
docker compose version
```

Barındırma firmasının panelinde ayrı bir güvenlik duvarı varsa orada da 22,
80 ve 443 açık olmalı.

## 2. Kodu ve ayarları koymak

```bash
sudo mkdir -p /opt/isletme && sudo chown "$USER" /opt/isletme
git clone git@github.com:onuryigt/isletmekontrol.git /opt/isletme   # deploy key ile, aşağıda
cd /opt/isletme/deploy

cp .env.example .env
cp api.env.example api.env
chmod 600 .env api.env

# Parolaları üretip yazın:
openssl rand -hex 24   # -> POSTGRES_PASSWORD
openssl rand -hex 24   # -> APP_DB_PASSWORD
openssl rand -hex 32   # -> api.env içindeki JWT_SECRET
nano .env              # SITE_ADDRESS, ACME_EMAIL ve parolalar
nano api.env           # JWT_SECRET, APP_NAME
```

Depo özel olduğu için sunucunun GitHub'dan çekebilmesi gerekir: sunucuda bir
SSH anahtarı üretip depoya yalnızca okuma izinli "deploy key" olarak eklemek
en sade yoldur.

`.env` ve `api.env` dosyaları yedekte yoktur. Bir kopyasını güvenli bir yerde
(parola yöneticisi gibi) saklayın: `JWT_SECRET` ve parolalar kaybolursa yedek
geri yüklense bile uygulama rolü parolası yeniden yazılmalı ve herkesin oturumu
kapanır.

## 3. Alan adını sunucuya bağlamak

Önce alan adının DNS yönetim ekranına (alan adının alındığı firma ya da
Cloudflare gibi bir DNS servisi) şu kayıtlar girilir. Örnekte alan adı
`ornekalanadi.com`, uygulama `app.ornekalanadi.com` adresinde; sunucunun IP
adresi barındırma panelinde yazar.

| Tür | Ad | Değer | TTL |
| --- | --- | --- | --- |
| A | `app` | sunucunun IPv4 adresi (ör. `203.0.113.10`) | 300 |
| AAAA | `app` | sunucunun IPv6 adresi (varsa; yoksa bu satırı girmeyin) | 300 |
| CAA | `@` | `0 issue "letsencrypt.org"` (isteğe bağlı: sertifikayı yalnızca Let's Encrypt verebilir) | 3600 |

Notlar:

- Uygulamayı alt alan adında (`app.`) açmak, ana alan adını (`ornekalanadi.com`)
  ileride tanıtım sitesine bırakır. Uygulama doğrudan ana alan adında
  açılacaksa `A` kaydının adı `@` olur ve `.env`'de `SITE_ADDRESS=ornekalanadi.com`
  yazılır.
- **AAAA kaydı yanlışsa sertifika alınamaz.** Sunucunun IPv6 adresi yoksa ya
  da emin değilseniz AAAA girmeyin.
- Cloudflare kullanılırsa kayıt ilk kurulumda "yalnızca DNS" (gri bulut)
  olmalı; Caddy sertifikayı aldıktan sonra istenirse vekil açılabilir
  (SSL modu "Full (strict)").
- İlk kurulumda TTL 300 (5 dakika) yanlış bir kaydı çabuk düzeltmeyi sağlar;
  her şey oturunca 3600 yapılabilir.
- `www` yönlendirmesi isteniyorsa `www.app` için de A kaydı açılıp
  `deploy/Caddyfile` sonundaki yorumlu blok etkinleştirilir.

Kaydın yayıldığını sunucudan ya da kendi bilgisayarınızdan denetleyin:

```bash
dig +short app.ornekalanadi.com A      # sunucunun IPv4 adresi dönmeli
dig +short app.ornekalanadi.com AAAA   # boş ya da sunucunun IPv6 adresi
```

Doğru adres dönmeden bir sonraki adıma geçmeyin: Caddy sertifika isterken
Let's Encrypt bu adrese 80. porttan ulaşır. Çok sayıda başarısız deneme
Let's Encrypt'in saatlik sınırına takılır.

### Personel adresi (isteğe bağlı: platform ekibi için ayrı alan adı)

Platform ekibi (yönetici, destek, operasyon) yönetim paneline ayrı bir
adresten girebilir; ör. müşteriler `app.ornekalanadi.com`, ekip
`crm.ornekalanadi.com/panel`. İki adres aynı kurulumu (aynı web, API ve
veritabanı) gösterir. Ayar boşsa hiçbir şey değişmez: yönetim paneli müşteri
adresinde `/yonetim` altındadır.

Ayarlıyken:

- Personel adresinde `/panel` yönetim panelidir; `/` ve girişten sonrası
  `/panel`'e gider, eski `/yonetim/...` bağlantıları `/panel/...` olur.
  Kayıt, müşteri paneli, satış ekranı gibi müşteri yolları bu adreste açılmaz
  (müşteri adresine bağlantı veren bilgi ekranı).
- Müşteri adresinde `/yonetim/...` personel adresine (`/panel/...`) gönderilir.
  Oturum adres başınadır: ekip personel adresinde bir kez daha giriş yapar.
- Yetki değişmez: yönetim paneli yine platform rolü ve iki adımlı doğrulama
  ister; müşteri hesabıyla giren kişi ret ekranı görür.
- `platform-admin.js` "parolanı belirle" bağlantısını personel adresiyle yazar.

Kurulum:

1. DNS: `crm` için de `app` ile aynı `A` (varsa `AAAA`) kaydı girilir.
2. `deploy/.env`: `STAFF_SITE_ADDRESS=crm.ornekalanadi.com` (https:// olmadan).
   `docker compose up -d` ile API, migrate ve web bu ayarı alır.
3. Sertifika: Caddy doğrudan 80/443'te çalışıyorsa iki ad için de
   Let's Encrypt sertifikasını kendisi alır (`deploy/Caddyfile` iki adresi
   dinler). Önde nginx varsa sertifikayı nginx yönetir: ikinci adı aynı
   sertifikaya ekleyin (ör. `certbot --nginx -d app.ornekalanadi.com -d crm.ornekalanadi.com`)
   ya da ayrı sertifika alın.
4. nginx önde ise aynı `server` bloğuna ikinci adı ekleyin ve `Host`
   başlığını olduğu gibi iletin (tarayıcı ve Caddy hangi adreste olunduğunu
   buradan anlar):

   ```nginx
   server_name app.ornekalanadi.com crm.ornekalanadi.com;
   location / {
       proxy_pass http://127.0.0.1:<caddy-kapısı>;
       proxy_set_header Host $host;
       proxy_set_header X-Forwarded-Proto $scheme;
   }
   ```

5. Deneme: `https://crm.ornekalanadi.com/panel` giriş ister, ardından iki
   adımlı doğrulama; `https://app.ornekalanadi.com/yonetim` personel adresine
   gider; `https://crm.ornekalanadi.com/kayit` bilgi ekranı gösterir.

API tarafında ek köken açılmaz: iki adres de kendi `/api` yolunu kullanır
(aynı köken). `CORS_ORIGINS` doluysa personel adresi listeye kendiliğinden
eklenir; başka köken eklenmez.

### E-posta için DNS (e-posta servisi seçilince)

E-postaların spam klasörüne düşmemesi için seçilen servisin (Resend, Brevo,
Amazon SES…) verdiği kayıtlar aynı DNS ekranına girilir: gönderici alan adı
doğrulaması, **SPF** (`TXT`, `v=spf1 include:... ~all`), **DKIM** (servisin
verdiği `TXT` ya da `CNAME` kayıtları) ve **DMARC** (`_dmarc` adında `TXT`, ör.
`v=DMARC1; p=none; rua=mailto:dmarc@ornekalanadi.com`). Kesin değerler
servisin panelinde yazar; buraya önceden yazılamaz.

## 4. Açmak

```bash
cd /opt/isletme/deploy
docker compose up -d --build
docker compose ps            # postgres, api, web, backup: Up (healthy); migrate: Exited (0)
docker compose logs -f web   # "certificate obtained successfully" görülmeli
```

Tarayıcıdan `https://app.ornekalanadi.com` açılır, kayıt ekranından ilk hesap
oluşturulur. Denetim:

```bash
curl -fsS https://app.ornekalanadi.com/api/health/ready   # {"status":"ok","database":"ok"}
```

### Yayına almadan önce

- [ ] E-posta servisi seçildi, `api.env`'de `MAIL_DRIVER`, `MAIL_FROM` ve
      anahtar yazıldı, DNS kayıtları girildi (yoksa kayıt kodu gitmez).
- [ ] `APP_NAME` ürün adıyla güncellendi.
- [ ] Yasal metinler avukat tarafından gözden geçirildi (kullanım koşulları,
      KVKK aydınlatma, mesafeli satış, veri saklama süreleri).
- [ ] Yedeğin sunucu dışı kopyası ayarlandı ve bir geri yükleme denendi
      (aşağıda).
- [ ] Dış izleme: `https://.../api/health/ready` adresini birkaç dakikada bir
      yoklayan bir servis (hesap açmak Onur'un kararı).

### Veritabanı bağlantıları

API en çok 15 veritabanı bağlantısı açar. `api.env` içindeki `DB_POOL_SIZE` bunu
değiştirir; PostgreSQL'in `max_connections` değerinin (varsayılan 100, deneme
kurulumunda 40) belirgin altında kalmalı: göç, yedek ve kurulum betikleri de bağlanır.

Bir şubenin istekleri bağlantıların en çok üçte birini, bir hesabınkiler üçte
ikisini tutar. Fazlası bağlantı almadan sırada bekler; gün sonu alan bir şube
öteki işletmeleri ve aynı işletmenin öteki şubelerini durdurmaz. Sınır her API
süreci için ayrıdır: birden çok süreçte toplam bağlantı `süreç × DB_POOL_SIZE` olur.

Sırası 4 saniyede gelmeyen ya da kilidi işlem süresinde (çoğu işlemde 5 saniye)
alamayan istek `503` ve `BUSY` koduyla döner; o veritabanı işlemi hiçbir şey
yazmaz. Kasa ekranı satış komutunu aynı işlem kimliğiyle kendisi yeniden
gönderir, çevrimdışı kuyruk kaydı tutup sonra dener. API günlüğünde
"Veritabanı sırası ya da kilidi zamanında alınamadı" satırları artarsa uzun
süren işlemi arayın; yalnız bağlantı sayısını artırmak yetmeyebilir.

## 5. Güncelleme

GitHub ayarları girildiyse ana dala giren her değişiklik kendiliğinden
yayınlanır; açılmazsa önceki sürüme dönülür (`docs/otomatik-yayin.md`).
Elle:

```bash
cd /opt/isletme
deploy/deploy.sh yayinla origin/main   # önce yedek alır, açılmazsa geri döner
deploy/deploy.sh geri-al               # bir önceki sürüme
deploy/deploy.sh durum
```

`migrate` servisi yeni migration'ları kendiliğinden çalıştırır. Migration'lar
geri alınamaz: güncelleme veritabanını bozduysa önceki sürüme dönülür
(`geri-al`) ve güncellemeden hemen önce alınan yedek geri yüklenir (aşağıda).

## 6. Yedek

`backup` servisi her gün `BACKUP_TIME`'da (varsayılan 03:30, İstanbul saati)
ve servis ilk açıldığında bir yedek alır. Yedekler sunucuda
`deploy/backups/` altında `BACKUP_KEEP_DAYS` gün (varsayılan 14) tutulur.
Her yedeğin yanında `.sha256` özeti vardır. Ayrıntı: `docs/yedekleme.md`.

```bash
cd /opt/isletme/deploy
docker compose exec backup yedek simdi     # hemen yedek
docker compose exec backup yedek liste     # yedekler
docker compose exec backup yedek dene      # en yeni yedeği geçici veritabanına açıp denetle
docker compose logs backup                 # zamanlayıcı günlüğü
```

`yedek dene` asıl veritabanına dokunmaz: yedeği geçici bir veritabanına açar,
özeti, migration kaydını ve satır düzeyi güvenliği denetler, sonra siler.
**Ayda bir çalıştırın.**

### Sunucu dışı kopya (karar bekliyor)

Yedek yalnızca bu sunucuda durursa sunucu kaybında yedek de gider. Ayarlar
hazır, hangi yerin kullanılacağı Onur'un kararı:

- **Başka bir sunucuya (rsync/SSH):** `.env`'de
  `BACKUP_RSYNC_TARGET=kullanici@ikinci-sunucu:/yedek/isletme`.
  `deploy/backup-keys/` klasörüne `id_ed25519` (yalnızca bu iş için üretilmiş
  anahtar, `chmod 600`) ve `known_hosts` (`ssh-keyscan ikinci-sunucu > known_hosts`)
  konur. Her yedekten sonra dosya ve özeti oraya kopyalanır; kopya başarısız
  olursa o gün başarılı yedek sayılmaz ve servis en geç 26 saat içinde sağlıksız görünür.
- **Nesne depolama (S3 uyumlu) ya da barındırma firmasının yedek hizmeti:**
  hesap ve ücret gerektirir; seçilince eklenir.

Sunucu dışına çıkan yedek kişisel veri içerir (KVKK): **şifreleyin.**
Kendi bilgisayarınızda bir GPG anahtarı üretin, yalnızca açık anahtarı
sunucuya koyun:

```bash
# kendi bilgisayarınızda
gpg --quick-gen-key yedek@ornekalanadi.com
gpg --armor --export yedek@ornekalanadi.com > yedek-acik-anahtar.asc
# sunucuya: deploy/backup-keys/yedek-acik-anahtar.asc, sonra .env:
#   BACKUP_GPG_PUBLIC_KEY_FILE=/keys/yedek-acik-anahtar.asc
#   BACKUP_GPG_RECIPIENT=yedek@ornekalanadi.com
```

Özel anahtar sunucuda durmaz; şifreli yedek yalnızca o anahtarla açılır.
Özel anahtarın bir kopyası güvenli bir yerde saklanmalı: kaybolursa şifreli
yedekler de kaybolur.

### Yedekten geri dönmek

Asıl veritabanını yedekle değiştirmek (felaket ya da bozuk güncelleme).
Bu sıra CI'da her PR'da `deploy/smoke-test.sh` ile denenir.

```bash
cd /opt/isletme/deploy
docker compose exec backup yedek liste                 # hangi yedek?
docker compose stop web api                            # yazmayı durdur
# Veritabanını boşalt (GERİ ALINAMAZ: önce doğru yedeği seçtiğinizden emin olun)
docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d postgres \
  -c "DROP DATABASE $POSTGRES_DB WITH (FORCE)" -c "CREATE DATABASE $POSTGRES_DB"'
docker compose exec backup yedek geri-yukle /backups/isletme_20270101T003000Z.dump
docker compose up -d                                   # migrate yetkileri yeniden verir, API açılır
```

`yedek geri-yukle` dolu bir veritabanının üzerine yazmaz; önce boşaltılması
gerekir. Şifreli yedek (`.dump.gpg`) sunucuda açılamaz (özel anahtar yok):
kendi bilgisayarınızda `gpg --decrypt` ile çözüp `.dump` dosyasını sunucudaki
`deploy/backups/` klasörüne koyun.

Yeni bir sunucuya taşınırken: 1–4. adımlar yapılır, `docker compose up -d
postgres` ile yalnızca veritabanı açılır, yedek `deploy/backups/` altına
kopyalanır, `docker compose up -d backup` ve yukarıdaki `geri-yukle` komutu,
sonra `docker compose up -d`.

## 7. Kurulumu yerelde denemek

Alan adı ve sunucu olmadan bütün kurulum bir bilgisayarda (Docker ile)
denenebilir. Web 18080 ve 18443 portlarına bağlanır (makinenin 80/443'ü
dolu olsa da çalışır; `SMOKE_HTTP_PORT` / `SMOKE_HTTPS_PORT` ile değişir):

```bash
deploy/smoke-test.sh
```

Betik `SITE_ADDRESS=localhost` ile kurar, HTTPS ve web'i, kayıt ve girişi,
yedek ve geri yükleme denemesini, şifreli yedeği ve felaket provasını sınar,
sonra her şeyi siler.
