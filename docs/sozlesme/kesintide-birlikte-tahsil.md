# Kesintide iki hesabı birlikte alma

İnternet yokken adisyon birleştirme kapalıdır: birleştirme dönüşte düşerse hedefte fazla nakit, kaynakta açık borç kalırdı. Yerine iki hesabın nakdi tek seferde alınır. Sunucu ve göç değişmez.

## Ekran

"Böl" penceresinde "Başka hesapla" seçilir. Masalardaki ve hızlı satıştaki öteki açık hesaplar kalanlarıyla listelenir; seçilince iki kalan ve toplam görünür, nakit toplamdan alınır, para üstü bir kez hesaplanır.

## Kayıt

- Kuyruğa iki ayrı `PAY` girer, her biri kendi adisyonunun kalanı ve `expectedRemaining` değeriyle. İkisi tek yazma işleminde yazılır: biri yazılamazsa ikisi de yazılmaz.
- Para üstünün tamamı ekrandaki hesabın `tendered` alanındadır; öteki hesapta `tendered` tutara eşittir. Kasaya giren net para iki tutarın toplamıdır.
- Dönüşte biri takılırsa öteki işlenir; takılan kendi tutarıyla ödeme çakışması olarak görünür.
- Onaydan sonra bağlantının gelmesi ödemeyi durdurmaz; yalnız öteki hesap değiştiyse ya da ödemesi belirsizleştiyse iki ödeme de yazılmaz. Nakit alındıktan sonra durursa yazı toplamı ve iki hesabın adını söyler.
- Fiş basılırken iki hesap için de kendi tutarıyla yarım ödeme kaydı tutulur; kasa o anda kapanırsa ikisi de kontrol listesinde kalır.
- Öteki hesabın fişi kasadan basılmaz; kapanış fişi açıksa bağlantı gelince sunucu basar. Tek ortak fiş yoktur.
- Çekmece bir kez, ekrandaki hesapla açılır: öteki ödeme `localPrinted: ['DRAWER']` taşır, dönüşte sunucu bir daha açmaz; kapanış fişi etkilenmez.
- Ekrandaki hesap sunucuda reddedilirse bildirim nedenle birlikte öteki hesabın alındığını ve para üstünü söyler.
- Ödeme ekranı alınan nakdin tamamını ve öteki hesabı adıyla gösterir.
- Nakit sınırı her hesapta ayrı bakılır; kuyrukta bekleyen nakit de sayılır.

## Ne zaman seçilemez

Gizli hesaplar listede yoktur. Şunlar nedeniyle birlikte kapalı görünür: tutarı cihazda kesin değil (eski kopya, eksik fiyat), mutfağa gitmemiş ürün, bekleyen ya da çakışan ödeme, sonucu belirsiz ödeme (yanıtı kaybolan ya da fişi yarım kalan), kişi bazlı bölünmüş hesap, paket servis, eksik kişi sayısı ya da paket üyesi, başka kasada açık. Sadakat müşterili hesapta müşteriye kapalı nakit yöntemi çıkmaz.

## Ana kasa

Yalnız tek kasada ve ana kasada açıktır; ana kasaya bağlı ikinci kasada seçenek çıkmaz. Ana kasa öteki hesabı ödeme süresince ayırır: başka kasa o sırada "ödeme alınıyor" yanıtı alır. Başka kasa önce ayırdıysa ya da hesap değiştiyse iki hesaba da ödeme yazılmaz.
