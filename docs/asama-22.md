# 22. aşama: telefonda vardiya talepleri ve vardiya planı

Personel artık telefondan kendi vardiyası için değişiklik isteyebiliyor,
yönetici de bu talepleri telefondan sonuçlandırabiliyor. Onaylanan talep
vardiya planına kendiliğinden işlenir; kimsenin elle vardiya düzeltmesi
gerekmez.

## Ne eklendi

### Personel (Vardiyam ekranı)

- Önümüzdeki iki haftanın vardiyaları eskisi gibi listelenir. Kişinin
  **kendi** ileri tarihli her vardiyasının altında **Değişiklik iste**
  düğmesi var; o vardiya için açık bir talep varsa düğme yerine
  "… talebi açık" yazar.
- **Değişiklik iste** ekranında üç tür talep:
  - **Saat değişikliği:** yeni başlangıç ve bitiş saati (bitiş başlangıçtan
    önceyse ertesi güne sarkar, en fazla 24 saat). Doğrudan yönetici onayına
    gider.
  - **Takas:** aynı şubedeki bir iş arkadaşının önümüzdeki 31 gün içindeki
    vardiyasıyla yer değiştirme.
  - **Devret:** vardiyayı aynı şubede çalışan bir iş arkadaşına bırakma.
  - İsteğe bağlı not (300 karakter).
- Takas ve devirde talep önce **iş arkadaşına** gider. O, Vardiyam
  ekranındaki **Size gelen teklifler** bölümünden "Kabul et" ya da "Geri
  çevir" der. Kabul ederse talep yönetici onayına düşer.
- **Talepler** bölümü: açılan ve gelen talepler, durumları (iş arkadaşının
  yanıtı bekleniyor / yönetici onayı bekleniyor / onaylandı / reddedildi /
  kabul edilmedi / geri çekildi), yöneticinin ret notu. Açık talep "Geri
  çek" ile geri alınır. Son 30 günün sonuçlananları görünür.

### Yönetici

- Ana ekrandaki Yönetim bölümüne **Vardiya planı** eklendi (izin:
  `SHIFT_MANAGE`). Onay bekleyen talep sayısı rozette görünür.
- **Vardiya planı:** seçilen şubenin haftası, gün gün kim hangi saatte
  çalışıyor; önceki/sonraki hafta; birden çok şube varsa şube seçimi. Onay
  bekleyen talep varsa üstte uyarı ve "Talepleri aç". Telefonda plan yalnız
  görüntülenir; vardiya yazmak ve düzenlemek web panelinde.
