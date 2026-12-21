# Kapanış turu: k-egitim

Dal: `kardo/k-egitim` (`origin/kardo/ustunluk` ucundan açıldı; `2215d55e` düzeltmesi ve teslimden önce `origin/kardo/ustunluk` yeniden birleştirildi). Göç aralığı 20270301153000–153999. PG portu 54463.

Göçler:
- `20270301153100_egitim_oturum_ihtiyac` (ikinci geçiş): yeni tablolar `training_sessions`, `training_session_attendees`, `training_needs`; üçünde de RLS + FORCE + `tenant_isolation`, `tenant-filter.ts` kaydı, bileşik yabancı anahtarlar ve durum / yanıt / öncelik / kaynak / puan CHECK'leri. `training_certificates.course_id` boş olabilir, `session_id` eklendi (en az biri dolu CHECK'i): bağımsız oturumun sertifikası da aynı numara, doğrulama ve iptal düzenine girer.
- `20270301153000_egitim_prim_paylasimi`: yeni tablolar `training_courses`, `training_lessons`, `training_audiences`, `training_questions`, `training_progress`, `training_attempts`, `training_certificates`, `bonus_shares`, `bonus_share_lines`. Dokuzunda da RLS + FORCE + `tenant_isolation`; hepsi `tenant-filter.ts`'e kayıtlı; `rls-coverage` geçiyor. Bileşik yabancı anahtarlar (hesap, işletme, şube, rol, kişi, kurs, prim planı) ve durum, tür, yüzde, tutar, bağlantı biçimi için CHECK kısıtları var. Prisma modelleri ilişki alanı olmadan şemanın sonuna eklendi; ortak modellere satır eklenmedi.

Kaynak: `05-kapanis-turu.md` satırı, `denetim2-d.md` (d: 5 → P27 `trainings`; d: 6 → P28 `bonus_shares[calculate]`; P10 `weekly_pdf` / `monthly_pdf`). Kardo'ya girilmedi.

## Kapanan (3/3)

| # | İş | Yapılan (dosya) | Kardo'da olmayan fazlalık |
|---|---|---|---|
| 1 | Eğitim modülü: kurs, ders (metin, bağlantı, dosya), role ya da şubeye atama, katılım ve tamamlama, kısa sınav, sertifika (yazdırılabilir, PDF), tamamlama raporu | **Sunucu**: `apps/api/src/training/` (`training.ts` saf kurallar, `training.service.ts`, `training.controller.ts`, `training-files.ts` dosya deposu ve sertifika PDF'i). Hedef kitle: herkes, işletme, şube, rol ya da kişi (belge onaylarıyla aynı kural). Yayınlanınca atananlara bildirim. Personel: `/training/my`, ders bitti, sınav, sertifika PDF'i. Rapor: JSON, CSV, PDF. **Web**: `/panel/egitim` (Kurslar, Tamamlama raporu, Sertifika doğrula sekmeleri), `/panel/egitim/:id` kurs düzenleme (ayarlar, hedef kitle, dersler sıralama ve dosya yükleme, sınav, kişiler), personelde `/m/egitim` ve `/m/egitim/:id`, ana ekranda "Eğitimlerim" kartı. | **Sertifika doğrulama kodu** (numara, kişi, kurs ve veriliş anından türeyen kod belgeye basılır) ve **panelde numarayla doğrulama**; **sertifika iptali** (iptal edilen "İptal edildi" görünür, kişi yeniden tamamlar); **süresi dolan sertifikayla yeniden başlatma**; **sonradan katılana katıldığı günden süre** (hedef kitleye sonradan giren kendiliğinden atanır, son günü katıldığı günden sayılır); **deneme hakkı ve hak yenileme**; **cevap gizleme** (doğru şık yalnız geçince ya da hak bitince gösterilir, sınav sorusu istemciye doğru şıksız gider); **30 gün içinde dolacak sertifikalar**; **şube kırılımlı tamamlama raporu** (CSV ve PDF). |
| 2 | Prim paylaşımı: prim havuzunun kişilere kurala göre paylaştırılması | **Sunucu**: `apps/api/src/bonus/bonus-share.ts` (saf hesap), `bonus-share.service.ts`, `bonus-share.controller.ts` (`/bonus/shares`, BONUS_MANAGE). Kurallar: eşit, çalışılan saate göre, rol katsayısına göre, saat × rol katsayısı, elle yüzde. Kişiyi elle çıkarma, elle yüzde. "Aktar" her payı personel ödemeleri defterine hak ediş (prim) olarak yazar; "geri al" siler. **Web**: `/panel/prim-paylasimi` (liste, yeni paylaşım, paylar, rol katsayıları, aktar / geri al). | **Gerçek giriş-çıkış süresine göre pay** (molalar düşülür) ya da **planlanan vardiya süresine göre**; **saat × rol katsayısı**; **en az çalışma eşiği**; **kuruş kalanını en büyük küsurat yöntemiyle dağıtma** (paylar toplamı havuza kuruşu kuruşuna eşit); **havuzu prim planının dönem sonucundan çekme**; **personel ödemelerine aktarma ve geri alma** (yeniden aktarımda çift kayıt yok). |
| 3 | Vardiya ve mesai çizelgesinin sunucuda üretilen PDF'i | `apps/api/src/workforce/shift-list-pdf.ts`; `GET /shift-list?format=pdf` (`weekly`, `signatures` seçenekleri; `ShiftListQueryDto`'ya yalnız `SHIFT_LIST_FORMATS` eklendi, çalışma saatleri raporunun biçimleri değişmedi). Web: vardiya planındaki "Vardiya listesi" menüsüne hafta ve ay için "PDF indir" (`ShiftPlanExtras.tsx`, `phase41.ts`). | **Haftalara bölme** (10 günü aşan dönemde kendiliğinden), **günlük kişi ve saat toplamı satırı**, **imza kutuları** (Hazırlayan, Şube müdürü), **en kalabalık gün özeti**, şube ve rol süzgeci. |

