# Son gününe kadar bitmeyecek partiler: ekran sözleşmesi

`GET /stock/lots/leftover?businessId=…&branchId=…` (ikisi de isteğe bağlı). Yetki `STOCK_VIEW`; kişi yalnız gördüğü şubeleri alır. Yalnız okur.

```json
{
  "today": "2026-12-31", "horizonDays": 60, "value": 5000, "unknown": 1,
  "items": [{
    "id": "…", "lotNo": "P-1", "expiryDate": "2027-01-04", "daysLeft": 4,
    "product": { "id": "…", "name": "Peynir", "code": "…", "unit": "kg", "unitId": "…" },
    "warehouse": { "id": "…", "name": "Ana depo" }, "branch": { "id": "…", "name": "Merkez" },
    "remaining": 10, "leftover": 5, "value": 5000, "perDay": 1, "neededPerDay": 2,
    "moveTo": { "branch": { "id": "…", "name": "Kadıköy" }, "quantity": 5, "perDay": 3 }
  }]
}
```

- **Hız** (`perDay`): şubenin satın alma ayarındaki geçmiş gün (yoksa 28) boyunca satış ve transfer çıkışı, günlük ortalama. Zayi katılmaz: atılan mal kullanım değildir.
- **Kalan** (`leftover`): kullanım, son günü en yakın partiden başlayarak dağıtılır; bugün ve son gün kullanım günüdür. Partinin onda birinden azı kalıyorsa yazılmaz. Son gününe 60 günden çok olan, tarihi olmayan ya da geçen, geri çağrılan ve karantinadaki parti hesaba girmez.
- **Gereken hız** (`neededPerDay`): bu parti ile ondan önce bitecek olanların son gününe yetişmesi için günlük kullanım.
- **Bilinmeyen** (`unknown`): hızı güvenilir bilinmeyen ürün sayısı (kayıt az, üretimde kullanılıyor, satış stoktan düşmemiş, depo aktarımı var). Bu ürünlerde sayı uydurulmaz.
- **Şube önerisi** (`moveTo`): aynı işletmede, kişinin gördüğü şubelerden, elindeki stoğu ve kendisine hazırlanan ya da yoldaki sevkiyatı bitirdikten sonra kalanın en az dörtte birini son günden önce kullanabilecek olan. Sevkte en az kalan gün (`minShipDays`) tutmuyorsa ya da parti bugün bitiyorsa boştur. Şubenin boş yeri bir kez dağıtılır: son günü yakın partiye önerilen miktar, sonraki partilerin önerisinden düşülür.
- `value` son alış maliyetiyledir, kuruş.

Ekran: Partiler sekmesinde liste üstünde bölüm. "Transferi hazırla" transfer penceresini depo, hedef şube, ürün ve miktar dolu açar; kaydı kişi yapar.
