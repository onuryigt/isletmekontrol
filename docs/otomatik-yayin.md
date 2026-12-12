# Otomatik yayın, hata takibi ve kayıt toplama

Ana dala giren her değişiklik, CI (testler + uçtan uca kurulum denemesi)
geçince üretim sunucusuna kendiliğinden yayınlanır. Yeni sürüm sağlıklı
açılmazsa sunucu bir önceki sürüme kendiliğinden döner.

Sunucu henüz yok. Aşağıdaki ayarlar girilene kadar "Yayın" iş akışı hiçbir
şey yapmaz, yalnızca "sunucu ayarlanmadı, yayın atlandı" notu düşer.

## Nasıl çalışır

1. CI ana dalda yeşil biter.
2. `.github/workflows/deploy.yml` sunucuya SSH ile bağlanır, `deploy/deploy.sh`
   dosyasını gönderir ve `deploy.sh yayinla <commit>` çalıştırır.
3. Sunucuda `deploy.sh`:
   - aynı anda ikinci bir yayını engeller (kilit),
   - **yayından önce yedek alır** (`yedek simdi`; alınamazsa yayın yapılmaz),
   - kodu o commit'e getirir ve imajları commit etiketiyle derler (ör.
     `isletme-api:4990c67a1b2c`); bu sırada eski sürüm çalışmaya devam eder,
   - derleme hata verirse hiçbir şeyi değiştirmeden durur,
   - yeni sürümü açar (önce `migrate`), API ve web'in yeni etiketle sağlıklı
     çalıştığını ve `https://<alan-adı>/api/health/ready` yanıtını bekler,
   - sağlıklı açılmazsa son kayıtları yazar ve **önceki sürüme döner**,
   - başarılıysa eski imajları temizler (son 3 sürüm sunucuda kalır).
4. `DEPLOY_URL` verildiyse iş akışı siteyi dışarıdan da denetler.

Yayın sırasında site birkaç saniye yanıt vermeyebilir (kapsayıcılar yeniden
açılırken). Derleme sunucuda yapıldığı için sunucu en az 4 GB RAM olmalı
(`docs/canliya-cikis.md`).

Bu akış CI'da her PR'da baştan sona denenir (`deploy/deploy-test.sh`): ilk
yayın, veriler korunarak yeni sürüm, açılmayan bir sürümden kendiliğinden geri
dönüş, elle geri alma ve kayıt toplama.

## Onur'un yapacakları (sunucu kiralandığında)

Sunucuyu `docs/canliya-cikis.md` adım 1–4'teki gibi kurun. Ek olarak:

**1. Sunucuda yayın kullanıcısı.** Kodun durduğu klasörün sahibi olan, docker
çalıştırabilen bir kullanıcı:

```bash
sudo adduser --disabled-password deploy
sudo usermod -aG docker deploy
sudo chown -R deploy /opt/isletme
```

**2. Sunucunun GitHub'dan çekebilmesi.** `deploy` kullanıcısıyla bir anahtar
üretip GitHub'da depoya **yalnızca okuma** izinli "Deploy key" olarak ekleyin;
depo adresi SSH olmalı:

```bash
sudo -u deploy ssh-keygen -t ed25519 -N "" -f /home/deploy/.ssh/id_ed25519
sudo -u deploy cat /home/deploy/.ssh/id_ed25519.pub   # GitHub > Settings > Deploy keys
cd /opt/isletme && sudo -u deploy git remote set-url origin git@github.com:onuryigt/isletmekontrol.git
sudo -u deploy git fetch                               # ilk seferde github.com'u onaylayın
```

**3. GitHub Actions'ın sunucuya girebilmesi.** Kendi bilgisayarınızda ayrı bir
anahtar üretin, açık yarısını sunucuya ekleyin:

```bash
ssh-keygen -t ed25519 -N "" -C github-yayin -f yayin_anahtari
ssh-copy-id -i yayin_anahtari.pub deploy@SUNUCU_IP
ssh-keyscan -t ed25519 SUNUCU_IP        # çıktısı DEPLOY_KNOWN_HOSTS olacak
```

