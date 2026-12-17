# POS ürün ve saha yönetimi

## Sürüm kararı

Karaali için önce örnek hesap, sonra fiziksel cihaz provası ve yalnız mutabakat sağlandığında kontrollü pilot. Şubenin mevcut kasası pilot onayı verilene kadar tek satış kaynağı olarak kalır. Pilot günü hangi kanalı hangi kasanın yönettiğini vardiya sorumlusu kaydeder. Aynı sipariş iki sisteme gönderilmez.

## Organizasyon

Aşağıdaki yapı bu ürün için önerilen sorumluluk dağılımıdır. Bir işlevin ayrı bütçesi veya tam zamanlı personeli olması gerekmez. Küçük ekipte aynı kişi birkaç işlevi üstlenebilir. Para hareketi, erişim verme ve sürüm kabulünde ikinci bir kişi kontrol eder.

| Direktörlük | Birimler | Teslim ve kabul ölçütü |
| --- | --- | --- |
| Ürün ve tasarım | Saha araştırması, ürün yönetimi, kullanıcı deneyimi, erişilebilirlik | Yeni garsonun eğitim almadan masadan ödeme aşamasına geçebildiğini gözlemle. Gereksiz adımları ve ilk hata yerini kaydet. |
| Satış ve operasyon yazılımları | Kasa, adisyon ve mutfak, paket ve kurye, stok | İki terminal aynı adisyona dokununca toplam ve mutfak fişi tek olmalı. |
| Platform mühendisliği | Yetki ve hesap ayrımı, veri, cihaz ve mobil, sürüm dağıtımı | Başka müşterinin şubesine erişim yok. Eski istemci yeni şema karşısında veri kaybetmez. |
| Franchise ve kurumsal müşteriler | Merkez kuralları, bayi yönetimi, lisans ve onaylar | İki şube farklı kural izleyebilir. Talebi açan kendisi onaylayamaz. |
| Ekosistem | Market, geliştirici API’si, dış kanallar, eski POS aktarımı | İptal edilen anahtar erişemez. Tekrarlanan aktarım aynı satışa ikinci kayıt açmaz. |
| Finans ve uyum | Tahsilat, faturalama ve vergi, mutabakat, gizlilik | Tutarlar kuruş düzeyinde eşleşir. Belirsiz ödeme çözülmeden tekrar çekim yapılmaz. |
| Veri ve yapay zekâ | Model yönetimi, harcama kontrolü, raporlama | Tek deneme bir kullanım üretir. Şube sınırı ve kişisel limit sağlayıcı çağrısından önce uygulanır. |
| Güvenilirlik ve güvenlik | Nöbet, kapasite, felaket kurtarma, erişim denetimi | Kesinti provası, veri geri yükleme, olay raporu ve sorumlu atanması. |
| Müşteri başarısı | Kurulum, eğitim, birinci ve ikinci seviye destek, cihaz servisi | Şube kendi panelinden kurabilir. Destek kaydı şube, sürüm, yetki süresi ve sonucu içerir. |
| Bağımsız kalite | Otomasyon, donanım laboratuvarı, saha kabulü | Derleme kimliği, test kanıtı, açık risk ve geri dönüş planı olmadan yayın önermemeli. |

Ürün sorumlusu hedefi ve kapsamı belirler. Birim sorumlusu işi geliştiriciye ve gözden geçirene ayırır. Kalite ekibi ayrı test verisiyle yeniden dener. Sürüm sorumlusu bulguları tek kararda toplar. Finansal fark, müşteri verisi sızıntısı veya tekrarlanan satış açıkken pilot durur. İşletme temsilcisi saha sonucunu ayrıca onaylar.

## Değişiklik sınırları

