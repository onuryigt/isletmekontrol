# E03 · Uzaktan onay

## Uygulama planı

1. **03 · D·P1/10,46, E·S-08, Y-3, X-02/09** — Ödeme silme, düzeltme, yeniden açma ve iade taleplerini işlem kapısına bağla. Kaynak, hedef, ödeme, iade ve mali kilidi uygulama öncesinde aynı işlemde doğrula. Değişmiş hedefte yalnız karar ve başarısızlık izi kalsın.
2. **10 · D·P2/18–19, C·P3-07, D·S7** — Aktif merkez ve şube onaycılarını ayır. Rol, kişi, şube, işlem ve eşlenmiş cihaz sınırlarını talep ve kararda doğrula.
3. **F·M-01/01–24,30–41, Y-5, D·P1/53** — Mobil webde ayrıntı, bildirimle açma, tekilleştirme, yenileme ve karar kanalı. Yerel uygulama 53–56 sınırında kalacak.
4. **D·P1/28,30–41, X-09/08–14** — Kişi seçimi, tarih sırası, hazır aralıklar, çift takvim ve hazır rol seçenekleri.
5. **A·P-129/04–05, D·P2/21–22,24, E·S-08/07–08** — PIN, personel hakkı ve sağlayıcı sınırını doğrula. Birim, web, hesap yalıtımı ve yönetici e2e senaryolarını kaydet.

## Kıyas sonucu

Kıyas raporunun 2. ve 3. bölümlerindeki kimlikleri, 7. bölümdeki 03 ve 10 paketleriyle karşılaştırdım. Aşağıda API dosyaları `apps/api/src/pos`, web dosyaları `apps/web/src/pages/pos`, e2e dosyaları `apps/api/test` altındadır. Yerel uygulama ve dış teslim gerektiren satırlarda yalnız webde doğrulanan davranışı saydım.

### Kapatılan kod eksikleri

