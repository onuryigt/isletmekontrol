# Paket listesinde adisyonun durumu

`GET /pos/terminal/delivery`, `GET /pos/delivery/:şube/orders` ve `GET /pos/delivery/:şube/history/:id`
yanıtındaki her siparişte `ticketStatus` bulunur: `OPEN`, `PAID`, `CANCELLED`, `MERGED`.

- `status` paketin adımıdır (onay bekliyor, hazır, yolda...). `ticketStatus` hesabın durumudur; ikisi ayrı ilerler.
- `nextActions` boşluğu hesabın kapandığı anlamına GELMEZ: iptal edilen platform siparişinde ya da
  mutfağa inmemiş mobil siparişte de boş olabilir.
- Alan hiç gelmezse (eski sunucu) durum bilinmiyordur; ekran hesabı kapanmış saymaz.
- `MERGED`: adisyon başka adisyonla birleşti, bu adisyonda ödeme ya da belge işlemi yapılmaz.
