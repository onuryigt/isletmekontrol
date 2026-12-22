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
- **Örnek işletme:** açık adisyonlar, mutfak kuyruğu, paket, sadakat, QR menü, reçete, satın alma, cari, gider ve kasa
  kapanışı. Ayrıntısı aşağıdaki tablodadır.

Hesap 60 günlük denemede; Satış, Prim, Kasa bağlantısı, Stok, Satış ekranı, Gider ve kasa, Sadakat modülleri açık.

## Alanlar ve miktarlar

Miktarlar tam ölçek (4 hafta) içindir. Tarihler kurulum gününe göredir; "bugün", "dün" ve "bu hafta" doludur.

| Alan | Ne var |
| --- | --- |
| Satış | yaklaşık 15.400 fiş, 5,7 milyon TL ciro |
| Açık masalar | Alsancak 4 masa (seçenekli, notlu; biri dörde bölünmüş, hesabı istenmiş), diğer şubelerde 1'er; kalan masalar boş |
| Tezgâh | her şubede masasız bir açık adisyon ("Paket olacak" notlu) |
| Bugün kapanan adisyon | Alsancak 3, diğerleri 2'şer; masada kartla ödenen satış iade edilebilir |
| Kasa günü | her şubede açık, 2.000 TL açılış parasıyla |
| Mutfak | 4 istasyon (Sıcak, Soğuk, Bar, Tatlı), kategori yönlendirmesi; bekleyen, hazırlanan, hazır ve servis edilmiş kalemler; ödenen adisyon ve hazırlanıp çıkan paket kuyrukta beklemez; "Mutfak ekranı" terminal profili |
| Paket ve gel-al | Alsancak'ta 8 sipariş (bekleyen, hazırlanan, hazır, yolda, teslim edilmiş, reddedilmiş), diğerlerinde 3'er; 9 paket müşterisi |
| QR menü | 3 şubede yayında, açıklama ve alerjenlerle; QR'dan sipariş ve garson çağırma kapalı |
| Ürün görseli | 21 ürünün hepsinde |
| Sadakat | 12 üye, fişe bağlı 51 alışveriş, 3 puan kullanımı |
| Reçete ve maliyet | 20 ürünün hepsinde |
| Stok | 51 ürün kartı, 4 kritik uyarı, 2 transfer (biri yolda), onay bekleyen bir sayım |
| Satıştan stok düşümü | son 7 günün bütün fişleri |
| Tedarikçi | 6 mal tedarikçisi, 1 servis firması |
| Satın alma | 6 sipariş (taslak, onaylı, gönderilmiş, kısmen gelen, gelen, iptal), 2 talep |
| Alış faturası | yaklaşık 140; vadesi gelenler ödendi, manavın şube başına son faturası gecikmiş, bir bakım faturası onay bekliyor |
| Müşteri carisi | Ege Mimarlık Ofisi: 6.600 TL fatura, 3.000 TL tahsilat |
| Gider | kira ve internet (sabit maliyet), elektrik, su, temizlik, reklam, mali müşavir, bakım, kurye, yemek ve yol |
| Kasa kapanışı | şube başına 14 gün; dünküler onay bekliyor |
| Banka | 1 hesap, eşlenmeyi bekleyen 3 ekstre satırı |

### Sayılar nasıl birbirini tutuyor

- Günlük ciro; satış raporunda, ödeme türlerinin toplamında, gider raporunda ve kasa kapanışında aynıdır.
- Geçmiş satışlar "Kasa (Kıyı POS)" bağlantısından, bugünkü birkaç adisyon satış ekranından gelir. Satış raporu ikisini
  toplar; satış ekranının X raporu ve kasa sayımı yalnız kendi adisyonlarını gösterir. Bu yüzden X raporu cirodan küçüktür.
- Masadaki adisyonlara yüzde 10 servis ücreti eklenir. Ürünlere göre satış toplamı, cirodan bu tutar kadar azdır.
- Stoktan düşen miktar, satılan adet ile reçetenin çarpımıdır. Düşüm son 7 günü kapsar: fişler tek tek işlendiği için
  dört haftanın tamamı kurulumu çok uzatırdı. Önceki haftaların malzemesi yalnız fatura ve gider olarak yazılır.
- Maaşlar gider yazılmaz. Kâr raporu personel maliyetini çalışma kayıtlarından kendisi ekler; iki kez sayılırdı.

### Ürün görselleri

Fotoğraf değildir. `demo-ornek-gorsel.ts` içindeki basit şekillerden kurulum sırasında çizilen özgün resimlerdir;
dışarıdan dosya alınmaz. Depodaki tek yemek fotoğrafı dosyası `apps/web/public/demo-menu.webp` (sekiz kare; çay, latte,
limonata, köfte ve San Sebastian bu menüyle eşleşir). Site ve satış ekranının tanıtım görünümü onu zaten kullanıyor, ama
kaynağı ve lisansı depoda yazmıyor; bu yüzden buraya alınmadı. Kullanım hakkı netleşirse bu beş üründe kullanılabilir.

### Eksik olanlar