| Öncelik ve kimlik | Değişiklik ve dosya | Denetim |
| --- | --- | --- |
| P0 · 03, D·P1/10, Y-3 | `remote-targets.ts` kaynakla hedefi hesap ve şubede, kimlik sırasıyla kilitler. Masadan veya geri alma olayından bulunan hedef de mali denetime girer. Masa doluluğu, ödeme, kalem, iade, yeni ödeme yöntemi ve mali belge değişiklikleri sürüm artmasa da eski talebi durdurur. `remote-approval.service.ts` kilit nedenini korur. | `remote-targets.spec.ts`, `pos-approval-remote.e2e-spec.ts`, `pos-approval-targets.e2e-spec.ts`, `pos-fiscal-fake.e2e-spec.ts` |
| P0 · D·P1/46, E·S-08 | `remote-policy.ts` içindeki iki bellek kümesi kaldırıldı. `tickets.service.ts` gerçek bakiye ve kalem denetiminden çıkan hatayı döndürür. Onay kaydı ve satış değişiklikleri birlikte geri alınır. `ApprovalCard.tsx` seçilen ödeme, ödenen, bekleyen ve iade edilebilir tutarları gösterir. | Kısmi ödeme üstüne ikram, sürüm sabitken değişen ödeme, eski tam iade ve cihaz çağrısı olmaması. Yukarıdaki hedef testleri ve `ApprovalExtra.test.tsx` |
| P0 · 03, X-02/09 kod kısmı | `payment/useApproval.tsx`, `payment/usePayments.tsx` ve `../../lib/posTicketOps.ts` üzerinden silme, yöntem düzeltme, yeniden açma ve iade için aynı pencereden uzaktan talep. `tickets.service.ts` ve `remote-approval.service.ts` ödeme işini kayıt tamamlandıktan sonra başlatır. Durum ödeme veya iade belgesinden okunur. `approvals.ts` ve kart cihaz bekleme, ret ve iade payını ayırır. | `ApprovalExtra.test.tsx`, `pos-approval-targets.e2e-spec.ts` nakit, kart, kısmi iade, ret ve çift karar |
| P1 · D·P2/18, P2 · D·P2/19, Y-5 | `ApprovalSettings.tsx` kişi, rol ve kapsamı gösterir. Genel merkez tek dokunuşla çoklu seçilebilir. Geçersiz eşlemeler temizlenebilir. `remote-approval.controller.ts`, `remote-approval.service.ts`, `remote-policy.ts` aktif üyeyi, rolü, işlem iznini, şubeyi ve atanmış satış terminalini yeniden denetler. On kural birlikte kaydedilebilir. | `remote-targets.spec.ts`, `pos-approval-remote.e2e-spec.ts` yabancı hesap, rolün kaldırılması ve yanlış kasa, `ApprovalExtra.test.tsx` çoklu seçim |
| P1 · F·M-01/01–03,13–15,30,39–40 | Webde `ApprovalPage.tsx` tek talep görünümü, listeye dönüş, geçmişte son 30 gün ve boş metni, odaklanınca ve yukarıdan çekince yenileme. `ApprovalCard.tsx` istenen miktarı, hedefi ve önceki iadeyi gösterir. | `ApprovalExtra.test.tsx`, `RemoteApproval.test.tsx` |
| P1 · F·M-01/12,19,32–33,41 ve P2 · D·P1/53 | `apps/web/src/components/NotificationBell.tsx` talep kimliğinden adres kurar. `apps/web/public/sw.js` açık ekranı öne getirir veya yeni bağlantı açar. Aynı hesap ve talebe üç saniye içinde ikinci kez gitmez. Önde gelen ileti yalnız listeyi yeniler. `ApprovalPage.tsx` dar tarayıcıyı uygulama saymaz. Kart, başarısız iadeye başarı rozeti vermez. | `ApprovalExtra.test.tsx` hizmet çalışanı, yanlış hesap, kanal, sonuç ve ödeme bekleme süzgeci. `pos-approval-remote.e2e-spec.ts` tek bildirim ve iki eşzamanlı karar |
| P1 · F·M-01/36,37,38 | `ApprovalNotices.tsx` kasa açılışı, paket servis ve şüpheli işlem için bu tarayıcıda hesap ve kullanıcıya özel tercihler sunar. Hizmet çalışanı görünür sayfaya yalnız tür ve kimlik iletir. Onay kararları bu anahtarlardan etkilenmez. | `ApprovalExtra.test.tsx` her konu için açık, kapalı, başka hesap ve geçersiz alıcı |
| P2 · D·P1/28,30 ve P3 · /31 | `ApprovalPage.tsx` adla arama ve kimlikle seçim, yeni veya eski önce, yüklenirken beş satır. | `ApprovalExtra.test.tsx` kişi, sıralama ve bekleyen yanıt |
| P2 · D·P1/32,33,34,35,36,37,38,39,40,41 | `ApprovalPage.tsx`, `approvals.ts` bugün, dün, son 7 ve 30 gün, son 2, 3 ve 6 ay, bu ay ve geçen ay ile çift takvim. Seçimler adreste korunur. | `ApprovalExtra.test.tsx` dokuz aralık, iki takvim, sabit tarih, İstanbul gün sınırı ve yıl geçişi |
| P2 · X-09/08,09,10,11,12,13,14 | `rolePresets.ts` ve `../panel/RolesPage.tsx` altında sırasıyla Barista, Şef, Garson, Muhasebe Denetçisi, Stok Denetçisi, Kasiyer ve Mesai başlangıçları. Kaydetmeden önce izinler görülebilir ve düzenlenebilir. | `ApprovalExtra.test.tsx` yedi ayrı kaydetme ve onay izni kontrolü, `../panel/panel.test.tsx` |

### Zaten var

- **D·P1/10** için açık hedefi ve kaynağı denetleyen mali kilit zaten var (`pos.parts.ts:75`, `edocument/fiscal-tickets.ts:44–52`, `edocument/fiscal.service.ts:24–32`, `pos-fiscal-fake.e2e-spec.ts:117`). Aynı denetim kullanıldı.
- **D·P1/46** için ücretli kalem ve toplam koruması zaten var (`ticket-ops.ts:1080`, `tickets.service.ts:1410–1417`, `payments.ts:103,660`). İade dağıtımı `split.ts:122` üzerinden hesaplanıyor.
- **D·P2/18–20, C·P3-07, D·S7** için aktif üyelik, şube kapsamı ve işlem izni zaten var (`members.ts:17`, `../access/access.ts:101,153`, `ticket-ops.ts:291–324`). Rol sınırı ve karma fiyat için ikinci yetki denetimi korundu.
- **F·M-01/01–11,13–24** web karşılıkları zaten var (`ApprovalPage.tsx:127`, `ApprovalCard.tsx:37–95`, `remote-policy.ts:27–31`). Liste, bekleyenler, geçmiş, işlem, tutar, özet, şube, masa, personel, zaman, durum, ayrıntı, kalem, ödeme, indirim, fiyat, sebep, kanal, 500 karakterlik not, onay, ret ve ret doğrulaması korundu. `RemoteApproval.test.tsx:190–212` ile yeni kart testleri birlikte kapsıyor.
- **F·M-01/30,32,41** için canlı akış, açık sayfada mesaj dinleme ve üç saniye denetimi zaten var (`ApprovalPage.tsx:35–56`, `approvals.ts:58`, `RemoteApproval.test.tsx:214,241`). **D·P1/41** için `apps/web/src/components/table/DateRangeField.tsx:107` kullanıldı.

