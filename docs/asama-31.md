# 31. aşama: tekrarlı görevler ve fotoğraflı tamamlama

Bu aşamada 3. aşamadaki görev sistemine iki şey eklendi:

- **Tekrarlı görevler:** yönetici "açılış kontrolü", "kapanış temizliği"
  gibi işleri bir kez tanımlar; görev her gün, seçilen günlerde ya da
  haftada bir kendiliğinden açılır.
- **Fotoğraflı tamamlama:** bir görev "fotoğraf iste" olarak işaretlenir.
  Personel tamamlarken fotoğraf ekler, yönetici tamamlanan görevde
  fotoğrafı görür.

## Ekranlar

| Kim | Nerede | Ne yapar |
| --- | --- | --- |
| Yönetici (görev yönetme izni) | Panel › Görevler › **Tekrarlı** | Kuralları listeler: sıklık, saat, şube, kime, sıradaki gün. Ekler, düzenler, **durdurur / devam ettirir**, siler |
| Yönetici | Panel › Görevler › Görev ekle/düzenle | **Tamamlarken fotoğraf iste** anahtarı |
| Yönetici (Expo) | Görev ver | **Tamamlarken fotoğraf: İste / İsteme** |
| Personel (web/PWA, `/m/gorevler`) | Görev kartı | **Fotoğraf ekle** (telefonda arka kamera açılır), küçük resimler, büyütme, kendi fotoğrafını kaldırma |
| Personel (Expo) | Görevler › kart | **Fotoğraf çek** (uygulama içi kamera), küçük resimler, büyütme, kaldırma |
| Herkes | Görev kartı | "Fotoğraf gerekli" ve "Tekrarlı · Her gün · 09:00" etiketleri |

Fotoğraf isteyen görevde fotoğraf yokken **Tamamladım** düğmesi kapalıdır
ve altında "Tamamlamak için önce fotoğraf ekleyin" yazar. Sunucu da aynı
kuralı uygular (`PHOTO_REQUIRED`).

## Tekrar kuralı

Bir kural şunları taşır: şube, başlık, açıklama, kime (boşsa şubedeki
herkes), kontrol listesi, fotoğraf iste, sıklık, saat, başlangıç ve
isteğe bağlı bitiş günü.

| Sıklık | Anlamı | Okunuşu |
| --- | --- | --- |
| `DAILY` | Her gün | "Her gün · 09:00" |
| `WEEKDAYS` | Seçilen günler (1 = Pzt … 7 = Paz) | "Pzt, Çar", "Hafta içi her gün", "Hafta sonu" |
| `WEEKLY` | Haftada bir, seçilen gün | "Her Pazartesi · 22:00" |

- **Saat** (`dueTime`, SS:DD) görevin son zamanıdır ve **şubenin saat
  dilimine** göre hesaplanır (şubede yoksa işletmeninki, o da yoksa
  İstanbul). Saat boşsa görevin son zamanı olmaz.
- Görev her gün **bir kez** açılır. Veritabanında `(kural, gün)` tekildir;
  zamanlayıcı kaç kez çalışırsa çalışsın aynı güne ikinci görev açılmaz.
- **Kaydedince bugün:** kural bugüne uyuyorsa bugünün görevi hemen açılır.
  Bugünün son saati geçmişse (ör. akşam "09:00 açılış kontrolü" kaydedildi)
  bugün açılmaz, ilk görev ertesi gün gelir.
- **Yönetici bugünün görevini silerse** o gün yeniden açılmaz.
- **Düzenleme ileriye dönüktür:** açılmış görevler olduğu gibi kalır,
  değişiklik sonraki günlerin görevlerine uygulanır. Kural bugüne yeni
  uymaya başladıysa bugünün görevi (saati geçmediyse) hemen açılır.
- **Durdur:** yeni görev açılmaz. **Devam ettir:** bugün uyuyorsa ve saati
  geçmediyse bugünün görevi açılır.
- **Sil:** kural gider, daha önce açılmış görevler kalır (yalnızca kurala
  bağlantıları kalkar).
- Dünden kalan açık görev açık kalır; ertesi gün yanına yenisi açılır.
  Eski görevler kapatılmaz ya da silinmez.
- Atanan kişi işten ayrılmışsa (üyeliği pasif) görev şubedeki herkese açılır.
- Arşivlenen şubede ya da işletmede görev açılmaz. Askıya alınmış / süresi
  biten hesaplarda zamanlayıcı çalışmaz (yalnızca deneme ve aktif hesaplar).