- **Rezervasyon:** üründe bu özellik yok, bu yüzden veri de yok.
- **Gerçek ürün fotoğrafı:** hesap sahibi menüden kendi fotoğrafını yükleyebilir.
- **PIN:** kurulumda verilen PIN'ler rastgeledir ve hiçbir yere yazılmaz. Satış ekranına girmek için hesap sahibi
  panelden bir terminal eşler ve kişiye yeni PIN verir.
- **Paket platformları, kart cihazı, yazıcı, çek ve senet:** bağlı ya da dolu değildir.
- **Zamanla eskiyen kayıtlar:** açık masalar, mutfak kuyruğu, yoldaki paket ve açık kasa kurulum günündendir. Hesap
  günler sonra ilk kez açılırsa bunlar bekleyen iş olarak görünür. Taze olması için kurulum, hesabın verileceği gün
  yapılmalı ya da `--sifirla` ile yenilenmelidir. Yenileme, hesapta sonradan yapılan her şeyi siler.
- `--sifirla` eski ürün görsellerinin dosyalarını diskte bırakır (kurulum başına yaklaşık 140 KB).

## Giriş

| Kim | E-posta | Parola |
| --- | --- | --- |
| Hesap sahibi (Selin Kaya) | `demo@kiyikahve.test` | `Demo-Kiyi-2026` |
| İşletme müdürü (Cem Taşkın) | `cem.taskin@kiyikahve.test` | aynı |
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

Tam ölçekte (4 hafta, ~15.000 fiş) çok yüklü bir makinede ölçülen süre 8–9 dakikadır; yaklaşık yarısı örnek işletme
bölümüdür. Boş bir sunucuda daha kısa sürmesi beklenir (ölçülmedi). İkinci kez çalıştırılırsa hesap zaten var der ve **hiçbir şeye dokunmaz**.
Hesap sahibi giriş e-postasını değiştirmiş olsa da hesap tanınır.

En iyi saat öğleden sonradır: o gün için o saate kadarki satışlar yazılır. Sabah 08:00'den önce kurulursa "bugün" yalnız
satış ekranındaki birkaç adisyonu gösterir. Kurulum gece yarısını aşarsa yine tamamlanır, ama yeni gün hemen hemen boş
kalır ve son kasa kapanışı bir gün geride olur; gece yarısına az kala başlatmayın.

Kurulum yarıda kalırsa (bir adım hata verirse) bir sonraki çalıştırma bunu algılar: "bitti" kaydı olmayan yarım
demo hesabı silinir ve baştan kurulur. Bunun için `--sifirla` gerekmez. Kurulum bittiğinde hesabın denetim
kaydına "Demo verisi yüklendi" yazılır; tamamlanmış sayılmanın ölçüsü budur.

Baştan kurmak için (eski demo hesabı ve `@kiyikahve.test` kullanıcıları silinir, başka hiçbir hesaba dokunulmaz):

```bash
dc run --rm -e DEMO_SEED=evet api node dist/demo/seed-cli.js --sifirla
```

Demo kişilerinden biri (`@kiyikahve.test`) başka bir hesapta da üyeyse `--sifirla` hiçbir şey silmez ve bunu söyler;
önce o üyelik kaldırılmalıdır.

Geçmişin uzunluğu `--gun 28` ile değişir (1–90).

## Güvenlik

- `DEMO_SEED=evet` verilmeden çalışmaz.
- `NODE_ENV=production` olan sunucuda çalışmaz (test sitesi `staging`).
- Çalışırken e-posta, SMS, bildirim ve ödeme kapalıdır; zamanlanmış işler çalışmaz. Uygulama yalnızca
  `127.0.0.1` üzerinde, geçici bir portta açılır ve iş bitince kapanır.
- Veri, gerçek bir kullanıcının yapacağı gibi uygulamanın kendi uçlarından yazılır (kurallar, yetkiler ve satır
  düzeyi güvenlik devrede). Yalnızca "geçmiş tarih" gereken birkaç alan (oluşturma, onay, tamamlanma zamanı,
  sadakat hareketinin anı, gelen siparişin açılış günü) veritabanında geriye çekilir.
- Kişi, firma, telefon ve adresler uydurmadır. Hiçbir paket platformuna, kuryeye ya da ödeme kuruluşuna bağlanılmaz.

## Geliştirme

`src/demo/demo-data.ts` işletme, kişi ve menü bilgisi; `src/demo/demo-seed.ts` kurulum;
`src/demo/demo-ornek.ts` ve yanındaki `demo-ornek-mal.ts`, `demo-ornek-kasa.ts`, `demo-ornek-gorsel.ts` örnek işletme. Testi
`test/demo-seed.e2e-spec.ts` (küçük ölçekte kurar, ikinci çalıştırmanın tek satıra dokunmadığını,
raporların birbirini tuttuğunu, `--sifirla`'yı, yarım kurulumun baştan kurulduğunu,
gece yarısını aşan kurulumu ve sahibin e-postası değişince hesabın korunduğunu dener). Tam ölçek denemesi: `DEMO_FULL=1 bash scripts/test-local.sh test/demo-seed-full.e2e-spec.ts`.
Büyük satış hacminde raporların çökmediğini `test/large-volume.e2e-spec.ts` dener (9.000 fiş).
