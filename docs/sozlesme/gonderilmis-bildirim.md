# Gönderilmiş duyuru ve bildirimi düzeltme, silme

Karşılanan eksikler: bildirim-mobil-19, bildirim-mobil-67.

## Personel duyurusu (`/announcements/:id`)

- Ayrıntı yanıtında `canEditText` ve `canDelete` alanları vardır. `canEdit` eski anlamını korur: kitle ve görsel dahil her şey.
- `PUT` gönderilmiş duyuruda yalnız `title` ve `body` kabul eder. `audience`, `branchIds` ya da `memberIds` gelirse 409. Arşivdeki duyuruda 409.
- Okuyan okumuş kalır, yeniden bildirim gitmez; zildeki bildirimin yazısı da değişir. Telefona düşmüş bildirim geri alınamaz.
- `DELETE` taslağı ve gönderilmiş duyuruyu siler, zamanlanmışta 409. Zildeki bildirimler de kalkar. Metin, alıcı ve okuyan sayısı denetim kaydında durur; okundu listesi gerekiyorsa silmeden önce indirilmelidir ya da arşiv kullanılır.

## Üyeye giden bildirim (`/mobile-admin/campaigns/:id`)

- `DELETE` taslağı ve gönderimi bitmiş bildirimi (`state: SENT`) siler. Gönderimi sürende 409.
- Gönderilmişin satırı gizlenir; `/mobile-admin/deliveries` kime ne zaman gittiğini göstermeyi sürdürür.
- Gönderilmiş bildirimin yazısı değiştirilemez: telefonlara gitmiştir.