## Varsayımlar ve sonraki aşama

- Genel merkez aynı hesapta `POS_APPROVE` kapsamı `ACCOUNT` olan aktif üyedir. İşletme ve şube ayrı gösterilir. Kişi için seçilen cihaz rolün telefon tercihinden önce gelir. Terminal kararı o cihazın oturumunu gerektirir. Yetkili panel, imzalı SMS bağlantısı ve yerinde PIN yolları korunur.
- Kurulu bağımsız web uygulaması `APP`, şube seçilmiş tarayıcı `VENUE_PANEL`, diğer tarayıcı `PANEL` gönderir. Kanal bilgisi yetki vermez. Panel günleri İstanbul saatine göre hesaplanır.
- **X-09** şablonlarının izinleri eldeki katalogdan dar kapsamlı seçildi. Yeni rol kaydedilene kadar hesap değişmez. Şablonlar otomatik yönetici yetkisi vermez.
- **2000** bandı `docs/pos-devir.md` içinde ayrıldı. Mevcut talep görüntüsü ve ödeme kayıtları yeterli olduğu için göç yok. Önceki sürümden kalan ve karşılaştırma özeti bulunmayan bekleyen talep uygulanmaz. Satıcı yeni talep açmalıdır.
- Satışta yan etki oluşmadan durdurulan işlemde karar ve hata görünür. Cihazın iadeyi reddetmesi ayrı bir durumdur. Mevcut ödeme akışında iade belgesi korunur ve kasiyer sonucu kontrol eder. İşlem kaydı ile cihaz sonucu arasında süreç kesilirse zamanlayıcı kayıtlı sonucu denetler. Belirsiz cihaz işini tekrar göndermez. Sonuç hiç kaydedilmezse ödeme ekibinin mutabakatı gerekir.

## Kardo’ya göre fazlamız

Talep anındaki hedef adisyonu, sürümü, önceki iadeyi, ödeme başına iade payını ve stok tercihini aynı ayrıntıda görebilirsiniz. Tarih ve kişi seçimini kaybetmeden listeye dönebilirsiniz. Şube ayarında merkezden gelen kişi sayısı ve geçersiz cihaz seçimleri görünür. Bildirim tercihleri kullanıcı ve hesap değiştiğinde birbirine karışmaz.

## Yapılmayanlar

- **Dış bağımlılık** · D·P2/21,22,24, E·S-08/07,08, F·M-01/31–33,36–38 için cihaz kaydı, gerçek SMS, push taşıması, teslim raporu ve sağlayıcıdan olay üretimi yapılmadı. Mesaj alma ve açma kodu yerel örneklerle sınandı. X-02/09,11 için gerçek cihaz iptali, banka onay kodu ve fiziksel ÖKC doğrulaması dışarıda. Deneme sağlayıcıları değiştirilmedi.
- **F·M-01/01–24,30–41, özellikle /34–35 ve D·P1/53** için yerel uygulama ekranı ve gerçek uygulama kanalı açık kalıyor. 53–56 dosyaları kapsam dışı. Mobil web ve kurulu web görünümüyle sınırlı.
- **A·P-129/04** kayıtlı PIN gösterilemez. `staff.service.ts:77–81,166` geri okunamayan parola özeti tutuyor. PIN saklama biçimi değiştirilmedi. **/05** günlük puan hakkı zaten var (`staff-points.service.ts:476,496`, `../panel/pos/PosStaffWalletsPage.tsx:139`). İçeceğe özel hak personel ve ödeme paketinin konusu.
- F·H-01/16,25,26,61,66,67 personel uygulamasına, PIN öncesi kısayollar terminale, katalog silme onayları, yazıcı teslim onayı ve platform siparişleri kendi paketlerine ait. D·S7/22 ve X-09/20–29 raporda bilinmiyor. Bu satırlar kapanmış sayılmadı.
- Veritabanı ve port isteyen e2e, birleşik dalın tam test kapısı ve test sitesi denemesi yöneticiye kaldı. Bu çalışmada dış bağlantı, dağıtım ve Git yazma işlemi yapılmadı.

