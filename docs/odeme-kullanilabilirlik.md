# Ödeme ve servis denemesi

**Karar** — Gerçek kart ve şube pilotu beklemede. Örnek verilerle çalışmaya devam edilebilir.

## Düzeltme sonrası

[Sonuçlar ve ekranlar](Kasa-Sonuclar.pdf) · [İlk ölçümler](Kasa-Raporu.pdf)

İlk 12 hata için normal başarı koşullarına geçen testler eklendi. 10 turda 6 düzenin her birinde 170 ödeme adımında görünmeyen hedef kalmadı. 180 kapanış ve 360 ödeme onayı simüle edildi. 24 ürünle 7 görünüm denendi. Yatay telefonda liste yüksekliği 6 pikselden 137 piksele çıktı. Küçük ekranlarda bazı rakamlar ve bahşiş alanı kaydırma gerektirebilir.

## İlk ölçümde korumamız gerekenler

35 TL’lik çayla kasa denemesinde 6 ayrı ekran ve giriş düzeninin her birinde nakit, kart, ikiye ve üçe bölme fişleri doğrulandı. PostgreSQL’de 24 kapanmış adisyon, 42 başarılı parça ve 840 TL eşleşti. Üçlü paylaşım 11,66 + 11,67 + 11,67 TL. Hızlı bölme tuşlarını, kalan tutarı, çift dokunma korumasını ve masa birleştirmede özet ile geri almayı koruyalım.

## Ürün sepetteyken fişe kadar işlem sayısı

| Ekran | Nakit | Kart | İki kişi | Üç kişi |
| --- | --- | --- | --- | --- |
| 1366×768 fare ve dokunma | 2 | 1 | 6 | 8 |
| 1024×768 ve 768×1024 dokunma | 2 | 1 | 6 | 8 |
| 390×844 ve 320×568 dokunma | 3 | 2 | 7 | 9 |

Telefonlarda ilk işlem adisyonu açıyor. Kaydırma sayılmadı. Tek kartta hızlı demo ayarı kullanıldı. Gerçek terminal onayı ölçülmedi.

## Düzeltmeden önce tekrarlı kullanım

Ayrı Chromium denemesinde 6 düzen × 10 tur × 3 akışta 180 kapanış ve 360 ödeme onayı simüle edildi. Tutarlar ve kapanış sayıları doğru çıktı. Her düzende 170 işlemin 320×568 ekranda 70, 390×844 ekranda 35 tanesinde hedef tam görünür veya doğrudan erişilebilir değildi. Diğer dört düzende bu sayı sıfırdı. Otomasyon gerektiğinde kaydırdı. Bu sayılar başarısız ödeme sayısı değildir.

Masa ve notlarla ilgili 17 seçili senaryo iki kez geçti. Masa birleştirme 6 dokunuş, geri alma 1 ek dokunuş, ürün notunu değiştirme 5 dokunuş aldı.

## İlk bulgular ve kabul koşulları

1. **Ödeme ekibi · yöntem güvenliği.** 60 TL kart reddinden sonra yöntem kaldırılınca yeniden deneme nakit isteği üretti. Yöntemi kalıcı kimlikle izle. Bulunamazsa açık seçim olmadan istek gönderme. Reddedilen işlem yeşil görünmesin.
2. **Kasa ekibi · giriş ve kapanış.** Ekranda 1 ve 2, ardından fiziksel Enter ile tutar 122 oldu. Diğer yöntemler menüsünde Enter iki seçim tetikledi. F9 ve rakamlar arkaya geçti. Yalnız odaktaki alan işlem yapsın. Bakiye sıfırken kapatma hatası görünür kalsın ve tekrar kapatmak ödeme oluşturmasın.
3. **Adisyon ekibi · pay kimliği.** 20 TL ödeyen Kişi 1 ile yeni 300 TL’lik Kişi 1 karıştı. Kalan toplam 400 TL doğruydu. Her yeni dağılımda bağımsız pay kimliği kullan. Eski ödeme yalnız geçmişte görünsün.
4. **Servis ekibi · ürün notu.** Pasif Kaydet tuşu Enter ile aşılabiliyor. Yazım tamamlanmadan kısmi not gidebiliyor. Kayıt sürerken Escape pencereyi kapatıyor ve hazır notlar değişebiliyor. Tek kayıt, eksiksiz metin ve sunucu yanıtıyla aynı ekran zorunlu.
5. **Tasarım ekibi · dar ekran.** 24 ürün, 5 yöntem ve bahşişle yatay telefonda listeye 6 piksel kaldı. Kalan tutar ile nakit ve kartı sabitle. Ürünlerle ödeme seçeneklerini ayrı görünümlere al. En küçük ekranda bile bir ürün satırı tam görünsün.
6. **Servis ekibi · iş akışı.** Aynı satırdaki iki çayı ayrı kişilere adetle dağıt. Boş payı kaydetmeden önce göster. Bahşişi sıfırlarken uyar. Sağ tık gerektirmeyen görünür Masa taşı işlemini dene. Birleştirme ve geri alma için kaynak ve hedef bakiyelerini tekrar kontrol et.

