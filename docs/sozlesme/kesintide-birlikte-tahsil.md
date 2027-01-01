# Kesintide iki hesabı birlikte alma

İnternet yokken adisyon birleştirme kapalıdır: birleştirme dönüşte düşerse hedefte fazla nakit, kaynakta açık borç kalırdı. Yerine iki hesabın nakdi tek seferde alınır. Sunucu ve göç değişmez.

## Ekran

"Böl" penceresinde "Başka hesapla" seçilir. Masalardaki ve hızlı satıştaki öteki açık hesaplar kalanlarıyla listelenir; seçilince iki kalan ve toplam görünür, nakit toplamdan alınır, para üstü bir kez hesaplanır.

## Kayıt

- Kuyruğa iki ayrı `PAY` girer, her biri kendi adisyonunun kalanı ve `expectedRemaining` değeriyle. İkisi tek yazma işleminde yazılır: biri yazılamazsa ikisi de yazılmaz.
- Para üstünün tamamı ekrandaki hesabın `tendered` alanındadır; öteki hesapta `tendered` tutara eşittir. Kasaya giren net para iki tutarın toplamıdır.
- Dönüşte biri takılırsa öteki işlenir; takılan kendi tutarıyla ödeme çakışması olarak görünür.
- Öteki hesabın fişi kasadan basılmaz, bağlantı gelince sunucu basar. Tek ortak fiş yoktur.

## Ne zaman seçilemez

Gizli hesaplar listede yoktur. Şunlar nedeniyle birlikte kapalı görünür: tutarı cihazda kesin değil (eski kopya, eksik fiyat), mutfağa gitmemiş ürün, bekleyen ya da çakışan ödeme, kişi bazlı bölünmüş hesap, paket servis, eksik kişi sayısı ya da paket üyesi, başka kasada açık.

## Ana kasa

Yalnız tek kasada ve ana kasada açıktır; ana kasaya bağlı ikinci kasada seçenek çıkmaz. Ana kasa öteki hesabı ödeme süresince ayırır: başka kasa o sırada "ödeme alınıyor" yanıtı alır. Başka kasa önce ayırdıysa ya da hesap değiştiyse iki hesaba da ödeme yazılmaz.