- Açılan görevler bildirim göndermez (her gün aynı bildirim gürültü olur).
  Görevler personelin görev listesinde ve ana ekran kartında görünür.

### Zamanlayıcı

`TASK_RECURRENCE_INTERVAL_MINUTES` dakikada bir (canlıda 15) bütün
hesapların çalışan kurallarına bakar. Açılıştan 10 saniye sonra da bir kez
çalışır. 0 ya da boşsa kapalıdır (geliştirme ve testler). Hesap listesi
`task_recurrence_account_ids()` adlı SECURITY DEFINER işleviyle alınır; her
hesabın işi o hesabın satır güvenliği (RLS) içinde yapılır.

## Fotoğraflar

- **Biçim:** JPEG, PNG ya da WEBP. Tür dosya adından ya da tarayıcının
  söylediğinden değil, **dosyanın ilk baytlarından** anlaşılır. Başka
  dosya `PHOTO_TYPE` hatasıyla reddedilir.
- **Boyut:** en fazla 8 MB (`TASK_PHOTO_MAX_MB`, 1–25). Büyükse
  `413 PHOTO_TOO_LARGE`. Web, yüklemeden önce fotoğrafı uzun kenarı 1600
  piksel JPEG'e küçültür; Expo düşük kalitede çeker. Normal bir fotoğraf
  birkaç yüz KB olur.
- **Sayı:** görev başına en fazla 5 fotoğraf.
- Fotoğraf **yalnızca görev açıkken** eklenir ve kaldırılır. Tamamlanan
  görevin fotoğrafı değiştirilemez (yeniden açılırsa değiştirilebilir).
- Kim ekler: görevi tamamlayabilen kişi (atanan kişi, ya da herkese açık
  görevde şubedeki personel) ve yönetici. Kim kaldırır: yükleyen kişi ya
  da yönetici. Kim görür: görevi görebilen herkes.
- Zorunluluk sonradan açılıp kapatılabilir. Tekrarlı kuralın "fotoğraf
  iste" ayarı açılan her göreve geçer.

### Saklama

Fotoğraflar bulut depolamaya değil **sunucunun diskine** yazılır:

```
<UPLOAD_DIR>/<hesap kimliği>/tasks/<görev kimliği>/<fotoğraf kimliği>.<jpg|png|webp>
```

- Her işletme hesabının kendi klasörü vardır. Yol yalnızca veritabanındaki
  kimliklerden kurulur, kullanıcının verdiği hiçbir ad yola girmez; yol
  kökün dışına çıkamaz. Klasörler 0750, dosyalar 0640.
- Fotoğraf yalnızca oturumlu ve yetkili istekle indirilir
  (`GET /tasks/:id/photos/:photoId`), herkese açık bir adresi yoktur.
- Görev silinince fotoğraf dosyaları da silinir. Hesap kalıcı silinince
  (5. aşama, KVKK) hesabın bütün fotoğraf klasörü silinir.
- Canlıda klasör `uploads` adlı Docker biriminde durur (`/data/uploads`).
  Konteyner yeniden kurulunca fotoğraflar kaybolmaz.

### Yedek

Veritabanı yedeği fotoğrafları içermez. Yedek servisi artık her yedekte
`uploads` birimini salt okunur bağlayıp `fotograf_<tarih>.tar.gz` arşivi de
alır: aynı saklama süresi (`BACKUP_KEEP_DAYS`), GPG anahtarı verildiyse aynı
şifreleme, `BACKUP_RSYNC_TARGET` verildiyse sunucu dışına kopya. Fotoğraf
arşivi alınamazsa veritabanı yedeği yine geçerli sayılır ve günlüğe
"FOTOĞRAF ARŞİVİ ALINAMADI" yazılır. Geri yüklemek için arşiv birime
açılır:

```
docker compose run --rm -v <arşiv klasörü>:/a api sh -c 'tar -C /data/uploads -xzf /a/fotograf_....tar.gz'
```

Arşiv her seferinde bütün fotoğrafları içerir. Fotoğraflar küçültüldüğü
için bu uzun süre sorun olmaz; çok büyürse artımlı yedeğe geçilmeli.

## API