## Pilot öncesi kontrol

Ağ kesilmesi, banka yanıtının gecikmesi, aynı masada iki terminal ve kapanışta yeniden başlatma denemelerinde fiş, adisyon ve ödeme kayıtlarını tek tek eşleştir.

Dokunmatik Windows kasa, iPad ve telefonda garsonlarla yönlendirmesiz deneme yap. İlk denemede tamamlama, süre, yanlış dokunma ve yardım ihtiyacını ölç. Yanlış yöntem, kayıp not, mükerrer ödeme veya kuruş farkı varsa pilotu durdur.

## Tekrar çalıştırma

Depo kökünde Playwright Chromium ile `STRICT_LAYOUT=1 ROUNDS=10 node scripts/checkout-usability.cjs` ödeme bileşenlerini sahte yanıtlarla çalıştırır. Gerekirse CHROMIUM_PATH ver. 275 TL için ödeme ekranından elle kapatmaya kadar tek, ikili ve üçlü akışlarda 3, 6 ve 8 işlem ölçülür.

`POS_DEMO=local POS_MAC_DEMO=1 FIELD_DISPOSABLE=1 node scripts/pos-checkout-lab.cjs` yalnız 34190 portunda çalışan atılabilir yerel kasa ve ona bağlı deneme veritabanında kullanılmalı. Örnek işletmeler ve satışlar oluşturur. Ölçülen sürüm def31cf paketinin Linux üzerinde yerel çalıştırmasıdır. Gerçek banka, saha donanımı ve çalışan katılımı yoktur.

## İkinci turda yapılanlar

- Aynı satırdaki ürünler kişi başına adetle dağıtılabiliyor. Kaydetmeden önce paylar gösteriliyor. Boş veya sıfır değerli pay kaydedilemiyor. İki özdeş payda önce ikinci kişi ödeyebiliyor. Bölünemeyen son kuruş ödeme sırasına göre değişebilir.
- Seçilen yöntem bahşişi kabul etmiyorsa onay isteniyor. Vazgeçince bahşiş korunuyor.
- Masa planındaki **Masa taşı** düğmesiyle kaynak, hedef ve onay sırasıyla seçiliyor. Geri alma mevcut. Yetkisiz veya bağlantısız kasa bu işlemi başlatamıyor.
- İki kasa aynı adisyonu kapatmaya çalışırsa satış bir kez oluşuyor. İki ayrı adisyonda aynı işlem anahtarı kullanımı reddediliyor. Birden fazla yeni kart kaydı varsa kasa ödeme sonucunu işlem anahtarıyla doğruluyor.
- Teknik destek canlı kuyruk ile erişimi kaldırılan cihazın son bildirimini ayrı görüyor. Son rapor, ödemenin bankada gerçekleştiğini kanıtlamaz. Tekrar tahsilattan önce cihaz ve ödeme kayıtları karşılaştırılmalı.

Bu sonuçlar otomasyon ve yerel veritabanı denemelerine dayanıyor. Fiziksel cihaz, banka ve personel kabulü ayrıca yapılmalı.
