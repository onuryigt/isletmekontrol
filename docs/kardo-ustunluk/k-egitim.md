# Kapanış turu: k-egitim

Dal: `kardo/k-egitim` (`origin/kardo/ustunluk` ucundan açıldı; `2215d55e` düzeltmesi ve teslimden önce `origin/kardo/ustunluk` yeniden birleştirildi). Göç aralığı 20270301153000–153999. PG portu 54463.

Göç:
- `20270301153000_egitim_prim_paylasimi`: yeni tablolar `training_courses`, `training_lessons`, `training_audiences`, `training_questions`, `training_progress`, `training_attempts`, `training_certificates`, `bonus_shares`, `bonus_share_lines`. Dokuzunda da RLS + FORCE + `tenant_isolation`; hepsi `tenant-filter.ts`'e kayıtlı; `rls-coverage` geçiyor. Bileşik yabancı anahtarlar (hesap, işletme, şube, rol, kişi, kurs, prim planı) ve durum, tür, yüzde, tutar, bağlantı biçimi için CHECK kısıtları var. Prisma modelleri ilişki alanı olmadan şemanın sonuna eklendi; ortak modellere satır eklenmedi.

Kaynak: `05-kapanis-turu.md` satırı, `denetim2-d.md` (d: 5 → P27 `trainings`; d: 6 → P28 `bonus_shares[calculate]`; P10 `weekly_pdf` / `monthly_pdf`). Kardo'ya girilmedi.

## Kapanan (3/3)

| # | İş | Yapılan (dosya) | Kardo'da olmayan fazlalık |
|---|---|---|---|
| 1 | Eğitim modülü: kurs, ders (metin, bağlantı, dosya), role ya da şubeye atama, katılım ve tamamlama, kısa sınav, sertifika (yazdırılabilir, PDF), tamamlama raporu | **Sunucu**: `apps/api/src/training/` (`training.ts` saf kurallar, `training.service.ts`, `training.controller.ts`, `training-files.ts` dosya deposu ve sertifika PDF'i). Hedef kitle: herkes, işletme, şube, rol ya da kişi (belge onaylarıyla aynı kural). Yayınlanınca atananlara bildirim. Personel: `/training/my`, ders bitti, sınav, sertifika PDF'i. Rapor: JSON, CSV, PDF. **Web**: `/panel/egitim` (Kurslar, Tamamlama raporu, Sertifika doğrula sekmeleri), `/panel/egitim/:id` kurs düzenleme (ayarlar, hedef kitle, dersler sıralama ve dosya yükleme, sınav, kişiler), personelde `/m/egitim` ve `/m/egitim/:id`, ana ekranda "Eğitimlerim" kartı. | **Sertifika doğrulama kodu** (numara, kişi, kurs ve veriliş anından türeyen kod belgeye basılır) ve **panelde numarayla doğrulama**; **sertifika iptali** (iptal edilen "İptal edildi" görünür, kişi yeniden tamamlar); **süresi dolan sertifikayla yeniden başlatma**; **sonradan katılana katıldığı günden süre** (hedef kitleye sonradan giren kendiliğinden atanır, son günü katıldığı günden sayılır); **deneme hakkı ve hak yenileme**; **cevap gizleme** (doğru şık yalnız geçince ya da hak bitince gösterilir, sınav sorusu istemciye doğru şıksız gider); **30 gün içinde dolacak sertifikalar**; **şube kırılımlı tamamlama raporu** (CSV ve PDF). |
| 2 | Prim paylaşımı: prim havuzunun kişilere kurala göre paylaştırılması | **Sunucu**: `apps/api/src/bonus/bonus-share.ts` (saf hesap), `bonus-share.service.ts`, `bonus-share.controller.ts` (`/bonus/shares`, BONUS_MANAGE). Kurallar: eşit, çalışılan saate göre, rol katsayısına göre, saat × rol katsayısı, elle yüzde. Kişiyi elle çıkarma, elle yüzde. "Aktar" her payı personel ödemeleri defterine hak ediş (prim) olarak yazar; "geri al" siler. **Web**: `/panel/prim-paylasimi` (liste, yeni paylaşım, paylar, rol katsayıları, aktar / geri al). | **Gerçek giriş-çıkış süresine göre pay** (molalar düşülür) ya da **planlanan vardiya süresine göre**; **saat × rol katsayısı**; **en az çalışma eşiği**; **kuruş kalanını en büyük küsurat yöntemiyle dağıtma** (paylar toplamı havuza kuruşu kuruşuna eşit); **havuzu prim planının dönem sonucundan çekme**; **personel ödemelerine aktarma ve geri alma** (yeniden aktarımda çift kayıt yok). |
| 3 | Vardiya ve mesai çizelgesinin sunucuda üretilen PDF'i | `apps/api/src/workforce/shift-list-pdf.ts`; `GET /shift-list?format=pdf` (`weekly`, `signatures` seçenekleri; `ShiftListQueryDto`'ya yalnız `SHIFT_LIST_FORMATS` eklendi, çalışma saatleri raporunun biçimleri değişmedi). Web: vardiya planındaki "Vardiya listesi" menüsüne hafta ve ay için "PDF indir" (`ShiftPlanExtras.tsx`, `phase41.ts`). | **Haftalara bölme** (10 günü aşan dönemde kendiliğinden), **günlük kişi ve saat toplamı satırı**, **imza kutuları** (Hazırlayan, Şube müdürü), **en kalabalık gün özeti**, şube ve rol süzgeci. |

