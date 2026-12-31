# Vardiya planında fazla ve eksik saatler

Yalnız ekran hesabıdır (`apps/web/src/lib/shiftBalance.ts`); yeni uç yoktur. `days[].previousPlanned`: önceki günün vardiyası yazılmış mı. Girdi `GET /shifts/week-summary` yanıtıdır: `days[].coverage` (saat başına plandaki kişi) ve `days[].expectedHours` (son dört haftanın aynı günlerinde o saatin ortalama cirosu). Satış yetkisi (`SALES_VIEW`) olmayan kişide görünmez.

**Ölçü haftanın kendisidir.** Satış beklenen ve planda kişi olan saatlerin beklenen cirosu, aynı saatlerin kişi saatine bölünür: bir kişinin bir saatte ortalama taşıdığı iş. Bir saatte gereken kişi = beklenen ciro ÷ bu ortalama.

| Tür | Ne zaman söylenir |
|---|---|
| `OVER` | Plandaki kişi, yukarı yuvarlanmış ihtiyaçtan (en az 1) fazla ve bu en az iki saat sürüyor |
| `SHORT` | İhtiyaç, plandaki kişiden en az bir tam kişi fazla ve bu en az iki saat sürüyor |
| `EMPTY` | Planda kimse yok, beklenen iş bir kişinin dörtte birinden az değil; tek saat de söylenir |

- Bloktaki kişi sayısı, blok boyunca görülen en az fazla ya da eksiktir.
- Geçmiş günler, planı hiç yazılmamış gün ve ikiden az geçmiş günü olan gün söylenmez.
- Bugünün satışı ortalamaya girmez: gün bitmeden yarım satış tam gün sayılmaz.
- Pazar gecesi başlayan vardiya pazartesinin ilk saatlerinde görünür, haftanın toplamına girmez. Önceki günün planı yazılmadıysa gece yarısından sonra süren satış için "kimse yok" denmez.
- Fazla sürenin tutarı, planın ortalama saat maliyetiyle hesaplanır; maliyet yetkisi yoksa ya da ücreti eksik kişi varsa yazılmaz.

**Sınır:** ölçü görecelidir; bütün hafta aynı ölçüde kalabalık ya da az kişiliyse bunu göstermez. Görev ayrımı (mutfak, salon), hazırlık ve kapanış işi, kadro kuralındaki en az kişi hesapta yoktur; ekranda yazar. Ekran yalnız gösterir, plana dokunmaz.
