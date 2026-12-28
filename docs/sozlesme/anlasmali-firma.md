# Anlaşmalı şirket ek alanları: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Göç: `20270301280300_anlasmali_firma`. Alanlar yanıtta varsa sunucu destekliyor demektir.

## Şirket (`/finance/corporate/companies`)

| Alan | Anlamı |
|---|---|
| `maxEmployees` | Etkin çalışan sınırı, 1-5000; `null` sınırsız |
| `maxPerMeal` | Bir adisyonda çalışan başına şirkete yazılabilecek en çok tutar (kuruş); `null` sınırsız. Karşılama türü ne olursa olsun geçerlidir, "Karşılamıyor/tamamı" seçiliyken de |
| `earnPoints` | Kapalıysa şirketin ödediği pay müşteriye puan ya da damga kazandırmaz, çalışanın kendi ödediği kazandırır. Varsayılan açık |

- Sınırı aşan ekleme ve etkinleştirme `409 CORPORATE_EMPLOYEE_LIMIT` (`maxEmployees`). Sınır düşürülünce var olan çalışan kesilmez; `activeEmployees > maxEmployees` ise uyarı gösterin.
- Kasada `POST /pos/corporate/lookup` yanıtındaki `companyShare` ve `employeeShare` sınırı hesaba katmıştır; `company.maxPerMeal` nedenini yazmak içindir. Aşan ödeme eskisi gibi `422 CORPORATE_SHARE_EXCEEDED`.
- Puan kuralı adisyon kapanırken donar; anahtar sonradan değişse de kapanan adisyon değişmez. Ürün puanı kullanan işletmede şirketin payı olan kalem puan vermez.

## Çalışan (`employees[]`)

| Alan | Anlamı |
|---|---|
| `email` | İsteğe bağlı; küçük harfe çevrilir. `null` ya da boş siler |
| `role` | `EMPLOYEE` ya da `MANAGER` (şirkette yemek işini yürüten kişi). Programda yetki vermez |
| `app` | `VERIFIED`: bu e-posta müşteri uygulamasında doğrulanmış; `UNVERIFIED`: yazılmış ama doğrulanmamış; `null`: kayıt yok ya da e-posta girilmemiş. Salt okunur |
