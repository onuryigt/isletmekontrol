# 24. aşama: vardiya talebinin süresi dolması ve şubeler arası takas

22–23. aşamalardaki vardiya değişikliği, takas ve devir talepleri iki yönden
genişledi:

1. Sonuçlanmayan talep artık sonsuza kadar açık kalmıyor; süresi dolunca
   kendiliğinden kapanıyor ve ilgili kişilere bildirim gidiyor.
2. Aynı işletmenin farklı şubelerindeki çalışanlar birbiriyle takas
   yapabiliyor ya da vardiya devredebiliyor. Bu durumda iki şubenin
   yöneticisi ayrı ayrı onaylıyor.

## Kendiliğinden kapanma

Açık bir talep (iş arkadaşının yanıtını ya da yöneticinin kararını
bekleyen) şu iki andan hangisi önce gelirse o anda kapanır:

| Neden | Ne zaman | Personelin gördüğü metin |
|---|---|---|
| Vardiya başladı | Talepteki vardiyalardan biri (ya da istenen yeni saat) başladığında | "Vardiya başladı, talep artık uygulanamaz" |
| İş arkadaşı yanıt vermedi | Talep açıldıktan 48 saat sonra | "48 saat içinde iş arkadaşından yanıt gelmedi" |
| Yönetici karar vermedi | İş arkadaşı kabul ettikten (ya da saat değişikliği talebi açıldıktan) 72 saat sonra | "72 saat içinde yönetici kararı verilmedi" |

- Kapanan talebin durumu **Süresi doldu** olur; nedeni hem web'de hem
  telefonda talebin altında yazar. Açık talepte de "… saatine kadar karar
  verilmezse kapanır" gibi bir satır görünür.
- Bildirimler: talebi açan kişiye ve teklif edilen iş arkadaşına
  `SHIFT_REQUEST_EXPIRED` ("… talebiniz kendiliğinden kapandı"), talep
  yöneticinin onayındaysa ilgili şube yöneticilerine
  `SHIFT_REQUEST_EXPIRED_MANAGER`. Web zilinde ve telefon bildiriminde
  dokununca ilgili talep açılır.
- Süresi dolmuş talebe onay/ret/kabul denenirse sunucu "Bu talebin süresi
  doldu." der (409).
- Tarama sunucuda 5 dakikada bir çalışır, tüm hesaplara bakar. Hesap
  sınırlarını (RLS) aşmak için yalnızca açık talebi olan hesapların
  kimliklerini veren `shift_request_open_account_ids()` veritabanı işlevi
  kullanılır; her hesabın talepleri kendi oturum bağlamında kapatılır.

### Ayarlar (sunucu ortam değişkenleri)

| Değişken | Varsayılan | Ne |
|---|---|---|
| `SHIFT_REQUEST_EXPIRY_INTERVAL_MINUTES` | 5 (`deploy/`), 0 (geliştirme) | Tarama aralığı; 0 kapalı |
| `SHIFT_REQUEST_PEER_HOURS` | 48 | İş arkadaşının yanıt süresi |
| `SHIFT_REQUEST_MANAGER_HOURS` | 72 | Yöneticinin karar süresi |

## Şubeler arası takas ve devir

- **Değişiklik iste** ekranında (web `/m/vardiya/talep` ve telefon) takas ve
  devir listeleri artık aynı işletmenin tüm şubelerindeki çalışanları ve
  vardiyaları gösterir. Kendi şubesindekiler önde; başka şubedekilerin
  yanında şube adı yazar ("Deniz Ak · Bornova"). Başka şubeden biri
  seçilince "iki şubenin yöneticisi de onaylamalı" bilgisi çıkar.
- Başka bir **işletmenin** şubesi seçilemez; sunucu bu isteği reddeder.
- Akış: iş arkadaşı kabul eder → iki şubenin yöneticisi ayrı ayrı onaylar.
  - Bir şube onaylayınca talep açık kalır; diğer şubenin yöneticilerine
    "<şube> şubesi onayladı, sizin onayınız bekleniyor" bildirimi gider.
    Kayıt defterine "Şubeler arası vardiya talebi bir şube adına onaylandı"
    yazılır.
  - İki şubeyi de yöneten kişi (ör. bölge müdürü, hesap sahibi) tek
    onayla ikisini birden onaylar.
  - Herhangi bir şubenin yöneticisi reddederse talep reddedilir.
  - Son onayda takas/devir plana işlenir. Takasta her vardiya kendi
    şubesinde kalır, kişiler yer değiştirir; devirde vardiya kendi şubesinde
    kalır, başka şubeden gelen kişi onu karşılar.
