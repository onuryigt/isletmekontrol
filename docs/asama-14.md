# 14. aşama: otomatik yayın, hata takibi ve kayıt toplama

Ana dala giren değişiklik CI'dan geçince sunucuya kendiliğinden yayınlanır,
açılmazsa önceki sürüme döner. API, web ve mobil hatalar bir hata takibi
servisine, günlükler isteğe bağlı olarak Grafana Loki'ye gidebilir. Sunucu
olmadığı ve hiçbir hesap açılmadığı için hepsi kapalı; ayarlar ve
seçenekler `docs/otomatik-yayin.md` içinde.

## Eklenenler

- **Yayın iş akışı (`.github/workflows/deploy.yml`):** CI ana dalda yeşil
  bitince çalışır; elle "yayınla" ya da "geri al" da seçilebilir. Sunucu
  ayarları (`DEPLOY_HOST`, `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`) yokken
  atlanır. Yayınlar sırayla, iptal edilmeden çalışır.
- **Sunucu betiği (`deploy/deploy.sh`):** `yayinla <commit>`, `geri-al`,
  `durum`. Kilit, yayın öncesi yedek, commit etiketli imajlar (eski sürüm
  derleme boyunca çalışır), sağlık beklemesi, açılmazsa önceki sürüme
  kendiliğinden dönüş, sürüm geçmişi, eski imaj ve derleme önbelleği temizliği.
- **Yayın denemesi (`deploy/deploy-test.sh`, CI'da her PR'da):** ilk yayın,
  veriler korunarak yeni sürüm ve yayın öncesi yedek, açılmayan sürümde
  kendiliğinden geri dönüş, elle geri alma, kayıt toplamanın Loki'ye ulaşması.
- **API hata takibi (`apps/api/src/observability/`):** ek paket olmadan
  Sentry biçiminde gönderim (Sentry, GlitchTip, Bugsink). Bütün `error` ve
  `fatal` günlükleri (beklenmeyen 500'ler, zamanlayıcı hataları, eşlenmemiş
  veritabanı hataları) istek no, yöntem, yol, kullanıcı/hesap no ve sürümle;
  çöküşler diske yazılıp bir sonraki açılışta gönderilir. Gizli bilgi
  temizliği, tekrar ve hız sınırı.
- **Yapılandırılmış günlük:** üretimde JSON (`LOG_FORMAT`, `LOG_LEVEL`), her
  satırda istek no; isteğe bir erişim satırı (`ACCESS_LOG`, sağlık uçları
  hariç). Caddy her isteğe `X-Request-Id` verir, API yanıtta geri döndürür.
- **Web hata takibi (`apps/web/src/lib/error-reporting.ts`):** React ekran
  hataları ile yakalanmamış hatalar; ayar derlemede değil
  `/runtime-config.js` ile (Caddy, `WEB_SENTRY_DSN`).
- **Mobil hata takibi (`apps/mobile/src/lib/error-reporting.ts`):**
  JavaScript hataları, `EXPO_PUBLIC_SENTRY_DSN` ile derlemede açılır.
- **Kayıt toplama (`deploy/docker-compose.kayit.yml`, `deploy/kayit/`):**
  Grafana Alloy bütün kapsayıcı günlüklerini Loki'ye gönderir
  (`EK_COMPOSE` ile açılır).

## Bilinçli olarak yapılmayanlar

- **Resmi Sentry paketleri:** eklenmedi; kendi küçük gönderici yeterli ve
  üç servisle de çalışıyor. Mobil yerel (native) çöküşler ve performans
  izleme gerekirse `@sentry/react-native` sonradan eklenebilir.
- **Kesintisiz yayın:** tek sunucuda kapsayıcılar yeniden açılırken birkaç
  saniyelik kesinti olur. İkinci sunucu ya da yük dengeleyici gelince
  değişir.
- **İmaj kaydı (registry):** imajlar sunucuda derlenir; ek hesap ve depolama
  ücreti yok.

## Onur'un kararı / yapacakları

- Sunucu kiralanınca `docs/otomatik-yayin.md` "Onur'un yapacakları"
  (yayın kullanıcısı, deploy key, GitHub ayarları).
- Hata takibi servisi: Sentry (ücretsiz ya da Team 26–29 $/ay), GlitchTip
  (ücretsiz 1.000 olay ya da 15 $/ay) ya da Bugsink (kendi sunucuda ücretsiz).
- Günlük: yalnızca sunucuda ya da Grafana Cloud ücretsiz katman.
- KVKK metnine hata takibi ve günlük servisinin eklenmesi (avukat).
