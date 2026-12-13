# Derinlik turu: Prim ekranı

Prim ekranı yalnızca kişi listesi gösteriyordu. Bu turda yöneticinin "kim nereye yakın, dönem sonunda ne öderim" sorularına cevap veren katman eklendi.

## Neler eklendi
- **Dönem ilerlemesi:** plan kartında ve dönem gezintisinde "Dönemin %N'i geçti" çubuğu.
- **Kartlar:** hedef primde Kişi (kaç kişi kademeye ulaştı), Toplam prim (ciroya oranı ve bu hızla dönem sonu tahmini), Ödendi, Ödenecek. Puan planında Kişi, Kazanılan, Verilen ve Verilecek ödül.
- **Üst kademeye yakın / Ödüle yakın:** bir sonraki kademeye ya da ödüle %15–20 mesafede olanlar, kalan tutarla. Yanında kademe dağılımı.
- **Tablo:** sıra numarası, kişi kartına bağlantı, arama ve sıralama; açık dönemde "Bu hızla dönem sonunda" sütunu (şimdiki hızla tahmini kademe ve prim).

## Hesap
Kademe hesabı sunucudaki `evaluateTiers` ile aynıdır: ciroda sayılan tutarın %'si, adet ve fişte birim başı TL, üstüne sabit tutar; sayılan değer kademenin üst sınırında kesilir. Tahmin, dönemin %15'i geçmeden ve dönem bittikten sonra gösterilmez. Ciroya oran yalnız vardiyaya göre dağıtılan ciro primlerinde gösterilir (şube/ekip priminde satışlar her kişide tekrar sayıldığı için yanıltıcı olurdu).

## Testler
`src/pages/panel/bonusDepth.test.tsx`: yardımcılar (kademe, ilerleme, tahmin, yakınlar, dağılım, sıralama, oran) ve ekran (kartlar, yakınlar listesi, tahmin sütunu, arama, kişi kartına geçiş).