- Ortak API ve PostgreSQL üzerinde modüler uygulama. Abonelik, yetki, kurulum kaydı ve dış bağlantının çalışır olması birbirinden ayrılır. Şube modu kapalıyken eski veriler korunur. Şube bir üst paketin vermediği erişimi açamaz.
- Ayrı vergi mükelleflerine ait bağımsız hesaplar kendiliğinden birbirine bağlanmaz. Bugünkü merkez ve şube kapsamı aynı müşteri hesabının işletmeleridir. Hesaplar arası franchise için iki tarafın onayı, veri kapsamı, iptal ve faturalama sözleşmesi gerekir.
- Her yeni modülün bağımlılığı, fiyatı, yetkileri, veri sahibi, sürüm uyumluluğu, durdurma davranışı, destek sorumlusu ve geri alma testi tanımlanır. Şehir veya bölge bilgisi kimlik yerine kullanılmaz. İş günü şube yerel saatine göre raporlanır. Vergi, döviz ve zaman dilimi başka ülke açılmadan ayrıca sınanır.
- Merkez 30 şubeye modül alırsa 30 birim öder. Şube istisnası, erişim veya talep onayı faturayı değiştirmez. İlk ödeme için tek şube kuponu yalnız ilgili modülün tek birimine uygulanır. Şubenin ayrı kartıyla bağımsız sözleşme yapması henüz desteklenmiyor.
- Bir seferde en çok 25 şube için önizleme ve birlikte kayıt var. 30 şubede iki grubun sonuçları ayrıdır. Çakışma halinde başkasının değişikliği ezilmez. Yeni hedef, çoklu gruplarda duraklatılabilir iş ve şube başına sonuç günlüğü.
- Market kayıtları katalog sürümünü izler. Dosya indirip çalıştırmaz. Android çağrı, QR menü, Kardo ve GoPOS satış çekiminde duraklatma bağlıdır. Diğer bağlantılarda dış hizmetin durduğu ayrıca doğrulanmalıdır. Açık sipariş ve ödeme sonuçları uzlaştırılmadan yeni sürüm zorlanmaz.
- Kritik satış yolu dış yapay zekâ hizmetini beklememeli. Yapay zekâ çalışmazsa elle kurulum sürer. Ürün, fiyat ve görseller onaydan sonra yayınlanır. Şubeye sağlayıcı sırrı dağıtılmaz.
- Mobil sahip özeti için seçilen şube, hesap ve satış yetkisi sunucuda doğrulanır. Garson, kasiyer ve kurye aynı erişim sözleşmesinden yararlanabilir. Bu karar tüm yerel uygulamaların teslim edildiği anlamına gelmez.

## Sonraki kabul sırası

1. Tek şube ve iki terminalde bağlantı koparken kısmi ödeme, yeniden bağlanma ve gün sonu. Sonucu belirsiz kart çekimini sağlayıcıdan bağımsız doğrula.
2. Fiziksel Windows dokunmatik kasa, fiş ve mutfak yazıcısı, Android çağrısı, ÖKC ve ağ kesintisi. Güncelleme öncesinde yerel kuyruğu boşalt ve eski sürüme dönüşü göster.
3. GoPOS izinli anonim bir iş günü. Ürün, müşteri, iade, indirim ve tahsilat toplamları iki aktarımın ardından aynı kalmalı. Kanal iş ortaklarıyla kendi test mağazalarında ayrı ayrı kabul.
4. Yük testi için 1.000 örnek şubede ardışık istek ölçümü başlangıç değeridir. Eşzamanlı ödeme ve talep, yavaş ağ ve arka plan işleri altında gecikme, hata oranı ve kilit bekleme sürelerini ayrıca ölç.
5. Ayrı test sunucusu, ödeme sağlayıcısının deneme hesabı, şifreli uzak yedekten geri yükleme ve yetki iptal provası. İmzalı sürüm, izleme ve nöbet devri onaylandıktan sonra saha kararı.

## Dayanaklar

[Ürün karşılaştırması](rea-modul-kararlari.md) · [Franchise örnekleri](urun-franchise.md) · [Market](market-urun-stratejisi.md) · [Kriz ve destek](kriz-ve-destek.md) · [Yedek](yedekleme.md) · [Ölçek ölçümü](../apps/api/test/branch-runtime-scale.md)

[Saha](urun-saha.md) · [Müşteri deneyimi](urun-musteri-deneyimi.md) · [Entegrasyon](urun-entegrasyon.md) · [Gelir](urun-gelir.md) · [Güvenilirlik](urun-guvenilirlik.md)
