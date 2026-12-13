# Derinlik: Abonelik

Önce: Durum kartı dönemi, şube sayısını ve kartı satır satır yazıyordu; ödemeler tablosunun özeti yoktu.

Sonra:
- **Dönem ilerlemesi:** ücretli dönemin kaçıncı gününde olunduğu ve yenilemeye (iptal edildiyse bitişe) kaç gün kaldığı, ince bir çubukla.
- **Şube kullanımı:** etkin şube / şube hakkı çubuğu; boşta kalan hak, hakkın dolduğu ya da aşıldığı durumda kısa açıklama.
- **Ödeme özeti:** bu yıl alınan ödemelerin sayısı ve KDV dahil toplamı, son 90 günde alınamayan ödemeler, faturası henüz kesilmemiş ödemeler. Kart doğrulama çekimleri sayılmaz.

Hesaplar `apps/web/src/pages/panel/billingInsights.ts` içinde, testleri `billingDepth.test.tsx`.
