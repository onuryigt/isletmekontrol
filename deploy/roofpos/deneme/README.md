# roofpos.com deneme kurulumu

Sahip ve çalışanların ürünü gezip denemesi için. Gerçek satış, gerçek para, gerçek müşteri bilgisi yok.
Çalışan kasa (`kasa`, 8110) ve test sitesiyle (`isletme`, 8100) aynı sunucuda durur ama onlardan ayrıdır:
kendi klasörü (`/opt/roofpos-deneme`), proje adı (`roofpos-deneme`), veritabanı, birimleri, parolaları ve yerel kapısı (`127.0.0.1:8120`).

## Kurmadan önce

1. **Sürüm.** Bu klasörü içeren commit test sitesinde yayınlanmış olmalı. İmajları oradaki güncelleyici derler
   (`isletme-api`, `isletme-web`, `isletme-migrate`, etiket commit'in ilk 12 hanesi); deneme aynı imajları kendi adıyla etiketler.
   Betik derleme yapmaz, dışarıdan imaj indirmez. İmaj yoksa durur.
2. **Bellek.** Sunucuda toplam 7936 MB var, son bakışta 5152 MB boştu; daha önce kullanım 8,3 GB'a çıkmıştı
   (takas alanı dahil, büyük olasılıkla imaj derlenirken). Denemenin üst sınırı sürekli 1024 MB, örnek işletme kurulurken 1536 MB.
   Betik 1800 MB boş bellek yoksa ya da bir yayın sürüyorsa başlamaz. Bellek biterse çekirdek önce denemeyi kapatır.
3. **Yönlendirme.** Sunucunun nginx'i roofpos.com adreslerini **8120**'ye vermeli. 8110 çalışan kasadır; deneme adresleri oraya bağlanmamalı.

## Kurulum

Commit'i kendiniz yazın. Sunucudaki çalışma klasöründe hiçbir dosya değişmez, yalnız kopya çıkarılır.

```sh
SHA=<40 haneli commit>
sudo install -d -m 700 /opt/roofpos-deneme/kaynak
sudo git -C /opt/isletmekontrol archive "$SHA" deploy | sudo tar -x -C /opt/roofpos-deneme/kaynak
cd /opt/roofpos-deneme/kaynak/deploy/roofpos/deneme
sudo python3 -IB kur.py kontrol "$SHA"     # yalnız bakar
sudo python3 -IB kur.py kur "$SHA"
```

`kur` iki parola sorar: hesap sahibi ve örnek personel. Yazılanlar ekranda görünmez, dosyaya ya da günlüğe girmez.
Yarıda kalırsa aynı komut kaldığı yerden sürer. Örnek işletmeyi kurmak 5-15 dakika sürer; o sırada bağlantıyı kapatmayın. Yeni sürüm için aynı adımlar yeni commit ile yinelenir; veriler korunur.

| Komut | İş |
| --- | --- |
| `kur.py durum` | Sağlık, noindex, dışarıya kapalılık ve engellenen dış bağlantı denemeleri |
| `kur.py ornek-yenile` | Örnek işletmeyi yeni parolalarla baştan kurar (parola unutulursa da bu) |
| `kur.py kaldir` | Yalnız denemeyi siler, veritabanı dahil. Ayar dosyası kaybolmuş yarım kurulumu da siler. Onay için proje adı yazılır. Önce nginx kurallarını kaldırın |

Betik `DURDUM:` yazarsa bir koşul tutmamıştır; nedeni yanındadır. Elle zorlamayın.

## Giriş

- Sahip: `demo@kiyikahve.test`. Personel: `ad.soyad@kiyikahve.test`, ör. `mert.yilmaz@kiyikahve.test` (şube müdürü), `elif.koc@kiyikahve.test` (kasiyer). Bütün örnek personelin parolası aynıdır.
- Panel `app.roofpos.com`, satış ekranı `pos.roofpos.com`. Terminal eşleme kodu panelden alınır.
- Hazır PIN yoktur. Satış ekranına girecek herkese panelden siz PIN verin, önce kendinize. Kimse kendi iadesini onaylayamaz; iade denemek için şube müdürüne de PIN verin.
- Örnek hesap 60 günlük deneme süresiyle açılır. Süre dolarsa `kur.py ornek-yenile` yeni süreyle baştan kurar.
- Dışarıdan hesap açma kapalıdır. Çalışanı davet bağlantısıyla ekleyin; e-posta gitmediği için bağlantıyı kendiniz iletin.
- Kişiler, telefonlar ve satışlar uydurmadır. **Gerçek müşteri ya da çalışan bilgisi girmeyin.** Yedek alınmaz.

## Dışarıya ne gidebilir?

Hiçbir şey. Üç kat vardır: ayarlarda bütün sağlayıcılar kapalı; API sürecinde kendi veritabanı dışına bağlantı kapalı
(`APP_ENVIRONMENT=demo`, `apps/api/src/common/demo-egress.ts`); Docker ağında API ve veritabanının dışarıya yolu yok.

| Alan | Denemede |
| --- | --- |
| Kart terminali, banka QR | Bağlı cihaz yok. Kart ödemesi yalnız kayıttır; program "ayrı cihazda onaylandı" diye sorar, gerçek banka cihazından **kart çekmeyin** |
| Yazar kasa (Hugin, GMP3), e-belge | Kapalı, mali belge oluşmaz |
| Abonelik ödemesi, fatura | Kapalı |
| E-posta, SMS, telefon bildirimi | Gitmez. Doğum günü iletisi zamanlayıcısı kapalı |
| Tarayıcı bildirimi, kendi yapay zekâ anahtarı, GoPOS/Kardo bağlantısı, bağlantıdan menü okuma | Panelden ayarlanabilir ama bağlantı engellenir, ekranda "bağlanılamadı" görünür |
| Dış asistan bağlantısı (Claude, ChatGPT) | Dışarıdan bağlanıp veri okuyan yol. Giriş kapısında kapalı, bağlantı kurulamaz |
| Yemek platformları, muhasebe programları | Gerçek bağlantı açılamaz |
| Hata takibi, dış yedek | Kapalı |

Mümkün kalan: panelden açılan veri API'si anahtarını ya da kasa ajanını alan kişi, onunla deneme verisini kendi bilgisayarından okuyabilir ve yazabilir; anahtarı kimseye vermeyin.
Şubedeki bilgisayara kurulan yazdırma köprüsü kendi ağındaki yazıcıya fiş basabilir, para çekmecesini açabilir.
Bağlantıya tıklayan kişinin tarayıcısı dış sayfa açabilir. Panele girilen anahtar gönderilmez ama denemenin veritabanında şifreli durur; gerçek anahtar girmeyin.

## Arama motorları

Bütün adreslerde `X-Robots-Tag: noindex` ve her şeyi kapatan `robots.txt`; site haritası yoktur. Kural `web.Caddyfile` içindedir, öteki kurulumlar değişmez.

## Sınama

```sh
python3 -B deploy/roofpos/deneme/test_kur.py
```
