# Kayıtlı raporlar

Kişi, satış raporunu süzgeçleri, seçili sütunları ve dönemiyle adını vererek kaydeder. Kayıt kişiye aittir, en çok 24 tanedir; Satış raporları sayfasının başında ve Genel bakışta görünür.

| Uç | Ne yapar |
|---|---|
| `GET /report-shortcuts` | Kişinin kayıtları: `id`, `path`, `title`, `createdAt` |
| `POST /report-shortcuts` | `{ path, title }`. Aynı `path` varsa yalnız adı değişir |
| `PATCH /report-shortcuts/:id` | `{ path, title }`. Sırası korunur. Aynı görünüm başka adla kayıtlıysa `409` |
| `DELETE /report-shortcuts/:id` | Kaldırır, `204` |

`path` panel içi adrestir, en çok 500 karakter.

**Dönem:** adreste tarih yerine `period` bulunabilir: `today`, `yesterday`, `week`, `prevWeek`, `7`, `30`, `month`, `prevMonth` ve rapor sayfasındaki öteki hazır aralıklar. Rapor sayfası açılırken bunu `from` ve `to` tarihlerine çevirir; `period` rapor isteğine gitmez. Tanınmayan ad atılır, rapor kendi döneminde açılır.

**Hangi dönem:** hazır dönem düğmesinden seçilen tarihler, haftanın ya da ayın ilk gününde başka dönemle aynı güne denk gelse de seçilen adla saklanır ve kayıtlı karşılığı o adla aranır. Raporun aralık sınırını ileride aşabilecek dönem (92 günlük gün defterinde "Bu yıl") önerilmez. İkinci tarih aralığı seçiliyse yalnız sabit tarihler saklanır; ikinci aralık boşsa sunucu önceki eşit dönemi alır.

**Gün:** çevirme, `GET /sales-reports/options` yanıtındaki `businessDay` ile yapılır (şubelerin gün başlangıcına göre şu anki iş günü; gece yarısından sonra kapanan işletmede hâlâ dünün günü olabilir). Alan yoksa `today` kullanılır.

Eskiden yıldızla eklenen kısayollar sabit tarihlidir ve öyle kalır; düzenleme penceresinden kayan döneme çevrilir.
