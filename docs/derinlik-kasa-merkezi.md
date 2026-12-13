# Derinlik: Kasa bağlantı merkezi

Kasa merkezi 34. aşamada zaten durum rozetleri, sayaçlar ve mutabakat tablosuyla geldi. Bu turda eksik kalan iki şey eklendi.

- **Sıradaki çekme:** bağlı kasada "Sonraki çekme 4 dk sonra" yazısı; durdurulmuş bağlantıda görünmez.
- **Mutabakat özeti:** seçili aralıkta kaç Z raporunun tuttuğu, toplam farkın yönü ("bizde Z raporundan az satış var") ve en büyük farkın günü ve şubesi.
- **Z raporu olmayan günler:** satış kaynağı olan her açık şube için, bugünden önceki günlerden Z raporu olmayanlar. Bu günler karşılaştırılamadığı için kasa göndermiyorsa elle girilmesi önerilir. En fazla 6 gün yazılır, kalanı "ve N gün daha" olarak sayılır.

Hesaplar `apps/web/src/pages/panel/posHubInsights.ts` içinde, testleri `posHubDepth.test.tsx`.
