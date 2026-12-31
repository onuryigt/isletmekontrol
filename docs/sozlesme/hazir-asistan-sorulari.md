# Hazır asistan soruları ve veri araçları: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı. Yeni uç ve yeni istek alanı yoktur; bugünkü asistan ekranı yeni soruları ve "Şubeler" sekmesini kendiliğinden gösterir. Yanıtlar kurallıdır, kredi harcamaz (`credits: 0`).

Yetenek bayrağı yoktur: bir soru `presets` içindeyse sunucu destekler ve kişinin izni vardır. Listede olmayan soruyu ekran kendisi eklememelidir.

## 1. Başlangıç: `GET /ai`

`AI_USE` ister. Değişen iki alan:

```json
"categories": [
  { "key": "SALES", "label": "Satış ve ürünler" },
  { "key": "BRANCHES", "label": "Şubeler" }
],
"presets": [
  { "key": "branch_list", "question": "Şubelerimin listesi ve bu ayki ciroları nedir?", "category": "BRANCHES", "categoryLabel": "Şubeler", "featured": false },
  { "key": "daily_sales", "question": "Son 7 günün gün gün satışı nasıl?", "category": "SALES", "categoryLabel": "Satış ve ürünler", "featured": false }
]
```

- `BRANCHES` yalnız kişi asistanda birden çok etkin şubenin satışını görüyorsa gelir; `SALES` sekmesinden sonradır. Tek şubede ne sekme ne de yalnız şube karşılaştıran sorular gelir, `branch_change` `SALES` altında kalır.
- `BRANCHES` bir gösterim grubudur. Dış bağlantı izinlerinde (`/ai/connections`, `categories`) kullanılmaz; orada dört grup aynen durur ve `BRANCHES` gönderilirse `400` döner.
- Sekmeler `categories` içinden çizilmeli, anahtarlar ekranda sabit yazılmamalıdır.

## 2. Sorular

`Dönem`, soruda tarih yoksa kullanılandır.

| `key` | Grup | Dönem | İzin | Kaynak rapor |
|---|---|---|---|---|
| `branch_top_products` | Şubeler | Bu ay | `SALES_VIEW` | `sell-counts` (şube şube, ilk 3 ürün) |
| `branch_basket` | Şubeler | Bu ay ve önceki dönem | `SALES_VIEW` | `branches` |
| `branch_no_sales` | Şubeler | Bugün | `SALES_VIEW` | `branches` |
| `branch_list` | Şubeler | Bu ay | `SALES_VIEW` | `branches` |
| `revenue_why` | Satış | Son 7 gün, birkaç aya kadar | `SALES_VIEW` | `/sales/why` ([sözleşme](ciro-neden-degisti.md)) |
| `stock_value` | Operasyon | Bu ay, en çok 366 gün | `STOCK_VIEW` | `/stock/levels/value-why` ile aynı hesap ([sözleşme](stok-degeri-neden-degisti.md)) |
| `purchase_savings` | Operasyon | Bu ay, en çok 366 gün | `STOCK_VIEW` | `/purchasing/savings` ([sözleşme](daha-ucuza-alabilirdiniz.md)) |
| `labor_cost` | Personel | Bu ay, en çok 366 gün; bugün hariç | `PAYROLL_VIEW` | `/reports/labor-cost` ([sözleşme](personel-maliyeti-neden-degisti.md)) |
| `profit_why` | Finans | Bu ay, birkaç aya kadar; bugün hariç | `FINANCE_VIEW` | `/finance/reports/profit-why` ([sözleşme](kar-neden-degisti.md)) |
| `branch_profit` | Finans | Bu ay, birkaç aya kadar; bugün hariç | `FINANCE_VIEW` | `/finance/reports/profit?groupBy=branch` ([sözleşme](sube-kari.md)) |
| `break_even` | Finans | Yalnız bu ay | `FINANCE_VIEW` | `/finance/reports/break-even` ([sözleşme](basabas-ciro.md)) |
| `daily_sales` | Satış | Son 7 gün, en çok 92 gün | `SALES_VIEW` | `ledger` |
| `top_products` | Satış | Geçen hafta | `SALES_VIEW` | `sell-counts` |
| `option_sales` | Satış | Bu ay | `SALES_VIEW` | `option-sales` |
| `delivery_sales` | Satış | Bu ay | `SALES_VIEW` | `channels` |
| `menu_suggestions` | Satış | Son 30 gün | `SALES_VIEW`; marj için `STOCK_VIEW` | `sell-counts?cost=yes` |
| `discounts` | Gelir ve gider | Bu ay, en çok 365 gün | `SALES_VIEW` | `discounts` |
| `cash_out` | Gelir ve gider | Bu ay | `POS_REPORTS_VIEW` | Kasa hareketleri |
| `staff_products` | Personel | Bu ay | `SALES_VIEW` | `sell-counts`, ad yoksa `staff-matrix` |
| `staff_hours` | Personel | Bu hafta, en çok 93 gün | `REPORT_VIEW` | `/reports/working-hours` |
| `weekly_deviations` | Operasyon | Son 7 gün | `SALES_VIEW` | `ledger` ve önceki hafta |
| `table_history` | Operasyon | Bu ay | `SALES_VIEW` | `table-history` (en son 15) |
| `customer_transactions` | Operasyon | Bu ay | `LOYALTY_MANAGE` | `/loyalty/transactions` (en son 15) |
| `app_usage` | Satış | Bu ay | `LOYALTY_MANAGE`, işletmenin tamamında | `/mobile-admin/reports` |
| `app_payments` | Satış | Bu ay | `LOYALTY_MANAGE`, işletmenin tamamında | `/mobile-admin/reports` (`payments`) |
| `app_products` | Satış | Bu ay | `LOYALTY_MANAGE`, işletmenin tamamında | Uygulama siparişlerinin ürünleri (en çok 15) |
| `staff_demographics` | Personel | Yalnız bugün | `PERSONNEL_VIEW` ve `SALES_VIEW` | `staff-demographics` |
| `staff_purchases` | Operasyon | Bu ay | `STOCK_VIEW` | Mal girişleri ve satın alma siparişleri |

