# Gelir-gider: 731 gün ve dosya

`GET /finance/reports/expenses` (FINANCE_VIEW) artık 731 güne kadar aralık alır (önce 366). Kırılım `groupBy` ile
seçilir: `day`, `week`, `month`, `year`. İki yıllık aralıkta ekran `month` göndermelidir; gün kırılımında yanıt 731 dönem
taşır ve `label` alanında yıl yoktur (`key` tarihtir). Öteki gider ve kasa raporlarının sınırı değişmedi (366 gün).

Daha uzun aralık: 400 "Tarih aralığı en fazla 731 gün olabilir."

Yeni uç: `GET /finance/reports/expenses/export?businessId=&branchId=&from=&to=&groupBy=month&format=csv|xlsx`
(FINANCE_VIEW; `format` verilmezse csv). Dosya `gelir-gider-<baş>_<son>.csv` adıyla iner. Satırlar ve son satırdaki
toplam ekranın kullandığı yanıttan gelir: `total.revenue`, `total.amount`, `total.manual`, `total.recurring`,
`total.closing`, `total.invoice` ve `revenueSources` ile aynıdır. Cari tahsilat ayrı sütundur ve ciroya eklenmez. Gün ve
hafta kırılımında dönem sütununa tarih (`YYYY-AA-GG`) yazılır.

Yetenek bayrağı yoktur: eski sunucuda dosya ucu 404, uzun aralık 400 döner. Ekran iki sunucuyu da desteklemek
isterse 400 yanıtında aralığı 366 güne çekmelidir.
