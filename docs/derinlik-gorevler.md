# Derinlik turu: Görevler

**Önce:** Görevler ekranı açık görevleri düz bir kart ızgarası olarak gösteriyordu. Neyin geciktiği, bugün neyin bitmesi gerektiği, kimde ne kadar iş biriktiği görünmüyordu; tamamlananlar tek bir yığındı.

**Sonra:**
- **Dört kutucuk:** Açık görev (son zamanı olmayanların sayısıyla), Süresi geçen (en eskisinin ne kadar geciktiği), Bugün bitmesi gereken (bugün tamamlananla), Son 7 günde biten (zamanında bitme oranı, geç bitenlerin sayısı).
- **Son zamana göre gruplar:** Süresi geçti / Bugün / Bu hafta / Daha sonra / Son zamanı yok. Her grupta sayı; gecikenler kırmızı, bugünkiler turuncu rozetle.
- **Kartın altındaki satır:** kontrol listesi ilerlemesi (ör. 1/2 madde, çubukla), gecikme süresi ("1 gün gecikti"), tamamlananlarda kimin tamamladığı ve zamanında mı yoksa ne kadar geç mi bittiği.
- **Kimde ne var:** kişiye göre açık, geciken ve 7 günde biten görevler; şubeye verilenler ayrı satır. Satıra basınca kişi kartı açılır (Kişileri görme yetkisi olanlarda).
- **Süzgeç:** kime (herkes / şubedeki herkese verilen / kişi) ve arama (başlık, açıklama, kontrol listesi maddesi, kişi, şube).
- **Tamamlanan sekmesi:** güne göre (Bugün, Dün, tarih) gruplar; her günün kaç görevi geç bitti.

**Nasıl:** Yalnız web. Ekran açık görevleri ve son 7 günde bitenleri tek istekle (`GET /tasks`) alır; Tamamlanan sekmesi daha eski kayıtlar için `status=DONE` ister. Hesaplar `pages/panel/taskInsights.ts` içindeki saf fonksiyonlarda.

**Testler:** `pages/panel/tasks.test.tsx` (9 test: yardımcılar + ekran). Mevcut görev testleri (ekleme, fotoğraf, tekrarlı) değişmeden geçiyor.
