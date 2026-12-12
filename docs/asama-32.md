# 32. aşama: vardiya şablonları

Yönetici her hafta aynı planı baştan kurmak yerine şube için haftalık
şablonlar hazırlar (örneğin "Normal hafta", "Yoğun hafta") ve bir şablonu
istediği haftaya tek seferde uygular.

## Şablon

Web panelde **Vardiya şablonları** (`/panel/vardiya-sablonlari`) sayfası.
Bir şablon bir şubeye aittir ve satırlardan oluşur. Her satırda:

- **Gün:** Pazartesi–Pazar.
- **Başlangıç / bitiş:** şubenin yerel saati. Bitiş başlangıçtan önceyse
  vardiya ertesi gün biter (ör. 22:00–06:00). 24:00 gün sonu demektir.
- **Kişi sayısı:** 1–20. Örneğin "Salı 10:00–18:00, 2 kişi, Garson".
- **Görev (isteğe bağlı):** vardiyanın notu olur (ör. "Kasa").
- **Kişi (isteğe bağlı):** seçilirse satır o kişiye yazılır ve tek
  kişiliktir. Seçilmezse satır **açık vardiya** olarak yayınlanır (25. aşama):
  personel başvurur, yönetici seçer.

Kurallar: şube başına en fazla 20 şablon, şablon başına 200 satır; aynı
şubede aynı adlı (büyük/küçük harf fark etmez) iki şablon olmaz; kişi o
şubede çalışıyor olmalı. Şablon kartında vardiya sayısı, toplam saat, açık
vardiya sayısı ve son uygulandığı hafta görünür. Şablondaki kişi işten
ayrılmışsa kart uyarır; uygulanırken o satır açık vardiyaya döner.

**Haftayı şablon yap:** Vardiya planında planlanmış bir haftayı kişileri ve
notlarıyla birlikte yeni bir şablona kaydeder. Açık vardiyalar ve 24 saati
aşan kayıtlar aktarılmaz; aynı kişi/gün/saat iki kez yazılmaz.

## Şablonu bir haftaya uygulama

Vardiya planında hafta seçilip **Şablondan oluştur** denir (ya da
şablon kartındaki **Bir haftaya uygula**). Pencerede şablon ve yöntem seçilir,
sunucu bir **önizleme** hazırlar; hiçbir şey yazılmadan önce ne olacağı
satır satır görünür.

Yöntem:

- **Üzerine ekle:** haftadaki vardiyalara dokunulmaz, şablondakiler eklenir.
- **Temizleyip yeniden kur:** korunmayan vardiyalar silinir, şablon kurulur.
  Başvurusu olmayan ve şablonda eşi bulunmayan gelecek açık vardiyalar da
  kaldırılır (başvurusu olan açık vardiyaya dokunulmaz).

Her zaman korunan vardiyalar (temizlerken bile silinmez):

1. Başlamış ya da geçmiş vardiya.
2. Açık vardiyadan birine verilmiş vardiya.
3. Bekleyen ya da onaylanmış bir değişiklik/takas talebi olan vardiya.
4. Şablondaki satırla aynı kişi ve aynı saatte olan vardiya (silinip yeniden
   yazılmaz, kişiye gereksiz bildirim gitmez).
5. Yöneticinin önizlemede **korunsun** diye işaretlediği vardiya.

Şablon satırları şöyle sonuçlanır:

| Durum | Sonuç |
|---|---|
| Saati geçmiş | Atlanır |
| Aynı kişi aynı saatte zaten planda | Atlanır |
| Kişi artık şubede çalışmıyor | Açık vardiya (nedeni yazılır) |
| Kişinin aynı saatte başka vardiyası var (başka şube dahil) | Açık vardiya |
| Kişi onaylı izinde | Açık vardiya |
| Kişi o saatte uygun olmadığını bildirmiş | Vardiya yazılır, önce onay istenir |
| Kişisiz satır, aynı saatte yayında açık vardiya var | Atlanır |
| Diğer | Vardiya ya da açık vardiya |

Müsaitlik uyarısı varsa düğme **Yine de uygula** olur; sunucu onaysız
uygulamada 409 `AVAILABILITY` döner. Uygulanabilecek hafta: bu haftanın
Pazartesi'sinden itibaren en fazla 8 hafta ilerisi; hafta Pazartesi ile
başlamalı. Önizleme ve uygulama tek işlemde (transaction) yapılır.

