# roofpos.com tanıtım sitesi

43 sayfalık durağan site, kullanım koşulları ve KVKK metni. Ana adreste (roofpos.com) uygulamanın içindeki eski tanıtım sayfalarının yerine geçer.
`app`, `pos`, `menu` ve öteki alt adresler ile Roof POS dışındaki kurulumlar hiç etkilenmez.

## Yayına alma

Site her web imajının içindedir. Görünüp görünmeyeceğini sunucudaki iki ayar belirler, kod değişmez:

| `MARKETING_SITE` | `MARKETING_SIGNUP` | roofpos.com ne gösterir |
| --- | --- | --- |
| boş | `kapali` | Yeni site. Hesap açılmıyordur: düğmeler ve sayfa başındaki not destek@roofpos.com adresine yazdırır |
| `acik` | `kapali` | Aynısı |
| `acik` | boş | Yeni site. Düğmeler kayıt sayfasına gider |
| boş | boş | Eski tanıtım sayfaları |
| `kapali` | ne olursa olsun | Eski tanıtım sayfaları |

Değer yanlış yazılırsa (ör. `açık`) eski sayfalar görünmeyi sürdürür, sunucu durmaz.

- **Deneme kurulumu:** kayıt orada kapalıdır (`MARKETING_SIGNUP` sabit), `MARKETING_SITE` boştur. Bu yüzden site kendiliğinden açıktır, sunucuda komut gerekmez.
  Kapatmak için `/opt/roofpos-deneme/.env` dosyasına `MARKETING_SITE=kapali` yazın, sonra çalışan sürümün `kur.py kur` komutunu yineleyin. Arama motorlarına kapalılık sürer.
- **`deploy/docker-compose.yml` ile kurulan sunucu:** `deploy/.env` içine yazın, web'i çalışan sürümle yeniden oluşturun: `docker compose up -d --no-build --no-deps web`.
- **Kapatmak:** `MARKETING_SITE=kapali` yazıp aynı adımı yineleyin. Yönlendirmeler geçicidir (302), tarayıcıda kalmaz.

Kontrol: `https://roofpos.com/kafe` açılmalı, `https://roofpos.com/olmayan` 404 vermeli, `https://app.roofpos.com/giris` değişmemeli.

## Şirket kurulunca

1. **Fiyatlar.** Şu an hiçbir sayfada fiyatımız yazmaz, yerine "Bize yazın" durur. Açmak için `site.cjs` içinde `fiyatGoster = true` yapılır. Fiyatlı cümleler, hesaplayıcı ve sunucudaki güncel tutarlar geri gelir.
   Betik çalışmazsa sayfada yazan tutar görünür, önce onlar onaylanmalı.
2. **Koşullar ve KVKK.** Metnin tek yeri `apps/web/src/pages/legal/texts.ts`. Orada köşeli parantezli tek bir yer bile kaldıkça sitede kısa bir ara metin görünür. Hepsi dolunca sözleşme kendiliğinden yayımlanır.
   "TASLAK" uyarısı `kur.cjs` ve uygulamadaki `LegalPage.tsx` içindedir, avukat incelemesinden sonra ikisinden birlikte kaldırılır.
3. **Telefon uygulaması.** App Store ve Google Play’de yayımlanınca `site.cjs` içindeki `magaza` alanına iki adres yazılır. "Yayımlanınca" cümleleri değişir, iki indirme düğmesi gelir. Yalnız biri ya da başka bir adres yazılırsa site kurulmaz.
   Siteyi telefonun ekranına ekleme diye bir yol anlatılmaz, test durdurur.
4. Fotoğrafların Flickr sayfalarında lisansın bir kez kontrolü. Yazar, kaynak ve lisans listesi Kullanım Koşulları'nın sonundadır (`foto-kaynak.json` ve `urun-foto/LISANS.md`). `urun-foto` klasörü yayımlanmaz, ekran görüntülerindeki örnek menünün fotoğraflarıdır.

## Nasıl çalışır?

`kur.cjs` sayfaları ve sunucu kurallarını üretir, web imajı derlenirken çalışır. `deploy/Caddyfile` içindeki tek `import` satırı, ayarlara uyan kural dosyasını alır.

- Ana adreste uygulamanın yolları (`site.cjs` içinde `uygulama`) her zaman uygulamaya gider: giriş, davet, parola yenileme, QR menü, üye sayfası, mutabakat ve benzerleri.
  Uygulamaya ana adreste açılan yeni bir yol eklenirse bu listeye de yazılır; test eksikse durur.