## Doğrulama

Yerel koşuda 56 API birim testi, 108 web testi ve iki uygulamanın tür denetimi geçti. Kurulu bağımlılıklar bu klasörde bulunmadığı için aynı kilit dosyasına sahip komşu çalışma ağacındaki kurulu bağımlılıklar bu klasöre çevrimdışı kopyalandı. Paketler ve kilit dosyası değişmedi. Farklı saat diliminde tekrarlanan 34 onay testi de geçti.

```bash
(cd apps/api && npx --offline jest --watchman=false --runInBand --selectProjects unit --runTestsByPath src/pos/remote-policy.spec.ts src/pos/remote-targets.spec.ts src/pos/ops-policy.spec.ts src/pos/edocument/fiscal.spec.ts)
(cd apps/web && npx --offline vitest run src/pages/pos/RemoteApproval.test.tsx src/pages/pos/ApprovalExtra.test.tsx src/pages/pos/payment/PaymentScreen.test.tsx src/pages/panel/panel.test.tsx src/pwa.test.ts src/lib/posTicketOps.test.ts src/components/notifications.test.tsx)
(cd apps/web && TZ=Pacific/Honolulu npx --offline vitest run src/pages/pos/ApprovalExtra.test.tsx)
npm run typecheck
npm run typecheck -w apps/api
git diff --check
```

### Yöneticinin koşacağı e2e dosyaları

`TEST_ADMIN_URL` yalnız geçici test kümesini göstermeli. Kurulum test veritabanını yeniden oluşturur.

```bash
(cd apps/api && npx --offline jest --watchman=false --runInBand --selectProjects db --runTestsByPath \
  test/pos-approval-remote.e2e-spec.ts test/pos-approval-targets.e2e-spec.ts \
  test/pos-fiscal-fake.e2e-spec.ts test/pos-payment-concurrency.e2e-spec.ts \
  test/pos-refund.e2e-spec.ts test/pos-merge-move.e2e-spec.ts)
```

### Test sitesinde denenecek adımlar

1. Deneme hesabında satış ekranını açın. Panelde Roller → Yeni rol → Şu rolden başla üzerinden yedi seçeneği inceleyin. Kasiyer şablonunu kaydedin ve onay yetkisi verilmediğini kontrol edin.
2. Onay taleplerinde şubeyi seçin. Merkezden iki kişiyi, şube müdürü rolünü ve bir kişi için eşlenmiş kasayı seçin. İkram eşiğini 2.000 kuruş yapın. Başka hesaptaki terminal ve çalışanlar görünmemeli.
3. Satıcı olarak 20 TL ikram isteyin. Yönetici zilinden talebi açın. Aynı işlemi başka bir kasadan karara bağlayamamalısınız. İki yetkili aynı anda karar verince tek uygulama kaydı oluşmalı. Ret için doğrulama, zayi için not istenmeli.
4. Boş masaya kalem taşıma isteyin. Karardan önce o masada adisyon açın. Önceki talep uygulanmamalı. Hedefi seçerek tekrar deneyin ve karardan önce deneme mali kilidini etkinleştirin. İki adisyonun da kalemleri ve ödemeleri değişmemeli.
5. 40 TL adisyona 25 TL tahsilat girin. 20 TL ikram onaylansa bile bakiye ve kalemler korunmalı. Kart silme talebinde deneme cihazının ret sonucunu kontrol edin. Kapalı adisyonda kısmi iadeyi uygulayıp önceki tam iade talebini onaylayın. İkinci iade oluşmamalı.
6. Telefonda geçmiş, adla seçim, tarih sırası, hazır aralıklar, çekerek yenileme ve bildirim tercihlerini deneyin. Aynı talep bağlantısını ikinci hesapta açınca ayrıntı görünmemeli. Uygulamayı kurulu görünümde ve dar tarayıcıda ayrı ayrı kullanıp karar kanallarını karşılaştırın.
