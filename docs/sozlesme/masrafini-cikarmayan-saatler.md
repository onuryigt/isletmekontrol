# Masrafını çıkarmayan saatler

`GET /reports/labor-cost/weak-hours?branchId=…` · `PAYROLL_VIEW` · yalnız okur. Şubenin son sekiz haftasında (bugün hariç),
satıştan kalan paranın o saatte çalışanların maliyetine yetmediği gün ve saatler. Tutarlar kuruştur. Çalışma saatine ve
vardiyaya dokunmaz. Ciroyu göremeyene (`SALES_VIEW`) `NO_SALES_ACCESS` döner, sayı gitmez.

| Alan | Anlamı |
|---|---|
| `status` | `OK`, `NO_SALES_ACCESS`, `NO_SALES`, `NO_STAFF` (giriş çıkış da plan da yok), `NO_RATES` (kimsenin ücreti yok), `FEW_DAYS` (haftanın hiçbir gününden dört gün yok) |
| `materialPct` | Satıştan malzeme gibi ciroyla artan gidere giden pay; başabaş cironun `basis` alanından, aynı aylarla. Muhasebeyi göremeyene, modül kapalıyken ya da gider girilmemişken boştur ve düşülmez: kıyas satışın tamamıyla yapılır |
| `items[].kind` | `START` ilk açık saatten başlar, `END` son açık saatte biter, `MIDDLE` arada (en az iki saat), `ALL` bütün gün |
| `items[].sales`, `kept`, `cost` | Aralığın tamamı için bir günün ortalaması: KDV'siz satış, malzeme sonrası kalan, personel maliyeti |
| `items[].weeklyGap` | Aralığın geçtiği günler için haftada eksik kalan |
| `items[].people`, `affordable` | Ortalama çalışan; kalan paranın yettiği kişi (aşağı yuvarlanır) |
| `items[].lostDays`, `days` | Masrafını çıkarmadığı gün ve bakılan gün |
| `plannedDays` | Giriş çıkış kaydı hiç olmayan, yerine vardiya planı sayılan gün |
| `monthlyPct` | Bulunan saatlerdeki maliyetin aylık ücretlilere ait payı |

## Hesap (`apps/api/src/payroll/weak-hours.ts`)

1. Satış, adisyonun açık kaldığı dakikalara eşit bölünür: sabah yenip öğlen ödenen kahvaltı sabahın da satışıdır. Açılışı bilinmeyen
   ya da altı saatten uzun açık kalan adisyon ödeme saatine yazılır. Gün, kayıtlı iş günüdür; gece yarısından sonrası önceki gündedir.
2. Satışı üçten az saate dağılan gün girmez: gün toplamı tek fişle aktarılmış olabilir.
3. Bir saat, ortalamada maliyetin en az onda biri kadar eksik kalıyor ve aynı günlerin en az dörtte üçünde çıkarmıyorsa sayılır.
4. Yalnız açık saatler değerlendirilir: aynı günlerin en az yarısında en az 15 dakika müşteriye açık geçen saat. Adisyon açıkken ya da
   iki satış arasında en çok bir saat varken şube açık sayılır. Hazırlık, temizlik, servis arası ve kapanışta ödenen tek hesap girmez.
   Ödemesi hemen alınan dükkânda saatte birden seyrek satış olan zaman da girmez; ekran bunu söyler.
5. Aynı türden, saatleri en çok bir saat kayan günler ortak saatleriyle tek satır olur.

**Sınır:** iade düşülmez; yalnız çok satış gösterir, yanlış uyarı vermez. Ücreti girilmemiş kişinin maliyeti yoktur, gerçek açık daha
büyüktür. Kira, elektrik hesapta yoktur. Aylık ücretlinin maaşı saat azalınca düşmez. Müşterinin başka saate kayıp kaymayacağı bilinmez;
ekran bunu söyler. Bulunan saatlerde tek kişi çalışıyorsa "bir kişi eksik" önerilmez.

**Ekran:** Personel maliyeti sayfasında "Masrafını çıkarmayan saatler" bölümü: sayfada seçilen şube, seçilmediyse bölümün kendi şube seçimi.