**4. GitHub ayarları** (depo > Settings > Secrets and variables > Actions):

| Tür | Ad | Değer |
| --- | --- | --- |
| Secret | `DEPLOY_SSH_KEY` | `yayin_anahtari` dosyasının tamamı (özel anahtar) |
| Secret | `DEPLOY_KNOWN_HOSTS` | `ssh-keyscan` çıktısı |
| Variable | `DEPLOY_HOST` | Sunucunun IP'si ya da adı |
| Variable | `DEPLOY_USER` | `deploy` (boşsa `deploy`) |
| Variable | `DEPLOY_PORT` | SSH portu (boşsa 22) |
| Variable | `DEPLOY_PATH` | Kodun yeri (boşsa `/opt/isletme`) |
| Variable | `DEPLOY_URL` | İsteğe bağlı: `https://alanadi.com`, dışarıdan denetim için |
| Variable | `DEPLOY_AUTO` | İsteğe bağlı: `false` yazılırsa yalnızca elle yayın |

`DEPLOY_HOST`, `DEPLOY_SSH_KEY` ve `DEPLOY_KNOWN_HOSTS` üçü de girilince
yayın açılır. `yayin_anahtari` dosyasını GitHub'a girdikten sonra
bilgisayarınızdan silebilirsiniz.

## Elle yayın ve geri alma

GitHub'da **Actions > Yayın > Run workflow**:

- `islem: yayinla`, `ref`: dal, etiket ya da commit (varsayılan `main`).
  CI'dan geçmemiş bir dal da yayınlanabilir; dikkat.
- `islem: geri-al`: bir önceki başarılı sürüme döner (imajı sunucuda durur,
  derleme yapılmaz).

Sunucuda doğrudan:

```bash
cd /opt/isletme
deploy/deploy.sh durum              # çalışan, önceki ve son 10 yayın
deploy/deploy.sh geri-al
deploy/deploy.sh yayinla <commit>
```

Yayın durumu `deploy/.yayin/` klasöründedir (`gecmis` dosyası: tarih, etiket,
commit, sonuç).

## Migration'lar ve geri dönüş

Geri dönüş **kodu** önceki sürüme getirir; veritabanı değişiklikleri geri
alınmaz. Bu yüzden:

- Migration'lar ileriye uyumlu yazılır: önce sütun/tablo eklenir, kod geçer,
  eskisi ayrı bir sonraki sürümde kaldırılır. Böylece önceki sürüm yeni
  şemayla da çalışır ve geri dönüş güvenlidir.
- Her yayından hemen önce yedek alınır. Bir migration veriyi bozduysa:
  önceki sürüme dönün (`geri-al`), sonra `docs/canliya-cikis.md` "Yedekten
  geri dönmek" adımlarıyla yayın öncesi yedeği geri yükleyin.
- Migration yarıda kaldıysa (`P3009` hatası), `migrate` kaydında hangi
  migration olduğu yazar; düzeltilip `npx prisma migrate resolve` ile
  işaretlenmeden yeni yayın açılmaz. Bu durumda yayın kendiliğinden önceki
  sürüme döner, site çalışmaya devam eder.

## Hata takibi

API, web ve mobil uygulama hataları Sentry biçiminde gönderir; Sentry,
GlitchTip ve Bugsink üçü de bu biçimi kabul eder. DSN girilmedikçe hiçbir şey
gönderilmez.

| Nereden | Ayar | Ne gönderilir |
| --- | --- | --- |
| API | `deploy/.env` > `SENTRY_DSN` | Beklenmeyen hatalar (500), arka plan işlerinin hataları, çöküşler (bir sonraki açılışta) |
| Web | `deploy/.env` > `WEB_SENTRY_DSN` | Ekran hataları, yakalanmamış hata ve söz (promise) hataları |
| Mobil | derlemede `EXPO_PUBLIC_SENTRY_DSN` | JavaScript hataları (yerel/native çöküşler değil) |

