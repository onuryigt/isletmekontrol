# Yığın 2 · Terminal eşlemede hesap ayrımı, demo mesaileri ve görev raporları

## Uygulama planı

### İkinci koşu · Mesai ve görevlerin gün sınırı

1. E·S-05 için iki koşunun dökümlerini karşılaştır. Demo çıkışını vardiya bitişine eklenen gecikmeyle birlikte denetle. Gelecekteki çıkışı açık bırak.
2. E·S-04 için değerlendirme kuyruğunda zamanında bitişi ve raporda görev gününü ayrı sına. Varsayılan dönem, puan dağılımı ve hesap ayrımı beklentilerini koru.
3. Sabit saatlerle API birim testini ve açık mesai için panel testini yaz. İki uygulamanın tür denetimini çalıştır. PostgreSQL gerektiren iki dosyayı yöneticiye bırak.

### İlk koşu · Terminal eşlemede hesap ayrımı

1. A16 · A·P-97/05 için cihazda üretilen kodun hangi bilgileri sakladığını göç ve Prisma şemasıyla karşılaştır.
2. A16 · A·P-97/10 için panel onayındaki yetki ve şube denetimini, terminalin hesap filtresini ve eski eşleme yolunu doğrula.
3. İki kapsam hatasını gider. Hesapsız isteğe yeni bir alan eklenirse testin bunu yakalamasını sağla.
4. API birim testlerini, terminal ve panel bileşen testlerini, iki uygulamanın tür denetimini çalıştır. PostgreSQL gerektiren doğrulamayı yöneticiye bırak.

## Ne yapıldı

### İkinci koşu

`dusenler3.txt` web ve tür denetimi çıktısını içeriyor. API'de ilk tam koşuda iki dosya da geçti (`full-api1.log:10,182`). İkinci koşuda demo kurulumunun dört senaryosu ve iki görev raporu düştü (`full-api2.log:63–126,228–259`).

- **E·S-05** — Demo kurulumu vardiya bitişini denetledikten sonra çıkışa en çok 22 dakika ekliyordu. Mesai ucu beş dakikayı aşan ileri saatleri reddediyor (`attendance.service.ts:35,690–692`). Aynı kurulum komut satırında da kullanılıyor. `demo-seed.ts:107–110,464–481` artık çıkışı gecikme dahil kurulum anıyla karşılaştırıyor. Henüz gerçekleşmeyen çıkış açık kalıyor. Vardiya bitmişse geçmiş molalar yine yazılıyor. Böylece demo satışlarında kullanılan sabit tohumlu sayı dizisi korunuyor.
- **E·S-04** — `task-depth.e2e-spec.ts:518` beş saat sonrasını seçiyordu. İstanbul'da 19.00'dan itibaren “Teras düzeni” yarına kalıyor, varsayılan 30 günlük raporda hem değerlendiren kişi hem de görevin anahtarı eksik çıkıyordu. Süreli görev son zamanına, süresiz görev açıldığı güne göre raporlanır (`task-reports.service.ts:130–152`). İlk tamamlama hâlâ süreli ve zamanında olmalı. Test, yeniden açılan görevin son zamanını kaldırıyor (`task-depth.e2e-spec.ts:567`). Genel raporda bir tamamlanma ve 2 puan da aranıyor. Yarının görevlerini dışarıda tutan denetim, dağılım ve diğer hesap için erişim engeli korundu.

### İlk koşu

Yöneticinin `dusenler2.txt` dosyasında web ve tür denetimi çıktısı vardı. Aynı koşunun `full-api1.log` dosyasında 226–271. satırlar iki hatayı da tek kayda indiriyor. G1 göçü (`20270301002500_pos_terminal_g1/migration.sql:3–10`) ve `schema.prisma:7425–7434` hesap seçilmeden açılan isteği tanımlıyor. `rls-coverage.e2e-spec.ts:13–14` içindeki iki istisna listesinde bu kayıt eksikti.

- Kapsam testine `pos_activations` ve `PosActivation` eklendi. Yeni test PostgreSQL ve Prisma'da yalnız `code_hash`, `token_hash`, `expires_at` ve `used` alanlarına izin veriyor.
- `tenant-filter.spec.ts` hesapsız durum yoklamasını, hesapsız terminal okumasının reddini, güncellemenin hesaba bağlanmasını ve başka hesaba yazma girişiminin reddini sınar.
- `TerminalG1.test.tsx` ilk isteğin gövdesinde yalnız altı haneli kodu arar. Durum sorgusunda yalnız cihaz anahtarı gönderilir. Elle onay yolunda bu iki istek de yapılmaz.

## Varsayım ve sonraki aşamalar

**İkinci koşu.** Demo verisi kurulumun başladığı anı gösterir. E2E'de bugün ve dünle sınırlı uçlar için uygulamayla aynı saat kullanılır. Yeni denetim giriş ve çıkışları kurulumun başlangıcıyla karşılaştırır. Panel testi, sunucunun açık ve çıkışı unutulmamış olarak döndürdüğü kaydı “İçeride” sayar ve net toplama katmaz. Mesai doğrulaması, rapor hesapları, fiyatlar ve yetkiler değişmedi. Yeni uç, sorgu veya göç gerekmedi.

