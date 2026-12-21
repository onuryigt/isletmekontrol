# 13 · Kapatma turu (dördüncü denetimin dar bulduğu işler)

Dördüncü denetim (uç `f1d94dcb`) "Kardo (kodla kapanır)" olarak yalnız panel dilini bıraktı; o iş dil ekiplerinde.
Bu tur, denetçilerin **Eşit bıraktığı ama "Biz için en küçük iş" yazdığı** satırları ve **yarım bulduğu** teslimleri kapatır.
Denetim raporları (salt okunur, ayrıntı ve dosya:satır kanıtları burada):
`/private/tmp/claude-501/s/802815808784/scratchpad/denetim4/denetim4-{a,b,c,d}.md`

## Ortak kurallar

- Önce `docs/kardo-ustunluk/00-ekip-kurallari.md` dosyasını oku; oradaki bütün sınırlar geçerli (Kardo'ya tarayıcıyla girilmez, harita `00-rea-harita.md`; 53–56 paket dosyalarına dokunulmaz; gerçek sağlayıcı/para/hesap yok, sahte sağlayıcıyla test; commit ve kodda yapay zekâ/model adı geçmez; push yalnız kendi dalına).
- Çalışma kopyası: `git -C ~/Projects/isletmekontrol fetch origin && git -C ~/Projects/isletmekontrol worktree add ~/Projects/isletmekontrol-wt/<ad> -b kardo/<ad> origin/kardo/ustunluk`. Dal: `kardo/<ad>`. Rapor: `docs/kardo-ustunluk/<ad>.md`.
- **Bir iş, sunucu kuralı VE onu kullanan ekran birlikte varsa bitmiştir.** Her iş için en az bir test (sunucu kuralı için db ya da birim testi, ekran için web testi).
- Yeni tablo gerekiyorsa: RLS + FORCE + `tenant_isolation` ve `apps/api/src/db/tenant-filter.ts` `TENANT_MODELS`. Göç adı aşağıda ekibine ayrılan zaman damgasıyla başlar. `prisma format` kullanma.
- **Var olan davranışı sessizce sıkılaştırma.** Yeni bir "onaysız geçmez" kuralı ekliyorsan onu çağıran bütün yolları (ekran, toplu işlem, e-fatura gelen kutusu, belge okuma taslağı, dış API, mobil) bul; hiçbiri açıklamasız reddedilmesin. Varsayılanı değiştiren her şeyi raporunda "Onur'a söylenecek" başlığına yaz.
- **Dil:** ekrana eklediğin her görünen metni `t('…')` ile sar (sabitlerde `tx()`); sözlük parçası ortak dalda olan alanlarda (`tur`, `finans`, `panel3`, `stok` ve teslim anında birleşmiş öbürleri) yeni anahtarların altı dil çevirisini o parçaya ekle (`node scripts/i18n-parca.mjs eksik <parça>` → çevir → `yaz`). Parçası henüz ortak dalda olmayan alanda yalnız sar; çeviriyi sondaki dil süpürmesi yapacak. Başka parçada aynı anahtar varsa onun çevirisini kullan.
- Teslimden hemen önce `git fetch origin && git merge origin/kardo/ustunluk` yap (dil ekipleri sayfalarda geniş değişiklik yapıyor; çakışmayı sen çöz, iki tarafı koru), sonra denetimleri koş:
  `npm run prisma:generate -w apps/api`; API tip denetimi; web tip denetimi; dokunduğun alanların web testleri + `npx vitest run src/i18n`; dokunduğun sunucu modüllerinin birim testleri; yazdığın ve dokunduğun modülün db testleri (kökten, `--maxWorkers` verme, `PG_PORT` olarak ekibine ayrılan portu kullan). Ağır komutları `~/Projects/isletmekontrol-wt/agir.sh <komut>` ile sıraya koy.
- Son mesajın kısa olsun: dal ve son commit, iş iş "yapıldı / yapılmadı (neden)", koşulan denetimlerin sayıları, göç adı, "Onur'a söylenecek" maddeleri.

## Ekip k4-muhasebe (muhasebe, stok, finans raporları) · göç damgası `20270301171000` · PG_PORT 54461

1. **A1 e-Adisyon satır seçimi.** Fişler/adisyon listesinde satır seçim kutusu ve "seçilenleri e-Adisyon XML olarak indir"; `POST /sales/receipts/e-adisyon` seçili kimliklerle çağrılsın. "Sayfadaki kapalı adisyonların hepsi" seçeneği kalsın; seçim sayısı düğmede görünsün.
2. **B13 vade hatırlatması borçluya ulaşsın.** Bugün yalnız panel bildirimi (`controls.service.ts:389` çevresi). Cari kartında e-posta varsa e-posta, telefon varsa SMS gönder (var olan posta ve SMS soyutlamaları; yeni sağlayıcı yazma). Kanal anahtarları ayarda ayrı ayrı, **varsayılan kapalı**; her gönderim kayda geçsin (kime, hangi kanal, sonuç), aynı vade için yinelenmesin; cari bazında "hatırlatma gönderme" işareti olsun. Ekranda ayar ve gönderim geçmişi.
3. **C6 fiyat sapması, sipariş teslimiyle gelen girişte.** Kural bugün yalnız elle stok girişinde (`stock-entries.service.ts:86`). Satın alma siparişinin mal kabulünde de aynı eşikle sorulsun (ekranda onay kutusu). Fatura yolunda A8 (`PRICE_DEVIATION` onay kutusu) zaten soruyor: çift soru çıkarma; fatura onayı stok girişi doğuruyorsa aynı onay iki katmana da geçsin. Ekran dışı yolları (dış API, belge okuma taslağı, toplu onay, mobil) tabloyla raporla.
4. **D4 not alanı.** Bekleyen reçete sürümleri kutusundaki "Onayla" düğmesi, `COST_NOTE_REQUIRED` gerektiğinde notu sorsun (bugün not alanı yok, onay reddediliyor).
5. **A13 personel ödeme türleri.** Haritadaki Kardo süzgecinin 8 türünü bizim kategorilerle (`api/src/staff-payments/staff-payments.ts`) karşılaştır; eksik türü ekle (göç gerekirse `ALTER TYPE … ADD VALUE` geri alınamaz, raporuna yaz) ve ekrandaki süzgeçte göster.
6. **49–50 stok tüketimi raporundan eyleme.** Sapması eşiği aşan ürün satırında "Sayım iste" (o ürün için sayım taslağı açar) ve "Reçeteyi düzelt" (ürünün reçetesine gider) bağlantıları; eşik ayarlanabilir.
7. **41 gelir ve gider.** Gelir kaynağı dağılımında önceki döneme göre değişim (tutar ve yüzde) sütunu; sunucu hesaplasın.

## Ekip k4-sadakat (sadakat, pano, asistan, QR/paket, mobil ödeme) · göç damgası `20270301172000` · PG_PORT 54462

1. **15 kartta konum.** Yol tarifi bugün yalnız katılma sayfasında (`LoyaltyJoinPage.tsx`) ve kurulum ön izlemesinde. Üyenin kendi kart ekranında (`/uye`) ve mobil uygulamadaki kartta da göster; birden çok şube varsa üye konum izni verirse **en yakın şube** üstte, mesafeyle. Konum sunucuya gönderilmez, kaydedilmez (hesap tarayıcıda). Cüzdan kartı ve yaklaşınca bildirim kodla kapanmaz; onlara girme.
2. **Doğum günü kutlaması sadakat üyesine.** Bugün yalnız personele gidiyor. İletişim izni olan üyeye doğum gününde kutlama (var olan bildirim/posta/SMS soyutlamaları, sahte sağlayıcıyla test); programda anahtar (**varsayılan kapalı**), isteğe bağlı puan ya da hediye kodu, yılda bir kez, gönderim kaydı; panoda "bugün doğum günü olan üyeler" kartından elle gönderme.
3. **78 asistan kaynak bağlantısı tek kayda insin.** Yanıttaki kaynak bugün sayfaya götürüyor. Kaynak bir kayda dayanıyorsa (adisyon, fatura, ürün, personel, cari, stok kalemi…) bağlantı o kaydın ayrıntısını açsın; yetkisi olmayan kullanıcıya bağlantı verilmesin.
4. **9 not kapsamı paket sipariş formunda.** Kapsam bugün yalnız satış ekranında uygulanıyor; `OrderForm` (paket/gel-al) de kapsam dışı notları göstermesin. Sunucu da kapsam dışı notu reddetsin ya da ayıklasın (hangisi var olan davranışla uyumluysa; raporla).
5. **Yapay zekâ anahtarında tek kaynak.** Platform kurulum asistanının anahtar okuması yeni sürücüyle (`api/src/ai/provider.ts`) birleşsin; iki ayrı anahtar kaynağı kalmasın. Gizli değer hiçbir çıktıya, günlüğe, teste yazılmaz.
6. **54 mobil ödemede kısmi iade.** Satır ya da tutar bazında kısmi iade; iade, adisyondaki ödemeyi kendiliğinden ters kayda çevirsin (kasa ve rapor tutarlı kalsın), neden ve yapan kişi kayıtta. Sağlayıcı sahte kalır.

## Ekip k4-personel (personel, satış raporu, ayarlar, kurulum dosyaları) · göç damgası `20270301173000` · PG_PORT 54463

1. **P19 ağırlıklı anket yüzdesi.** Günlük anket özeti (`api/src/inspections/daily-survey.ts`) soru ağırlığını (`InspectionQuestion.weight`) kullansın; ekranda ağırlıklı ve düz yüzde birlikte, soru bazında ağırlık görünür.
2. **P14 "Abonelik/üyelik satışı" hedef ölçütü.** `api/src/bonus/bonus.dto.ts` `metric`'e ekle; ilerleme hesabı (`bonus.service.ts`), hedef ekranı seçeneği ve canlı hedef kartı bu ölçütle çalışsın. Ölçütün neyi saydığını (sadakat üyeliği, ön ödemeli paket, abonelik ürünü…) koddaki gerçek kayıtlara dayandır ve raporla.
3. **37 "ortalamadan hariç" etkisi.** Satış raporunda ortalama iki sayıyla yan yana (hariç tutulanlar dahil / hariç) ve hariç tutulan ödeme türlerinin listesi; dışa aktarımda da.
4. **51 çalışma saatleri uyarısı.** Planlanan–gerçekleşen farkı eşiği aşan kişiler rapor aboneliğinin `alerts` bölümüne (`report-delivery/digest.ts`) eklensin; eşik ayarlanabilir; aboneliği olmayan hesapta davranış değişmez.
5. **Kurulum dosyalarında eksik zamanlayıcılar.** `POS_STOCK_OUT_REOPEN_INTERVAL_MINUTES` `deploy/docker-compose.yml` ve `deploy/.env.example`'da yok (canlıda kapalı kalır); `TRAINING_REMINDER_INTERVAL_MINUTES` `apps/api/.env.example`'da 0. Bu turda eklenen **bütün** `*_INTERVAL_MINUTES` ve benzeri ortam değişkenlerini koddan tara; her biri iki kurulum dosyasında, açıklamasıyla ve mantıklı varsayılanla bulunsun. Sırları (anahtar, parola) örnek dosyaya değerle yazma. Bulduklarını tabloyla raporla (değişken, varsayılan, ne yapar).
6. **Rapor düzeltmeleri.** `u-rapor-isletme.md` 52. satırda ana tablo "yapılmadı · Kardo", ek bölüm "Biz" diyor (kod ek bölümle uyumlu); `u-pano.md` 4. satırda dosya yolu yanlış. İkisini düzelt.
