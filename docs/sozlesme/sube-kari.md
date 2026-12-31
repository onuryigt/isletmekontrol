# Şube şube tahmini kâr

`GET /finance/reports/profit?groupBy=branch&from=…&to=…&businessId=…&spread=…` · `FINANCE_VIEW` · yalnız okur, göç yok. Toplam (`total`), kapsam, tarih sınırı ve para birimi kuralı aynı uçtaki gün ve ay dökümüyle aynıdır. `…/profit/export` aynı satırları dosya verir.

| Alan | Anlamı |
|---|---|
| `rows[].key`, `label` | Şube kimliği ve adı; iki işletmede aynı ad varsa işletme adıyla. En kârlı şube önce. Arşivdeki şube ancak dönemde kaydı varsa gelir |
| `rows[].staffCost`, `staffStatus` | `OK`; `INCOMPLETE`: şubede çalışmış birinin ücreti girilmemiş; `EXCLUDED`: maliyet okunamadı (`staffCost` boş) |
| `rows[].marginPct` | Yalnız `staffStatus: OK` ise; eksik maliyetle marj yazılmaz |
| `rows[].hasRevenue` | Dönemde ciro kaydı var |
| `previous`, `rows[].previousProfit` | Kıyas dönemi ([kural](kar-neden-degisti.md)) ve o dönemin kârı. O dönemde cirosu olmayan ya da personel maliyeti bir yanda bilinmeyen veya eksik olan şubede boş |
| `rows[].unevenFixedCosts` | Dönem ayın 1'inde başlamıyor, `spread` kapalı ve sabit maliyet iki dönemde farklı: aylık kira yalnız bir yana düşmüş olabilir. Ekran ve dosya bunu söyler |

**Ekran:** Gider ve kasa raporları, Tahmini kâr, "Şube". Birden çok şube görülüyor ve şube süzülmemişse çıkar. Zarar eden şubeler üstte yazılır; gideri girilmemiş şubenin satırında bu söylenir. Farka dokununca o şubenin "Kâr neden değişti?" penceresi açılır.

**Sınır:** merkezin ortak giderleri şubelere dağıtılmaz; gider hangi şubeye girildiyse ondadır.

**Asistan:** "Hangi şube zarar ediyor?", "En kârlı şube hangisi?" gibi sorular (`branch_profit`) aynı hesapla, kredi harcamadan yanıtlanır. Ayın 1'inde başlamayan dönemde sabit maliyetler günlere yayılır. Gideri ya da personel maliyeti eksik şubeler adıyla söylenir. Personel grubu verilmemiş dış bağlantıda personel maliyeti hiç okunmaz.
