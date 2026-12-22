# Demo verisi (test sitesi)

Panelin dolu hâlini göstermek için gerçekçi bir işletme kurar: **Kıyı Kahve & Mutfak**, İzmir'de 3 şube
(Alsancak, Bornova, Karşıyaka), 19 kişi ve son 4 haftanın kaydı.

## Ne kurulur

- **Kişiler:** hesap sahibi, işletme müdürü, her şubede müdür, vardiya sorumlusu, barista, garson, mutfak, kasiyer.
  Özel roller (Barista, Garson, Mutfak, Kasiyer), ücretler (aylık ve saatlik), mola türleri, resmî tatiller, kiosklar.
- **Vardiya ve devam:** 4 hafta geçmiş + 1 hafta ileri plan, gerçekçi geç kalma ve erken çıkma, birkaç devamsızlık,
  bir unutulmuş çıkış (yöneticinin önüne düşer), molalar, onaylı ve bekleyen izinler.
- **Satış:** her şube için günde 140–185 fiş (hafta sonu daha yoğun), 20 ürünlük menü, KDV, indirim, iptal ve iade,
  nakit / kart / yemek kartı; fişler vardiyadaki garsona yazılır. Kasa bağlantısı, garson eşlemesi, Z raporları
  (her şubede 2 gün tutmuyor), günlük hedefler.
- **Prim:** aylık kademeli satış primi ve haftalık puan planı, geçmiş hakedişler.
- **Gün sonu sayımı:** kasa ve vitrin şablonu, 2 haftalık sayım, bir iptal edilip yeniden sayılmış gün.
- **Görevler:** açılış / kapanış listeleri, fotoğraflı haftalık temizlik, tamamlanmış ve gecikmiş görevler.
- **Personel dosyası:** işe giriş tarihleri (kıdem), üç belge türü, kişilerin belgeleri (biri süresi dolmuş, biri dolmak
  üzere, biri eksik), bir teşekkür ve bir uyarı kaydı, onay bekleyen bir özlük düzeltmesi. Kimlik numarası ve IBAN yoktur.
- **Stok:** her şubede satış deposu, ilk şubede ayrıca Kuru Depo; altı kategoride 41 ürün kartı (birkaçı barkodlu),
  şube başına üç teslimatlık stok girişi (serbest metin tedarikçi ve fatura numarası, zamanla artan alış fiyatı), son
  haftaya yayılmış 12 zayi kaydı ve dört ürünü kritik seviyenin altına düşüren sayım düzeltmesi (kritik stok bildirimi
  buradan doğar). Tedarikçi adları, fatura numaraları ve barkodlar uydurmadır.
- **Diğer:** müsaitlik, açık vardiya ve başvurular, bir vardiya devri isteği.

Hesap 60 günlük denemede, Satış, Prim, Kasa bağlantısı ve Stok modülleri açık.

## Giriş

| Kim | E-posta | Parola |
| --- | --- | --- |
| Hesap sahibi (Selin Kaya) | `demo@kiyikahve.test` | `Demo-Kiyi-2026` |
| İşletme müdürü (Cem Karaca) | `cem.karaca@kiyikahve.test` | aynı |
| Alsancak şube müdürü (Mert Yılmaz) | `mert.yilmaz@kiyikahve.test` | aynı |
| Personel (ör. Can Şahin, barista) | `can.sahin@kiyikahve.test` | aynı |

Bütün kişiler `ad.soyad@kiyikahve.test` biçiminde, Türkçe harfler sadeleşir. `.test` alan adı gerçek değildir;
hiçbir e-posta dışarı gitmez.

Tablodaki parola herkesçe bilinir. `APP_ENVIRONMENT=demo` olan internete açık denemede kabul edilmez: `seed-cli` o ortamda
yalnız `--parola-stdin` ile çalışır, iki satırda sahip ve personel parolasını okur ve ekrana yazmaz. Kurulum betiği
bunu kendisi sorar (`deploy/roofpos/deneme/README.md`).

## Çalıştırma (test sitesi)

```bash
cd /opt/isletmekontrol && git pull && dc up -d --build
dc run --rm -e DEMO_SEED=evet api node dist/demo/seed-cli.js
```

Tam ölçekte (4 hafta, ~15.000 fiş) yerelde yaklaşık iki dakika sürer. İkinci kez çalıştırılırsa hesap zaten
var der ve **hiçbir şeye dokunmaz**.

Kurulum yarıda kalırsa (bir adım hata verirse) bir sonraki çalıştırma bunu algılar: "bitti" kaydı olmayan yarım
demo hesabı silinir ve baştan kurulur. Bunun için `--sifirla` gerekmez. Kurulum bittiğinde hesabın denetim
kaydına "Demo verisi yüklendi" yazılır; tamamlanmış sayılmanın ölçüsü budur.

Baştan kurmak için (eski demo hesabı ve `@kiyikahve.test` kullanıcıları silinir, başka hiçbir hesaba dokunulmaz):

```bash
dc run --rm -e DEMO_SEED=evet api node dist/demo/seed-cli.js --sifirla
```

Geçmişin uzunluğu `--gun 28` ile değişir (1–90).

## Güvenlik

- `DEMO_SEED=evet` verilmeden çalışmaz.
- `NODE_ENV=production` olan sunucuda çalışmaz (test sitesi `staging`).
- Çalışırken e-posta, SMS, bildirim ve ödeme kapalıdır; zamanlanmış işler çalışmaz. Uygulama yalnızca
  `127.0.0.1` üzerinde, geçici bir portta açılır ve iş bitince kapanır.
- Veri, gerçek bir kullanıcının yapacağı gibi uygulamanın kendi uçlarından yazılır (kurallar, yetkiler ve satır
  düzeyi güvenlik devrede). Yalnızca "geçmiş tarih" gereken birkaç alan (oluşturma, onay, tamamlanma zamanı)
  veritabanında geriye çekilir.

## Geliştirme

`src/demo/demo-data.ts` işletme, kişi ve menü bilgisi; `src/demo/demo-seed.ts` kurulum; testi
`test/demo-seed.e2e-spec.ts` (küçük ölçekte kurar, ikinci çalıştırmanın dokunmadığını, `--sifirla`'yı ve yarım kurulumun baştan
kurulduğunu dener). Tam ölçek denemesi: `DEMO_FULL=1 bash scripts/test-local.sh test/demo-seed-full.e2e-spec.ts`.
Büyük satış hacminde raporların çökmediğini `test/large-volume.e2e-spec.ts` dener (9.000 fiş).
