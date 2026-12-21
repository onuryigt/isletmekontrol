# Üstünlük turu: u-personel

Dal `kardo/u-personel`, göç `20270301169000_u_personel` (aralık 169000–169999), sınama veritabanı kapısı 54479.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Kişiler / davetler (P6) | Davet bağlantısının açılıp açılmadığı ("görüldü") ve son gönderim zamanı | Son gönderim ve gönderim sayısı vardı; açılma bilgisi yoktu | Davete `first_opened_at`, `last_opened_at`, `open_count` (göç); bağlantı önizlemesi açılışı yazar (`auth.service.ts` previewInvitation); liste alanları (`members.service.ts`); listede "Görüldü 04.01 09:30 (3 kez açıldı)" ya da "Henüz açılmadı" (`PeopleDialogs.tsx` `seenText`) | Biz: ilk/son açılış ve kaç kez açıldığı, gönderim sayısıyla yan yana |
| Vardiya planı (P10) | Haftalık mesai listesini personele e-postayla PDF ekli göndermek | PDF/Excel indirme ve yazdırma vardı; gönderme yoktu | `POST /shift-list/send` (`workforce/shift-list-send.service.ts`, `shift-list-send.ts`): her kişiye yalnız kendi satırı, PDF ekli e-posta + uygulama bildirimi (Vardiyam'a götürür), e-postasız kişiye yalnız bildirim, denetim kaydı `shift_list.sent`; yetki `SHIFT_MANAGE` ve şube kapsamı. Web: "Vardiya listesi" menüsüne hafta/ay "personele gönder" + not alanlı pencere (`ShiftListSendDialog.tsx`, `ShiftPlanExtras.tsx`) | Biz: kişiye özel liste (başkasının saati gitmez), e-postasız kişi de bildirim alır, sonuç özeti (kime e-posta gitmedi) |
| Prim / hedef (P14) | Hedef ilerlemesini personelin kendi ekranında canlı göstermek | Primim ekranı hedef, kademe ve kalan tutarı zaten gösteriyordu (yenileme yoktu, ana ekranda kart yoktu) | Primim ekranı açıkken dakikada bir ve sekme öne gelince yenilenir (`MyTargetCard.tsx` `useLiveBonus`, `MyBonusPage.tsx`); personel ana ekranında "Hedefim" kartı: plan başına ilerleme çubuğu, kademe kalanı, "hh:mm itibarıyla" (`StaffHome.tsx`) | Biz (zaten vardı; canlı yenileme ve ana ekran kartı eklendi) |
| Denetim / anket (P19) | Soru bankasından personelin vardiya başında doldurduğu günlük evet/hayır anketi, tarih başına yüzde | Denetim formu ve soru bankası vardı; personel anketi yoktu | Forma "Günlük anket" seçeneği (`inspection_forms.daily_survey`; yalnız evet/hayır sorusu kabul edilir); yanıt tablosu `inspection_survey_responses` (RLS + FORCE + `tenant_isolation`, `tenant-filter.ts`); `GET/POST /inspection-surveys/my`, `GET /inspection-surveys/summary` (`inspections/daily-survey*.ts`); personel ekranı `/m/anket` + ana ekran kartı (`MySurveyPage.tsx`); formlar sayfasında "Anket sonuçları" penceresi: tarih başına yanıt, evet yüzdesi, "hayır" sayısı, vardiyası olup doldurmayan sayısı, soru ve kişi kırılımı (`SurveySummaryDialog.tsx`, `FormsPage.tsx`) | Biz: gün şubenin yerel günü, günde tek yanıt, vardiyası olup doldurmayan sayısı |
| Eğitim (k-egitim'den kalan) | Oturum için takvim daveti (.ics) ve bir gün önce hatırlatma | Oturum, yanıt ve yoklama vardı; takvim dosyası ve hatırlatma yoktu | `GET /training-sessions/my/:id/ics`, `GET /training-sessions/:id/ics` (RFC 5545, bir gün ve bir saat önce uyarı, iptalde CANCEL; `training-sessions.ts` `sessionIcs`); hatırlatma zamanlayıcısı (`training-reminder.scheduler.ts`, `TRAINING_REMINDER_INTERVAL_MINUTES`): başlamasına 24 saatten az kalan, davetli/katılacak kişilere tek kez "Yarın eğitim" bildirimi (`reminder_sent_at`); web: personelde "Takvime ekle", panelde "Takvim dosyası (.ics)" | Biz |
| Eğitim ihtiyaçları | İhtiyaç ekranından doğrudan oturum açma kısayolu | İhtiyaç sonradan oturuma bağlanabiliyordu | Açık ve oturumsuz ihtiyaç satırında "Oturum aç": konu ve şube dolu gelir, kaydedince ihtiyaç bağlanır, "Planlandı" olur, ihtiyaç sahibi kişi davet edilir, açan bilgilendirilir (`create` `needId`; `NeedsTab.tsx`, `SessionsTab.tsx`) | Biz |
| Şikâyetler | "Eğitim ihtiyacı aç" bağlantısı yetkiye bağlı olmalı | Bağlantı herkese görünüyordu | Yalnız `PERSONNEL_MANAGE` yetkisi olan görür (`ComplaintsPage.tsx`; testte `lib/session` taklidine `useAccess` eklendi) | Eşit (açık kapandı) |

## Canlıya geçerken

- Göç: `20270301169000_u_personel`.
- Rol betiği yeniden çalıştırılmalı: `apps/api/scripts/apply-app-role.js` (yeni `GRANT EXECUTE ON FUNCTION training_reminder_account_ids(timestamp, timestamp)`).
- Ortam değişkeni: `TRAINING_REMINDER_INTERVAL_MINUTES=15` (yazılmazsa hatırlatma kapalı; `deploy/docker-compose.yml` varsayılanı 15, `deploy/.env.example` ve `apps/api/.env.example` güncellendi).
- Vardiya listesi e-postası mevcut e-posta gönderici ayarıyla gider; yeni değişken yok.

## Yapılmayanlar

- Takvim daveti e-postaya .ics eki olarak eklenmedi; dosya uygulamadan indirilir (davet bildirimi uygulama içi).
- Günlük anket için ayrı menü satırı/rehber yok: sonuçlar mevcut "Denetim formları" sayfasında, personel ekranı ana ekran kartından açılır (yeni panel sayfası açılmadı).
- "Hayır" yanıtından otomatik düzeltici görev açılmıyor (yalnız özet ve son yanıtlar listesi).
- Yeni ortak bileşen metni olmadığı için `kabuk.ts` sözlüklerine ekleme gerekmedi; sayfa gövdesi metinleri Türkçe.

## Sınama

- Sunucu tip denetimi 0 hata; web tip denetimi 0 hata.
- Sunucu birim: 254 dosya, 2365/2365.
- Veritabanı: `test/u-personel.e2e-spec.ts` (9) + `rls-coverage` (3) 12/12; ilgili `inspections`, `kapanis-egitim-oturum`, `kapanis-egitim`, `working-hours` 67/67.
- Web: dokunulan klasörler + `rehber.test.tsx`, `design.test.tsx`, `kabuk2.test.tsx`, `src/i18n`: 28 dosya, 199/199 (yeni: `uPersonel.test.tsx`, `uPersonelEgitim.test.tsx`; `workingHours.test.tsx` menü sayısı 6→8 ve gönderme sınaması).

## Bizde zaten daha iyi olanlar

- Primim: kademe, kalan tutar, geçmiş dönemler ve hız tahmini Kardo'dan önce de vardı.
- Davet listesi gönderim sayısını ve süresi dolanı zaten gösteriyordu.
