# Derinlik turu: Raporlar

Raporlar ekranı (`/panel/raporlar`) düz tablodan karar veren bir ekrana çevrildi. Sunucu tarafı değişmedi; hesaplar
`apps/web/src/pages/panel/reportInsights.ts` içinde saf işlevler.

- **Hazır aralıklar:** Bu hafta, Geçen hafta, Bu ay, Geçen ay, Son 30 gün, Bu yıl. Elle seçilen tarih bunlardan birine
  denk gelirse o çip seçili görünür.
- **Önceki dönemle karşılaştırma:** aynı uzunluktaki bir önceki aralık ayrıca istenir; kartlarda yüzde ya da puan farkı
  çıkar (artışın iyi mi kötü mü olduğu rengi belirler: geç kalma artışı kırmızı, dakiklik artışı yeşil).
- **Özet kartları (sekmeye göre):**
  - Mesai: net çalışılan, planlanan ve gerçekleşme yüzdesi, fark, çalışan kişi, kontrol edilecek kayıt.
  - Geç kalma: dakiklik yüzdesi, geç kalma (toplam dakika), gelmedi, erken çıkış, izinli vardiya.
  - İzin: onaylı gün, izin kullanan, bekleyen talep, reddedilen, en çok kullanılan tür.
  - Görev: tamamlanma, verilen, geç tamamlanan, açık, süresi geçen.
- **Öne çıkanlar:** planın en çok altında/üstünde çalışan, çıkışı yapılmamış kayıtlar, en çok geç kalan, gelmeyen,
  erken çıkan, kusursuz devam, en çok izin, bekleyen talepler, tamamlanması düşük / süresi geçen görevler.
  Tek kişiyi anlatan satırda kişi kartına geçiş düğmesi var.
- **Tablolar:** her sütun başlığına basınca sıralanır; 5'ten fazla satırda kişi/şube araması; gerçekleşme, dakiklik ve
  tamamlanma sütunlarında çubuk + renkli yüzde; açık kayıt, bekleyen, süresi geçen rozetle. Kişi satırına basınca
  personel kartı açılır (MEMBER_VIEW yoksa satır bağlantı olmaz).
- **Diğer raporlar:** Puantaj, Personel maliyeti, Satışlar, Prim ve hedef, Gün sonu sayım kısayolları; her biri kendi
  izniyle görünür.

Testler: `reports.test.tsx` (12).
