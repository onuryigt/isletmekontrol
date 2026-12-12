# 25. aşama: personel müsaitliği ve açık vardiyalar

Bu aşamada iki şey eklendi:

1. Personel hangi saatlerde çalışabileceğini ve hangi saatlerde
   çalışamayacağını bildiriyor. Yönetici bunu vardiya planında görüyor.
   Uygun olmayan birine vardiya yazmak isterse sistem bir kez daha soruyor.
2. Yönetici kimseye atanmamış bir **açık vardiya** yayınlıyor. Şubedeki
   personel başvuruyor, yönetici başvuranlardan birini seçiyor ve vardiya
   o kişinin planına yazılıyor.

## Müsaitlik

Personel web'de **Müsaitliğim** (`/m/musaitlik`), telefonda ise
**Müsaitlik** ekranından iki tür kayıt girer:

- **Haftalık:** her hafta tekrar eden aralıklar, örneğin "Pazartesi
  09:00–17:00 uygunum" ya da "Çarşamba tüm gün uygun değilim (okul)".
  Haftalık liste tek seferde kaydedilir ve öncekinin yerine geçer.
- **Belirli gün:** tek bir tarih için aralıklar, örneğin "26 Aralık
  18:00–24:00 uygun değilim (düğün)". Bir günde tek seferlik kayıt varsa o
  gün için haftalık kayıt dikkate alınmaz.

Kurallar:

- Her aralık "uygun" ya da "uygun değil" olarak işaretlenir. İsteğe bağlı
  bir not eklenebilir.
- Saatler şubenin yerel saatidir (çeyrek saat seçimi, 24:00 gün sonu).
- Aynı günde çakışan iki aralık kaydedilemez.
- Belirli gün kaydı geçmiş bir tarihe ya da bir yıldan ileriye girilemez.
  Kişi başına en fazla 200 ileri tarihli kayıt tutulur.
- Personel yalnızca kendi kayıtlarını görür ve siler.

## Yöneticinin gördükleri

- **Vardiya planı** (web panel): her kişinin satırında o günkü müsaitlik
  küçük etiketlerle görünür. "Müsaitliği göster" düğmesiyle kapatılabilir.
  Uygun olmayan saate yazılmış vardiyanın üzerinde uyarı çıkar.
- **Vardiya yazarken:** kişi o saatlerde "uygun değilim" demişse ya da
  bildirdiği uygun saatlerin dışında kalıyorsa sunucu işlemi durdurur ve
  nedenini yazar, örneğin "Ayşe Yılmaz Pzt 14.12 16:00–24:00 uygun
  olmadığını bildirdi. Not: ders". Yönetici **Yine de ata** derse vardiya
  yazılır. Kişi hiç müsaitlik girmemişse soru sorulmaz. Vardiya
  düzenlenirken yalnızca kişi ya da saat değişirse yeniden sorulur.
- Telefondaki yönetici vardiya planında aynı uyarı satırını görür.
- Müsaitlik kaydı olmayan kişiler "bildirim yok" olarak görünür.

## Açık vardiyalar

Akış:

1. Yönetici web panelde **Açık vardiyalar** (`/panel/acik-vardiyalar`)
   sayfasından şube, başlangıç, bitiş ve not girerek açık vardiya
   yayınlar. Vardiya gelecekte ve en fazla 62 gün ileride olmalı.
2. O şubede vardiya görebilen herkese "Açık vardiya yayınlandı"
   bildirimi gider.
