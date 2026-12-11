# isletmekontrol (çalışma adı: isletme-saas)

İnsanların üye olup kendi hesaplarını açtığı, bir hesap altında birden çok
işletme ve şube yönettiği genel bir işletme yönetim ürünü. Bu depo eski
`Justgida-yonetim-ap` sisteminden bağımsız, sıfırdan kurulmuştur; eski
verileri veya eski işletmelere özel kuralları içermez.

Bu sürüm yol haritasının **1. aşamasıdır**: hesap, işletme, şube, kullanıcı,
roller, hesaplar arası veri ayrımı ve kayıt akışı. Arayüz henüz yok.

## Yapı

```
apps/api          NestJS 11 + Prisma 6 + PostgreSQL 16 API
  prisma/         şema ve göçler (RLS politikaları dahil)
  src/db          hesap bağlamı, Prisma hesap filtresi, RLS bağlantısı
  src/access      izin listesi, hazır roller, kapsam kontrolü
  src/auth        kayıt, giriş, ikinci hesap açma, davet kabulü
  src/businesses  işletme ve şube
  src/roles       hesaba özel roller
  src/members     üyeler ve davetler
  test/           gerçek veritabanıyla çalışan uçtan uca testler
docs/             tasarım notları
```

İleride `apps/web` (V2 yönetim paneli ve V1 personel mobil web / PWA) ve
`apps/mobile` (Expo) bu yapıya eklenecek.

## Çalıştırma

```bash
docker compose up -d                       # yerel PostgreSQL 16
cp apps/api/.env.example apps/api/.env     # değerleri doldurun
npm install
npm run prisma:generate -w apps/api
# Uygulama rolünü bir kez oluşturun (bkz. .env.example), sonra:
npm run db:migrate -w apps/api
npm run start:dev -w apps/api
```

## Testler

```bash
# Herhangi bir PostgreSQL 16'ya süper kullanıcı bağlantısıyla:
TEST_ADMIN_URL=postgresql://postgres:postgres@localhost:5432/postgres npm test
```

Testler `isletme_test` adlı veritabanını her seferinde sıfırdan kurar ve
uygulamayı kısıtlı rolle (`NOBYPASSRLS`) çalıştırır. Kapsam:

- birim: hesap filtresi, kapsam hesapları, hazır roller, parola, davet jetonu
- veritabanı: RLS'nin her tabloda açık ve zorunlu olduğu, hesap seçilmeden
  hiçbir satırın görünmediği, başka hesaba yazma/taşımanın reddedildiği
- API: kayıt, giriş, ikinci hesap, A'nın B'nin hiçbir kaydına ulaşamaması,
  roller, yetki yükseltme engeli, şube müdürü ve personel kapsamı, davet,
  salt okunur ve askıdaki hesap

## API (1. aşama)

İstekler `Authorization: Bearer <jeton>` ve hesap seçimi için
`X-Account-Id: <hesap kimliği>` başlığıyla gelir.

| Yol | Ne yapar |
| --- | --- |
| `POST /auth/signup` | Kişi + hesap + ilk işletme + ilk şube + hazır roller (14 gün deneme) |
| `POST /auth/login` | Jeton ve üye olunan hesapların listesi |
| `GET /me` | Kişi ve hesapları (hesap seçme ekranı) |
| `POST /accounts` | Giriş yapmış kişi yeni bir hesap açar |
| `GET/POST/PATCH /businesses` | İşletmeler |
| `GET/POST/PATCH /branches` | Şubeler |
| `GET /permissions` | Sistemdeki izinler ve izin verilen kapsamlar |
| `GET/POST/PATCH/DELETE /roles` | Hesaba özel roller |
| `GET/PATCH/DELETE /members` | Hesaptaki kişiler, rol ve birim atama |
| `GET/POST/DELETE /invitations` | Davet (jeton bir kez gösterilir) |
| `POST /invitations/accept` | Daveti yeni kullanıcı olarak veya giriş yapmış kişi olarak kabul |

Tasarım kararları için `docs/asama-1.md` dosyasına bakın.
