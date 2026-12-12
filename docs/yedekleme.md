# Yedekleme ve geri yükleme

> Docker kurulumunda (`deploy/`) bunların hepsini `backup` servisi yapar:
> `docker compose exec backup yedek simdi | liste | dene | geri-yukle`.
> Sunucu kurulumu, sunucu dışı kopya ve geri dönüş adımları:
> `docs/canliya-cikis.md`. Aşağıdakiler betiklerin kendisini ve Docker'sız
> kurulumu anlatır.

Bu not, tek sunuculu kurulum içindir (PostgreSQL aynı makinede ya da
erişilebilir bir sunucuda). Dış depolama hesabı açılmadı; yedeğin başka bir
yere taşınması aşağıda ayrı bir karar olarak duruyor.

## Ne yedeklenir

Bütün veri PostgreSQL'de. Uygulama sunucusunda kalıcı dosya yok (yüklenen
dosya özelliği henüz yok). Ortam değişkenleri (`.env`) ayrıca ve güvenli bir
yerde saklanmalı: `JWT_SECRET` ve veritabanı parolaları yedekte yoktur.

## Günlük yedek

```bash
BACKUP_DATABASE_URL=postgresql://postgres:PAROLA@localhost:5432/isletme \
BACKUP_DIR=/var/backups/isletme \
BACKUP_KEEP_DAYS=14 \
scripts/backup.sh
```

Betik (`scripts/backup.sh`):

- `pg_dump -Fc` ile sıkıştırılmış tek dosya üretir, adında UTC zaman damgası olur.
- Dosyayı `pg_restore --list` ile okuyup bozuk olmadığını denetler.
- `BACKUP_GPG_RECIPIENT` verilirse dosyayı o anahtarla şifreler.
- Yanına `.sha256` özetini yazar.
- `BACKUP_KEEP_DAYS` günden eski yedekleri siler.

Bağlantı **tablo sahibi** rolüyle yapılmalı (migration'ları çalıştıran rol).
Kısıtlı uygulama rolü satır düzeyi güvenliğe takılır, tam yedek alamaz.

Her gece 03:30'da çalıştırmak için (crontab, `postgres` ya da ayrı bir yedek kullanıcısı):

```cron
30 3 * * * BACKUP_DATABASE_URL=... BACKUP_DIR=/var/backups/isletme /opt/isletme/scripts/backup.sh >> /var/log/isletme-yedek.log 2>&1
```

## Yedeği sunucudan çıkarmak

Yedek aynı diskte durursa disk ya da sunucu kaybında yedek de gider. Bir kopya
mutlaka başka bir yere gitmeli. Seçenekler (hesap açmak ve ücret Onur'un kararı):

- Başka bir sunucuya `rsync`/`scp` (ek hesap gerekmez, ikinci bir makine gerekir).
- Nesne depolama (S3 uyumlu bir servis): hesap ve ücret gerekir.
- Barındırma firmasının yedek/anlık görüntü (snapshot) hizmeti.

Şifrelenmemiş yedek kişisel veri içerir (KVKK): sunucu dışına çıkacaksa
`BACKUP_GPG_RECIPIENT` ile şifreleyin.

## Geri yükleme

Boş bir veritabanına:

```bash
createdb -U postgres isletme_geri
# Şifreliyse önce: gpg --output yedek.dump --decrypt yedek.dump.gpg
pg_restore --no-owner --no-privileges --dbname=postgresql://postgres:PAROLA@localhost:5432/isletme_geri yedek.dump
# Uygulama rolünün tablo izinleri yedekte yok; yeniden verin:
DATABASE_URL=postgresql://postgres:PAROLA@localhost:5432/isletme_geri APP_DB_ROLE=isletme_app \
  node apps/api/scripts/apply-app-role.js
```

Satır düzeyi güvenlik kuralları, fonksiyonlar ve şema yedeğin içindedir.
Uygulama rolü (`isletme_app`) yedekte yoksa önce oluşturun:
`CREATE ROLE isletme_app LOGIN PASSWORD '...' NOSUPERUSER NOBYPASSRLS;`

**Ayda bir geri yükleme denemesi yapın.** `scripts/restore-test.sh` yedeği
geçici bir veritabanına açıp denetler ve siler (asıl veritabanına dokunmaz):

```bash
RESTORE_ADMIN_URL=postgresql://postgres:PAROLA@localhost:5432/postgres \
BACKUP_DIR=/var/backups/isletme scripts/restore-test.sh
```

Denenmemiş yedek, yedek sayılmaz.

## KVKK notu

Silinen bir hesabın verisi yedeklerde `BACKUP_KEEP_DAYS` gün daha kalır.
Hesap kapatma metninde ve aydınlatma metninde bu süre belirtilmeli (avukat
incelemesi). Yedekten geri yükleme yapılırsa, o tarihten sonra silinmiş
hesaplar yeniden silinmelidir.