3. Personel web'de **Açık vardiyalar** (`/m/acik-vardiyalar`) ya da
   telefonda aynı adlı ekrandan başvurur, isterse not yazar. Başvurusunu
   geri çekebilir, sonra yeniden başvurabilir.
   - Aynı saatte başka vardiyası olan kişi başvuramaz ("Sizin aynı
     saatlerde başka bir vardiyanız var").
   - Personel başvuranların adlarını görmez.
4. Yöneticiye "… açık vardiyaya başvurdu" bildirimi gider. Yönetici
   başvuranların listesinde her kişinin çakışmasını ve müsaitliğini görür.
5. Yönetici birini seçer. Seçimde mevcut kurallar uygulanır: aynı saatte
   başka vardiyası olan seçilemez, kişi hâlâ o şubede çalışıyor olmalı.
   Kişi o saatte uygun değilse yine **Yine de ata** sorusu çıkar.
6. Vardiya kişinin planına yazılır. Seçilene "Açık vardiya size verildi",
   diğer başvuranlara "Açık vardiya başkasına verildi" bildirimi gider.
7. Yönetici açık vardiyayı yayından kaldırabilir. Başvuranlara "Açık
   vardiya kaldırıldı" bildirimi gider.

Durumlar: **Açık**, **Dolu**, **Kaldırıldı**, **Geçti** (başlangıcı geçmiş
ve kimse seçilmemiş). Sonuçlanan açık vardiyalar 30 gün listede kalır.

Telefonda yönetici **Açık vardiya başvuruları** ekranından başvuruları
görüp seçim yapabilir. Yayınlamak şimdilik yalnızca web panelden.

## API değişiklikleri

| Uç | İzin | Ne |
|---|---|---|
| `GET /availability/mine` | Vardiya görme | Kendi haftalık ve tarihli kayıtları |
| `PUT /availability/mine/weekly` | Vardiya görme | Haftalık listeyi değiştir |
| `POST /availability/mine/dates` | Vardiya görme | Belirli gün kaydı ekle |
| `DELETE /availability/mine/:id` | Vardiya görme | Kaydı sil |
| `GET /availability?branchId&from&to` | Vardiya yönetme | Şubedeki kişilerin günlük müsaitliği (en fazla 31 gün) |
| `GET /open-shifts/available` | Vardiya görme | Personelin başvurabileceği açık vardiyalar |
| `POST /open-shifts/:id/apply`, `/withdraw` | Vardiya görme | Başvur, geri çek |
| `GET /open-shifts?state=OPEN\|DONE` | Vardiya yönetme | Yönetici listesi, başvurularla birlikte |
| `POST /open-shifts` | Vardiya yönetme | Yayınla |
| `POST /open-shifts/:id/select`, `/cancel` | Vardiya yönetme | Seç, kaldır |

- `POST /shifts` ve `PATCH /shifts/:id`: kişi uygun değilse 409 ve
  `{ code: 'AVAILABILITY', availability }` döner. `allowUnavailable: true`
  ile yeniden gönderilince yazılır. Aynı alan `select` için de geçerli.
- `GET /shifts`: yöneticinin gördüğü vardiyalarda `availability`
  (`NONE`, `OK`, `OUTSIDE`, `UNAVAILABLE` ve açıklama). Personelin kendi
  görünümünde bu alan yok.
- Yeni bildirim türleri: `SHIFT_OPEN_POSTED`, `SHIFT_OPEN_APPLIED`,
  `SHIFT_OPEN_SELECTED`, `SHIFT_OPEN_NOT_SELECTED`, `SHIFT_OPEN_CANCELLED`
  (Vardiyalar kategorisinde; sessiz saatler ve kanal tercihleri geçerli).
- Kayıt defteri: açık vardiya yayınlandı, verildi, kaldırıldı.
- KVKK dışa aktarma: kişisel veride müsaitlik kayıtları ve açık vardiya
  başvuruları; hesap verisinde ayrıca açık vardiyalar.

## Veritabanı

Migration `20261229000000_availability_open_shifts`:

- `availability_slots`: haftalık (gün 1–7) ya da tarihli kayıt; ikisinden
  yalnızca biri dolu olmalı, saatler 0–1440 dakika arasında.
- `open_shifts`: şube, saatler, not, durum, dolduran kişi ve oluşan vardiya.
- `open_shift_applications`: kişi başına bir başvuru.
- Üç tablo için hesap ayrımı (RLS) ve uygulamadaki otomatik hesap filtresi
  açık.

## Dosyalar

| Dosya | Ne |
|---|---|
| `apps/api/src/workforce/availability.ts` (+ `.spec.ts`) | Müsaitlik hesabı (saat dilimi, gece yarısını aşan vardiya, mesajlar) |
| `apps/api/src/workforce/availability.service.ts` | Müsaitlik uçları ve onay kuralı |
| `apps/api/src/workforce/open-shifts.service.ts` | Açık vardiya akışı ve bildirimler |
| `apps/api/src/workforce/shifts.service.ts`, `shift-rules.ts`, `dto.ts`, `workforce.controller.ts` | Vardiya yazarken müsaitlik kontrolü, yeni uçlar |
| `apps/api/prisma/schema.prisma`, `migrations/20261229000000_…` | Yeni tablolar |
| `apps/api/src/db/tenant-filter.ts`, `privacy/privacy.service.ts`, `audit/audit.ts` | Hesap filtresi, dışa aktarma, kayıt defteri |
| `apps/api/test/availability.e2e-spec.ts` | 14 uçtan uca test |
| `apps/web/src/pages/staff/MyAvailabilityPage.tsx`, `OpenShiftsPage.tsx` | Personel ekranları |
| `apps/web/src/pages/panel/OpenShiftsPanelPage.tsx`, `ShiftPlanPage.tsx`, `components/AvailabilityConfirm.tsx` | Yönetici ekranları |
| `apps/mobile/src/screens/AvailabilityScreen.tsx`, `OpenShiftsScreen.tsx`, `manager/OpenShiftApprovalsScreen.tsx` | Telefon ekranları |

Testler: API 615 (tamamı), web 207, mobil 120.

## Kapsam dışı

- Vardiya değişikliği/takas talebi onaylanırken müsaitlik gösterilmiyor.
- Bir açık vardiya tek kişilik; "3 garson lazım" gibi çok kişilik ilan yok.
- Açık vardiyayı telefondan yayınlamak yok (seçim var).
- Personel müsaitliğini değiştirince yöneticiye bildirim gitmiyor.
- Başlangıcı geçen açık vardiya kendiliğinden kapanmıyor, "Geçti" olarak
  görünüyor.

## Onur'a kalanlar

Bu aşama yeni hesap, ödeme ya da dış hizmet gerektirmiyor. Test sunucusu
güncellendikten sonra denemek için:

1. Personel hesabıyla **Müsaitliğim** sayfasında bir günü "uygun değil"
   yapın.
2. Yönetici hesabıyla o güne o kişiye vardiya yazmayı deneyin; uyarıyı ve
   **Yine de ata** sorusunu görün.
3. Panelde **Açık vardiyalar**dan bir vardiya yayınlayın, personelle
   başvurun, yöneticiyle seçin; vardiyanın plana yazıldığını ve
   bildirimleri kontrol edin.