Bildirimler (kişi başına toplu): yeni vardiyası olana "Vardiya atandı",
vardiyası silinene "Vardiyanız kaldırıldı", şubede vardiya görebilen
personele bir kez "N açık vardiya: başvurabilirsiniz". Kayıt defterine
"Vardiya şablonu bir haftaya uygulandı" yazılır.

## API

| Uç | İzin | Ne |
|---|---|---|
| `GET /shift-templates?branchId` | Vardiya yönetme | Şablonlar |
| `POST /shift-templates` | Vardiya yönetme | Ekle (`branchId, name, note?, slots[]`) |
| `PATCH /shift-templates/:id` | Vardiya yönetme | Ad, not, satırlar (satırlar bütünüyle değişir) |
| `DELETE /shift-templates/:id` | Vardiya yönetme | Sil (kurulmuş vardiyalar kalır) |
| `POST /shift-templates/from-week` | Vardiya yönetme | Haftayı şablon yap (`branchId, name, weekStart`) |
| `POST /shift-templates/:id/preview` | Vardiya yönetme | Önizleme (`weekStart, mode: ADD\|REPLACE, keepShiftIds?`) |
| `POST /shift-templates/:id/apply` | Vardiya yönetme | Uygula (aynı alanlar + `allowUnavailable?`) |

Satır: `{ weekday 1–7, start "SS:DD", end "SS:DD"|"24:00", headcount?, label?, membershipId? }`.
Önizleme/uygulama yanıtı: `items` (şablondan gelenler ve sonucu),
`existing` (haftadaki vardiyalar, KEEP/REMOVE ve koruma nedeni),
`existingOpen`, `counts`, `needsConfirmation`.

Kayıt defteri: şablon eklendi, güncellendi, silindi, bir haftaya uygulandı.
KVKK hesap dışa aktarmasına şablonlar eklendi.

## Veritabanı

Migration `20270102000000_shift_templates`:

- `shift_templates`: şube, ad (şubede tekil), not, son uygulanan hafta.
- `shift_template_slots`: gün, başlangıç/bitiş dakikası, kişi sayısı, görev,
  isteğe bağlı kişi (kişi silinirse alan boşalır, satır açık vardiyaya döner).
- Kontroller: gün 1–7, saatler 0–1440, kişi sayısı 1–20.
- İki tablo için RLS (`tenant_isolation`, FORCE) ve uygulamadaki otomatik
  hesap filtresi açık.

## Dosyalar

| Dosya | Ne |
|---|---|
| `apps/api/src/workforce/shift-template.ts` | Satır denetimi, haftaya açma, haftadan satır çıkarma (saf mantık) |
| `apps/api/src/workforce/shift-templates.service.ts` | Şablon kaydı, önizleme ve uygulama |
| `apps/api/src/workforce/workforce.controller.ts` | `ShiftTemplatesController` |
| `apps/web/src/pages/panel/ShiftTemplatesPage.tsx` | Şablonlar sayfası, uygulama ve "haftayı şablon yap" pencereleri |
| `apps/web/src/pages/panel/ShiftPlanPage.tsx` | "Şablondan oluştur", "Haftayı şablon yap" düğmeleri |

## Testler

- API birim: `shift-template.spec.ts` (5 test). Tüm birim testleri: 347.
- API veritabanı: `test/shift-templates.e2e-spec.ts` (12 test: kayıt ve
  doğrulama, yetki ve hesap ayrımı, önizleme, uygulama, tekrar uygulamada
  çoğalmama, çakışma → açık vardiya, müsaitlik onayı, temizleyip yeniden kur
  ve korunan vardiyalar, açık vardiya kaldırma, haftadan şablon). Tüm
  veritabanı testleri: 377.
- Web: `shiftTemplates.test.tsx` (6 test). Tüm web testleri: 246.

## Kapsam dışı

- Telefon uygulamasında şablon ekranı yok; yönetici web panelden kullanır.
  Personel kendisine yazılan vardiyayı ve açık vardiyaları her zamanki gibi
  telefonda görür.
- Bir kişisiz satırdan birden çok kişilik açık vardiya oluşmaz; her kişi için
  ayrı açık vardiya yayınlanır (açık vardiya tek kişiliktir).
- Rol/pozisyona göre otomatik kişi atama yok; görev alanı yalnızca not olur.
- Şablonu birden çok haftaya tek seferde uygulama yok (hafta hafta uygulanır).
