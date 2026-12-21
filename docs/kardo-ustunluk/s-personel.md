# Son tur: s-personel

Dal: `kardo/s-personel` (`origin/kardo/ustunluk` ucundan; `2215d55e` rol şablonu düzeltmesi birleştirildi). Göç aralığı 20270301147000–147999, PG kapısı 54458.
Kullanılan göçler: `20270301147000_loyalty_member_branch`, `20270301147100_shift_draft_unassigned`. Yeni tablo yok (iki mevcut tabloya sütun/NULL değişikliği; RLS mevcut politikalarla sürüyor, `rls-coverage` geçti).
Kaynak: `04-son-tur.md` s-personel satırı; `t-personel2.md` "Yapılmayanlar"; `t-loyalty2.md`. Kardo'ya girilmedi.

## Kapanan (4/4)

| # | İş | Yapılan (dosya) |
|---|---|---|
| 1 | Sadakat üyesi priminde şube toplamı | `loyalty_members.branch_id` (boş olabilir) ve `(business_id, branch_id, created_at)` dizini. Panelden üye kaydı açıldığı şubeyi yazar: istemci seçili şubeyi gönderir (`MemberCreateDialog` `branchId`, sadakat üyeleri ve personel sadakat ekranı); şube verilmezse kişinin bu işletmede sadakat yetkili tek etkin şubesi yazılır, birden çoksa boş kalır (tahmin yok); yetki dışı ya da başka işletmenin şubesi reddedilir (`loyalty.service.ts` `joinBranch`). Prim: "şube toplamı" (BRANCH) artık yeni üye hedefinde de seçilebilir; üyeliğin açıldığı şubedeki üye o şubede çalışan her uygun kişiye tam sayılır; şubesi bilinmeyen (eski kayıt, katılım bağlantısı) üye "yazılamayan" görünür (`bonus.ts` `attributeJoins`, `bonus.service.ts` `loadJoins`). Web formunda seçenek açıldı, açıklama ve "Ölçülen" metni atfa göre (`BonusPage.tsx`, `lib/bonus.ts`, `ActiveTargets.tsx`). |
| 2 | Gün görünümünde doğrudan düzenleme | Planlayan için "Vardiya ekle" (gün dolu açılır), tabloda her satırda "… vardiyasını düzenle" düğmesi, çizelgedeki bloğa tıklayınca aynı pencere (fareyle kısa yol; klavye için tablodaki düğme). Pencere haftalık ızgaranınki (`ShiftDialog`: kaydet, sil, uyarı/onay akışı, haftaya kopyala); döngüsel içe aktarma olmasın diye `ShiftCalendarPage`'e prop olarak verilir. Gün görünümü artık haftanın vardiyalarını ister (kopyalama penceresi kişinin haftasını görsün), çizelge yalnız güne değenleri gösterir. Günün taslakları ayrı bölümde, "Taslak ekle" ile taslak penceresi (`ShiftCalendarViews.tsx`, `ShiftPlanPage.tsx`). Yetkisi olmayan düğmeleri görmez. |
| 3 | Ay görünümü taslakları da saysın | Planlayan için ızgara aralığının taslakları (uyarısız, tek istek) çekilir; gün hücresinde "N taslak" çipi, ekran okuyucu metninde "N taslak", ay özetinde "N taslak vardiya M günde onay bekliyor." Yalnız taslak varsa "Bu ay yayınlanmış vardiya yok." (`draftTotalsOf`, `dayCellLabel`). Yayınlanmış sayılar ayrı kalır. |
| 4 | Kişisiz şablon satırı taslağa "atanmamış" | `shift_drafts.membership_id` boş olabilir. Şablon/hafta kopyalamada "Taslağa yaz" seçilince, "Hemen yayınla"da açık vardiya olacak her satır (kişisiz satır ve kişisi o saatte yazılamayan satır) atanmamış taslak olur; sonuçta "N tanesi atanmamış" (`draftUnassigned`). Liste "Atanmamış" adı ve `unassigned: true` ile döner, kişi denetimi (izin, çakışma) uygulanmaz. Taslak penceresinde "Atanmamış (açık vardiya)" seçeneği: panelden de atanmamış taslak açılır, sonradan kişi atanır (kişi denetimi çalışır) ya da kişi kaldırılır. "Tümünü onayla" atanmamış taslağı açık vardiya olarak yayınlar (`openShifts` sayısı, denetim kaydında da); başlangıcı geçmişse nedeniyle atlanır. Haftalık ızgarada "Atanmamış" satırı (`shift-drafts.service.ts`, `shift-templates.service.ts` `writeDraftPlan`, `ShiftDrafts.tsx`, `ShiftDraftTarget.tsx`, `ShiftPlanPage.tsx`). |