- Onay anında aynı çakışma kuralları uygulanır (aynı saatte başka vardiya,
  onaylı izin) ve ek olarak: iki şube de açık ve aynı işletmede mi, kişiler
  hâlâ kendi şubelerinde çalışıyor mu. Sorun varsa "Şu an onaylanamaz: …"
  uyarısı çıkar.
- Yönetici ekranlarında (web panel ve telefon) şubeler arası talebin
  başlığında "Kadıköy ↔ Bornova" yazar; hangi şubenin onayının beklendiği
  görünür. Talep her iki şubenin talepler listesinde de çıkar.

## API değişiklikleri

- `GET /shift-requests/options`: `branchId`, `branchName`; her iş arkadaşı ve
  vardiya için `branchId`, `branchName`, `otherBranch`.
- Talep görünümüne eklenenler: `targetBranchId`, `targetBranchName`,
  `crossBranch`, `sourceApprovedAt`, `targetApprovedAt`,
  `awaitingBranches`, `expiresAt`, `expiresReason`, `expiredReason`,
  `expiredReasonText`; vardiya özetlerine `branchId`.
- Yeni durum: `EXPIRED`. "Sonuçlanan" listesinde görünür.
- Veritabanı: `shift_change_requests` tablosuna hedef şube, şube bazlı onay
  ve kapanma nedeni sütunları; yeni migration
  `20261228000000_shift_request_expiry_cross_branch`.

## Dosyalar

| Dosya | Ne |
|---|---|
| `apps/api/src/workforce/shift-request-expiry.ts` (+ `.spec.ts`) | Kapanma zamanı ve nedeni hesabı |
| `apps/api/src/workforce/shift-request-expiry.scheduler.ts` | 5 dakikalık tarama |
| `apps/api/src/workforce/shift-requests.service.ts` | Şubeler arası talep, iki şube onayı, kapanma ve bildirimler |
| `apps/api/prisma/schema.prisma`, `migrations/20261228000000_…` | Yeni sütunlar, durum, veritabanı işlevi |
| `apps/api/scripts/apply-app-role.js` | Uygulama rolüne işlev izni |
| `apps/api/test/shift-requests.e2e-spec.ts` | 9 yeni uçtan uca test (toplam 26) |
| `apps/web/src/pages/staff/*`, `pages/panel/ShiftRequestsPage.tsx`, `lib/shiftRequests.ts` | Web ekranları |
| `apps/mobile/src/screens/ShiftsScreen.tsx`, `ShiftRequestScreen.tsx`, `manager/ShiftRequestsScreen.tsx` | Telefon ekranları |
| `apps/web/src/components/NotificationBell.tsx`, `apps/mobile/src/lib/push.ts` | Yeni bildirimlerin yönlendirmesi |
| `deploy/docker-compose.yml`, `.env.example` dosyaları | Yeni ayarlar |

Testler: API 594 (tamamı), web 190, mobil 101.

## Kapsam dışı

- Süreler işletme bazında ayarlanamıyor; tüm sistem için ortam
  değişkeniyle belirleniyor.
- Saat değişikliği talebi yalnızca kişinin kendi şubesinde.
- Kapanmadan önce "talebin yakında kapanacak" hatırlatması yok.

## Onur'a kalanlar

Bu aşama yeni hesap, ödeme ya da dış hizmet gerektirmiyor. Sunucuda
varsayılan ayarlar kendiliğinden geçerli; süreleri değiştirmek isterseniz
yukarıdaki üç değişkeni `.env` dosyasına yazmanız yeterli.

Test sunucusunda denemek için:

1. Aynı işletmede iki şube açın, her birine bir personel ve bir yönetici
   ekleyin, iki personele vardiya atayın.
2. Birinci şubedeki personelle **Değişiklik iste → Takas** deyin; listede
   diğer şubedeki vardiya şube adıyla görünür. Gönderin.
3. Diğer personelle teklifi kabul edin.
4. Birinci şube yöneticisiyle onaylayın: talep açık kalır, "Bornova
   şubesinin onayı bekleniyor" yazar. İkinci şube yöneticisiyle onaylayın:
   kişiler yer değiştirir.
5. Kapanmayı görmek için bir talep açıp başlangıcı yakın bir vardiya seçin;
   vardiya başladıktan en geç 5 dakika sonra talep **Süresi doldu** olur ve
   bildirim gelir.
