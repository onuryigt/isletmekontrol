# Yığın 2 · Terminal eşlemede hesap ayrımı

## Uygulama planı

1. A16 · A·P-97/05 için cihazda üretilen kodun hangi bilgileri sakladığını göç ve Prisma şemasıyla karşılaştır.
2. A16 · A·P-97/10 için panel onayındaki yetki ve şube denetimini, terminalin hesap filtresini ve eski eşleme yolunu doğrula.
3. İki kapsam hatasını gider. Hesapsız isteğe yeni bir alan eklenirse testin bunu yakalamasını sağla.
4. API birim testlerini, terminal ve panel bileşen testlerini, iki uygulamanın tür denetimini çalıştır. PostgreSQL gerektiren doğrulamayı yöneticiye bırak.

## Ne yapıldı

Yöneticinin `dusenler2.txt` dosyasında web ve tür denetimi çıktısı vardı. Aynı koşunun `full-api1.log` dosyasında 226–271. satırlar iki hatayı da tek kayda indiriyor. G1 göçü (`20270301002500_pos_terminal_g1/migration.sql:3–10`) ve `schema.prisma:7425–7434` hesap seçilmeden açılan isteği tanımlıyor. `rls-coverage.e2e-spec.ts:13–14` içindeki iki istisna listesinde bu kayıt eksikti.

- Kapsam testine `pos_activations` ve `PosActivation` eklendi. Yeni test PostgreSQL ve Prisma'da yalnız `code_hash`, `token_hash`, `expires_at` ve `used` alanlarına izin veriyor.
- `tenant-filter.spec.ts` hesapsız durum yoklamasını, hesapsız terminal okumasının reddini, güncellemenin hesaba bağlanmasını ve başka hesaba yazma girişiminin reddini sınar.
- `TerminalG1.test.tsx` ilk isteğin gövdesinde yalnız altı haneli kodu arar. Durum sorgusunda yalnız cihaz anahtarı gönderilir. Elle onay yolunda bu iki istek de yapılmaz.

## Varsayım ve sonraki aşamalar

İstek beş dakika boyunca geçerli ve tek kullanımlık. Durum yanıtı hesap bilgisi taşımıyor (`terminals.service.ts:276–298`). Onay için `POS_MANAGE` ve seçilen şubede yetki gerekiyor. Kodun kullanılması ve terminalin kaydı aynı işlemde gerçekleşiyor (`terminal-access.controller.ts:71–75`, `terminals.service.ts:152–160,300–314`). `PosTerminal` hesap filtresi ve zorunlu RLS kapsamında kalıyor. İleride istek üzerinde hesaba ait bilgi tutulacaksa bu ayrım yeniden değerlendirilmeli.

Ürün kodu, şema, tutarlar ve raporlar değişmedi. Yeni göç veya bant gerekmedi. Yönetici koşusunda `pos-terminal-g1.e2e-spec.ts:44–60` içindeki farklı hesap, kodun tekrar kullanımı ve süre denetimleri de geçmişti.

## Kardo'ya göre fazlamız

A·P-97/05 ve A·P-97/10 için cihazdaki kodu panele yazma akışı korunuyor (`K pos/04:27–28`). Panelde üretilen sekiz karakterli kodla eşleme, geri sayım ve aynı tarayıcıyı doğrudan terminal yapma seçenekleri de mevcut. Bu düzeltmede yeni ekran veya oylama yok.

## Doğrulama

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

```bash
(cd apps/api && npx --offline jest --watchman=false --runInBand --selectProjects db --runTestsByPath test/rls-coverage.e2e-spec.ts test/pos-terminal-g1.e2e-spec.ts test/pos-terminal.e2e-spec.ts)
```
