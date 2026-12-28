# 27. aşama: modüller (satış ve kasa isteğe bağlı)

Onur'un 12 Aralık notu: satış ve kasa bağlantısı herkese hazır kurulu
gelmesin; müşteri isterse ve kasası uygunsa sonradan açılan bir özellik
olsun. Bu aşamada özellikleri açılıp kapanan **modüller** hâline getiren
altyapı kuruldu. İlk modül **Satış ve kasa**.

> **Güncel (28 Aralık 2026):** yeni açılan hesapta Satış ve kasa ile Satış
> ekranı açık gelir (`apps/api/src/accounts/provision.ts`). Yapay zekâ kapalı
> gelir, kurulum sihirbazında sorulur. Önceden açılmış hesaplar değişmez.
> Aşağısı ilk hâli anlatır.

## Ne değişti

### Modül kaydı

- `apps/api/src/modules/modules.ts` tek yerden modül listesini tutar: anahtar,
  ad, açıklama, varsayılan durum ve modüle bağlı izinler. Şimdilik tek modül
  var: `SALES` (Satış ve kasa), izinleri `SALES_VIEW` ve `SALES_MANAGE`,
  varsayılanı **kapalı**. Yeni modül eklemek için listeye bir satır yeter.
- Modül durumu **hesap düzeyinde** tutulur (`account_modules` tablosu,
  hesap başına modül başına bir satır). Satırı olmayan modül varsayılanını
  alır. İşletme ya da şube düzeyinde açıp kapama ileride aynı tabloya bir
  sütunla eklenebilir; bugün bir hesabın bütün işletmeleri aynı kasa
  kararını paylaşıyor.
- Tablo RLS ile korunur (`tenant_isolation`, FORCE RLS) ve Prisma hesap
  filtresine eklendi; bir hesap başka hesabın modüllerini göremez.

### Modül kapalıyken

- Modüle bağlı izinler kişinin **etkin izinlerinden çıkarılır**. Rol
  ayarları değişmez; modül açılınca izinler kendiliğinden geri gelir.
- Bu sayede web paneli (V2), personel web uygulaması (V1) ve Expo
  uygulamasındaki menüler ek kod olmadan gizlenir: Satışlar, Satış
  kaynakları, genel bakıştaki günlük satış kartı, telefondaki "Günlük satış".
- Sunucu bu izinleri isteyen uçlara `403` ve
  `{ code: "MODULE_DISABLED", module: "SALES" }` döner; mesaj "Satış ve kasa
  modülü kapalı. Hesap sahibi Ayarlar > Modüller sayfasından açabilir."
- Kasa bağlantısının satış gönderme ucu (şube anahtarıyla) modül kapalıyken
  aynı hatayla reddeder; satış kaydedilmez.
- Ciro hedefi ve gün içi hedef kontrolleri modül kapalı hesabı atlar,
  uyarı gitmez.
- **Veri silinmez.** Kapatmadan önce girilmiş satışlar, kaynaklar ve
  hedefler yerinde kalır; modül yeniden açılınca kaldığı yerden görünür.
- Personel maliyeti ekranları satış modülüne bağlı değil; kapalıyken de
  çalışır (ciro karşılaştırması olmadan).
- Rol düzenlerken satış izinleri yine listelenir ve verilebilir; modül
  açılınca işe yarar.

### Mevcut hesaplar

Göç (migration) sırasında satış kaynağı ya da satış kaydı olan hesaplarda
satış modülü **açık** yazılır; kullanan kimse bir şey kaybetmez. Diğer
bütün hesaplarda kapalı başlar.

### Ayarlar > Modüller (web paneli)

- Menüde Roller'in altında **Modüller**. Her modül için bir kart: ad,
  açıklama, "Açık/Kapalı" ve son değişiklik zamanı.
- Açmak tek dokunuş. Kapatırken önce sorulur: ekranların menüden kalkacağı,
  kasa bağlantılarının satış göndermeyi durduracağı, verilerin silinmeyeceği
  yazar.
- Yalnızca hesap ayarlarını yönetebilenler (`ACCOUNT_MANAGE`, normalde hesap
  sahibi) değiştirebilir; diğer yöneticiler sayfayı görmez.
- Değişiklik kayıt defterine (audit) "Modül açıldı / Modül kapatıldı" diye
  düşer.
- Kapalı modülün bir sayfasına bağlantıyla gelen kişi boş ekran yerine
  "Satış ve kasa modülü bu hesapta kapalı." görür; hesap sahibine
  **Modüller** düğmesi, diğerlerine "Açılması için hesap sahibiyle görüşün."
- Genel bakışta hesap sahibine kısa bir öneri çıkar ("Kasanızdaki
  satışları... görmek isterseniz Satış ve kasa modülünü açın. Kasanız uygun
  değilse kapalı kalabilir."). Kapatılınca o tarayıcıda o hesap için bir daha
  çıkmaz.

### Telefon (Expo)

- "Günlük satış" kartı izin gelmediği için kendiliğinden kalkar.
- Bildirimden satış ekranına gelen kişiye "Satış ve kasa modülü kapalı"
  yazılır, sunucuya istek atılmaz.

## API

- `GET /modules`: hesabın bütün modülleri
  `[{ key, label, description, enabled, defaultEnabled, updatedAt }]`.
  Hesabın her üyesi okuyabilir.
- `PUT /modules/:key` gövde `{ enabled: boolean }`; `ACCOUNT_MANAGE` ister.
  Bilinmeyen anahtar `404`, hatalı gövde `400`. Durum değişmediyse kayıt
  defterine yazmaz.
- `GET /me/access` yanıtına `modules: { SALES: false }` eklendi.
- Hesap verisi dışa aktarımına (KVKK) `modules` eklendi.
- Abonelik paketine göre modül kısıtı yok (ileride eklenebilir).

## Testler

- API: modül kaydı ve izin süzme (birim), uçtan uca: yeni hesapta kapalı
  gelmesi, kapalıyken satış uçlarının `MODULE_DISABLED` dönmesi, genel
  bakışta satışın boş gelmesi, yöneticinin modül değiştirememesi, açınca
  izinlerin gelmesi ve kayıt defteri, kapatınca kasa gönderiminin
  reddedilmesi ve hedef kontrollerinin atlanması, verinin kalması, hesaplar
  arası yalıtım. Mevcut satış testleri hesap açılınca modülü açarak çalışır.
- Web: menüde satış kalemlerinin gizlenmesi, "modül kapalı" ekranı (sahip ve
  sahip olmayan için), Modüller sayfasından açma, kapatmadan önce sorma,
  genel bakış önerisinin kapatılınca bir daha çıkmaması.
- Telefon: kapalı modülde "Günlük satış"ın kalkması ve satış ekranının
  "modül kapalı" demesi.

## Onur'a kalanlar

Yeni hesap, ödeme ya da dış hizmet gerekmiyor. Test sunucusunda görmek için
sunucuda `cd /opt/isletmekontrol && git pull` ve `dc up -d --build` yeterli;
göç kendiliğinden çalışır. Yeni hesapla kayıt olunca satış menüleri görünmez,
Ayarlar > Modüller'den açılır.
