# 00 · Genel yönetim ve karar düzeni

**Yönetim kararı** Karaali’de gerçek işletme kabulü bekliyor. Yazılımın yerel deneme sonuçları ile operasyonel izinler ayrı kaydedilir. Bu el kitabı önerilen çalışma modelidir. Bir departman adı, işe alınmış kadro veya kesintisiz nöbet garantisi anlamına gelmez. Aynı ekip birkaç görevi üstlenebilir. Onay bağımsızlığı korunur.

## Hiyerarşi ve karar yetkisi

| Seviye | Ne yönetir | Kendi başına yapamayacağı iş |
|---|---|---|
| Şirket sahibi ve yönetim kurulu | Strateji, sermaye, fiyat politikası, kurumsal risk ve iş ortaklığı sınırları | Müşteri adına satış, veri paylaşımı veya cihaz erişimi izni vermek |
| Ürün ve program yönetimi | Yol haritası, birimler arası öncelik, bağımlılıklar, kaynak dağıtımı ve sürüm kararı | Eksik saha kanıtını başarılı göstermek veya açık kritik riskle yayını genişletmek |
| Direktör | Alanının ekonomik ve teknik sonucu, yıllık kapasite planı, hizmet kalitesi ve kriz hazırlığı | Başka birimin tek taraflı kabulünü ilan etmek veya ayrılmış yetkiyi aşmak |
| Birim müdürü | İş listesi, vardiya ve yedek personel, gereksinim, iş bölümü ve sorunların ilk çözümü | Bütçe dışı taahhüt, yetki genişletme veya kendi ödeme talebini onaylama |
| Ürün sorumlusu ve teknik lider | Sırasıyla hangi ihtiyaç ve hangi teknik yöntem. Aynı teslim için ortak ölçüt ve geri alma planı oluştururlar. | Etkilenen şubeleri ve veri göçünü kayıtsız bırakmak |
| Uzmanlar | Yazılım, tasarım, veri, test, saha kurulumu, destek ve eğitim. Her teslimin bir uygulayanı ve farklı bir inceleyeni vardır. | Üretim erişimini paylaşmak veya müşteri verisini deneme ortamına taşımak |
| Bağımsız kalite | Doğrudan üst yönetime açık rapor, itiraz ve yayını durdurma hakkı | Ürün sahibi adına kapsamı küçültmek |

Her direktör için bir asil ve vekil belirlenir. Ayrılan personelin erişimi kapanır. Yeni vekil açık riskleri, müşteriye verilmiş sözleri ve geri alma yetkisini yazılı devralır. Aynı kişi değişikliği yazıp finansal onayı veremez. Ekip küçükse bağımsız inceleme tamamlanana kadar görev bekler.

## Ürünün tamamında sorumluluk haritası

| Direktörlük | Karar verdiği sonuç | Devralan ve kontrol eden |
|---|---|---|
| 01 Ürün ve tasarım | Müşteri sorunu, deneyim ve öncelik | 02 saha akışı, 09 öğrenme, 10 kabul |
| 02 Restoran operasyonları | Siparişten kapanışa ticari doğruluk | 06 tutar mutabakatı, 03 cihaz, 10 kesinti |
| 03 Platform | Mimari, terminal ve uygulama sözleşmesi | 08 güvenlik, 05 API uyumu |
| 04 Franchise | Şube yetkisi, talep ve istisnalar | 06 sözleşme, 03 erişim, 10 hesap ayrımı |
| 05 Ekosistem | Market, aktarım ve iş ortağı kabulü | 02 sipariş, 06 hesap, 08 sır yönetimi |
| 06 Finans ve uyum | Fiyat, lisans, fatura, ödeme, iade ve gizlilik | 04 kapsam, 08 erişim, bağımsız mali müşavir |
| 07 Veri ve yapay zekâ | Ölçüm sözlüğü, model, doğruluk ve kredi | 01 deneyim, 06 maliyet, 08 veri |
| 08 Güvenilirlik ve güvenlik | Olay komutası, izolasyon ve kurtarma | 09 müşteri iletişimi, 10 dönüş testi |
| 09 Müşteri başarısı | Kurulum, eğitim, hizmet ve devamlılık | 01 ürün geri bildirimi, 02 saha, 08 kriz |
| 10 Bağımsız kalite | Test kapsamı, kanıt ve sürüm itirazı | Program yöneticisi ve şube yetkilisi |

