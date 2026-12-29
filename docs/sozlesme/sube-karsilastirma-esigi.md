# Şube karşılaştırmasında eşik

`GET /overview/period` isteğe bağlı `flatPct` alır (0–50 tam sayı; verilmezse 0). Haftalık satışı en çok bu yüzde kadar artan ya da düşen şube (eşik dahil) aynı kalmış sayılır.

- `trend.movers.flatPct` kullanılan eşiği geri verir. `risingCount`, `fallingCount`, `unchangedCount`, listeler, `topRiser`, `topFaller` ve özet cümlesi aynı eşiği kullanır.
- Eşik sunucuda saklanmaz: ekran seçimi hesap başına bu cihazda tutar ve her istekte gönderir.
- Geçersiz değer 400 döner. Eski sunucuda parametre reddedilir; ekran `movers.flatPct` gelmeyen yanıtta seçiciyi göstermez ve parametreyi göndermez.
