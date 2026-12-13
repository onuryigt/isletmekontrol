# 41. aşama: mola kuralları, fazla mesai ve onay kutusu

Bu aşama mesai tarafını Kardo'nun personel yönetimi sayfalarının ve JustGıda'nın
mola, fazla mesai ve onay akışlarının üstüne çıkarır. Hepsi çekirdekte, ayrı
satılan bir modül yoktur; izinler var olan vardiya ve mesai izinleridir
(`ATTENDANCE_MANAGE`, `SHIFT_MANAGE`, `LEAVE_APPROVE`, `REPORT_VIEW`).

Kaynaklar: final hedef listesindeki P13–P15, P18–P27, R3 ve şema eşleşmesindeki
N9 (planlama ayarları). Kardo'dan kod, metin ya da görsel alınmadı.

## 1. Mola (P18, P21, P22)

- **Kiosk kipi:** kiosk ekranında "giriş / çıkış" ve "mola başlat / bitir"
  düğmesi. Dönen karekod hangi kipteyse o işi yapar.
- **Mola hakkı kuralları** (`/panel/mesai-kurallari`): vardiya uzunluğu
  aralığına göre mola dakikası ve mola sayısı (alt sınır, üst sınır, dakika,
  adet). Arşivlenir, geri alınır.
- **Günlük mola hakkı:** öncelik kişi > rol > kural tablosu > işletme. Hak
  aşılınca çalışana ve yöneticisine bildirim gider; açık kalan mola için
  "unutulan mola" uyarısı (varsayılan 120 dakika). İsteğe bağlı: hak bitince
  yeni mola başlatılamaz.
- Onaylanan mola uzatma ve ek mola talepleri o günün hakkına eklenir.

## 2. İkinci onay ve fazla mesai (P23, P24, P27, R3)

- **İkinci onay** (işletme ayarı, varsayılan kapalı): eşiği aşan erken giriş
  (30 dk), geç çıkış (30 dk) ve erken çıkışta (15 dk) çalışandan ikinci bir
  onay istenir. Geç çıkış fazla mesai beyanına dönüşür.
- **Fazla mesai kaydı** (`/panel/fazla-mesai`): bekliyor, onaylandı,
  reddedildi, süresi düzeltilerek onaylandı; tek tek ya da toplu karar.
  Onaylı fazla mesai puantajda kendi sütununda görünür; 46. aşamadaki ödeme
  hesabı bu kaydı kullanacak.
- **Düzeltme geçmişi:** giriş-çıkış kaydını düzeltmek ya da silmek için neden
  zorunlu; eski ve yeni değerler saklanır ve gösterilir. Çalışan kendi kaydı
  için düzeltme talep edebilir.

## 3. Birleşik onay kutusu (P25, P26)

`/panel/onaylar`: izin talepleri, vardiya talepleri ve değişimleri, açık
vardiya başvuruları, fazla mesai, kayıt düzeltmeleri ve gün içi talepler tek
sayfada sekme sekme. Her sekmede sayaç, toplu yanıt, onaylı kararlar. Menüde
bekleyen sayısı rozet olarak görünür; personel uygulamasında yöneticiye
"Onay kutusu" kartı çıkar.

Gün içi talepler (P26): mola uzatma, ek mola, erken çıkış izni, gecikme
mazereti. Yanıtlanmayan talebin süresi dolar.

## 4. Raporlar ve vardiya planı (P13, P14, P15, P20)

- **Çalışma saatleri** (`/panel/calisma-saatleri`): kişi başına altı sütun
  (tanımlı vardiya, vardiyada geçen, mola, aktif çalışma, vardiyayla sınırlı
  süre, fark) ve gün gün döküm; Excel ve CSV.
- **Vardiya listesi:** plan sayfasından haftalık ya da aylık liste Excel
  olarak iner, yazdırma görünümü PDF'e kaydedilebilir.
- **Plan ızgarası:** hücreye klavyeyle saat yazma ("09-17" gibi), bir
  vardiyayı haftanın bütün günlerine kopyalama.
- **Giriş-çıkış takibi:** rol süzgeci ve "geçen ay" hazır aralığı.

## 5. Dört haneli kod (P19)

Kamerası olmayan telefon için kioskta karekodla aynı altyapıdan dönen dört
haneli kod. Yanlış denemede kilit (varsayılan 5 deneme, 60 saniye); kilitliyken
yanıt `429 CODE_LOCKED`.

## 6. Planlama ayarları (N9)

`/panel/planlama-ayarlari`: istasyonlar, hazır vardiyalar (tek dokunuşla
saatleri doldurur), şube kadro kuralı (gün ya da saat başına en az kişi),
dinlenme kuralı (vardiyalar arası en az 11 saat varsayılan) ve üst üste gün
kuralı. Her kural "uyar" ya da "engelle" kipindedir ve 36. aşamadaki vardiya
çakışma penceresinde görünür; plan sayfası eksik kadroyu gösterir.

## Uçlar

`/break-rules`, `/break-allowances`, `/attendance-policy`, `/attendance`
(mola kipi, kod, ikinci onay), `/overtime`, `/attendance-corrections`,
`/operational-requests`, `/approvals`, `/reports/working-hours`,
`/shift-list`, `/planning`. Bildirimler yeni "Mesai, mola ve onaylar"
kategorisine düşer.

## Veritabanı

Göçler `20270117000000_break_rules`, `20270117000100_overtime_requests`,
`20270117000200_planning`. Yeni tabloların hepsinde `account_id`, zorunlu RLS
ve `tenant_isolation` politikası var; kiracı modelleri listesine eklendiler.

## Kararlar ve varsayımlar

- İkinci onay varsayılan kapalıdır; açmak işletmenin kararı. Eşikler ayardır.
- Mola hakkında öncelik kişi > rol > kural tablosu > işletme.
- Hak bitince molayı engellemek isteğe bağlıdır (varsayılan: yalnızca uyar).
- Gün içi talepler kısa ömürlüdür; o gün yanıtlanmazsa süresi dolar.
- Planlama kuralları varsayılan "uyar" kipindedir.
- Ücretli izin bakiyesi (40), zamanlanmış hatırlatmalar (42) ve ödeme
  hesabı (46) bu aşamada yok; fazla mesai kaydı onlara hazırdır.
- Mola hakkı aşım bildirimi, gün içi talepler ve fazla mesai onayı Kardo
  envanterinde karşılığı olmayan, JustGıda'dan gelen yeteneklerdir; kendi
  tasarımımızla kuruldu.

## Testler

- API: `test/break-rules.e2e-spec.ts`, `overtime.e2e-spec.ts`,
  `approvals.e2e-spec.ts`, `planning.e2e-spec.ts`,
  `working-hours.e2e-spec.ts` (hesaplar arası ayrım, şube kapsamı, personel ve
  yönetici yetkileri dahil); birim: `break-allowance.spec.ts`,
  `second-confirm.spec.ts`, `kiosk-qr.spec.ts`, `planning-rules.spec.ts`,
  `working-hours.spec.ts`.
- Web: `pages/panel/phase41.test.tsx`, `planningSettings.test.tsx`,
  `workingHours.test.tsx`, `pages/kiosk/kioskMode.test.tsx`,
  `pages/staff/attendanceExtras.test.tsx`.
