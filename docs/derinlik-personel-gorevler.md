# Derinlik: Personel uygulaması — Görevlerim

**Önce:** Görevler eklenme sırasıyla listeleniyordu; hangisinin gecikmiş, hangisinin bugün bitmesi gerektiği kartta görünmüyordu, kontrol listesinin ne kadarının yapıldığı da belli değildi.

**Sonra:**
- Sayfanın başında tek satır özet: açık görev, gecikmiş, bugün bitmeli, bugün tamamlanan.
- Açık görevler aciliyete göre sıralanır: gecikmiş → bugün → sonra → tarihsiz.
- Her kartta son tarihin yanında kalan süre ("40 dk kaldı", "2 sa gecikti"), renkli.
- Kontrol listesi bitmemiş görevde ilerleme çubuğu ve "Kontrol listesi: 1 / 2".

**Nasıl:** `pages/staff/myTaskInsights.ts` (urgencyOf, sortByUrgency, taskCounts, dueText); `MyTasksPage.tsx` kart ve özet. API değişmedi.

**Testler:** `myTasksDepth.test.tsx` (yardımcılar + ekran). Web: 441/441, tsc temiz, vite build tamam.
