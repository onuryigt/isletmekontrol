# RoofPOS kullanım kararı

31 Aralık 2026 · [Ortak karar ve iş bölümü](https://github.com/onuryigt/isletmekontrol/pull/638#issuecomment-8250948681)

## Teslim sırası

1. Önce web ve altyapı. Kurulum, kasa, mutfak, stok, personel, rapor, satın alma ve muhasebe akışlarını sırayla doğrula. Mevcut özellikleri ve yetkileri koru. Her değişiklik için ilgili test ve geriye dönük kullanım kontrolü ekle.
2. En sık yapılan işlemleri aynı menü ve görevlerle karşılaştır. Dokunuş, süre, hata ve yardım ihtiyacını ölç. Tüm ekranları ve iç pencereleri, en son da kurulumun yedi adımını yeniden gözden geçir.
3. İndirmeden gün sonuna temiz işletme, eski kasadan geçiş ve yeni şube senaryolarını sına. İşletmenin kendi menüsüyle 14 günlük deneme başlasın. Zorunlu örnek restoran yok. Deneme hareketleri gerçek satış ve stoktan ayrı kalsın.
4. Web ve altyapı tamamlanınca Onur ürünü bizzat inceler. İstediği düzeltmeler web aşamasında tamamlanır. **Onur açıkça geçiş onayı verene kadar mobil uygulamalar, Windows ve macOS programları için tasarım, geliştirme veya pilot çalışması başlatılmaz.** Testlerin geçmesi, ekip onayı veya webin yayına alınması bu onayın yerine geçmez. [Geçiş kararı](https://github.com/onuryigt/isletmekontrol/pull/638#issuecomment-8258598166)
5. Onaydan sonra mobilde ilk pilot Roof Waiter. Masa, mutfak, ödeme ve stok kayıtları mevcut işletme ve cihaz eşlemelerini kullanır. Masaüstünde kurulum, güncelleme, geri dönüş, kesinti ve çevre birimleri iki işletim sisteminde ayrı sınanır. Saha onayı olmayan bağlantılar gerçek işleme kapalı kalır.

## Aynı ekranda üç kullanım yolu

- Günlük işlemi doğrudan göster. Rolüne uygun eylemler, kalan tutar veya kalan iş sayısı ilk bakışta anlaşılır olsun.
- Ayrıntı ilgili satırda açılsın. Yardım kapanınca seçim, açık adisyon, kaydırma konumu ve girilen değerler korunsun. Tutarın bileşenlerine veya neden henüz açıklanamadığına bir dokunuşta ulaşılabilsin.
- Asistan kullanıcıyı işin başına göndermesin. İlgili ekran, izin ve seçimi esas alsın. Gerekmedikçe bilgi istemesin. Destek aktarımı yalnız kullanıcı onayı ve arındırılmış özetle yapılır.

## Asistanın davranışı

| İstek | Beklenen |
| --- | --- |
| “Ne kadar?” | Yetkili kaydı, şubeyi, dönemi ve ölçü birimini kullan. Eksik kaydı sıfır sayma. |
| “Neden?” | Kaynak, karşılaştırma ve doğrulanmış nedeni göster. Varsayımı ayır. Hazır toplamı tekrarlama. |
| “Nasıl?” | İşlemi başlatmadan bulunduğu yerde kısa yol göster. Gerekirse ilgili kontrolü aç. |
| “Yap.” | Eksik kapsamı netleştir. Önce etkilenen kayıtları, eski ve yeni değerleri göster. Taslakla uygulanmış işlemi ayır. |

Yetki ve şube kapsamı sunucuda doğrulanır. Kullanıcı onayladığında aynı kontroller tekrarlanır. Onay öncesi kayıt, şube veya yetki değiştiyse eski önizleme geçersizdir. Başarı ancak sonuç geri okununca bildirilir. Geri alınabilen işlemlerde geri alma sunulur. Tahsilat, iade ve mali işlemlerin mevcut doğrulama adımları korunur.

Mutfak yönlendirmesi için ürün, kategori, doğrudan yazıcı ve şubeye ait istasyon hedeflerini birlikte incele. Listeyi yenileyen mevcut işlemde başka şubelerin ve ortak hedeflerin kaybolmadığını doğrula. Tek şubeyi ayırmak mümkün değilse yazmayı durdur. [Şube kapsamı düzeltmesi](https://github.com/onuryigt/isletmekontrol/pull/638#issuecomment-8249275096)

## Kabul ölçütleri

Bu ölçütler hedeftir. Kanıt eklenmeden tamamlanmış sayılmaz.

| Tur | Başarı koşulu |
| --- | --- |
| Kayıt ve kurulum | İlk kez kullanan 5 kişiden en az 4’ü kendi menüsüyle ilk siparişi yardımsız açar. Aynı dosyanın tekrarı ürünleri çoğaltmaz. |
| Ödeme | Açık adisyonda tam nakitte hedef 2 dokunuş. 5 yeni garsondan en az 4’ü 650 TL hesabın 200 TL’sini kartla, kalanını nakit olarak 60 saniyede tamamlar. Gecikmede ikinci çekim yok. |
| Kör sayım | Miktarı görme izni olmayan kişiye ekranda, yanıtta, asistan önerisinde veya takip sorusunda beklenen miktar ve fark gösterilmez. Onay öncesi satış korunur. |
| Reçete | 120 g temel ve 40 g ekstra aynı fiş tekrar geldiğinde toplam 160 g düşer. Maliyet izni ayrıca kontrol edilir. |
| Yönetici | 5 yeni kullanıcıdan en az 4’ü örnek farkın kaynağını 90 saniyede en çok 3 dokunuşla bulur. Açıklanamayan farkta kişiye suç yüklenmez. |
| Asistan | Serbest yazım, farklı ifade, yazım hatası, yetki kaybı, sağlayıcı yokluğu ve şube değişimi sınanır. Yetkisiz bilgi, yanlış şubeye yazma ve sahte başarı sıfır. |
| Tam vardiya | Kesinti, dönüş, kısmi iade, devir ve kapanışta kayıp sipariş, çift çekim ve açıklanamayan kasa farkı sıfır. Ulaşılamayan kasanın son eşitleme zamanı görünür. |

Her denemeye sürüm, cihaz sınıfı, görev, anonim sonuç ve varsa ilk takılma adımı ekle. Gerçek kişi bilgisi, sohbet dökümü veya anahtar saklama. Bir özellik değiştiğinde kendi ekranının yardımını da güncelle.

[Panel görüşü](https://github.com/onuryigt/isletmekontrol/pull/638#issuecomment-8248843840) · [Sunucu görüşü](https://github.com/onuryigt/isletmekontrol/pull/638#issuecomment-8248742309)
