# Derinlik turu: Kiosk

**Önce:** Kiosk ekranı yalnız cihaz listesiydi; hangi kioskun çalıştığı, hangisinin sessiz kaldığı, girişlerin ne kadarının QR ile yapıldığı görünmüyordu.

**Sonra:**
- Üstte dört kart: Kiosk (kaçı şu an çalışıyor), Çevrimdışı (15 dakikadan uzun sinyal yok), QR ile giriş (son 7 gün payı), Kioskı olmayan şube (adlarıyla).
- Her eşleşmiş cihaz kartında sağlık rozeti: "Çalışıyor", "Son sinyal X önce" ya da "Hiç sinyal gelmedi".
- "Girişler nasıl yapılıyor" tablosu: şube başına QR / uygulama / yöneticinin girdiği kayıt ve QR payı.

**Nasıl:** `pages/panel/kioskInsights.ts` (kioskHealth, silentText, entryMethods, branchesWithoutKiosk). Veri mevcut `/kiosks` ve `/attendance` uçlarından gelir; API değişmedi.

**Testler:** `kioskDepth.test.tsx` (yardımcılar + ekran).