## İkinci geçiş: açık kalan iki alt kalem ve bir risk kapandı

| # | İş | Yapılan (dosya) | Fazlalık |
|---|---|---|---|
| 4 | Yüz yüze eğitim oturumu | **Sunucu**: `apps/api/src/training/training-sessions.ts` (saf kurallar: yoklama kodu, kod penceresi, kontenjan, bekleme listesi sırası, değerlendirme özeti), `training-sessions.service.ts`, `training-sessions.controller.ts` (`/training-sessions`, `/training-sessions/my`). Kursa bağlı ya da bağımsız oturum: tarih, yer, eğitmen, şube, kontenjan. Davet (bildirim), katılım yanıtı, panelden yoklama ve personelin telefonundan kodla yoklama (oturumdan 1 saat önce açılır, bittikten 1 saat sonra kapanır). "Oturumu bitir": yoklamadakiler tamamlamış sayılır, sertifika alır; kursa bağlıysa kurs da tamamlanır (`training_progress`). İptal (neden, bildirim). **Web**: Eğitimler › Oturumlar sekmesi (`pages/panel/training/SessionsTab.tsx`), personelde Eğitimlerim'de "Oturumdayım" kod kutusu, oturum kartları, sertifika ve değerlendirme (`pages/staff/MyTrainingSessions.tsx`). | **Bekleme listesi** (dolunca sıraya girer, yer boşalınca ilk giren alınır ve haber alır; kontenjan artırılınca da), **oturum sonrası adsız değerlendirme** (1–5 puan ve yorum; ortalama, dağılım), yeni kod üretme, kontenjan katılacaklardan aza indirilemez, oturum değişince davetlilere bildirim. |
| 5 | Eğitim ihtiyacı kaydı | Aynı servis, `/training-needs` ve `/training-needs/my`. Personel kendi ihtiyacını açar (konu, gerekçe, öncelik; kapsayan yöneticilere bildirim), yönetici kişi ya da şube için açar, kursa ya da oturuma bağlar (açık → planlandı), durum izlenir (açık, planlandı, karşılandı, reddedildi; değişince bildirene haber). Bağlı oturum bitince ihtiyaç karşılanır, oturum iptal edilince yeniden açılır. **Web**: Eğitimler › İhtiyaçlar sekmesi (`pages/panel/training/NeedsTab.tsx`), personelde "Eğitim ihtiyacım". | **Denetim kaydından** (tamamlanmış denetimin başlığında "Eğitim ihtiyacı aç" düğmesi, açılmış ihtiyaç sayısıyla) ve **şikâyet kaydından** (ayrıntıda bağlantı; İhtiyaçlar sekmesini form açık getirir) ihtiyaç açma: şube ve kaynak etiketi kayıttan gelir. **Şube bazında özet**: açık, planlanan, karşılanan, yüksek öncelikli açık ve en çok istenen konular. |
| 6 | Risk: prim paylaşımı kayıtları defterde elle değişebiliyordu | `staff-payments.service.ts`: `sourceKey` `bshare:` ile başlayan kayıtta düzenleme, silme ve geri getirme sunucuda 409 `BONUS_SHARE_LOCKED`; düzeltme yalnız paylaşımı geri alıp yeniden aktararak. Görünümde `source: 'BONUS_SHARE'`, `locked: true`, `canManage: false`; etiket "Prim paylaşımı" (sunucu ve web `SOURCE_LABEL`, CSV dışa aktarımı dahil). Web: kayıt açılınca neden kilitli olduğu ve prim paylaşımı sayfasına bağlantı. | Silinenlerden elle geri getirme de kilitli (çift kayıt olmasın). |

