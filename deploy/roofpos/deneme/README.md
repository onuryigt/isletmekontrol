# roofpos.com deneme kurulumu

Sahip ve çalışanların ürünü gezip denemesi için. Gerçek satış, gerçek para, gerçek müşteri bilgisi yok.
Çalışan kasa (`kasa`, 8110) ve test sitesiyle (`isletme`, 8100) aynı sunucuda durur ama onlardan ayrıdır:
kendi klasörü (`/opt/roofpos-deneme`), proje adı (`roofpos-deneme`), veritabanı, birimleri, parolaları ve yerel kapısı (`127.0.0.1:8120`).

**Kurulu denemeyi güncellemek ve otomatik yayını açmak için tek komut: [Otomatik yayın](#otomatik-yayın).** Aşağıdaki üç komut yalnız ilk kurulum içindir.

## Kurulum: üç komut

Üçü de sunucuda root olarak, sırayla yapıştırılır. Her birinin son satırı `SONUÇ:` ile başlar; çıktının tamamını gönderin.
`<commit>` incelenen sürümün 40 haneli kimliğidir ve hazır komutlarda dolu gelir.

**1. Kontrol.** Hiçbir siteyi değiştirmez; yalnız `/root/roofpos-kur` klasörüne o sürümün kopyasını indirir. Deneme ve nginx birlikte bakılır.

```sh
(S=<commit>; D=/root/roofpos-kur; umask 077; mkdir -p $D/$S && { [ -d $D/depo.git ] || git init -q --bare $D/depo.git; } &&
GIT_TERMINAL_PROMPT=0 git -C $D/depo.git fetch -q --depth 1 https://github.com/onuryigt/isletmekontrol.git $S &&
git -C $D/depo.git archive $S deploy | tar -x -C $D/$S && python3 -IB $D/$S/deploy/roofpos/deneme/kur.py kontrol)
```

**2. Kurulum.** `SONUÇ: HAZIR` görüldükten sonra. Önce iki parolayı sorar (hesap sahibi ve örnek personel), sonrasında soru yoktur.

```sh
python3 -IB /root/roofpos-kur/<commit>/deploy/roofpos/deneme/kur.py kur
```

Derler, kurar, örnek işletmeyi doldurur, kendini sınar. Yaklaşık 30-120 dakika sürer. Bağlantı koparsa iş sürer; aynı komut
kaldığı yerden devam eder ya da "zaten sürüyor" der. Süren işi durdurmak için aşağıdaki `kaldir` komutu yeter. Site bu adımdan sonra yalnız sunucunun içinden açıktır.

**3. Adresler.** `SONUÇ: DENEME KURULDU` görüldükten sonra:

```sh
python3 -IB /root/roofpos-kur/<commit>/deploy/roofpos/nginx_kur.py --kur hepsi --bekle 180
```

Önce 80 numaralı kapıyı hazırlar ve `80 HAZIR` yazıp bekler. **DNS ancak bu yazıdan sonra çevrilir**: önce çevrilirse nginx adları
tanımadığı için ziyaretçi başka bir işletmenin sitesini görür. DNS gelince 13 adresin sertifikasını alıp açar. Pencere kapanırsa ya da
süre dolarsa aynı komut yinelenir.

DNS (Hostinger): kök A kaydı ve `hq team app pos menu market support partners developers api status` için A kayıtları bu sunucuya.
`www` zaten köke bağlı, değişmez. MX, TXT ve ötekilere dokunulmaz. Kökün eski değeri ve TTL'i önce not edilir. nginx IPv6 dinlemiyorsa AAAA açılmaz.

### Geri alma

DNS'i eski haline getirin, sonra:

```sh
python3 -IB /root/roofpos-kur/<commit>/deploy/roofpos/nginx_kur.py --geri-al
python3 -IB /root/roofpos-kur/<commit>/deploy/roofpos/deneme/kur.py kaldir
```

İlki eklenen nginx dosyalarını, ikincisi yalnız denemeyi (veritabanı, yedekleri ve otomatik yayın dahil, onay sorarak) kaldırır. İkisi de kurulum hâlâ sürüyorsa önce onu durdurur,
yarım kalmış kurulumu da temizler; derleme sırasında bile kullanılabilir. İndirilen kopya için: `rm -r /root/roofpos-kur`.

### Öteki komutlar

`kur.py` aynı klasörde: `durum` sağlığı ve kapalılığı yeniden sınar, `ornek-yenile` örnek işletmeyi yeni parolalarla baştan kurar
(parola unutulursa da bu). `kur.py kur` dolu bir denemenin sürümünü değiştirmez; yeni sürümü aşağıdaki otomatik yayın kurar.
Betik `DURDUM:` yazarsa bir koşul tutmamıştır; nedeni yanındadır. Elle zorlamayın.

## Otomatik yayın

### Açmak: tek komut

Root olarak bir kez yapıştırılır. Soru sormaz, 30-90 dakika sürebilir; son satırı `SONUÇ:` ile başlar. Bağlantı koparsa iş sürer, aynı komut yinelenir.

```sh
(S=<commit>; D=/root/roofpos-kur; umask 077; mkdir -p $D/$S && { [ -d $D/depo.git ] || git init -q --bare $D/depo.git; } && GIT_TERMINAL_PROMPT=0 git -C $D/depo.git fetch -q --depth 1 https://github.com/onuryigt/isletmekontrol.git $S && git -C $D/depo.git archive -o $D/$S.tar $S deploy && tar -xf $D/$S.tar -C $D/$S && rm $D/$S.tar && exec python3 -IB $D/$S/deploy/roofpos/deneme/otomatik.py kur; echo 'SONUÇ: BAŞLAMADI. Sürüm GitHub'\''dan indirilemedi, siteye dokunulmadı. Aynı komutu yineleyin.')
```

Önce yalnız bakar: kurulu sürüm sağlıklı mı, yeni sürüm onun devamı ve `test/pos` dalında mı, bellek ve disk yeter mi. Biri tutmazsa
siteye dokunmadan `SONUÇ: BAŞLAMADI` yazar. Kasa ya da test sitesinin yayını sürüyorsa bitmesini kendisi bekler. Sonra yedeği alır, siteyi yeni sürüme geçirir ve zamanlayıcıyı açar. Parolalar ve veriler korunur.

Bundan sonra sunucu 5 dakikada bir GitHub'daki `release/roofpos` dalına bakar ve dal ilerlediyse o sürümü kurar.
**Bu dal yalnız CI'ı ve denetimi geçmiş commit'e ilerletilir**; dala yazabilen kişi siteye kod gönderebilir, dal GitHub'da korunmalıdır.
Sunucuya dışarıdan bağlantı açılmaz. Depo gizliyken sunucu dalı ancak salt okunur bir anahtarla okur; anahtar yoksa `durum` "GitHub okunamadı" der,
site eski sürümle çalışmayı sürdürür. Anahtar yalnız sunucuda üretilir, açık yarısı GitHub'da depo → Settings → Deploy keys altına
**"Allow write access" işaretlenmeden** eklenir. Ayar yalnız `depo.git` içindedir, başka hiçbir git işini etkilemez:

```sh
(umask 077; D=/root/roofpos-kur; K=$D/github-okuma
[ -d $D/depo.git ] && { [ -f $K ] || ssh-keygen -q -t ed25519 -N '' -C roofpos-okuma -f $K; } &&
curl -fsS https://api.github.com/meta | python3 -c 'import json,sys; [print("github.com",k) for k in json.load(sys.stdin)["ssh_keys"]]' > $K.hosts &&
git -C $D/depo.git config core.sshCommand "ssh -i $K -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$K.hosts" &&
git -C $D/depo.git config url.git@github.com:onuryigt/isletmekontrol.git.insteadOf https://github.com/onuryigt/isletmekontrol.git &&
echo && echo 'GitHub sayfasına yapıştırılacak satır:' && cat $K.pub && echo 'SONUÇ: ANAHTAR HAZIR' || echo 'SONUÇ: TAMAMLANMADI. Siteye dokunulmadı.')
```

### Bakmak ve durdurmak

| Komut (root) | Ne yapar |
| --- | --- |
| `roofpos-otomatik durum` | Yalnız okur: kurulu sürüm, son bakış, yedekler, varsa sorun |
| `roofpos-otomatik yeniden-dene` | Başarısız sayılan sürümü bir kez daha denetir |
| `roofpos-otomatik geri-al` | Bir önceki sürüme döner; ne silineceğini yazar ve onay sorar |
| `systemctl disable --now roofpos-otomatik.timer` | Otomatik yayını kapatır (süren yayını kesmez) |

Kayıtlar `/var/lib/roofpos-otomatik`, ayrıntılı günlük `journalctl -u roofpos-otomatik` içindedir.

### Onay ne zaman gerekir?

Root olarak çalışan kod, yukarıdaki komutla onaylanan kopyadır; indirilen yeni kod yalnız kapsayıcı içinde derlenir ve çalışır. Yeni sürümde
`kur.py`, `otomatik.py`, `compose.yml`, `derle.js`, `.env.example`, iki Caddyfile, iki Dockerfile, `deploy/docker-compose.yml` ya da `.dockerignore`
değişmişse sürüm kurulmaz, `durum` "ONAY BEKLİYOR" yazar ve doldurulmuş komutu gösterir. Değişiklik incelendikten sonra o tek komut hem sürümü kurar
hem yeni kopyayı onaylı kopya yapar.

### Bir yayında ne olur?

1. **Kontrol.** Yalnız ileri yönde, `test/pos` içinde bulunan commit kabul edilir. Kasa ya da test sitesinin yayını sürüyorsa, bellek ya da disk azsa beklenir.
2. **Derleme.** Site eski sürümle açıkken; aşağıdaki derleme sınırlarıyla, en düşük öncelikle.
3. **Yedek ve prova.** Veritabanının yedeği alınır, ayrı bir veritabanına geri yüklenir, yeni geçişler
   önce orada çalıştırılır, yeni API o kopyaya bağlanıp dışarıya kapalı açılır. Prova geçmezse siteye dokunulmaz ve kesinti olmaz.
4. **Geçiş.** Uyumluysa veritabanı geçişi site açıkken çalışır, kesinti yalnız API'nin yeniden açılması kadardır (provada 6-12 saniye). Uyumsuzsa site önce kapanır.
5. **Sınama.** Sürüm, sağlık, dışarıya kapalılık iki kez denetlenir; geçmezse önceki sürüme kendisi döner ve o sürümü bir daha denemez.

Derleme ya da indirme gibi yarıda kalan işler aynı commit için en çok 3 kez, en az yarım saat arayla denenir. Yeni commit gelince sayaç sıfırlanır.

### Veritabanı kuralları

Geçişler yalnız ileri yönde uygulanır, geri sarılmaz. Önceki sürüme dönmek iki ayrı yoldan olur:

- **Uyumlu geçiş** (yeni tablo, yeni isteğe bağlı ya da varsayılanlı sütun, yeni dizin, tür, fonksiyon): eski uygulama yeni şemada çalışır.
  Dönüşte yalnız uygulama döner, veritabanı olduğu gibi kalır, **hiçbir kayıt silinmez**.
- **Uyumsuz geçiş** (silme, ad ya da tür değiştirme, yeni kısıt, veri düzeltme; tanınmayan her şey): site kapatılır, son yedek site kapalıyken alınır,
  yeni sürüm dışarıya açılmadan baştan sona sınanır. Geçmezse o yedek yüklenir; arada kimse bir şey giremediği için kayıp olmaz
  (yalnız API'nin o birkaç dakikadaki kendi zamanlayıcı kayıtları gider, onlar yinelenir).
- Uyumsuz geçişten sonra **site açıldıysa yedek kendiliğinden yüklenmez**, çünkü açıldıktan sonra girilenleri silerdi. Sorun çıkarsa `durum`
  "ELLE BAKILMALI" der. `geri-al` kaç satışın silineceğini yazar ve onay bekler; onaydan sonra siteyi kapatır,
  bugünkü hâlin yedeğini alır ve ancak ondan sonra eski yedeği yükler. Silinen kayıtlar o dosyada durur.
- Geçiş yarıda kaldıysa ve site bu arada başka bir yoldan açıldıysa yedek yine yüklenmez. Yarım geçiş varken `kur.py kur` ve `kur.py ornek-yenile` çalışmaz.

Hangisi olduğuna `otomatik.py` dosyadaki SQL'e bakarak karar verir, emin olamadığını uyumsuz sayar. Elle incelenip uyumlu bulunan geçiş
`uyumlu-gecisler.txt` dosyasına, dosyanın özetiyle yazılır; o zaman site kapanmaz.

**Yarıda kalan geçiş** (Prisma "failed" yazar ve sonraki hiçbir geçişi çalıştırmaz): Prisma her geçişi tek işlem olarak çalıştırdığı için hata yazılmışsa
veritabanı onu bütünüyle geri almıştır; sonraki sürümde "geri alındı" diye işaretlenip yeniden çalışır. Bağlantı ya da elektrik kesildiyse sonucu
belli değildir: yalnız ekleme yapan geçişte iki olasılık kopyada denenir. Kendi `BEGIN/COMMIT`'i olan ya da veri değiştiren geçiş yarıda kalırsa durulur, elle bakılır.

Yedekler `/var/backups/roofpos-deneme` içindedir, yalnız root okur, son 5'i ve geri dönüş için gereken saklanır. Yüklenen dosyalar (görev fotoğrafları)
yedekte yoktur, geçişler onlara dokunmaz. Yedekler sunucunun dışına çıkmaz. Çalışan ve bir önceki sürümün imajları saklanır.

## Durum sayfası (status.roofpos.com)

`durum.py` uygulama kapsayıcılarından bağımsızdır: site kapansa da sayfa açılır ve kesintiyi gösterir. Kurulum root ile bir kez yapılır,
soru sormaz, yinelenebilir; son satırı `SONUÇ:` ile başlar. İlk ölçümde hiçbir adrese ulaşılamazsa kurmaz, eski sayfayı geri koyar. `<commit>` klasörü yukarıdaki komutlarla iner.

```sh
python3 -IB /root/roofpos-kur/<commit>/deploy/roofpos/deneme/durum.py kur
```

| Komut (root) | Ne yapar |
| --- | --- |
| `roofpos-durum bak` | Son ölçüm, betiğin sürümü, açık olaylar |
| `roofpos-durum olay ac --baslik "Fişler geç basılıyor" --metin "Nedenine bakıyoruz." --bolum satis` | Duyuru açar ve numarasını yazar |
| `roofpos-durum olay ekle <no> --asama cozuldu --metin "Fişler yeniden basılıyor."` | Aşama ekler: `inceleniyor`, `bulundu`, `izleniyor`, `cozuldu` (kapatır). Ölçülen kesintiye de eklenir |
| `roofpos-durum olay bakim --baslik "Sunucu bakımı" --metin "Ekranlar birkaç dakika açılmayabilir." --basla "2026-12-28 03:00" --bitis "2026-12-28 04:00"` | Planlı bakım (Türkiye saati) |
| `roofpos-durum olay liste`, `olay sil <no>` | Kayıtlar; yalnız elle yazılan silinir |
| `roofpos-durum kaldir` | Zamanlayıcıları kaldırır, eski sayfayı geri koyar. Ölçüm kayıtları kalır |

Yazılan metni herkes görür. `--baslik-en` ve `--metin-en` verilmezse İngilizce sayfada Türkçesi çıkar.

- **Ölçüm.** Dakikada bir, dışarıdan görünen HTTPS adreslerinden: sayfa, çağırdığı kod dosyası ve veritabanı yanıtı birlikte aranır. Hatada 5 saniyede bir
  yeniden denenir. Üst üste iki dakika hata kesintidir ve başlangıcı ilk hatadır. Daha kısa aksama olay açmaz ama günün süresine ve yüzdeye yazılır; tek kopan istek sayılmaz.
  Ölçümler arasına düşen birkaç saniyelik kesinti görülmeyebilir. Panel ile personel telefonu aynı adres ve kod olduğu için tek satırdır.
- **Sınırı.** Ölçen de sayfayı sunan da bu sunucudur. Sunucunun tamamı kapanırsa sayfa da açılmaz; o süre sonradan "ölçüm yok" görünür, açık sayılmaz.
- **Kayıtlar** `/var/lib/roofpos-durum` içindedir: `olcum.json` (günlük süreler, 120 gün; ölçülen olaylar), `duyuru.json` (elle yazılanlar; biçimi `duyuru_gecerli` denetler).
  Bozulan dosya `.bozuk` adıyla saklanır, son yedekle sürülür. Günlük: `journalctl -u roofpos-durum`.
- **Yenilenme.** Otomatik yayın yeni sürümü kurunca `roofpos-durum-yenile` betiği ve `status/sablon.html` şablonunu o sürümden alır, yetkisiz kullanıcıyla gerçek kayıtlar üzerinde
  sınar ve ölçüme verir. Sınamayı geçmeyen ya da ölçüm yapamayan sürümde son iyi kopya sürer. İndirilen betik root olarak hiç çalışmaz; root'un çalıştırdığı kopya
  ve systemd birimleri yalnız `kur` yinelenince değişir.

## Öteki siteler nasıl korunuyor?

- **Test sitesine bağlı değildir.** Üç imaj (`roofpos-deneme-api`, `-web`, `-migrate`) burada, `git archive` ile alınan kopyadan derlenir.
  Test sitesinin güncelleyicisine, imajlarına ve `/opt/isletmekontrol` klasörüne bakılmaz. Test sitesi bozuksa yalnız not yazılır.
- **Derleme sınırı.** İmajlar tek tek, 2944 MB bellek sınırıyla, düşük işlemci ve disk önceliğiyle derlenir. Eski BuildKit sürümleri
  `--memory` seçeneğini sessizce yok saydığı için sürüme güvenilmez: küçük bir derlemenin içinden sınır okunur, uygulanmıyorsa durulur.
- **Bellek ve disk.** Her derlemeden önce 3844 MB boş bellek aranır. Derleme sırasında boş bellek 600 MB'ın, boş disk 2000 MB'ın altına inerse ya da takas 1 GB artarsa
  derleme bırakılır. Çalışan denemenin üst sınırı 1120 MB, örnek işletme dolarken 2048 MB. Bellek biterse çekirdek önce denemeyi kapatır.
- **Yayınlar.** Kasa ya da test sitesi yayını sürüyorsa beklenir; derleme sırasında başlarsa derleme bırakılır, o bitince sürer.
- **Temizlik.** Yalnız denemenin kendi izini taşıyan ara katmanlar ve eski sürümler silinir. `node`, `caddy`, `postgres` imajları yalnız sunucuda yoksa
  indirilir, varsa yenilenmez. BuildKit ile derlenirse ortak derleme önbelleği silinmez, birkaç GB yer tutabilir.
- **Karşılaştırma.** İşlem sonunda öteki bütün kapsayıcıların kimliği ve açılış anı öncekiyle karşılaştırılır.

API `nest build` ile derlenmez, çünkü o 4 GB'tan fazla bellek ister. `derle.js` dosyaları tür denetimi yapmadan tek tek dönüştürür (yaklaşık 300 MB).
Tür denetimini aynı commit için CI yapar; bu yüzden **CI'ı geçmemiş commit kurmayın**.

`kur` kendisi şunları sınar: sağlık, deneme işareti, noindex, kapalı kayıt ve asistan girişi, API'nin doğrudan dışarı yolu olmadığı, girilen parolalarla
sahip ve personel girişi, belgelerdeki örnek parolanın reddi, örnek işletmenin doluluğu, ikinci çalıştırmanın hiçbir şeyi değiştirmediği.

Depo gizliye alınırsa 1. komuttaki adres çalışmaz. O zaman sürüm önce sunucudaki kopyaya, o klasörün sahibi olan kullanıcıyla indirilir
(`git -C /opt/isletmekontrol fetch --no-write-fetch-head origin <dal>`), 1. komutta GitHub adresi yerine
`--upload-pack "runuser -u $(stat -c %U /opt/isletmekontrol) -- git-upload-pack" /opt/isletmekontrol` yazılır (git, başka kullanıcının klasörünü root'a doğrudan okutmaz).

## HQ'yu açmak (şirket sahibi)

`hq.roofpos.com` yalnız şirket sahibine açılır ve hazır parolası yoktur. Güncel sürüm kurulduktan sonra (`roofpos-otomatik durum` → `GÜNCEL`)
root olarak tek komut yapıştırılır. `<commit>` hazır komutta dolu gelir; dosya, otomatik yayının indirdiği kopyadan alınır.

```sh
(S=<commit>; D=/root/roofpos-kur; umask 077; mkdir -p $D/$S && { git -C $D/depo.git cat-file -e $S^{commit} 2>/dev/null || GIT_TERMINAL_PROMPT=0 git -C $D/depo.git fetch -q --depth 1 https://github.com/onuryigt/isletmekontrol.git $S; } && git -C $D/depo.git archive -o $D/$S.tar $S deploy && tar -xf $D/$S.tar -C $D/$S && rm $D/$S.tar && exec python3 -IB $D/$S/deploy/roofpos/deneme/hq.py; echo 'SONUÇ: BAŞLAMADI. Hiçbir şey değişmedi. Aynı komutu yineleyin.')
```

Şirket e-postasını (`@theroofglobal.com`), ilk seferde adı ve onayı sorar. Hesabı açar, iki adresi denetler, HQ'yu açar ve ekrana 30 dakikalık, tek kullanımlık
bir bağlantı yazar. Sonra: bağlantıyı aç, parola belirle, `hq.roofpos.com` adresinde gir, telefondaki doğrulayıcı uygulamayla eşle.
**Bu komutun çıktısını kimseye göndermeyin; bağlantı parola kadar gizlidir.** Hata çıktısında (`SONUÇ: TAMAMLANMADI`) bağlantı yoktur, o gönderilebilir.

- Yeniden çalıştırılabilir: parolayı, doğrulayıcıyı ve HQ'yu bozmaz, yalnız yeni bağlantı verir. Denemede e-posta gitmediği için **unutulan parola da böyle yenilenir**.
- Otomatik yayınla aynı kilidi kullanır; güncelleme sürerken başlamaz. Site eski sürümdeyse de başlamaz: eski sürümde parola sayfası denemede kapalıdır.
- `migrate` kapsayıcısının dış ağa yolu yoktur, açılmaz. İki adresin yanıtını sunucu HTTPS ile toplar, kararı `roofpos-owner.js` aynı kurallarla verir.
- Hesap ve HQ bağı veritabanındadır: otomatik güncellemede ve `kur.py ornek-yenile` sonrasında kalır, yalnız `kur.py kaldir` siler.
- Satış, işletme girişi ve otomatik yayın etkilenmez. Yalnız yönetim oturumları kapanır; `team.roofpos.com` da aynı anda çalışmaya başlar.

Telefon kaybolursa doğrulayıcıyı sıfırlamak için (`/opt/roofpos-deneme` içinde, sahibin e-postasıyla):
`docker compose -p roofpos-deneme --env-file .env -f docker-compose.yml -f deneme.yml run --rm --no-deps migrate node scripts/platform-admin.js 2fa-sifirla <e-posta>`

## Giriş

- Sahip: `demo@kiyikahve.test`. Personel: `ad.soyad@kiyikahve.test`, ör. `mert.yilmaz@kiyikahve.test` (şube müdürü), `elif.koc@kiyikahve.test` (kasiyer). Bütün örnek personelin parolası aynıdır.
- Panel `app.roofpos.com`, satış ekranı `pos.roofpos.com`. Terminal eşleme kodu panelden alınır.
- Hazır PIN yoktur. Satış ekranına girecek herkese panelden siz PIN verin, önce kendinize. Kimse kendi iadesini onaylayamaz; iade denemek için şube müdürüne de PIN verin.
- Örnek hesap 60 günlük deneme süresiyle açılır. Süre dolarsa `kur.py ornek-yenile` yeni süreyle baştan kurar.
- Dışarıdan hesap açma kapalıdır. Çalışanı davet bağlantısıyla ekleyin; e-posta gitmediği için bağlantıyı kendiniz iletin.
- Kişiler, telefonlar ve satışlar uydurmadır. **Gerçek müşteri ya da çalışan bilgisi girmeyin.** Yedek yalnız sürüm değişirken alınır ve sunucuda kalır.

## Dışarıya ne gidebilir?

Yalnız yapay zekâ isteği, başka hiçbir şey. Üç kat vardır: ayarlarda öteki sağlayıcılar kapalı; API sürecinde kendi veritabanı dışına bağlantı kapalı
(`APP_ENVIRONMENT=demo`, `apps/api/src/common/demo-egress.ts`); Docker ağında API ve veritabanının dışarıya yolu yok.

**Yapay zekâ istisnası** (sahibin kararı, 28 Aralık 2026). API, `DEMO_EGRESS_AI: "on"` ile yalnız dört adresin 443 kapısına bağlanabilir: `api.openai.com`,
`api.anthropic.com`, `generativelanguage.googleapis.com`, `api.x.ai`. API'nin ağı yine dışarıya kapalıdır; bu adlar iç ağda `cikis` kapsayıcısını gösterir. O da bağlantı
açılırken yazılan adı listeyle karşılaştırır, tutmazsa kapatır, tutarsa şifreli trafiği olduğu gibi taşır. Betik `compose.yml` içindedir, liste ancak root onayıyla değişir.
HQ'ya girilen anahtarla yapılan kullanım o anahtarın sahibine ücretlenir. HQ'daki "özel sağlayıcı" adresleri kapalı kalır.
`kur.py durum` bağlantıyı sınar ve sonucu `yapay zekâ bağlantısı:` satırında yazar. Kapatmak için `DEMO_EGRESS_AI` satırı ve `cikis` servisi kaldırılır.

| Alan | Denemede |
| --- | --- |
| Kart terminali, banka QR | Bağlı cihaz yok. Kart ödemesi yalnız kayıttır; program "ayrı cihazda onaylandı" diye sorar, gerçek banka cihazından **kart çekmeyin** |
| Yazar kasa (Hugin, GMP3), e-belge | Kapalı, mali belge oluşmaz |
| Abonelik ödemesi, fatura | Kapalı |
| E-posta, SMS, telefon bildirimi | Gitmez. Doğum günü iletisi zamanlayıcısı kapalı |
| Yapay zekâ (HQ'daki ya da müşterinin kendi anahtarı) | **Açık**, yukarıdaki dört adres. Kurulum soruları, menü metni, eklenen fotoğraf ve asistan sorusu sağlayıcıya gider |
| Tarayıcı bildirimi, GoPOS/Kardo bağlantısı, bağlantıdan menü okuma | Panelden ayarlanabilir ama bağlantı engellenir, ekranda "bağlanılamadı" görünür |
| Dış asistan bağlantısı (Claude, ChatGPT) | Dışarıdan bağlanıp veri okuyan yol. Giriş kapısında kapalı, bağlantı kurulamaz |
| Yemek platformları, muhasebe programları | Gerçek bağlantı açılamaz |
| Hata takibi, dış yedek | Kapalı |

Mümkün kalan: panelden açılan veri API'si anahtarını ya da kasa ajanını alan kişi, onunla deneme verisini kendi bilgisayarından okuyabilir ve yazabilir; anahtarı kimseye vermeyin.
Şubedeki bilgisayara kurulan yazdırma köprüsü kendi ağındaki yazıcıya fiş basabilir, para çekmecesini açabilir.
Bağlantıya tıklayan kişinin tarayıcısı dış sayfa açabilir. Yapay zekâ anahtarı veritabanında şifreli durur ve yalnız kendi sağlayıcısına gönderilir. Panele başka bir hizmetin gerçek anahtarını girmeyin.

## Arama motorları

Bütün adreslerde `X-Robots-Tag: noindex` ve her şeyi kapatan `robots.txt`; site haritası yoktur. Kural `web.Caddyfile` içindedir, öteki kurulumlar değişmez.

## Tanıtım sitesi

roofpos.com yeni tanıtım sitesini gösterir; `.env` içindeki `MARKETING_SITE` satırı boş kalabilir. Eski sayfalara dönmek için `/opt/roofpos-deneme/.env` dosyasına `MARKETING_SITE=kapali` yazıp 2. komutu aynı commit ile yineleyin.
Hesap açma kapalı olduğu için düğmeler destek@roofpos.com adresine yazdırır. Ayrıntı: [apps/site/README.md](../../../apps/site/README.md).

## Sınama

```sh
python3 -B deploy/roofpos/deneme/test_kur.py
python3 -B deploy/roofpos/deneme/test_otomatik.py
python3 -B deploy/roofpos/deneme/test_durum.py
python3 -B deploy/roofpos/deneme/test_hq.py
```

Hepsi CI'da koşar; `test_durum.py` dışındakiler sahte docker kullanır. `test_otomatik.py` geçişin her adımında hatayı ve sürecin ölmesini dener; her seferinde sitenin açık
kaldığını ve girilen hiçbir satışın kaybolmadığını arar.