- **Vardiya talepleri:** "Açık" ve "Sonuçlanan" sekmeleri. Onay bekleyenler
  önde. Her talepte kim ne istiyor (ör. "Mehmet Kaya: Çar 17 Ara 09:00–17:00
  ↔ Ayşe Yılmaz: Per 18 Ara 09:00–17:00"), not ve talep zamanı. Onaylanırsa
  çakışma çıkacaksa (aynı saatte başka vardiya ya da onaylı izin) uyarı
  gösterilir ve Onayla kapalıdır; yönetici notla reddedebilir.
- Kişi kendi talebine karar veremez (hesap sahibi hariç); başka biri onaylar.

### Bildirimler

| Olay | Kime | Telefonda dokununca | Web'de |
|---|---|---|---|
| Takas/devir teklifi | İş arkadaşı | Vardiyam, teklif en üstte | `/m/vardiya` |
| Teklif geri çevrildi | Talebi açan | Vardiyam | `/m/vardiya` |
| Onay bekleyen talep | Şubeyi yöneten yöneticiler | Vardiya talepleri, talep en üstte | `/panel/vardiya` |
| Onaylandı / reddedildi | Talebi açan ve iş arkadaşı | Vardiyam | `/m/vardiya` |

Bildirimler "Vardiya" kategorisinde; sessiz saatler ve bildirim ayarları
eskisi gibi geçerli.

## API'de değişenler

- **Yeni tablo:** `shift_change_requests` (hesaba bağlı, satır düzeyi
  güvenlik açık). Bir vardiya için aynı anda tek açık talep olabilir
  (veritabanında da zorunlu). Vardiya silinirse talepleri de silinir.
  Göç dosyası: `20261227000000_shift_change_requests`.
- **Yeni uçlar** (`/shift-requests`):
  - `GET /mine`, `GET /options?shiftId=`, `POST /`, `POST /:id/cancel`,
    `POST /:id/respond` — vardiyasını görebilen herkes (kendi talepleri).
  - `GET /?state=OPEN|DONE&branchId=`, `POST /:id/decide` — yalnız
    `SHIFT_MANAGE` ve kapsadığı şubeler.
- Onay anında kurallar yeniden denetlenir: vardiyalar hâlâ ileri tarihli mi,
  kişiler hâlâ o şubede mi, aynı saatte başka vardiya ya da onaylı izin var
  mı. Bozulduysa 409 ve neden yazılı.
- Vardiya çakışma kuralları `shift-rules.ts` dosyasına taşındı; vardiya
  yazma ve talepler aynı kuralı kullanır (davranış değişmedi).
- Kişisel veri dışa aktarımına ve hesap dışa aktarımına vardiya talepleri
  eklendi. Onaylar denetim kaydına "Vardiya değişikliği talebi sonuçlandı"
  olarak düşer.

## Dosyalar

| Dosya | Ne |
|---|---|
| `apps/api/prisma/schema.prisma`, `migrations/20261227000000_shift_change_requests` | Talep tablosu, RLS |
| `apps/api/src/workforce/shift-requests.service.ts` | Talep akışı |
| `apps/api/src/workforce/shift-rules.ts`, `shifts.service.ts` | Ortak çakışma kuralları |
| `apps/api/src/workforce/workforce.controller.ts`, `dto.ts` | Uçlar |
| `apps/api/src/privacy/privacy.service.ts`, `audit/audit.ts`, `db/tenant-filter.ts` | Dışa aktarım, denetim, hesap süzgeci |
| `apps/api/test/shift-requests.e2e-spec.ts` | 17 yeni API testi (API'de toplam 580) |
| `apps/mobile/src/screens/ShiftsScreen.tsx`, `ShiftRequestScreen.tsx` | Vardiyam, Değişiklik iste |
| `apps/mobile/src/screens/manager/ShiftPlanScreen.tsx`, `ShiftRequestsScreen.tsx` | Vardiya planı, Vardiya talepleri |
| `apps/mobile/app/(personel)/vardiya*.tsx` | Ekran yolları |
| `apps/mobile/src/lib/shiftRequests.ts`, `push.ts`, `permissions.ts`, `queries.ts` | Ortak mantık, bildirim yönlendirme |
| `apps/mobile/__tests__/shifts.test.tsx` | 17 yeni test (mobilde toplam 98) |
| `apps/web/src/components/NotificationBell.tsx` | Web bildiriminden ilgili sayfaya geçiş |

## Kapsam dışı

- Web panelinde vardiya talepleri ekranı yok; web'deki bildirim vardiya
  sayfasını açar. Yönetici talepleri şimdilik telefondan sonuçlandırır.
- Telefonda vardiya yazma/düzenleme yok (web panelinde var).
- Talepler şube içinde; başka şubeden iş arkadaşıyla takas yok.
- Açık bir talep süresi dolunca kendiliğinden kapanmaz; vardiya başladıktan
  sonra onaylanamaz, yönetici reddeder ya da personel geri çeker.

## Onur'a kalanlar

Bu aşama yeni bir hesap ya da ödeme gerektirmiyor. Daha önce yazılanlar
geçerli:

- Telefona gerçek bildirim için Expo, Apple Developer ve Firebase hesapları
  (`docs/asama-10.md`).
- Uygulamayı mağazalara koymak için Apple Developer, Google Play ve Expo
  hesapları, uygulama adı ve simgesi (`docs/asama-6.md`).
- Test sunucusu kurulunca personel ve yönetici hesabıyla bir takas
  deneyin: personel teklif açar, iş arkadaşı kabul eder, yönetici onaylar,
  iki kişinin Vardiyam ekranında saatler yer değiştirir.