Yeni menü satırları (Personel › Ekip): "Eğitim oturumları" (`/panel/egitim?sekme=oturumlar`) ve "Eğitim ihtiyaçları" (`/panel/egitim?sekme=ihtiyaclar`); ikisinin de elle yazılmış turu `lib/tours/partKegitim.ts`'te, menü açıklaması `navDescriptions.ts`'te, altı dilde çevirisi `i18n/locales/*.ts`'te (yalnız ekleme). Dar ekranda bütün listeler `ResponsiveTable` ile karta döner, oturum ayrıntısı tam ekran açılır; sabit renk yok.

## Açık kalan

Yok: ilk turun üç maddesi ve ikinci geçişin iki alt kalemiyle bir riski kodla kapandı. Kodla kapanmayan: yok (dış hesap gerektiren adım yok).

## Kararlar

- **Yeni izin anahtarı eklenmedi.** Eğitim yönetimi `PERSONNEL_MANAGE`, görüntüleme `PERSONNEL_VIEW` (işletme / şube kapsamıyla), personel uçları izinsiz (yalnız kendine atanan). Prim paylaşımı `BONUS_MANAGE`. Gerekçe: ortak izin dosyalarına ve rol şablonlarına dokunmamak.
- **Deftere `source: 'BONUS'` ile yazılıyor**, paylaşım `sourceKey` önekiyle (`bshare:<paylaşım>:<kişi>`) ayrılıyor. Gerekçe: `staff_ledger_entries_source_check` kısıtı yalnız MANUAL / BONUS / ESTIMATE kabul ediyor; başka ekibin tablosunun kısıtını değiştirmek yerine var olan "Prim" kaynağı kullanıldı. Açıklama "Prim paylaşımı: <ad>".
- İşletme sahibi paya girmez. Paya girebilecekler: şubede birim kaydı olan ya da dönemde o şubede çalışmış etkin kişiler (rol süzgeci isteğe bağlı).
- Dönem en çok 93 gün. Aktarılmış paylaşım değiştirilemez ve kaldırılamaz; önce geri alınır.
- Sınav puanı aşağı yuvarlanır (geçme notuna yuvarlamayla ulaşılmaz); boş ya da geçersiz cevap yanlış sayılır. Sınavı olmayan kurs, dersler bitince tamamlanır.
- Yayınlanmış ya da ilerlemesi olan kurs silinmez, arşivlenir. Sertifika iptal edilince kişinin ilerlemesi sıfırlanır.
- Ders dosyaları belge onaylarının dosya denetimi ve boyut sınırıyla saklanır (`<hesap>/training/<kurs>/…`).
- Oturum ve ihtiyaç yetkisi eğitimle aynı (`PERSONNEL_MANAGE` / `PERSONNEL_VIEW`, şube kapsamıyla); personel uçları izinsiz, yalnız kendi davetleri ve ihtiyaçları. Şubesiz oturumu şube kapsamlı yönetici yalnız kendi açtıysa yönetir.
- Kodla yoklama kodu oturum kimliği olmadan yazılır: kişinin davetli olduğu, kodu tutan ve penceresi açık oturum bulunur. Kod 6 karakter, karışan harfler (I, O, 0, 1) yok.
- Değerlendirme yöneticiye adsız gösterilir; yalnız yoklamada bulunan bırakabilir.
- Şikâyet ekranında düğme değil bağlantı kullanıldı: o ekranın testleri `lib/session`'ı yalnız `useSession` ile taklit ediyor; başka ekibin testine dokunmamak için yetki okumayan bağlantı seçildi (bağlantı İhtiyaçlar sekmesinde formu açar; yetkisiz kişi sekmede yetki uyarısı görür).
- Tur dosyası `lib/tours/partKegitim.ts` adında: başka bir ekip aynı turda `partK.ts` ekledi; çakışmamak için ayrı ad seçildi, ikisi de `TOURS`'ta.