Açık kalan: 0 (aşağıdaki küçük sınırlar dışında).

## Sınama

Hepsi `nvm use 22` ve `agir.sh` ile, ortak dal düzeltmesi (`2215d55e`) birleştirildikten sonra:

- API tip denetimi (`tsc --noEmit`, 8 GB): temiz (çıkış 0).
- Web tip denetimi: temiz (çıkış 0).
- Web vitest, 27 dosya (16 vardiya/kadro/prim/kişi/rol dosyası + `loyalty/`, `person/`, `pos/posLoyalty*`, `pages/staff`): **131/131 geçti**. Yeni sınamalar `shiftCalendar.test.tsx` (taslak toplamları; ay görünümü taslakları ×2; gün görünümünde düzenleme ×4; haftada atanmamış satırı) ve `kadroDepth.test.tsx` (şube toplamı seçilebilir).
- API birim (jest unit), 6 dosya (bonus, loyalty, shift-issues, shift-request-expiry, shift-suggest, shift-template): **59/59 geçti** (yeni: `attributeJoins` şube toplamı).
- Veritabanlı (PG_PORT=54458), 11 dosya: bonus-loyalty, shift-draft-target, shift-drafts, shift-templates, shift-suggest, bonus-targets, bonus, rls-coverage, pos-loyalty-control, pos-loyalty-pay, pos-loyalty-records: **90/90 geçti**. (Komuta yanlışlıkla verilen, depoda olmayan `open-shifts.e2e-spec.ts` yolu "çalıştırılamadı" diye düştü; sınama değil.)

Tarayıcıda gözle bakılmadı.

## Yapılmayanlar ve sınırlar

- **Eski sadakat üyelerinin şubesi geriye doğru doldurulmadı.** Hangi şubede açıldığı kayıtlı değildi; tahmin etmek yanlış prim yazar. Bu üyeler şube toplamında "yazılamayan" görünür. Katılım bağlantısıyla gelen üye de şubesizdir (bağlantı işletme düzeyinde).
- **Atanmamış taslak onaylanınca açık vardiya bildirimi gitmez**; şablonun "Hemen yayınla" yolu da açık vardiyayı bildirimsiz açıyor, onunla aynı tutuldu. Açık vardiyalar sayfasından tek tek yayınlanan (bildirimli) yol değişmedi. Taslaktaki istasyon açık vardiyaya taşınmaz (açık vardiya tablosunda istasyon yok).
- **"Plan öner" kişisiz satır üretmez**; değişiklik şablon ve hafta kopyalama yolunu kapsar.
- **Gün görünümündeki pencerede müsaitlik satırı gösterilmez** (haftalık ızgaradaki `availabilityOf` verilmedi); sunucunun müsaitlik onayı ve uyarı akışı aynen çalışır.

## Yöneticinin bilmesi gerekenler

- **Davranış değişikliği:** şablon/hafta kopyalama "Taslağa yaz" ile kişisiz ve kişisi yazılamayan satırlar artık atlanmıyor, atanmamış taslak oluyor. `t-personel2` sınaması buna göre güncellendi.
- **Sunucu sözleşmesi genişledi:** `POST/PATCH /shift-drafts` `membershipId: null` kabul ediyor; taslak görünümünde `membershipId` boş olabilir, `unassigned` alanı var; onay yanıtında `openShifts`; şablon taslak yanıtında `draftUnassigned`; `POST /loyalty/members` isteğe bağlı `branchId`.
- **Çakışma beklenebilecek dosyalar:** `apps/api/prisma/schema.prisma` (LoyaltyMember ve ShiftDraft modellerinde ekleme), `apps/web/src/api/types.ts`, `ShiftPlanPage.tsx` (rehber ya da dil ekibi), `ShiftCalendarViews.tsx`, `loyalty/common.tsx`, `LoyaltyMembersPage.tsx`, `LoyaltyStaffPage.tsx` (dil ekibi metin sararsa), `loyalty.service.ts`.