## Açık kalan

Ana madde yok: üç madde kodla kapandı. Eğitim modülünde Kardo'nun P27'de olup bizde olmayan iki alt kalem açık:
- **Yüz yüze eğitim oturumu** (tarih, yer, eğitmen, yoklama). Yapılmadı: oturum ve yoklama ayrı tablo ve ekran ister; bu turda çevrimiçi kurs akışını eksiksiz bitirmek öne alındı.
- **Eğitim ihtiyacı kaydı** (yöneticinin "şu kişiye şu eğitim gerekir" notu). Yapılmadı; aynı gerekçe. Kısmen karşılığı: kişi hedef kitlesine kişi adıyla eklenebiliyor.

Kodla kapanmayan: yok (dış hesap gerektiren adım yok).

## Kararlar

- **Yeni izin anahtarı eklenmedi.** Eğitim yönetimi `PERSONNEL_MANAGE`, görüntüleme `PERSONNEL_VIEW` (işletme / şube kapsamıyla), personel uçları izinsiz (yalnız kendine atanan). Prim paylaşımı `BONUS_MANAGE`. Gerekçe: ortak izin dosyalarına ve rol şablonlarına dokunmamak.
- **Deftere `source: 'BONUS'` ile yazılıyor**, paylaşım `sourceKey` önekiyle (`bshare:<paylaşım>:<kişi>`) ayrılıyor. Gerekçe: `staff_ledger_entries_source_check` kısıtı yalnız MANUAL / BONUS / ESTIMATE kabul ediyor; başka ekibin tablosunun kısıtını değiştirmek yerine var olan "Prim" kaynağı kullanıldı. Açıklama "Prim paylaşımı: <ad>".
- İşletme sahibi paya girmez. Paya girebilecekler: şubede birim kaydı olan ya da dönemde o şubede çalışmış etkin kişiler (rol süzgeci isteğe bağlı).
- Dönem en çok 93 gün. Aktarılmış paylaşım değiştirilemez ve kaldırılamaz; önce geri alınır.
- Sınav puanı aşağı yuvarlanır (geçme notuna yuvarlamayla ulaşılmaz); boş ya da geçersiz cevap yanlış sayılır. Sınavı olmayan kurs, dersler bitince tamamlanır.
- Yayınlanmış ya da ilerlemesi olan kurs silinmez, arşivlenir. Sertifika iptal edilince kişinin ilerlemesi sıfırlanır.
- Ders dosyaları belge onaylarının dosya denetimi ve boyut sınırıyla saklanır (`<hesap>/training/<kurs>/…`).
- Tur dosyası `lib/tours/partKegitim.ts` adında: başka bir ekip aynı turda `partK.ts` ekledi; çakışmamak için ayrı ad seçildi, ikisi de `TOURS`'ta.

