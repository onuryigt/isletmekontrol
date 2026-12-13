# Derinlik turu: İşletmeler

**Önce:** İşletme kartı ad, sektör, şube sayısı ve varsa vergi satırından ibaretti. Fatura kesmek için gereken bilgilerin eksik olup olmadığı görünmüyordu; vergi numarası hiç denetlenmiyordu.

**Sonra:**
- Dört özet kart: İşletme (sektörler), Şube (işletme başına), Ekip (sahip dışındaki etkin kişiler), Fatura bilgisi (kaç işletmede tam, eksik olanların adı).
- Her kartta ekip sayısı, şube adları (Şubeler sayfasına bağlantı) ve fatura bilgisi denetim listesi: ticari unvan, vergi dairesi, vergi numarası. Eksik varsa "Eksikleri tamamla" düzenleme penceresini açar.
- Formda vergi numarası denetimi: 10 hanede VKN, 11 hanede T.C. kimlik kontrol hanesi; hatalıysa anında uyarı (kaydı engellemez).

**Nasıl:** `pages/panel/businessInsights.ts` (isValidVkn, isValidTckn, taxNumberProblem, invoiceReadiness, businessStaff). Mevcut `/businesses`, `/branches`, `/members` verisi; API değişmedi.

**Testler:** `businessesDepth.test.tsx`.