## Testler (ikinci geçiş, `a1459f13` birleştirildikten sonra)

- API tip denetimi (8 GB): 0 hata. Web tip denetimi: 0 hata.
- API birim: 246 dosya, 2324/2324 geçti (yeni `src/training/training-sessions.spec.ts` 8: kod, kod penceresi, kontenjan, bekleme listesi sırası, değerlendirme özeti, ihtiyaç özeti ve durumu, defter kaynağı ve kilit).
- Veritabanı (PG 54463): `test/kapanis-egitim-oturum.e2e-spec.ts` 9 (yeni), `test/kapanis-egitim.e2e-spec.ts` 16 (defter kilidi testi eklendi), `test/staff-payments.e2e-spec.ts` 20, `test/rls-coverage.e2e-spec.ts` 3: 48/48 geçti.
- Web tam takım: 351 dosya, 3466 testten 3456 geçti, 10 düştü. Düşenler: `src/i18n/i18n.test.ts` 7 (başka ekiplerin çevirisiz 13 menü anahtarı ve sarılmamış metinleri; bizim anahtarlarımız eklendi, bizden kalan eksik yok) ve tam takım yükünde zamanlamaya takılan `PosScreenD1c.test.tsx` 1, `PosTicketOps.test.tsx` 2 (ikisi tek başına 48/48 geçiyor; bizim dosyalarımıza dokunmuyor). Yeni web testi `src/pages/kapanisEgitimOturum.test.tsx` 6/6.
- İstenen iki test: `src/lib/rehber.test.tsx` 13/13, `src/design/design.test.tsx` 19/19 geçti (iki yeni menü satırının elle yazılmış turu var). Şikâyet ve denetim ekranı testleri geçiyor.

## Testler (ilk tur, birleştirmeden sonra)


- API tip denetimi (`tsc --noEmit`, 8 GB): 0 hata.
- Web tip denetimi: 0 hata.
- API birim: 242 dosya, 2297/2297 geçti (yeniler: `src/training/training.spec.ts` 10, `src/bonus/bonus-share.spec.ts` 7).
- Veritabanı (PG 54463): `test/kapanis-egitim.e2e-spec.ts` 15/15 + `test/rls-coverage.e2e-spec.ts` 3/3 = 18/18 geçti.
- Web (tam takım): 346 dosya, 3429/3429 geçti (yeniler: `src/pages/kapanisEgitim.test.tsx` 5; `workingHours.test.tsx`a vardiya PDF testi 1).
- İstenen iki test: `src/lib/rehber.test.tsx` 13/13, `src/design/design.test.tsx` 19/19 geçti (menüye eklenen iki satırın elle yazılmış turu var).

## Riskler

