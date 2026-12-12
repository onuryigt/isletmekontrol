# 36. aşama: vardiya çakışma ve uyarı diyaloğu

Yönetici bir kişiye vardiya yazarken, kaydetmeden önce o vardiyadaki
sorunları ayrıntısıyla görür ve aynı pencereden çözer. Önceden sistem
yalnızca "aynı saatlerde başka bir vardiyası var" deyip işlemi geri
çeviriyordu; hangi vardiya olduğu, başka kimin uygun olduğu ya da kişinin
haftalık yükü görünmüyordu.

## Neler denetleniyor

İki tür sorun var:

**Engel** (vardiya yazılamaz, onayla da geçilmez):

- **Aynı saatte vardiya:** kişinin o saatlerle kesişen başka bir vardiyası
  var. Hangi gün, hangi saatlerde ve hangi şubede olduğu yazılır.
- **Onaylı izin:** kişi o gün onaylı izinde. İzin günleri yazılır.

**Uyarı** (yönetici görüp onaylarsa yazılır):

- **Kısa dinlenme:** kişi bir önceki vardiyasından 11 saatten kısa süre
  sonra başlıyor ya da bu vardiyadan sonra 11 saat geçmeden yeni vardiyaya
  giriyor (akşam kapanıp sabah açma). Aynı günün bölünmüş vardiyası
  (öğle + akşam) uyarı vermez.
- **Haftalık süre:** bu vardiyayla kişinin o haftaki planı, işletmenin
  puantaj ayarındaki haftalık normal çalışma süresini (varsayılan 45 saat)
  aşıyor. İşletme haftalık sınırı kapattıysa bu uyarı çıkmaz. Hafta
  pazartesi başlar; vardiya başladığı günün haftasına yazılır.
- **Müsaitlik:** kişi o saatlerde uygun olmadığını bildirmiş (25. aşama).

Saatler şubenin yerel saatine göre hesaplanır.

## Ekranda nasıl görünüyor

Web panelde **Vardiya planı**ndaki "Vardiya ekle" ve "Vardiyayı düzenle"
penceresi, kişi ya da saat değiştikçe sunucuya sorar ve sonucu pencerenin
içinde gösterir:

- Engel varsa kırmızı kutuda "Bu vardiya yazılamaz" başlığıyla nedenleri
  çıkar ve **Kaydet** kapanır. Altında **Bu saatte uygun olanlar** listelenir:
  aynı şubede çalışan, o saatte engeli olmayan en fazla beş kişi. Bir kişiye
  dokununca formdaki kişi o olur. Şubenin kendi personeli önce, o hafta en
  az vardiyası olan önce gelir.
- Yalnızca uyarı varsa sarı kutuda "Kaydetmeden önce bakın" başlığıyla
  uyarılar çıkar ve düğme **Yine de kaydet** olur. Aynı yerde vardiyanın
  verilebileceği başka kişiler de önerilir.
- Sorun yoksa "Bu vardiyayla haftalık plan: 24 saat" satırı görünür.
- Vardiya düzenlenirken yalnızca not değişiyorsa uyarılar bilgi olarak
  gösterilir, yeniden onay istenmez.

Önizleme yanıt vermezse (bağlantı sorunu) pencere eskisi gibi çalışır:
sunucu kaydederken aynı denetimi yapar. Uyarı varsa "Bu vardiyada uyarı
var" penceresi açılır ve **Yine de kaydet** ile onaylanır. Tek uyarı
müsaitlikse 25. aşamadaki "Yine de ata" penceresi aynen çıkar.

## API

- `POST /shifts/check` (izin: `SHIFT_MANAGE`): gövde `branchId`,
  `membershipId`, `startsAt`, `endsAt`, isteğe bağlı `exceptShiftId`
  (düzenlenen vardiya kendisiyle çakışmaz). Hiçbir şey kaydetmez. Yanıt:
  `ok`, `blocked`, `needsConfirmation`, `issues`, `weekMinutes` (bu vardiya
  hariç o haftaki plan, dakika) ve `alternatives` (kişi, rol, haftalık
  plan, varsa uyarıları).
- `POST /shifts` ve `PATCH /shifts/:id`:
  - Engel varsa `409` ve `code: "SHIFT_CONFLICT"`; `issues` listesinde
    ayrıntı.
  - Onaylanmamış uyarı varsa `409` ve `code: "SHIFT_WARNING"`. İstek
    `allowWarnings: true` ile yinelenirse yazılır.
  - Tek uyarı müsaitlikse yanıt eskisi gibidir (`code: "AVAILABILITY"`),
    `allowUnavailable: true` ile geçilir. Eski istemciler değişmeden çalışır.
  - Başarılı yanıtta `warnings`: onaylanarak yazılan uyarılar.
  - Düzenlemede uyarılar yalnızca kişi ya da saat değiştiyse sorulur;
    engeller her zaman denetlenir.
- Her sorun: `kind` (`OVERLAP`, `LEAVE`, `REST`, `WEEKLY_HOURS`,
  `AVAILABILITY`), `severity` (`BLOCK`, `WARN`), `message` ve türüne göre
  `shift`, `leave`, `restMinutes`, `plannedMinutes`, `limitMinutes`.

## Kapsam dışı

- Vardiya talepleri, açık vardiya seçimi ve şablon uygulama eski çakışma
  kuralıyla çalışmaya devam eder (aynı saat ve izin engeli, müsaitlik
  onayı). Dinlenme ve haftalık süre uyarısı bu akışlara sonraki bir adımda
  eklenebilir.
- 11 saatlik dinlenme süresi sabittir; işletme bazında ayar yoktur.
- Telefon uygulamasında yönetici vardiya yazmadığı için ekran değişmedi.

## Yetki, modül ve hesap ayrımı

- Vardiya planı çekirdek özelliktir; ayrı bir modül anahtarı yoktur.
- Önizleme yalnızca o şubeyi planlayabilen yöneticiye açıktır. Başka şube
  403, o şubede çalışmayan kişi 400, başka hesabın şubesi ya da kişisi 404
  döner. Önerilen kişiler yalnızca aynı hesabın o şubede çalışanlarıdır.
- Salt okunur hesapta önizleme de kapalıdır (vardiya zaten yazılamaz).

## Testler

- `apps/api/src/workforce/shift-issues.spec.ts`: kuralların saf mantığı
  (kesişme, izin günü sınırı, dinlenme, haftalık toplam, onay).
- `apps/api/test/shift-issues.e2e-spec.ts`: uçtan uca önizleme, engeller,
  uyarılar, onay, düzenleme, puantaj ayarı, yetki ve hesap ayrımı.
- `apps/web/src/pages/panel/shiftIssues.test.tsx`: pencere davranışı.
