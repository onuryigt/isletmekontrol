# 40. aşama: izin bakiyesi, izin atama, çalışma koşulları

Bu aşama izin tarafını "talep et, onayla" düzeyinden "hak et, kullan, öde"
düzeyine çıkarır: yıllık izin bakiyesi, yöneticinin doğrudan izin ataması ve
iptali, ücretli ve ücretsiz izin türleri, saatlik izin, değişken hafta tatili
ve kişiye özel tarihli çalışma koşulları. Hepsi çekirdekte, ayrı satılan bir
modül yoktur.

Kaynaklar: final hedef listesindeki P29, P30, P31, P32 ve ilişki kuralı R2;
şema eşleşmesindeki "İzin Talepleri" satırı ve "İzin Talebi Ekle (yönetici
adına)" penceresi. Kardo'dan kod, metin ya da görsel alınmadı.

## Ne yapıldı

### Yıllık izin bakiyesi (P29)

- İzin yılı işe giriş yıl dönümünde başlar. Her yılın hakkı kıdeme göre hesap
  ayarındaki günlerden gelir (varsayılan 1-5 yıl 14, 5-15 yıl 20, 15 yıl ve
  üstü 26 iş günü; 18 yaş ve altı ile 50 yaş ve üstü en az 20). Yaş, kişi
  kartındaki doğum tarihinden okunur.
- Kalan gün sonraki yıla devreder (isteğe bağlı üst sınır). Eksi bakiye de
  devreder (avans izin) ve listede kırmızı görünür.
- Bakiyeden düşen izinler (varsayılan yalnız yıllık izin) **iş günü** olarak
  sayılır: hafta tatili ve (ayara bağlı) resmi tatiller düşülür. İş günü talep
  açılırken saklanır, yönetici nedenle düzeltebilir.
- Bakiye düzeltmeleri: açılış bakiyesi (önceki sistemden devir), düzeltme,
  ücreti ödenen gün (her zaman eksi). Açıklama zorunlu, kaldırma onay ister,
  ikisi de işlem kaydına yazılır.
- `/panel/izinler?sekme=bakiyeler`: ekip bakiyesi (kıdem, hak, devreden,
  düzeltme, kullanılan, bekleyen, kalan, sonraki hak tarihi ve günü); arama,
  şube ve "eksi bakiye / biriken izin / işe giriş tarihi yok / bugün izinde"
  süzgeci; dört özet kutusu; CSV.
- Kişi kartı "İzinler" sekmesinin üstünde kişinin bakiyesi, yıl yıl dökümü ve
  düzeltmeleri; personel uygulamasında (`/m/izin`) kendi bakiyesi ve talep
  formunda "onaylanırsa X gün kalır".
- Onay kartında bekleyen talep için "bakiye 12 gün, onaylanırsa 7 gün kalır".

### Yönetici adına izin (P30)

- `/panel/izinler` sağ üstte "İzin ata"; kişi kartındaki "İzinler" sekmesinde
  ve vardiya planı hücresinin menüsünde de aynı pencere açılır.
- Pencere: kişi, izin türü (ücretli / ücretsiz etiketiyle), tarih aralığı ya
  da saatlik izin (gün + başlangıç-bitiş saati), tarih kısayolları (bugün,
  yarın, gelecek 7 gün, gelecek hafta, gelecek ay), kişiye giden not.
- Canlı özet: iş günü, takvim günü, sayılmayan günler (hafta tatili, resmi
  tatil adıyla), ücretli mi, bakiye ve "bu izinden sonra" kalan, eksiye düşme
  uyarısı, çakışan izin.
- O günlerde vardiya varsa liste gösterilir ve seçim zorunludur: "vardiyaları
  kaldır" ya da "vardiyaları bırak". Sessizce silinmez; sunucu seçim olmadan
  `409 LEAVE_SHIFT_CONFLICT` döner.
- Atanan izin onaylı olarak eklenir, "Yönetici atadı" işaretlidir, kişiye
  bildirim gider.
- Onaylı izin "İptal et" ile iptal edilir: kayıt silinmez, iptal nedeni
  zorunludur, gün bakiyeye geri döner, kişiye bildirim gider. Kaldırılan
  vardiyalar geri gelmez (pencerede yazılıdır).

### Ücretli / ücretsiz ve hafta tatili (P31)

- İzin türü ayarları (`/panel/izinler?sekme=ayarlar`): her tür için ücretli,
  bakiyeden düşer, personel talep edebilir. Talep edilemeyen türü yalnız
  yönetici atar; personel formunda görünmez.
