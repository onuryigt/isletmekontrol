# işletmekontrol — Astra'ya devir (21 Aralık 2026, 13:05)

Yazan: yönetici oturumu (Claude). Okuyan: Astra. Amaç: kaldığım yerden devam et.

## Hedef (Onur, 21 Ara)
Kardo'nun yeni işletme panelindeki her iyi şey bizim sisteme eklensin; bitiş ölçütü "her konuda Kardo'dan iyiyiz". Onur sormadan yapılmasını istedi (kod, PR, test dalına birleştirme). **Canlı site (`kasa.justgida.com`) yalnız Onur "güncelle" deyince, yedek alınarak elle güncellenir.**

## Şu anki durum
- Depo `onuryigt/isletmekontrol`; klon `~/Projects/isletmekontrol`; çalışma kopyaları `~/Projects/isletmekontrol-wt/<ad>`.
- Ortak dal `kardo/ustunluk`, uç `a72edda0`. **PR 152 ile `test/pos`'a birleştirildi** (birleşim `2cb131b4`).
- Test dalı CI koşusu `50776196838` sırada/koşuyor. Geçerse `release/pos-ci` ilerler ve sunucudaki zamanlayıcı ~5 dk içinde YALNIZ test sitesini günceller.
- Dünkü test dalı koşusunda (`50685290518`) web testlerinin 5 parçası düşmüştü; nedeni incelenmedi. Aynısı olursa önce buna bak.
- Kıyaslama (297 satır): Biz 205, Eşit 77, Kardo kodla kapanır 0, Kardo kodla kapanmaz 14, hükümsüz 1. Raporlar `docs/kardo-ustunluk/denetim4/` ve `denetim5/`.
- Panel dili: altı dil (en, de, fr, es, ru, ar), dil başına ~18.000 anahtar, eksik 0; `i18n-denetim` iki kipte 0.

## Açık iş 1 — sunucu dili (`kardo/e-sunucu`)
- Görev: `docs/kardo-ustunluk/16-dil-acik-kapatma.md`, "Ekip e-sunucu". Sunucu hata iletileri, bildirim, e-posta ve dışa aktarım başlıkları kişinin diline çevriliyor.
- Kopya `~/Projects/isletmekontrol-wt/e-sunucu`. Altyapı işlendi (`00e66e58`, `d8e405f9`); modüller (finans, stok, satış ekranı…) 13:00'te hâlâ yazılıyordu, işlenmemiş ~285 dosya vardı.
- Bu ekip benim oturumumun alt ajanları. **Önce o kopyada son 10 dakikada dosya değişiyor mu bak; değişiyorsa dokunma, bitmesini bekle.** Durmuşsa kalan işi sen tamamla.
- Kabul: Türkçe istekte yanıt bayt bayt aynı; hata kodları değişmez; muhasebe programı dosyaları, e-belge XML'i ve yasal çıktılar Türkçe kalır; `/v1`'de dil başlığı yoksa yanıt bugünküyle aynı.
- Birleştirmeden önce: api tip denetimi 0, api birim, sözlük bekçisi ve **TAM db koşusu** 0 düşme.

## Açık iş 2 — test sitesinde gözle kontrol
CI geçip site güncellenince tarayıcıyla bak ve Onur'a adres + liste ver: gruplu menü, yeni sayfalar, dar ekran, rehber turları, dil seçimi ve Arapça (sağdan sola), ⌘K (Rusça/Arapça), pano, `/uye` kartı (en yakın şube, doğum günü rızası), e-Adisyon PDF/SAP Excel, personel ödemesinde hesap seçimi, vade hatırlatması ayarı.

## Açık iş 3 — doğrulanmamış testler
- Tam db koşusu en son `c31753ea` üstünde geçti (2578/2578). Ondan sonra gelen `k5-kapanis` için yalnız ilgili dosyalar koşuldu. `a72edda0` (ya da güncel uç) üstünde tam db koşusu yapılmalı.
- Tam web koşusu `a72edda0`: 3673/3674. Düşen `pages/pos/PosTicketOps.test.tsx` "masa taşıma Geri al…" 15 sn süre aşımı; tek başına geçiyor. Yük altında aynı şekilde düşenler: `posCatalogExtras`, `PosScreen`, `PosScreenD1c`. Sakin makinede kesinleştir.

