# Derinlik turu: Şubeler

Şubeler sayfası yalnızca ad ve adres kartlarıydı. Çok şubeli işletme sahibi için asıl soru "hangi şubem tam kurulu, hangisinde eksik var" olduğundan her şubeye hazırlık katmanı eklendi.

## Neler eklendi
- **Kartlar:** Şube (kaç tanesinde eksik var, birden çok işletmede kaç işletme), Konumla giriş-çıkış, Personeli olan, Satış verisi gelen (her biri "tamamlayan / toplam").
- **Şube kartında hazırlık:** oran çubuğu ve madde madde durum:
  - Konum: çember tanımlı mı; değilse "Konum ekle" düzenleme penceresini açar.
  - Personel: şubeye ya da şubenin işletmesine bağlı etkin kişi sayısı (sahip hariç).
  - Satış verisi: şubeye ya da işletmeye bağlı satış kaynağı var mı, satış gelmiş mi.
  - Ciro hedefi: tanımlı mı.
  - Kiosk: bağlı cihaz (isteğe bağlı, orana sayılmaz).
  Eksik maddede ilgili sayfaya "Aç" bağlantısı.
- **Arama ve sıralama** (4+ şubede): ada göre ya da eksiği çok olan önce.

Yetkisi ya da modülü olmayan kaynak hiç sorulmaz ve madde gösterilmez; kapalı Satış modülü "eksik" sayılmaz. API değişikliği yok.

## Testler
`src/pages/panel/branchesDepth.test.tsx`: yardımcılar (kişi sayısı, maddeler, oran, sayım, sıralama) ve ekran.