- Eski tanıtım adresleri `eski`, kaldırılan örnek kasanın adresleri `kasa` listesindeki sayfalara gider. Adreslerde `.html` yoktur, olanı kısa adrese yönlenir.
- Stil, betik ve görsellerin adresinde içeriğin özeti vardır, bir yıl saklanır. Sayfalar her açılışta sunucuya sorulur.
- Site dışarıdan hiçbir şey yüklemez; güvenlik başlığı buna izin vermez.
- **Açık ve koyu görünüm.** İlk açılış cihazın ayarına uyar. Ziyaretçi üst menüden Sistem, Açık ya da Koyu seçer; seçim yalnız tarayıcısında durur (`tema.js`), Sistem'i seçince silinir. Betik kapalıyken sistem ayarı yine çalışır.
  Renkler `stil.css` başındaki adlarla yazılır (`--zemin`, `--ink`, `--tas`...), sayfa stiline renk kodu konmaz. Sarı zemindeki yazı `--koyu` olur.
- Uygulamanın hizmet çalışanı ana adreste yalnız uygulamanın yollarına karışır (`sw.js`).

## Sayfa değiştirme

Yayındaki sayfalar elle yazılmaz. `kaynak/AD.html` değişir; üst menü, alt bölüm ve `<head>` kendiliğinden gelir. Yalnız o sayfaya özel stil `kaynak/AD.css` içine, menü adı ve sırası `site.cjs` içine yazılır.

| Etiket | Ne yapar |
| --- | --- |
| `{{resim AD \| alt metin \| sizes \| sınıf}}` | Fotoğraf ya da çizim (`olcu.json` içindeki ad) |
| `{{ekran AD \| alt metin \| sizes \| sınıf}}` | Ekran görüntüsü |
| `{{kayit}}`, `{{kayit Yazı}}` | Sarı düğme. Kayıt kapalıysa kendiliğinden destek adresine döner |
| `{{varsa AD \| alt metin \| sizes \| sınıf}}` | `{{ekran}}` gibi. Görüntü `olcu.json` içinde yoksa hiçbir şey yazmaz, kurulumda adı sayılır |
| `{{goster}}` | "Canlı göstermemizi isteyin", destek adresine yazdırır |
| `{{yaz bize yazın \| dug \| Konu}}` | destek@roofpos.com adresine yazdıran bağlantı. Sınıf ve e-posta konusu isteğe bağlıdır |
| `<!--fiyatli-->A<!--fiyatsiz-->B<!--/fiyat-->` | Fiyat gösteriliyorsa A, gizliyse B. Fiyat ya da fiyat vaadi içeren her cümle böyle yazılır |
| `<!--kayitli-->A<!--kayitsiz-->B<!--/kayit-->` | Yeni hesap açılabiliyorsa A, kapalıysa B |
| `<!--magazali-->A<!--magazasiz-->B<!--/magaza-->` | Uygulama mağazalarda yayımdaysa A, değilse B |
| `{{magaza}}` | İki indirme düğmesi. Adresler boşken hiçbir şey yazmaz |
| `<!--metinli-->A<!--metinsiz-->B<!--/metin-->` | Koşullar ve KVKK metni yayımdaysa A, yerinde ara metin duruyorsa B |
| `{{dis destek}}` | Adres: kayit, giris, kasa, destek, yardim, kosul, kvkk |
| `{{ilgili \| Başlık \| sayfa sayfa}}` | Sayfa sonundaki bağlantılar |

- Yardım yazısı eklendiyse ya da başlığı değiştiyse önce `node apps/site/arama.cjs` (destek merkezindeki konu listesi). Arama verisi her kurulumda kendiliğinden üretilir.
- Programın yapamadığı iş yazılmaz. Hazır olmayan şey "henüz canlı değil" diye söylenir. Uydurma müşteri, sayı ve rozet, başka firma metni ya da görseli konmaz.
- **Sitede görünen her program ekranı çalışan programdan alınır.** HTML ile çizilmiş, elle boyanmış ya da taklit ekran konmaz, test durdurur. Görüntüsü henüz çekilmemiş ekran `{{varsa}}` ile işaretlenir, yerine çizim konmaz.
- Ekranın koyu sürümü varsa aynı klasöre `AD-koyu-1000.webp`, `AD-koyu-2000.webp` ve dar ekran için `AD-koyu-dar.webp` diye konur. Sayfada bir şey değişmez: görünüme uyan sürüm gösterilir, yalnız o indirilir. Koyusu yoksa açık olan iki görünümde de durur.
- Kullanılmayan görsel eklenmez, yeni fotoğrafın kaynağı `foto-kaynak.json` içine yazılır; ikisini de derleme ve test denetler.

## Sınama

```sh
node apps/site/kur.cjs /tmp/site-cikti                        # metin, bağlantı ve kaynak denetimi
CADDY=/yol/caddy node --test apps/site/test/site.test.cjs     # gerçek Caddy ile anahtar, yönlendirme, başlıklar
CADDY=/yol/caddy WEB_DIST=apps/web/dist node apps/site/test/tarayici.cjs   # gerçek tarayıcı; playwright gerekir
```