- Puantaj ücretli ve ücretsiz izin gününü ayrı sayar (yeni sütunlar ve CSV /
  Excel sütunları "Ücretli izin (gün)", "Ücretsiz izin (gün)"); hücrede
  `leavePaid` bilgisi.
- Saatlik izin: günün bir bölümü; süre günlük çalışma süresine bölünerek gün
  kesri olarak sayılır (ör. 3 saat 45 dakika / 7,5 saat = 0,5 gün). Saatlik
  izin yalnız kendi saatleriyle çakışan vardiyayı engeller.
- Değişken hafta tatili: vardiya planı hücresinin menüsünden "Hafta tatilini
  bu güne al". O hafta için sabit hafta tatili yerine işaretli gün geçerli
  olur; haftada izin günü sayısından fazla işaret olursa en eskisi kalkar ve
  bu söylenir. Gün vardiyalıysa ya da onaylı izin içindeyse uyarı verilir.
  İşaret kaldırma onay ister. Kişiye bildirim gider.
- Plan hücresinde "Hafta tatili" rozeti (olağan gün kesik çizgili, işaretli
  gün düz); izin rozetinde saatlik izin saatleri ve ücret bilgisi.

### Çalışma koşulları (P32)

- Kişi kartında yeni "Çalışma koşulları" sekmesi
  (`/panel/kisiler/:id?sekme=calisma-kosullari`): haftalık çalışma günü,
  günlük çalışma süresi, hafta tatili ücretli mi, kişiye özel yıllık izin günü,
  kişiye özel fazla mesai katsayısı, not.
- Koşullar tarihlidir (geçerlilik başlangıcı); geçmiş puantaj ve bakiye eski
  koşulla hesaplanır. Sürümler geçerli / ileri tarihli / geçmiş olarak
  listelenir; kaldırma onay ister. Yasal hakkın altındaki kişisel izin günü
  kırmızı işaretlenir.
- Koşul girilmemiş kişiye hesabın varsayılan koşulu uygulanır (haftada 6 gün,
  günde 7,5 saat, hafta tatili ücretli; ayarlardan değişir).
- İzin günü sayımı, puantajın fazla mesai katsayısı ve (46. aşamada) ücret
  tahmini bu koşulu kullanır.

### İlişki zinciri (R2)

Talep ya da atama → vardiya planında çakışma (seçimle kaldır / bırak, plan
hücresinde rozet) → puantajda ücretli / ücretsiz izin günü → bakiye → ücret.
Ücret tarafı 46. aşamada aşağıdaki servis işlevleriyle okunur.

## 41. ve 46. aşamalar için servis işlevleri

`apps/api/src/workforce/leave-data.ts` (işlem içinde, `tx` ile çağrılır):

- `workConditionsFor(tx, membershipIds, day, config?)` →
  `Map<membershipId, WorkConditionValue>`: kişinin o gün geçerli koşulu
  (`weeklyDays`, `dailyMinutes`, `paidWeeklyOff`, `annualLeaveDays`,
  `overtimeRatePct`, `source: 'person' | 'default'`, `versionId`,
  `effectiveFrom`).
- `leaveDaysInRange(tx, { membershipIds, from, to })` →
  `Map<membershipId, Map<"YYYY-AA-GG", LeaveDay>>`: aralıktaki onaylı izin
  günleri; her gün için `leaveId`, `type`, `paid`, `workDay` (o gün iş günü
  mü), `fraction` (saatlik izinde gün kesri, tam günde 1), `startMinute`,
  `endMinute`, `assigned`. Aynı güne iki izin düşerse öncelik: hastalık >
  ücretsiz > mazeret > yıllık > diğer.
- `loadLeaveConfig(tx)`: izin türü ayarları ve izin hakkı politikası
  (varsayılanlarla birleşmiş).
- `balancesFor(tx, people, today, config?)`: kişilerin bakiye hesabı.
- `loadWeeklyOffMarks(tx, ids, from, to)` ve `weeklyOffDaysInRange`:
  işaretli hafta tatilleri.

Saf hesap `leave-terms.ts` içindedir (`leaveBalance`, `countWorkDays`,
`conditionOn`, `legalDays`, `hourlyFraction`); birim testleri
`leave-terms.spec.ts`.

## Kararlar ve varsayımlar

Gece kipinde sorulmadan seçilen varsayılanlar:

- Yasal süreler **hesap varsayılanı** olarak girildi ve her ekranda "bu bir
  hesap yardımıdır, hukuki danışmanlık değildir" notu var.
