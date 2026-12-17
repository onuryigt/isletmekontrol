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

Veritabanı arşivi PostgreSQL kayıtlarını içerir. Görev fotoğrafları için
`deploy/backup/yedek.sh` içindeki `BACKUP_UPLOADS_DIR` ayrı arşiv üretir.
Veritabanı yedeğinin başarılı görünmesi fotoğraf arşivini doğrulamaz.
Dosya deposunu, uygulamanın kullandığı şifreleme anahtarlarını ve kurulum
ayarlarını ayrıca koruyun. Şifreli kayıtları açabilmek için geri yüklemede
aynı anahtarların kullanılabildiğini doğrulayın.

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

## Üretim bağlantısı olmadan geri yükleme provası

Depo kökünde normal Linux kullanıcısı ile çalıştırın. Yerel bağımlılıklar,
üretilmiş Prisma istemcisi ve motorları ile PostgreSQL 16 gerekir.

```bash
node scripts/rehearse-backup.mjs
```

Betik parametre kabul etmez. Bağlantı adresi, arşiv veya parola istemez.
Özel geçici klasörde yalnız Unix soketiyle çalışan bir küme oluşturur.
Depodaki geçişleri uygular, iki örnek hesap ekler ve uygulama rolüne
izinlerini verir. API, mutfak zamanlayıcısı ve dış sağlayıcılar çalıştırılmaz.

- `/usr/lib/postgresql/16/bin` içinde `pg_dump` ve `pg_restore` varsa
  gerçek `scripts/backup.sh` arşivini, SHA-256 dosyasını ve ikinci, boş
  kümede geri yüklemeyi sınar. Rol ve izinler ayrıca oluşturulur.
- Sistem sunucusu yoksa bu çalışma alanındaki `/workspace/pg` altında
  kurulu PostgreSQL 16 kullanılabilir. İstemci araçları yoksa sunucu tamamen
  durdurulur. Veri klasörü arşivlenip SHA-256 kontrolünden sonra yeni
  konuma açılır. Bu yol aynı PostgreSQL sürümünde kapalı küme kurtarmayı
  sınar. Üretimdeki özel biçimli `.dump` akışını doğrulamaz.
- Geçişlerin başarı ve dosya özetleri, sütunlar, kısıtlar, indeksler,
  işlevler, RLS kuralları, her genel şema tablosunun satır sayısı ve
  sıralanmış içerik özeti karşılaştırılır. Tek kuruşluk değişikliğin satır
  sayısı değişmeden saptandığı ayrı işlemde denenir ve değişiklik geri alınır.
- Kısıtlı rolün hesap seçmeden veri görememesi, iki hesabı ayrı okuyabilmesi
  ve bir kasa hareketini diğer hesaba geçirememesi gerekir. Hesap başına
  bir bekleyen mutfak gönderimi, 12.345 kuruşluk nakit girişi ve süresi
  dolmuş üç kredilik rezervasyon aynı kalmalıdır. Provada bunlar gönderilmez,
  kapatılmaz veya yeniden ücretlendirilmez.
- Başarısız doğrulamada çıkış kodu sıfırdan farklıdır. Normal çıkışta geçici
  küme durdurulur ve prova klasörü kaldırılır. Şifreli arşiv, uzak kopya,
  yüklenen dosyalar ve gerçek yedeğin aylık denemesi ayrı kontrollerdir.

Gerçek kurtarmada kasa, yazıcı ve dış kanal bağlantılarını açmadan önce son
yedekten sonraki hareketleri ilgili kaynak kayıtlarıyla karşılaştırın.
Mutfak işlerinin daha önce basılıp basılmadığını, açık kasa bakiyelerini,
kart işlemlerinin sonucunu ve bekleyen yapay zekâ rezervasyonlarının sağlayıcı
kayıtlarını doğrulayın. Yedeğe dönmek dış dünyada tamamlanmış işlemleri geri
almaz. Belirsiz bir işlemi otomatik tekrarlamayın.

## KVKK notu

Silinen bir hesabın verisi yedeklerde `BACKUP_KEEP_DAYS` gün daha kalır.
Hesap kapatma metninde ve aydınlatma metninde bu süre belirtilmeli (avukat
incelemesi). Yedekten geri yükleme yapılırsa, o tarihten sonra silinmiş
hesaplar yeniden silinmelidir.