## Genel müdüre bağlı ortak işlevler

Bu işlevlerin her biri büyüdükçe bağımsız direktörlüğe ayrılabilir. Geçici sorumluluk ve ayrılma nedenleri önceden yazılır.

| İşlev | Sorumlu ve çıktı | Bağımsız birim gerektiren işaret |
|---|---|---|
| Kurumsal satış ve çözüm danışmanlığı | Ticari müdür, teklif öncesi şube envanteri, karşılanmayan ihtiyaç ve sözleşme kapsamı | Satış sözü ile teknik kabul arasında tekrarlanan fark |
| Pazarlama ve marka | Ürünle birlikte çalışır. Pilot izni olmadan müşteri adı ve sonuç yayımlanmaz. | Yeni ülke, dil veya dağıtım kanalı |
| Kanal ve donanım tedariki | Ekosistem, uyumlu cihaz listesi, yedek stok, garanti ve tedarikçi performansı | Cihaz değişim süresinin hizmet hedefini aşması |
| İnsan ve eğitim | Genel yönetim, görev yetkinliği, güvenli işe giriş, görev değişimi, çıkış ve nöbet sürdürülebilirliği | Bir kritik işlemi yalnız tek kişinin yapabilmesi |
| Hukuk ve kişisel veri | Finans ile dış uzman, sözleşme, veri işleme, bildirim, saklama ve ülke uygunluğu | Birden çok hukuk bölgesi veya düzenlemeye tabi yeni ödeme faaliyeti |
| İç denetim | Kurula doğrudan rapor. Ayrıcalıklı erişim ve mali istisnalardan örnek seçer. | Kontrolü yapanla işlemi onaylayan aynı yönetime bağlandığında |
| İş zekâsı ve kurumsal planlama | Finans ve veri, gelir, destek maliyeti, kayıp müşteri ve kapasite tahmini | Teklifler destek ve cihaz maliyetini karşılamadığında |
| Yerelleştirme ve erişilebilirlik | Ürün ve platform, dil, ödeme biçimi, yerel saat, fiyat gösterimi ve erişilebilirlik testleri | İkinci ülke veya birden çok yerel belge düzeni |

## Bir fikir nasıl sürüme dönüşür?

1. **Keşif.** Her müdür ayda bir mağaza gözlemi, bir destek örüntüsü ve bir rakip veya standart incelemesi getirir. Gözlem ile yorumu ayırır. İşletmenin açık talebi olmayan bir iyileştirme de önerir.
2. **İş gerekçesi.** Etkilenen şube sayısı, işlem sıklığı, kaybedilen süre veya para, kanıt seviyesi, geliştirme maliyeti ve vazgeçme ölçütü yazılır. Güvenlik ve ödeme kaybı, ticari puanlamadan önce ele alınır.
3. **Tasarım.** Ürün sorumlusu bugün ve hedef akışı çizer. Teknik lider alan sahibi, veri göçü, yetki, izleme, eski istemci ve geri alma kararını yazar. Destek ilk beş dakika kılavuzunu hazırlar.
4. **Teslim.** Küçük değişiklik, bağımsız kod incelemesi, veri sınırı testi, hatalı girdi, ağ kesintisi ve geri alma kanıtı. Şube ayarı ile ücret etkisi aynı ekranda ayrı gösterilir.
5. **Kabul.** Kalite mühendisi geliştiriciden bağımsız ortama kurar. Sonuç raporunda geçen, başarısız, uygulanmayan ve hiç koşulmayan senaryolar ayrı sayılır.
6. **Yayın.** İşletmenin onayladığı tek terminal, tek şube, temsili grup ve zincir sırası izlenir. Her adımın kendi bekleme süresi, sorumlusu ve durdurma nedeni vardır. Etkin ödeme varken güncelleme zorlanmaz.
7. **Sonuç.** İlk vardiya, yedinci ve otuzuncu gün verileri başlangıçla karşılaştırılır. Etki yoksa özelliğin iyileştirilmesi, sınırlandırılması veya kaldırılması kararı alınır.

## Yönetim ritmi