- Varsayılan izin türleri: yıllık izin ücretli ve bakiyeden düşer; mazeret
  izni ücretli, bakiyeden düşmez; hastalık izni ücretsiz (raporlu günlerde
  ödeme SGK'dan gelir); ücretsiz izin ve "diğer" ücretsiz. Hepsi talep
  edilebilir. Ayarlardan değişir.
- İlk yıl dolmadan hak doğmaz (ayarla kapatılabilir; kapalıysa ilk yıl da
  1-5 yıl hakkı verilir).
- Kullanılan gün, iznin **başlangıç gününün** düştüğü izin yılına yazılır
  (yıl dönümünü aşan izin bölünmez).
- Kişiye özel izin günü, **izin yılının başladığı gün** geçerli koşuldan
  okunur (yıl içinde koşul değişirse o yılın hakkı değişmez).
- Eksi bakiye engellenmez (avans izin), uyarılır. Devreden gün üst sınırı
  varsayılan olarak yok.
- İşe giriş tarihi yoksa bakiye hesaplanmaz ("işe giriş tarihi yok" durumu);
  talep yine açılabilir.
- Resmi tatiller izin süresinden varsayılan olarak düşülür.
- Hafta tatili günü: kişinin kartındaki dinlenme günü, yoksa işletmenin
  puantaj ayarı, o da yoksa pazar. Haftada 6'dan az çalışan kişide izin
  günleri hafta tatilinden geriye doğru sayılır (5 gün çalışan: cumartesi ve
  pazar).
- Bu aşamadan önce açılmış izinlerde iş günü yoktur; bakiye hesabında bu
  kayıtlar için takvim günü eksi hafta tatili kullanılır, listelerde takvim
  günü gösterilir.
- Saatlik izin tek gün içindedir; bekleyen ve onaylı saatlik izinler aynı
  saatlere düşen başka izinle çakışır, farklı saatlerdekiyle çakışmaz.
- Şablondan hafta oluştururken (36. aşama) saatlik izin günü temkinli olarak
  bütün gün izinli sayılır ve o kişinin vardiyası açık vardiyaya çevrilir.
- İzin ayarlarını yalnız **hesap kapsamında** izin yönetme yetkisi olan
  değiştirir (ayar bütün hesap için geçerlidir).
- Çalışma koşulunu ücret yetkisi (`PAYROLL_MANAGE`) olan değiştirir, çünkü
  kişiye özel katsayı ve hafta tatili ücreti ücreti etkiler. Görmek için
  `PAYROLL_VIEW`, `LEAVE_MANAGE` ya da `LEAVE_APPROVE` yeter; kişi kendi
  koşulunu görür.
- Kimse kendine izin atayamaz, kendi iznini iptal edemez, kendi bakiyesini
  ya da koşulunu düzeltemez (hesap sahibi hariç).
- Hafta tatili işaretini `LEAVE_MANAGE` ya da `SHIFT_MANAGE` olan koyar;
  vardiya planında hücre menüsü vardiya yetkisi olana görünür, "İzin ata"
  seçeneği yalnız `LEAVE_MANAGE` olana.
- Kardo'daki izin listesinin sütunları ve onay / ret düğmeleri kayıt olmadığı
  için görülemedi ("Kardo'da görülemedi"); liste sütunlarını kendimiz
  belirledik (kişi, tür, tarih, süre, ücret, durum, not, işlem).
- Kardo'nun "Saatlik izin" türü bizde ayrı tür değil, her türün saatlik
  seçeneğidir (ör. saatlik mazeret izni ücretli, saatlik ücretsiz izin
  ücretsiz).
- Mobil yönetici uygulaması (`apps/mobile`) bu aşamada değişmedi; personel
  web uygulaması (`/m/izin`) bakiye, ücret etiketi, iş günü ön izlemesi ve
  saatlik izinle güncellendi. Mobil uygulamada talep edilemeyen tür seçilirse
  sunucu Türkçe hata döner.

Şema eşleşmesi: "İzin Talepleri" satırındaki eksik (yöneticinin doğrudan izin
eklemesi ve izin bakiyesi) ve "İzin Talebi Ekle (yönetici adına)" penceresi bu
aşamayla karşılandı; satır "var" olur. Eşleşme dosyası salt okunur olduğu için
burada not edildi.

## Yetkiler

Yeni izin: `LEAVE_MANAGE` ("İzin ata ve onaylı izni iptal et, izin bakiyesini
düzelt, hafta tatilini işaretle, izin ayarlarını yönet"; kapsam hesap /
işletme / şube). Hesap sahibine, işletme müdürüne ve şube müdürüne geçiş
ile verildi (var olan rollere de eklendi).

| İş | Gereken |
| --- | --- |
| İzin ayarlarını görmek | hesaptaki herkes |
| İzin ayarlarını değiştirmek | hesap kapsamında `LEAVE_MANAGE` |
| İzin atamak, iptal etmek, iş gününü düzeltmek | kişiyi kapsayan `LEAVE_MANAGE` |
| Atamada vardiyaları kaldırmak | ayrıca o şubede `SHIFT_MANAGE` |
| Ekip bakiyesi | `LEAVE_APPROVE` ya da `LEAVE_MANAGE` |
| Bakiye düzeltmesi | kişiyi kapsayan `LEAVE_MANAGE` |
| Kendi bakiyesi | herkes |
| Çalışma koşulunu görmek | `PAYROLL_VIEW`, `LEAVE_MANAGE`, `LEAVE_APPROVE` ya da kendisi |
| Çalışma koşulunu değiştirmek | kişiyi kapsayan `PAYROLL_MANAGE` |
| Hafta tatili işareti | `LEAVE_MANAGE` ya da `SHIFT_MANAGE` |

## Uçlar

- `GET /leave-settings`, `PUT /leave-settings` (`types`, `policy`, `reset`)
- `GET /leaves/preview?membershipId&type&startDate&endDate&startTime&endTime&exceptId`
- `POST /leaves/assign` (`membershipId`, `type`, `startDate`, `endDate`,
  `startTime?`, `endTime?`, `note?`, `workDays?`, `shifts?: remove | keep`)
- `POST /leaves/:id/revoke` (`note`)
- `PATCH /leaves/:id/work-days` (`workDays`, `note`)
- `GET /leave-balances?asOf`, `GET /leave-balances/me`,
  `GET /leave-balances/:membershipId`
- `POST /leave-balances/:membershipId/adjustments`, `DELETE /leave-adjustments/:id`
- `GET /work-conditions/:membershipId`, `POST /work-conditions/:membershipId`,
  `DELETE /work-conditions/versions/:id`
- `GET /weekly-offs?from&to&membershipId`, `POST /weekly-offs`, `DELETE /weekly-offs/:id`
- Değişen: `POST /leaves` saatlik izin (`startTime`, `endTime`) ve talep
  edilebilirlik denetimi; `GET /leaves` `type`, `from`, `to` süzgeci ve
  satırlarda `workDays`, `startTime`, `endTime`, `paid`, `assigned`,
  `revoked`, `cancelNote`, bekleyen talepte `balance`;
  `GET /shifts/week-summary` izinlerde ücret / saat bilgisi ve `offDays`;
  `GET /timesheet` ücretli / ücretsiz izin günü ve kişiye özel katsayı.

Veri: `leave_type_settings`, `leave_policies`, `member_work_conditions`,
`leave_balance_adjustments`, `weekly_off_days` (hepsi hesap kimlikli, RLS
zorunlu, hesap dışa aktarımında; kişinin kendi koşulu, düzeltmeleri ve hafta
tatilleri kişisel dışa aktarımda). `leave_requests` tablosuna saat, iş günü,
atayan ve iptal alanları eklendi. Geçiş: `20270116000000_leave_balance`.

İşlem kaydı: `leave.assigned`, `leave.revoked`, `leave.work_days_changed`,
`leave.balance_adjusted`, `leave.balance_adjustment_removed`,
`leave.settings_updated`, `work_condition.saved`, `work_condition.removed`,
`weekly_off.marked`, `weekly_off.removed`. Bildirim türleri: `LEAVE_ASSIGNED`,
`LEAVE_REVOKED`, `LEAVE_WEEKLY_OFF` (izin kategorisinde).

## Testler

- API birim: `leave-terms.spec.ts` (kıdem ve yaş hakkı, devreden, eksi bakiye,
  ilk yıl, kişiye özel gün, iş günü sayımı, işaretli hafta tatili, saatlik
  kesir), `timesheet.spec.ts` (ücretli / ücretsiz izin, işaretli hafta tatili,
  kişiye özel katsayı), `shift-issues.spec.ts` (saatlik izin yalnız kendi
  saatlerini engeller).
- API uçtan uca: `test/leave-balance.e2e-spec.ts` (ayarlar ve yetki, ön
  izleme, talepte iş günü, atama ve vardiya çakışması, saatlik izin, puantaj,
  bakiye, düzeltme, iptal, çalışma koşulu, hafta tatili, ikinci hesabın
  erişememesi, işlem kaydı).
- Web: `pages/panel/leaveBalance.test.tsx` (yardımcılar, bakiyeler sekmesi,
  izin ata penceresi, iptal, ayarlar, personel formu, çalışma koşulları
  sekmesi), `shiftWeek.test.tsx` (hücre menüsü ve hafta tatili rozeti),
  `personCard.test.tsx` (yeni sekme).