## Sonra
- Küçük açık: "Sayım iste" kapalı sayım kartında aynı gün ikinci kart açamıyor (tekil dizin `stock_counts_warehouse_day_key`).
- Kapsam dışı kalan dil yüzeyleri: satış ekranı (`pages/pos`, ayrı dil altyapısı), üye sayfaları çevirisi, basılı fiş, yasal metinler (hukukçu onayı), Rusça/Arapça anadil denetimi.
- Kanıtlanamayan: Kardo satış uygulaması ve genel merkez ekranları Onur'un hesabından görülemiyor.

## Komutlar (Node 22: `source ~/.nvm/nvm.sh; nvm use 22`)
- `npm run prisma:generate -w apps/api`
- API tip: `cd apps/api && NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit -p tsconfig.json`
- Web tip: `cd apps/web && npx tsc --noEmit -p tsconfig.json`; web test: `npx vitest run [yol]`
- API birim: `cd apps/api && NODE_OPTIONS=--max-old-space-size=4096 npx jest --selectProjects unit`
- db (kökten, `--maxWorkers` VERME, ~45 dk): `TZ=UTC LC_ALL=en_US.UTF-8 NODE_OPTIONS=--max-old-space-size=4096 PG_BIN="$(brew --prefix postgresql@16)/bin" PG_PORT=54450 npm run test:local -w apps/api -- --selectProjects db`
- Dil: `cd apps/web && node scripts/i18n-denetim.mjs [--genis]`, `npx vitest run src/i18n`
- Ağır işler sırayla: `~/Projects/isletmekontrol-wt/agir.sh <komut>`. `prisma format` kullanma.

## Kurallar (değişmez)
- Canlıya dokunma; sunucuda (srv572545) değişiklikten önce Onur'a sor. Para harcama, dış hesap açma yok.
- Kardo hesabı Onur'un gerçek, canlı işletme hesabı: yalnız bak; Kaydet/Sil/Gönder'e basma; kişisel ya da ticari veriyi notlara yazma; kod kopyalama.
- Şifre, PIN, API anahtarı yazma; bunları Onur girer. Gizli değerleri çıktıya basma.
- 53–56 paketlerinin dallarına ve dosyalarına dokunma. `onuryigt/Justgida-yonetim-ap` yalnız okunur.
- Commit, PR ve kodda yapay zekâ ya da model adı geçmez.
- Her yeni tablo: RLS + FORCE + `tenant_isolation` ve `apps/api/src/db/tenant-filter.ts` `TENANT_MODELS`.
- Yeni metin: `t()`/`tx()` + altı dil çevirisi; sözlükte parçalar arası aynı anahtar aynı çeviri.
- Test dalına göndermeden önce tam db koşusu. Yapılamayanı "Yapılmayanlar"da nedeniyle yaz.

## Canlı güncellemede Onur'a sorulacaklar
- Geri alınamayan göçler (`ALTER TYPE … ADD VALUE`); göç aralığı `20270301161000` … `20270301175100`.
- Kurulum dosyalarındaki zamanlayıcılar ilk kez çalışacak (duyuru, finans, mola, tükenen ürün, şube belgesi, muhasebe aktarımı, yazıcı kuyruğu). `BILLING_JOBS_INTERVAL_MINUTES` ve `LOYALTY_BIRTHDAY_INTERVAL_MINUTES` 0 (kapalı).
- Doğum günü kutlaması ticari ileti: İYS kaydı + ticari SMS paketi olmadan açılmaz.
- Mal kabulde %20+ fiyat sapması artık onay istiyor; başarısız vade hatırlatması yeniden deneniyor.
- `apply-app-role.js` yeniden; `AI_DRIVER`/`AI_API_KEY`, `AI_PUBLIC_ORIGIN`, `PLATFORM_2FA_KEY` ayarları (değerleri Onur yazar).
- Onur'un kararı bekleyen: doğum günü e-postası için üye e-postasını açık saklamak.

## Kodla kapanmayanlar (Kardo'nun önde kaldığı 14 satır)
Banka POS'u; Paraşüt/WeFact/DIA bağlantıları; e-belge gerçek iletimi; Apple/Samsung cüzdan kartı; mağaza yayını; video eğitimler; yıl sonu kampanyası. Hepsi dış anlaşma ya da hesap ister.

## Nerede ne var
- Görev belgeleri ve ekip raporları: `docs/kardo-ustunluk/` (`00-rea-harita.md` Kardo haritası; `13`–`17` son turların görevleri; `<ekip>.md` raporlar).
- Kasa notları: `🏰 300-Projects/isletmekontrol/` (`Kurallar.md`, `Yonetici-devir.md`).