## Testler (birleştirmeden sonra)

- API tip denetimi (`tsc --noEmit`, 8 GB): 0 hata.
- Web tip denetimi: 0 hata.
- API birim: 242 dosya, 2297/2297 geçti (yeniler: `src/training/training.spec.ts` 10, `src/bonus/bonus-share.spec.ts` 7).
- Veritabanı (PG 54463): `test/kapanis-egitim.e2e-spec.ts` 15/15 + `test/rls-coverage.e2e-spec.ts` 3/3 = 18/18 geçti.
- Web (tam takım): 346 dosya, 3429/3429 geçti (yeniler: `src/pages/kapanisEgitim.test.tsx` 5; `workingHours.test.tsx`a vardiya PDF testi 1).
- İstenen iki test: `src/lib/rehber.test.tsx` 13/13, `src/design/design.test.tsx` 19/19 geçti (menüye eklenen iki satırın elle yazılmış turu var).

## Riskler

- Personel ödemeleri ekranında paylaşımdan gelen hak ediş "Prim" kaynağıyla görünür; elle düzenlenip silinebilir (defterde kaynağa göre kilit yok). Geri al bu kayıtları siler; yeniden aktar onları canlandırıp tutarı günceller.
- Paya girecek kişiyi bulmak için hesabın bütün etkin kişileri ve dönemin en çok 50.000 giriş-çıkış ya da vardiya kaydı okunur; çok büyük hesaplarda hesaplama yavaşlayabilir.
- Eğitim raporu ve kurs listesi her istekte bütün atanmış kişilerin durumunu hesaplar (en çok 300 etkin kurs). Çok büyük ekiplerde yavaşlarsa özet tablo gerekir.
- Sertifika PDF'inin görüntüsü gözle bakılmadı; birim testi PDF'in üretildiğini ve iptal damgasının eklendiğini sınıyor.

## Çakışma beklenen dosyalar

Ortak dosyalara yalnız ekleme yapıldı: `apps/api/prisma/schema.prisma` (son), `apps/api/src/db/tenant-filter.ts`, `apps/api/src/audit/audit.ts`, `apps/api/src/app.module.ts` (denetleyici satırının sonu ve sağlayıcı listesinin sonu), `apps/web/src/routes.tsx`, `apps/web/src/pages/panel/PanelLayout.tsx` (Personel grubunda iki satır), `apps/web/src/lib/navDescriptions.ts`, `apps/web/src/lib/guides.ts`, `apps/web/src/pages/staff/StaffHome.tsx` (Eğitimlerim kartı). Var olan satır değişenler: `apps/api/src/workforce/phase41.dto.ts` (vardiya listesi biçimi), `apps/api/src/workforce/working-hours.controller.ts` (PDF dalı), `apps/web/src/lib/phase41.ts` (`shiftListPath`), `apps/web/src/pages/panel/ShiftPlanExtras.tsx` (menü), `apps/web/src/pages/panel/workingHours.test.tsx` (menü 4 → 6 satır).

## Yapılmayanlar

- Yüz yüze eğitim oturumu ve yoklama; eğitim ihtiyacı kaydı (yukarıda).
- Yeni ekranlar tarayıcıda gözle denenmedi; davranış web testleriyle (5 yeni) ve veritabanı testleriyle sınandı.
- Eğitim ve prim paylaşımı için ayrı izin anahtarı (bilerek; bkz. Kararlar).
