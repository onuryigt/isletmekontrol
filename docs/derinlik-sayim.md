# Derinlik turu: Gün sonu sayım

Yalnız web tarafı değişti; rapor sunucudan aynı geliyor (sayımlar kalemleriyle birlikte).

## Eklenenler

- **Hazır aralıklar:** Bugün, Dün, Son 7 gün, Bu hafta, Geçen hafta, Bu ay.
- **Sayımı girilmemiş günler:** şablonu olan şubelerde dünden geriye sayım girilmemiş günler. Bugün sayılmaz; şubesiz şablon işletmenin bütün şubelerine geçer. "Sayım" kartında "N gün sayılmadı" rozeti. Şablon listesi alınamazsa kart çıkmaz.
- **Tekrarlayan farklar:** aynı şubede iki ya da daha çok sayımda farklı çıkan kalemler, kaç sayımın kaçında farklı çıktığı ve toplam fark. Geçersiz sayılan sayımlar hesaba girmez.
- **Sayımlar tablosu:** "Farklı kalemler" sütunu; şube, sayım adı, kişi ya da kalem adında arama.
- **Sayan kişiye göre:** kaç sayım, kaçı farklı, toplam nakit farkı (birden çok kişi varsa).

## Yardımcılar

`countInsights.ts`: `repeatedDifferences`, `byCounter`, `missingCounts`, `filterSessions`, `flaggedNames`. `CountsPage.tsx`: `missingDaysText`.

## Testler

`countsDepth.test.tsx`: 5 test. Eski `counts.test.tsx` değişmeden geçiyor.
