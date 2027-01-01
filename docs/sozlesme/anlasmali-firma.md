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

## Son dört hafta

Şirket listesi yanıtında `trend: true` varsa `GET /finance/corporate/trend?businessId=` yemeği azalan şirketleri ve gelmeyi bırakan çalışanları verir. Çalışan başka şubede yiyor olabileceği için yalnız işletmenin bütün şubelerini görene açıktır (`trend: false`, uç 403).

- Dönem dünle biten 28 gün ve önceki 28 gün; iki dönemde de aynı haftanın günleri vardır. `days` tatil düşülmüş hafta içi gün sayısıdır (resmî tatiller, dinî bayramlar ve işletmenin tatil listesi).
- Bütün şirketler birlikte azaldıysa (bayram haftası, ramazan, tadilat) şirketten daha çoğu beklenmez: öteki şirketlerin önceki dönemi 60 öğünü geçiyorsa son dönemin beklenen payı takvimle onların payının küçüğüdür.
- `falling`: önceki dönemde en az 4 ayrı günde en az 12 öğün, günlük öğün önceki dönemin %70'inin altında ve fark olağan oynamanın iki katından büyük.
- `stopped`: önceki dönemde en az 4 gün gelip son dönemde (bugün dahil) hiç gelmeyen etkin çalışanlar; alışkanlığı değişmeden gelmeme olasılığı 0,1 / düzenli çalışan sayısından küçük olmalı (en çok 10 ad, `stoppedCount` hepsi). `unused`: dört haftadan eski, hiç kullanılmamış kartlar; tek başına ancak en az 3 kart ve çalışanların beşte biriyse satır çıkar.
- Öğün burada çalışan başına adisyondur; geri alınan harcama sayılmaz.