### İlk koşu

İstek beş dakika boyunca geçerli ve tek kullanımlık. Durum yanıtı hesap bilgisi taşımıyor (`terminals.service.ts:276–298`). Onay için `POS_MANAGE` ve seçilen şubede yetki gerekiyor. Kodun kullanılması ve terminalin kaydı aynı işlemde gerçekleşiyor (`terminal-access.controller.ts:71–75`, `terminals.service.ts:152–160,300–314`). `PosTerminal` hesap filtresi ve zorunlu RLS kapsamında kalıyor. İleride istek üzerinde hesaba ait bilgi tutulacaksa bu ayrım yeniden değerlendirilmeli.

Ürün kodu, şema, tutarlar ve raporlar değişmedi. Yeni göç veya bant gerekmedi. Yönetici koşusunda `pos-terminal-g1.e2e-spec.ts:44–60` içindeki farklı hesap, kodun tekrar kullanımı ve süre denetimleri de geçmişti.

## Kardo'ya göre fazlamız

E·S-04'te görev değerlendirmesi, puan dağılımı ve tek görevin geçmişi, E·S-05'te vardiyayla karşılaştırma ve içerideki kişi sayısı mevcut. Bu çalışma bu özelliklerin testlerini güçlendiriyor. Yeni sayfa veya oylama yok.

A·P-97/05 ve A·P-97/10 için cihazdaki kodu panele yazma akışı korunuyor (`K pos/04:27–28`). Panelde üretilen sekiz karakterli kodla eşleme, geri sayım ve aynı tarayıcıyı doğrudan terminal yapma seçenekleri de mevcut. Bu düzeltmede yeni ekran veya oylama yok.

## Doğrulama

### İkinci koşu

UTC ve Europe/Istanbul ayarlarının her birinde 33 API birim testi ve 43 web testi geçti. Sabit renk taramasında değiştirilecek renk bulunmadı. API ve web tür denetimleri geçti.

Veritabanı açmadan iki saat diliminde de 14 Aralık 2026'nın 1.440 dakikasını rapor servisinin ürettiği aralıkla karşılaştırdım. Eski beş saatlik kaydırma son 300 dakikada dönem dışına çıktı. Oluşturulma anı her dakikada aralıkta kaldı. 16.00, 19.00 ve 23.00 bitişleri için 1.863 çıkış örneğinde yalnız gerçekleşmiş çıkışlar döndü.

```bash
for zone in UTC Europe/Istanbul; do
  (cd apps/api && TZ="$zone" npx --offline jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/demo/demo-seed.spec.ts src/demo/demo-pos.spec.ts src/workforce/attendance-plan.spec.ts src/workforce/breaks.spec.ts src/workforce/task-model.spec.ts src/workforce/task-recurrence.spec.ts)
  (cd apps/web && TZ="$zone" npx --offline vitest run --maxWorkers=2 src/pages/panel/attendance.test.tsx src/pages/panel/taskDepth.test.tsx src/design/design.test.tsx)
done
npm_config_offline=true npm run typecheck
git diff --check
```

### İlk koşu

Göç dosyasını ve üretilmiş Prisma istemcisini veritabanı açmadan karşılaştırdım. 284 model içinde önce yalnız `PosActivation` eksikti. Düzeltmeden sonra eksik model kalmadı. API'de 3 dosyada 20, web'de 5 dosyada 100 test geçti. API ve web tür denetimleri, sabit renk denetimi ve `git diff --check` geçti. Web'deki bazı düğme testleri `act` uyarısı verdi.

```bash
(cd apps/api && npx --offline jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/db/tenant-filter.spec.ts src/pos/terminal-g1.spec.ts src/pos/terminal-e08.spec.ts)
(cd apps/web && npx --offline vitest run --maxWorkers=3 src/pages/pos/TerminalG1.test.tsx src/pages/panel/pos/PanelG1.test.tsx src/pages/pos/PosScreen.test.tsx src/pages/panel/pos/posPanel.test.tsx src/design/design.test.tsx)
npm_config_offline=true npm run typecheck
git diff --check
```

## Yapılmayanlar

- PostgreSQL ve port isteyen e2e testleri ile tam birleşim koşusu yöneticiye bırakıldı. Geçici test veritabanı için `TEST_ADMIN_URL` tanımlı ortamda ilgili dosyalar aşağıdaki komutla çalıştırılabilir.
- Yöneticinin kapsam dışında tuttuğu `bonus.e2e` ve `task-recurrence-photos.e2e` değiştirilmedi.

İkinci koşunun iki dosyası aynı ortamda birlikte çalıştırılmalı. Görev raporları, dosyanın önceki senaryolarında oluşturulan görevleri kullanıyor.

```bash
(cd apps/api && npx --offline jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/demo-seed.e2e-spec.ts test/task-depth.e2e-spec.ts)
(cd apps/api && npx --offline jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/rls-coverage.e2e-spec.ts test/pos-terminal-g1.e2e-spec.ts test/pos-terminal.e2e-spec.ts)
```
