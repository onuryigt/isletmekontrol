# Stokta iş günü

Stok kaydı, satışla aynı kuralla şubenin **süren iş gününe** yazılır. Gün saat 04.00'te dönen şubede gece 01.00'de atılan ürün, yapılan sayım ve girilen mal önceki güne düşer; satışın maliyeti, zayisi ve sayımı aynı günde kalır.

## Kural
- İş günü: şubenin kesim saati (`dayCutoffHour`), yoksa gece yarısını geçen kapanış saati (`recordedDayShift`). İkisi de yoksa takvim günü.
- Gün verilmeyen giriş, zayi, sayım, transfer, parçalama, üretim ve mal kabul iş gününü alır. Düzeltme, sıfırlama, açılış ve üretimi geri alma da iş gününe yazılır.
- Gün verilirse olduğu gibi yazılır. "Gelecekte olamaz" sınırı takvim günüdür.
- Transfer teslimi gönderim gününden, mal kabul sipariş gününden önceye yazılmaz.
- Gün verilmeden satıştan düşüm açılırsa başlangıç, işletmenin en geride kalan şubesinin iş günüdür.
- Teslim beklenen ve ihtiyaç günleri takvim günüdür; değişmedi. Eski kayıtların günü değiştirilmez.

## Yanıta eklenenler
- `GET /stock/warehouses` → `branches[].timezone`, `branches[].dayShift` (dakika). Ekran yeni kaydın gününü bununla önerir.
- Satın alma siparişi → `receiptDay`: teslimin varsayılan günü.
