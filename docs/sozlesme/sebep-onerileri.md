# Sebep listesi önerileri

`GET /pos/ops/reasons/suggestions?businessId=` (`POS_MANAGE`). Panelde İşlem kuralları, Sebepler sekmesinin üstünde görünür; söylenecek bir şey yoksa çizilmez. `GET /pos/ops` yanıtındaki `reasonSuggestions: true` sunucunun bu ucu tanıdığını söyler.

```json
{ "days": 90, "suggestions": [{ "kind": "VOID", "text": "yanlış masa", "uses": 14, "days": 9 }], "unused": [{ "id": "…", "kind": "TREAT", "name": "Gecikme telafisi" }] }
```

- `suggestions`: kasada "Diğer" seçilip elle yazılan açıklamalar. En az 5 ayrı adisyonda ve 3 ayrı günde yazılmış olmalı; tür başına en çok 5. Büyük küçük harf, Türkçe harf ve sondaki noktalama ayrılmaz.
- "Diğer" diye başlayan sebepler ile "Başka sebep", "Açıklama yaz", "Sebebi yazın" gibi adlar serbest sebep sayılır; "Başka masaya taşındı" sayılmaz.
- Adı belli bir sebebin açıklaması, panelden ve uygulamadan yapılan işlem, paket iptali (sebebi listeden seçilir), sistemin yazdığı "Adisyon notu", telefon numarası ve yalnız işlemin adını söyleyen yazı ("iptal") önerilmez. Listede ya da arşivde aynı adlı sebep varsa önerilmez.
- Ödenmez ve ödeme yöntemi düzeltmede açıklama olay kaydında durmaz; bu işlemlerden öneri çıkmaz.
- `unused`: 90 gündür seçilmeyen ve değişmeyen sebepler. Tür en az 30 adisyonda kullanılmış olmalı. "Diğer" ve açıklama isteyen sebep söylenmez; türün bütün sebepleri seçilmemişse hiçbiri söylenmez. Zayi sebepleri stok kayıtlarında da kullanıldığı için söylenmez.

`POST /pos/ops/reasons` gövdesinde `keepDefaults: true`: türün açık sebebi yoksa önce hazır liste yazılır (arşivdeki aynı adlı kayıt açılır), sonra yeni sebep eklenir. Gönderilmezse eski davranış sürer: ilk eklenen sebep hazır listenin yerine geçer.