| Yöntem | Yol | İzin | Ne yapar |
| --- | --- | --- | --- |
| GET | `/task-recurrences?branchId=` | Görev yönetme | Kurallar |
| POST | `/task-recurrences` | Görev yönetme | Kural ekler (bugünü açar) |
| PATCH | `/task-recurrences/:id` | Görev yönetme | Düzenler; `{ paused: true/false }` durdurur / devam ettirir |
| DELETE | `/task-recurrences/:id` | Görev yönetme | Siler (görevler kalır) |
| POST | `/tasks/:id/photos` | Görev görme + göreve dokunabilme | `multipart/form-data`, alan adı `photo` |
| GET | `/tasks/:id/photos/:photoId` | Görevi görebilme | Fotoğraf dosyası |
| DELETE | `/tasks/:id/photos/:photoId` | Yükleyen ya da yönetici | Kaldırır |

`POST /tasks` ve `PATCH /tasks/:id` artık `photoRequired` alır. Görev
yanıtında yeni alanlar: `photoRequired`, `photos[]` (`id`, `createdAt`,
`uploadedByName`, `mine`), `recurrenceId`, `occurrenceDate`,
`recurrenceLabel`. Kural yanıtında `label`, `nextOn` (önümüzdeki 14 gün
içindeki ilk gün), `paused`, `canManage` vardır.

## Veritabanı

Göç: `20261231300000_task_recurrence_photos`.

- `task_recurrences` (yeni): kural. Hafta günleri 1–7, saat SS:DD ve
  bitiş ≥ başlangıç veritabanında da denetlenir.
- `task_photos` (yeni): fotoğrafın kaydı (dosya yolu, tür, boyut, yükleyen).
  Görev silinince kayıtlar da silinir.
- `tasks`: `photo_required`, `recurrence_id`, `occurrence_date`.
  `(recurrence_id, occurrence_date)` tekil.
- İki yeni tabloda da satır güvenliği (RLS, `FORCE`) ve `tenant_isolation`
  kuralı var; uygulama filtresi (`TENANT_MODELS`) de iki tabloyu kapsar.

## Sunucu ayarları

| Değişken | Canlı (`deploy/`) | Anlamı |
| --- | --- | --- |
| `TASK_RECURRENCE_INTERVAL_MINUTES` | 15 | Tekrarlı görev taraması; 0 kapalı |
| `UPLOAD_DIR` | `/data/uploads` | Fotoğraf kökü (geliştirmede `apps/api/data/uploads`) |
| `TASK_PHOTO_MAX_MB` | 8 | Fotoğraf sınırı (1–25) |

`deploy/docker-compose.yml` `uploads` birimini ekler ve API ile yedek
servisine bağlar. Test sitesinde (`/opt/isletmekontrol-test`) ek bir şey
gerekmez: `git pull` + `dc up -d --build` birimi kendisi kurar.

## Testler

- API: `test/task-recurrence-photos.e2e-spec.ts` (12 test, gerçek
  PostgreSQL ve kısıtlı rol): günlük ve seçili gün üretimi, aynı gün tek
  görev, geçmiş saatte bugün açılmaması, silinen görevin geri gelmemesi,
  durdur/devam/düzenle/sil, yetki ve hesap ayrımı, dosya türü ve boyutu,
  hesap klasörüne yazma ve okuma, kaldırma yetkisi, en fazla 5 fotoğraf,
  fotoğrafsız tamamlanamama. `src/workforce/task-recurrence.spec.ts`
  kural mantığı ve dosya türü tanıma için birim testleri.
- Web: fotoğraf isteyen görevde tamamlama kilidi ve yükleme, tekrarlı
  etiketi, "fotoğraf iste" ile görev ekleme, tekrarlı kural ekleme ve
  durdurma.
- Expo: fotoğraf çekip yükleme ve sonra tamamlama, yöneticinin fotoğraf
  isteyen görev vermesi.

## Kapsam dışı

- Ayda bir, "her iki haftada bir" gibi sıklıklar.
- Tekrarlı görev açılınca bildirim, görev gecikince hatırlatma.
- Kural düzenlenince bugün açılmış görevin de güncellenmesi.
- Fotoğrafa not yazma, galeriden (önceden çekilmiş) fotoğraf seçme
  zorunluluğu ya da engeli. Web'de telefon kamerayı açar ama tarayıcı
  galeriden seçmeye de izin verebilir; Expo yalnızca kamerayla çeker.
- Fotoğrafların bulut depolamaya taşınması, artımlı fotoğraf yedeği.
- Yönetici Expo ekranlarından tekrarlı kural yönetimi (web panelinde).
