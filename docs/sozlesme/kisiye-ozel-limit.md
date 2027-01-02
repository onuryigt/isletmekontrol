# Kişiye özel limit

Karşılanan eksik: isletme-6.

- `GET /pos/ops` yanıtında `memberLimits: [{ membershipId, name, roleId, roleName, limit | null }]`: işletmenin en az bir şubesinde satış yapan ve orada onaycı olmayan kişiler. Alan yoksa sunucu eskidir, bölüm çizilmez.
- `PUT /pos/ops/member-limits` `{ businessId, membershipId, maxDiscountPercent, maxDiscountAmount, maxTreatDaily, maxVoidCountDaily, maxVoidAmountDaily, maxPriceDropPercent }` (`POS_MANAGE`). Tek kişinin kaydıdır. Gönderilmeyen ya da `null` alan rolün limitini kullanır; hepsi boşsa kayıt kalkar. Onaycı, hesap sahibi ve satış yapmayan kişide 400 `POS_LIMIT_MEMBER`.
- Dolu alan rolün limitinin yerine geçer: gevşetir ya da sıkılaştırır. 0 geçerlidir, o işlem hep onay ister.
- Kasanın `GET /pos/terminal/ops` yanıtındaki `limit` birleşmiş sonuçtur; ekran ayrı kural bilmez. Onay isteğinin açıklaması "Kişi limiti" ya da "Rol limiti" diye başlar.
- Kişinin rolü değişirse kişisel limiti kalır, boş alanları yeni rolden okunur.
