# Derinlik turu: Vardiya talepleri ve Açık vardiyalar

İki ekran da yalnızca kart listesiydi. Bu turda yöneticinin "neyi hemen karara bağlamalıyım, vardiyalar doluyor mu, kim sürekli talep ediyor / kim açık vardiya alıyor" sorularına cevap veren katman eklendi.

## Vardiya talepleri
- **Kartlar:** Onayınızı bekleyen (kaçı 24 saat içinde kendiliğinden kapanacak), Başka onayda (iş arkadaşı ya da diğer şube), Onay oranı (son 30 gün onay/ret), Karar süresi (talepten karara ortanca; karar verilmeden kapanan varsa uyarır).
- **Acil rozeti:** 24 saat içinde kendiliğinden kapanacak açık talepte "N sa içinde kapanır"; acil olanlar listede öne alınır.
- **Süzgeç:** tür çipleri (Saat değişikliği / Takas / Devir, sayılarıyla) ve "Kişi ya da şube ara".
- **Kişi kartı:** her talepte talep edenin kişi kartına bağlantı.
- **Kim ne sıklıkla talep ediyor:** açık + son 30 gün; talep, açık, onaylanan, reddedilen, süresi dolan.

## Açık vardiyalar
- **Kartlar:** Açık vardiya (kaçı 48 saat içinde başlıyor ve başvuranı yok), Seçim bekleyen, Doldurma oranı (son 30 gün verilen / boş kalan; kaldırılanlar sayılmaz), Doldurma süresi (yayından seçime ortanca, vardiya başına ortalama başvuru).
- **Risk rozeti:** 48 saat içinde başlayan açık vardiyada "N sa sonra başlıyor", başvuran yoksa kırmızı "başvuran yok".
- **Sıra:** açıklar en yakın başlayan önce.
- **Başvuran adı** kişi kartına gider.
- **Kim açık vardiya alıyor:** başvuru ve aldığı vardiya sayısı.

Sonuçlanan liste artık her zaman çekiliyor (özet kartları için); API değişikliği yok.

## Testler
`src/pages/panel/shiftMarketDepth.test.tsx`: iki sayfanın yardımcıları ve ekranları. Ayrıca `workforce.test.tsx` içindeki vardiya planı testinin tam koşudaki zaman aşımı oynaklığı giderildi.
