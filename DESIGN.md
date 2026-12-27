# RoofPOS tasarım dili

27 Aralık 2026 · Masa planı örneğinde seçilen görünüm, önceki taş zemin ve safran ana düğme kuralının yerine geçer. Yeni özellikler ve mevcut ekranlar aynı temel bileşenleri kullanır. Bir satış işlemini yalnızca görünüm uğruna daha fazla dokunuşa bölmeyin.

## Renk ve anlam

| İşlev | Açık | Koyu |
| --- | --- | --- |
| Sayfa ve kart | `#FFFFFF` / `#FFFFFF` | `#0C0C0C` / `#191919` |
| İkincil yüzey | `#F1F1F1` | `#242424` |
| Çizgi | `#E5E7EB` | `#353535` |
| Ana ve ikincil yazı | `#111111` / `#606060` | `#FAFAFA` / `#BFBFBF` |
| Ana düğme ve yazısı | `#111111` / `#FFFFFF` | `#FAFAFA` / `#111111` |
| Dolu masa | `#DCF1E5` | `#244D39` |
| Hesap istendi | `#FFEDB3` | `#FFEDB3` |
| Klavye odağı | `#2563EB` | `#93C5FD` |

- RoofPOS logosundaki fiş her iki temada da sarıdır (`#FFC233`). Gecikme işaretleri için `ds.warn`, güncel veriler için `ds.good` kullanın.
- Durumu renk yanında anlaşılır metin ya da simgeyle belirtin. Boş masada kapasiteyi, dolu masada izin verilen tutarı ve açık kalma süresini gösterin. Hesap istendi ile hesap basıldı farklı durumlardır.
- Seçilen bölüm ve etkin eylem yüksek karşıtlıklı olsun. İkincil eylemde açık gri ya da ince çerçeve kullanın. Ana eylem işlem adını taşısın, örneğin **Ödeme al**.
- Hata, bekleyen onay, mutfak gecikmesi ve çevrimdışı işlem gibi kritik durumlar görünür kalsın. Renk seçimiyle izin, tutar gizleme, onay, kilit veya yeniden deneme davranışını değiştirmeyin.
- İşletmenin logosunu, ürün ve kategori renklerini, QR menü temasını, masa zamanlayıcısını, sadakat kartını ve TV için seçtiği özel temayı koruyun.

## Yazı ve düzen

Web uygulamasında Türkçe ve Latin metinler için yerel Inter, Kiril için Onest, Arapça için Noto Sans Arabic kullanılır. İndirme gerektiren harici yazı tipi eklemeyin. Telefonda işletim sisteminin yazı büyütme ayarını koruyun.

| Parça | Ölçü ve kullanım |
| --- | --- |
| Başlık | Sayfada 24–36 px, bölümde 17–22 px. Kısa, cümle düzeninde. |
| Metin | Gövde 16 px, etiket 14 px, ikincil bilgi en az 13 px. Tutar ve tablo sütunlarında eş genişlikli rakamlar. |
| Kart ve tablo | 6 px köşe, ince ayırıcı, gölgesiz. Satır toplamları sağa, rakamlar alt alta hizalanır. |
| Masa | 10 px köşe. Kapasite kartta metinle gösterilir. Masa adı ve durum okunur kalır. |
| Düğme ve seçim | Kapsül biçim, simge düğmesinde daire. Dokunmatik alan en az 44 px, mobil uygulamada 48 px. |
| Alan ve pencere | Etiketli giriş 10 px köşe, arama tek satırda kapsül, pencere 14 px köşe. |
| Aralık | 8 px taban, ilişkili kontroller 8–12 px, bölümler 16–24 px. Tanıtım sayfasında daha geniş boşluk kullanılabilir. |

## Ekranlara uygulama

Kasa ve tabletlerde adisyon toplamı ile ana eylemi dar ekranda da erişilebilir tutun. Salon, ürün, adisyon ve ödeme arasında mevcut klavye kısayollarını koruyun. Raporlarda uzun tutarları kesmeyin. Mutfak ve müşteri ekranlarında uzaktan okunabilirliğe öncelik verin. Yönetim, personel, QR ve kiosk ekranlarında aynı temel renkleri kullanın.

Ana kaynak [web renkleri ve ölçüleri](apps/web/src/design/tokens.ts) ile [ortak bileşen teması](apps/web/src/theme.ts). Uygulama ve test adımları [tasarım uygulama rehberinde](docs/tasarim-dili.md). Yeni ekranlarda bu belgeden renk kodu kopyalamak yerine ortak bileşen ve tema değerlerini alın.

Web uygulamasının açılış rengi ve simgeleri, mobil tema, Android telefon kurulumu ve Windows kasa pencereleri de bu paleti izler. Ortak temayı kullanamayan yerel kontrollerde sistem yazı tipi, erişilebilirlik ve platformun odak davranışı korunur. Renk değiştiğinde açılış dosyalarını ve simge üreticisini de kontrol edin.

Görsel esin kaynağı [VoltAgent koleksiyonundaki OpenAI incelemesi](https://github.com/VoltAgent/awesome-design-md/blob/990a5dcc995de6690a4af28ad65c2cad0b2eb475/design-md/openai/DESIGN.md). Masa durumları ve satış akışı RoofPOS'a özgüdür.