Üç uygulama sorusu şubelere ayrılmaz: şube adı yazılırsa ya da kişi işletmenin yalnız bazı şubelerini görüyorsa tablo yerine nedeni yazan metin gelir. `staff_demographics` 3 kişiden az olan grupları "Gizli" yazar.

`cancellations` yanıtı artık iptal edilen fişlerdeki, silinen ve zayi olan ürünlerin adını da yazar; tablosu değişmedi.

Bütün yanıtlar kişinin raporu gördüğü ve asistanı kullanabildiği şubelerin kesişimiyle sınırlıdır.

## 3. Sorma: `POST /ai/ask`

Hazır soru `tool` ile, yazılan soru yalnız `text` ile gönderilir.

```json
{ "tool": "menu_suggestions", "text": "Menüde satışı ya da marjı düşük ürünler hangileri?" }
```

Dönem, şube ve kişi metinden okunur: "Kadıköy geçen hafta en çok satan ürünler", "Ali hangi ürünleri sattı", "Ali bu hafta kaç saat çalıştı".

```json
{
  "messages": [
    { "role": "USER", "content": "Eylül ayında menü önerileri" },
    { "role": "ASSISTANT", "intent": "menu_suggestions", "credits": 0,
      "content": "Tüm şubeler · Eylül 2026 (1 Eylül 2026 – 30 Eylül 2026): 3 ürün için öneri var: 2 az satan, 1 düşük marjlı. ...",
      "table": {
        "columns": ["Ürün", "Gerekçe", "Öneri", "Adet", "Satış tutarı", "Marj"],
        "rows": [["Cheesecake", "Az satıyor: 1 adet, ürün başına ortalama 9,5", "Öne çıkarın ya da menüdeki yerini gözden geçirin", 1, "100,00 TL", "Bilinmiyor"]]
      },
      "sources": [{ "label": "Satış sayıları", "path": "/panel/satis-raporlari/sell-counts?..." }],
      "suggestions": [{ "key": "top_products", "question": "Geçen hafta en çok hangi ürünler satıldı?" }] }
  ],
  "credits": 0
}
```

Örnekte ekranın kullandığı alanlar vardır; öteki alanlar değişmedi.

- `table` `null` olabilir. Sütun sayısı değişir: farklı para birimi olan hesapta başa "İşletme" sütunu eklenir. Hücre metin ya da sayıdır, tutarlar yazılmış gelir.
- `sources[].path` aynı dönem ve şubeyle açılan panel sayfasıdır. `cash_out` ve `customer_transactions` kaynağı dönemi taşımaz; kişi tarihi o sayfada seçer.
- Kişi adı yalnız `table` içindedir, `content` içinde yazılmaz. Bu üç yanıt (`staff_products`, `staff_hours`, `customer_transactions`) yapay zekâ sağlayıcısına ve dış bağlantılara gönderilmez.

- `staff_products` adsız sorulunca personeli belli olmayan satış kişi sayılmaz, adedi `content` içinde söylenir. Kasadaki kodu iki ayrı ada yazılmış kişide rakam verilmez, şube adı istenir. `staff_hours` tam adı aynı iki kişiyi ayrı satırlarda verir.
- `branch_top_products` bir yanıtta en çok 20 şubenin ürününü okur; kalan şube sayısı `content` içindedir.

### Menü önerisi kuralı

- Az satan: adedi, ürün başına ortalama adedin yarısından az. En az 3 ürün satılmış olmalıdır.
- Düşük marjlı: marjı sıfır ya da altında, ya da menü ortalamasından en az 10 puan aşağıda.
- Maliyeti tam bilinmeyen ürün marj önerisine girmez; `Marj` hücresi "Bilinmiyor" olur ve sayısı metinde söylenir. Satışı azsa yalnız o gerekçeyle listelenir.
- Bütün şubelerde stok değerini görme izni yoksa ya da Stok modülü kapalıysa yalnız az satanlar gelir, nedeni metindedir.

Ana sayfada öneri kartı yapılacaksa kart, `presets` içinde `menu_suggestions` varken gösterilir ve basılınca bu istek gönderilir. Ayrı bir uç yoktur; kart kendiliğinden soru göndermemelidir, her soru konuşma geçmişine yazılır.

## 4. Yanıt verilemeyen durumlar

Bunlar hata değildir, `200` döner; `table` `null` gelir ve `content` nedeni söyler: izin yok, modül kapalı, dönem okunamadı ya da çok uzun, şube bulunamadı, kişi bulunamadı, ada birden çok kişi uyuyor.

| Kod | Durum |
|---|---|
| `400` | `text` boş ya da 8000 karakterden uzun; `tool` bu sunucuda yok ("Hazır soru bulunamadı.") |
| `401` | Oturum yok |
| `403` | `AI_USE` yok, Asistan modülü kapalı ya da başka hesap |

## 5. Eski ekran ve eski sunucu

- Eski ekran `BRANCHES` sekmesini listeden çizer; ek iş gerekmez.
- Eski sunucu yeni soruları göndermez. Kaydedilmiş bir yeni `key` eski sunucuya gönderilirse `400` döner; ekran soruları her açılışta listeden almalıdır.
- Soru ve yanıt metinleri bugün yalnız Türkçedir; `question` çevrilirse eşleşme bozulur, sunucuya hep geldiği gibi gönderilmelidir.