Her hatada sürüm (commit etiketi), ortam, istek no, yöntem ve yol, kullanıcı
ve hesap no bulunur. E-posta adresleri, parolalar, jetonlar ve bağlantıdaki
kullanıcı adı/parola gönderilmeden `[gizli]` / `[e-posta]` olarak silinir.
Aynı hata dakikada bir kez, toplamda dakikada en çok 30 (web'de 10) hata
gönderilir; servis ulaşılamazsa uygulama etkilenmez.

Web'in ayarı derlemeye gömülmez: Caddy `/runtime-config.js` dosyasını
`deploy/.env`'deki değerlerle sunar, DSN değişince yalnızca `web` yeniden
açılır (`docker compose up -d web`).

Seçenekler (fiyatlar 12 Aralık 2026'da sitelerinden):

| Seçenek | Ücret | Not |
| --- | --- | --- |
| **Sentry** (sentry.io) | Ücretsiz: tek kullanıcı, ayda 5.000 hata. Team: aylık ödemede 29 $/ay, yıllıkta 26 $/ay, ayda 50.000 hata | En olgun arayüz; veri ABD ya da AB'de |
| **GlitchTip** (glitchtip.com, barındırılan) | Ücretsiz: ayda 1.000 olay. Small: 15 $/ay, 100.000 olay. Medium: 50 $/ay | Sentry uyumlu, açık kaynak; kendi sunucunuzda da ücretsiz |
| **Bugsink** (kendi sunucunuzda) | Ücretsiz, sınırsız | Tek Docker kapsayıcısı; bakımı sizde. İsteğe bağlı destek kullanıcı başı 15 €/ay |

Öneri: başlangıçta **Sentry'nin ücretsiz katmanı**.
Ayda 5.000 hata ilk müşteriler için yeter; dolarsa ya GlitchTip
Small ya da Bugsink'e geçilir, uygulamada yalnızca DSN değişir. Kişisel veri
yurt dışına çıktığı için (kullanıcı ve hesap numarası, yol) KVKK metnine
"hata takibi hizmeti" olarak eklenmeli; bunu istemiyorsanız Bugsink kendi
sunucunuzda kalır.

## Kayıt (günlük) toplama

API günlükleri üretimde JSON'dur: her satırda seviye, zaman, bağlam ve istek
no. Caddy de her isteği JSON yazar ve API'ye aynı istek numarasını
(`X-Request-Id`) geçirir; kullanıcıya dönen yanıtta da bu numara vardır.
Bir hatanın izini sürmek için:

```bash
cd /opt/isletme/deploy
docker compose logs --since 1h api | grep '<istek-no>'
docker compose logs --since 1h api | grep '"level":"error"'
```

Günlükler sunucuda kapsayıcı başına 5 × 20 MB tutulur. Sunucu dışında
saklamak ve aramak için Grafana Alloy hazır (`deploy/docker-compose.kayit.yml`):
`deploy/.env`'e `EK_COMPOSE=docker-compose.kayit.yml` ve Loki adresini
yazıp bir yayın yapmak yeterli. Günlükler `service`, `level`, `ortam`
etiketleriyle gider.

| Seçenek | Ücret | Not |
| --- | --- | --- |
| Yalnızca sunucuda (şimdiki) | Ücretsiz | `docker compose logs` ile; sunucu giderse günlük de gider |
| **Grafana Cloud** | Ücretsiz: ayda 50 GB günlük, 14 gün saklama. Pro: 19 $/ay + kullanım | Alloy ayarı hazır; arama, grafik ve uyarı aynı yerde |
| Kendi Loki'niz | Ücretsiz (sunucu masrafı) | İkinci bir sunucu gerekir; bakımı sizde |

Öneri: **Grafana Cloud ücretsiz**. Bu ürünün günlüğü ayda birkaç GB'ı
geçmez. Hesap açılınca Grafana Cloud > Loki > "Send logs" sayfasındaki adres,
kullanıcı no ve erişim anahtarı `LOKI_URL`, `LOKI_USER`, `LOKI_PASSWORD`
olur.
