# RC3: teslimat, kurye ve kanal yönetimi matrisi

| Akış | Kardo | Mahalle POS | Simpra | İşletmeKontrol | Durum ve kapsam |
|---|---|---|---|---|---|
| Telefonla paket siparişi ve müşteri/adres | Panelde telefon siparişi ve adres defteri; POS'ta arayanı bulma yalnızca APK/rota çıkarımı, canlı doğrulanmadı | Resmi örnek materyalde kanıt yok | Resmi sayfada online sipariş var; telefon ve adres akışı kanıtı yok | Telefon siparişi, telefon/adres müşteri kartı, tekrar sipariş | Mevcut; Kardo arayan-numara eşlemesini doğrulamıyor |
| Platform kanallarının aç/kapat ve bağlantı ayarı | Teslimat ayarı ve sipariş sayfaları yetki nedeniyle incelenemedi; POS rota adlarında Getir, Delivery Hero/Yemeksepeti, Migros | Kanıt yok | Online sipariş ürün vaadi; platform operasyon ayrıntısı yok | Platform bağlantı durumu, enable/disable, test bağlantısı, deneme sürücüsü, eşleştirme | Kapsamlı temel var; gerçek sağlayıcı uçtan uca doğrulanmalı |
| Sipariş kabul, hazırlık, ret/iptal sebebi | Kardo POS kaynak notlarında platforma özgü iptal sebepleri | Kanıt yok | Kanıt yok | Durum panosu, sebepli ret/iptal, hazırlama süresi ve gecikme rozeti | Akış var; sağlayıcıdan gelen sebep eşlemesi/audit karşılaştırması açık |
| Kurye atama ve teslimat yaşam döngüsü | Kurye çağrıldı/yolda/müşteriye ulaştı durumları; telefon, kurye atama ve ileri tarihli sipariş | Kanıt yok | Kanıt yok | Kurye vardiyası, atama, çağırıldı, devir, ulaştı, teslim/başarısız, vardiya nakit devri | Temel karşılık var; siparişe dair adımlar panelde görünür |
| Teslimat talimatları ve scheduled orders | Kapı no, zil, plastik çatal/kaşık, kapıya bırakma notları; ileri tarihli sipariş | Kanıt yok | Kanıt yok | Adres/teslimat notları ve ileri tarihli sipariş alanları | Veri taşıma ve ekranda görünme var; zamanlı siparişin otomatik mutfak zamanlaması test edilmemiş |
| Kurye/platform performans raporu | POS rapor ekranı PIN nedeniyle görülmedi | Kanıt yok | Kanıt yok | Kanal adet/pay/ciro/komisyon/net/kâr/kabul süresi/ret/iptal; seçilen tarih aralığıyla CSV dışa aktarımı; kurye teslim süreleri | Gün aralığı şube saat dilimine göre hesaplanır; en çok 366 gün; erişim POS_MANAGE + yetkili şube kapsamı |
| POS paneli: paket siparişler | Panel sayfası bu hesapta yetkisiz | Kanıt yok | Kanıt yok | Panel sipariş listesi ve detay, kanal performansı, kurye nakit devri | Var; test ve canlı entegrasyon ayrı doğrulanmalı |
| Sipariş geçmişi gösterimi | POS paket sipariş ekranı PIN arkasında | Kanıt yok | Kanıt yok | Timeline oluşturuluyor, ancak bazı eylem kodlarının metin karşılığı eksikti | Bu turda eylem etiketleri tamamlandı ve teslimat geçmişi testi eklendi |

## Bu turun değişikliği

Kardo'nun sipariş/kurye durumlarıyla karşılaştırınca İşletmeKontrol tarafında iş akışı var; fakat geçmiş olay etiketlerinde teslim başarısız, iptal ve ret eylemleri, ayrıca bazı taşıma adımları okunaksız/boş kalıyordu. Web teslimat ekranındaki olay adları açık Türkçe ifadelerle tamamlandı ve sipariş alımı → kuryeye devir → başarısız teslim geçmişinin görünmesini doğrulayan test eklendi. Değişiklik yalnız web teslimat tipleri ve ilgili web test dosyasındadır.

## Açıklar / kapsam sınırı

- Panel kanal raporu seçilen tarih aralığını kullanır ve API üzerinden güvenli CSV dışa aktarır. Sipariş listesi bugün ve açık siparişlerle sınırlı kalır; tarih seçimi rapor ölçümlerini etkiler. Tarih doğrulama ve CSV formül enjeksiyonu koruması test edildi.
- Kardo platform bağlantı ayarları ve sipariş yönetim ekranları yetkisizdi; POS ekranı PIN'de kaldı. Durumlar bazı noktalarda paket rota/mesajlarından çıkarılmıştır.
- Mahalle ve Simpra için bu kaynak grubunda teslimat-kurye operasyon ekranı kanıtı bulunamadı; bilinmeyenleri özellik yokmuş gibi yorumlamayın.
- Gerçek platform sağlayıcı, kurye ağı veya canlı siparişle işlem yapılmadı.