| Zaman | Katılımcı ve karar | Kayıt |
|---|---|---|
| Vardiya başlangıcı ve devir | Saha, destek ve nöbetçi teknik sorumlu. Açık para, cihaz ve sipariş belirsizliklerini devralır. | Olay kimliği, beklenen sonraki kontrol, asil ve vekil |
| Günlük | Birim müdürleri. Müşteri etkili engeller ve birimler arası bağımlılıklar çözülür. | Tek sorumlu, bitiş koşulu ve son tarih |
| Haftalık | Direktörler. Öncelik, kapasite ve yeni risk kararı | En yüksek üç risk, reddedilen seçenek ve yeniden bakma tarihi |
| Her sürüm | Kalite, güvenlik, finans, operasyon ve program sorumlusu. Gerekirse dış sağlayıcı | Revizyon, kanıt, açık istisna, geri alma ve yayına izin veren kişi |
| Aylık | Şirket sahibi. Şube başına maliyet, kullanım, kayıp müşteri, olay ve yeni fikirler | Bütçe ve ürün yatırımı kararı |
| Üç aylık | İç denetim ve yönetim. Vekâlet, erişim, tedarikçi ve kesinti tatbikatı | Sonraki denetimde tekrar sınanacak bulgular |

## Çelişkili karar örnekleri

**30 şubeye yeni modül.** Franchise merkezi yeni özelliği önce iki şubede görmek istiyor. 04 hedef şubeleri seçer. 06 seçilen zincir aboneliğinde 30 birim ücret çıkacağını gösterir. İki şubelik ücret istiyorsa ayrı teklif gerekir. 03 erişimi iki şubeyle sınırlar. 10 üçüncü şubenin erişemediğini kanıtlar. Ücreti düşük göstermek için erişim istisnası kullanılmaz.

**Şubede kart cevabı kayboldu.** Kasiyer tekrar çekimi durdurur. 02 adisyon ve cihaz durumunu, 06 sağlayıcı referansını kontrol eder. 08 aynı belirtinin başka şubelerde artıp artmadığını inceler. 09 işletmeye sonraki güncelleme saatini verir. 10 sonucun tek kayda bağlandığını doğrular. Teknik olarak sayfanın açılması olayın çözümü sayılmaz.

**Eski sistemin bir günü eksik.** 05 yeni aktarımı durdurur. 06 tutar ve fişleri kıyaslar. 09 kaynak işletmeden izinli örnek ister. 10 tekrar yükleme farkının sıfır olduğunu kontrol eder. Müşteri servisinin devamı için orijinal POS tek satış kaynağı olarak kalır.

**Yeni şehir veya ülke.** Şube adı kimlik değildir. Bölge ayarları iş günü, saat dilimi, dil, para, vergi, servis alanı, yasal belge, bağlantı ve hizmet takviminden oluşur. Eski fişler yeni ayarla tekrar fiyatlanmaz. Bir ülkedeki mali doğrulama başka ülkeye otomatik devredilmez.

## Direktörden beklenen tek sayfalık rapor

- **Karar talebi** bu hafta neye onay gerekiyor ve ertelenirse kim etkilenir?
- **Ölçüm** başlangıç, son değer, payda, dönem, veri kaynağı, örnek sayısı ve belirsizlik.
- **Risk** en ağır üç kayıp, erken uyarı, müdahale sorumlusu ve durdurma koşulu.
- **İki alternatif** maliyet, süre, veri etkisi, işletme alışkanlığı ve geri alınabilirlik.
- **Bağımsız kanıt** kim denedi, hangi sürümde, hangi ortamda, neler denenmedi?
- **Yeni öneri** kullanıcı istemeden bulunan operasyon sorunu, en küçük deney ve vazgeçme koşulu.

## Bu çalışma nasıl yürütüldü?

Aynı anda bir koordinatör ve en fazla altı çalışan ajan kullanılabilir. Bu nedenle işlevler dönüşümlü yürütülür. Bir ajan birden çok rol üstlenebilir. Bu belge kalıcı personel ataması, otomatik nöbet veya gelecekte kendiliğinden çalışacak bir organizasyon kurmaz. Gerçek işletme kabulü şube yetkilisinin sorumluluğundadır.