- (Kapandı) Prim paylaşımı kayıtlarının defterde elle değişmesi: artık sunucuda kilitli, "Prim paylaşımı" etiketiyle görünür.
- Kodla yoklamada kod tahmin edilebilir mi: 32 harflik alfabede 6 karakter (~10⁹); yalnız davetli olunan ve penceresi açık oturumda geçerli. Deneme sınırı konmadı.
- Oturum zamanı tarayıcının saat diliminde girilir, bildirim metni işletmenin saat diliminde yazılır; farklı dilimdeki yöneticide saat kayık görünebilir.
- Paya girecek kişiyi bulmak için hesabın bütün etkin kişileri ve dönemin en çok 50.000 giriş-çıkış ya da vardiya kaydı okunur; çok büyük hesaplarda hesaplama yavaşlayabilir.
- Eğitim raporu ve kurs listesi her istekte bütün atanmış kişilerin durumunu hesaplar (en çok 300 etkin kurs). Çok büyük ekiplerde yavaşlarsa özet tablo gerekir.
- Sertifika PDF'inin görüntüsü gözle bakılmadı; birim testi PDF'in üretildiğini ve iptal damgasının eklendiğini sınıyor.

## Çakışma beklenen dosyalar

Ortak dosyalara yalnız ekleme yapıldı: `apps/api/prisma/schema.prisma` (son), `apps/api/src/db/tenant-filter.ts`, `apps/api/src/audit/audit.ts`, `apps/api/src/app.module.ts` (denetleyici satırının sonu ve sağlayıcı listesinin sonu), `apps/web/src/routes.tsx`, `apps/web/src/pages/panel/PanelLayout.tsx` (Personel grubunda iki satır), `apps/web/src/lib/navDescriptions.ts`, `apps/web/src/lib/guides.ts`, `apps/web/src/pages/staff/StaffHome.tsx` (Eğitimlerim kartı). Var olan satır değişenler: `apps/api/src/workforce/phase41.dto.ts` (vardiya listesi biçimi), `apps/api/src/workforce/working-hours.controller.ts` (PDF dalı), `apps/web/src/lib/phase41.ts` (`shiftListPath`), `apps/web/src/pages/panel/ShiftPlanExtras.tsx` (menü), `apps/web/src/pages/panel/workingHours.test.tsx` (menü 4 → 6 satır).

İkinci geçişte ek: `schema.prisma` (son; `TrainingCertificate.courseId` kendi modelimizde boş olabilir yapıldı, `sessionId` eklendi), `tenant-filter.ts`, `audit.ts`, `PanelLayout.tsx` (iki satır), `navDescriptions.ts`, `i18n/locales/{en,de,fr,es,ru,ar}.ts` (sona sekiz anahtar), `pages/panel/inspections/InspectionDetailPage.tsx` (başlığa bir düğme satırı ve bir içe aktarma), `pages/panel/pos/complaints/ComplaintsPage.tsx` (ayrıntıya bir bağlantı satırı ve iki içe aktarma). Var olan satırı değişen (bizim ya da sahipsiz değil, ödeme defteri): `apps/api/src/staff-payments/staff-payments.service.ts` (görünümde `source`, `canManage`; düzenle / sil / geri getir başında kilit), `apps/web/src/lib/staffPayments.ts` (`SOURCE_LABEL`'e anahtar, `StaffEntry.locked`), `pages/panel/staffPayments/StaffLedger.tsx` (kilitli kayıt açıklaması). Ortak dal ucu `a1459f13` birleştirildi; `guides.ts`'e dokunulmadı.

## Yapılmayanlar

- Oturum için takvim daveti (.ics) ve hatırlatma bildirimi (oturumdan bir gün önce) yapılmadı.
- Eğitim ihtiyacından doğrudan oturum açma kısayolu yok (önce oturum açılıp ihtiyaç ona bağlanıyor).
- Yeni ekranlar tarayıcıda gözle denenmedi; davranış web testleriyle ve veritabanı testleriyle sınandı. Sertifika PDF'i gözle bakılmadı.
- Ortak dalda başka ekiplerin bıraktığı `i18n.test.ts` hataları (13 çevirisiz menü anahtarı: merkez ofis, şube ağı, toplu fatura, müşteri uygulaması, öneri; `ColumnMapper.tsx`, `AssistantPanel.tsx`, `HelpBubble.tsx`'te sarılmamış metin) düzeltilmedi; bizim sekiz anahtarımız eklendi.
- Eğitim ve prim paylaşımı için ayrı izin anahtarı (bilerek; bkz. Kararlar).
