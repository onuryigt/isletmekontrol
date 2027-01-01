# Ülke seçimi

İşletmenin ülkesi kurulumda ve İşletmeler sayfasında seçilir. Bugünkü bütün işletmeler Türkiye'dir; onlar için hiçbir şey değişmez.

- **`GET /countries`** (`BUSINESS_VIEW`): seçilebilen ülkeler ve kuralları. Kaynak `apps/api/src/businesses/countries.ts`; ekran kendi kopyasını tutmaz. Ülke adı ekranın dilinde yazılır.
- **`country`**: `PUT /onboarding/business`, `POST /businesses`, `PATCH /businesses/:id`. Listede olmayan kod 400. Gönderilmezse değişmez.
- **Saat dilimi:** ülke değişince yeni ülkeninki gelir; işletmenin dilimi önceki ülkeninkinden farklıysa (elle seçilmişse) ya da istekte `timezone` varsa dokunulmaz.
- **KDV oranları:** ürün, seçenek, KDV grubu ve kasada elle yazılan ürün bu oranları önerir. `GET /pos/menu` içinde `taxRates` ve `defaultTaxBp`. Oran yazılmadan açılan ürün Türkiye'de %10, öteki ülkelerde genel oranla açılır. Var olan ürünün oranı ülke değişince değişmez; ekran söyler.
- **Vergi numarası:** biçimi ülkeye göre denetlenir, uymuyorsa uyarılır, kaydı engellemez. Vergi dairesi ve şirket türü yalnız Türkiye'de sorulur; başka ülke seçilince silinir.

**Sınırlar:** Para birimi kuralı aynıdır: işletme yalnız Türk lirasıyla açılır. e-Fatura, e-Arşiv, yazarkasa, vergi takvimi ve hesap planı Türkiye'ye göredir. Ekran ilk ikisini seçim anında söyler.

**Oranların kaynağı** (1 Ocak 2027'de bakıldı): AB ülkeleri için eurofiscalis.com ve easytax.co tabloları, Sırbistan, Birleşik Krallık ve Özbekistan için trykintsugi.com, Azerbaycan için lookuptax.com. Azerbaycan'ın oranı tek kaynaktandır, vergi numarası biçimi bir kaynaktan doğrulanmadı. Oran değişirse `countries.ts` güncellenir.
