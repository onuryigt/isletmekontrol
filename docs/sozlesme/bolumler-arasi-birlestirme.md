# Farklı bölümlerin adisyonunu birleştirme: ekran sözleşmesi

Sunucu hazır, ekran yapılmadı.

- Yeni izin `POS_MERGE_AREAS`: salon ile bahçe gibi iki ayrı bölümün masalarını birleştirir. `POS_MERGE_TABLE` ile birlikte gerekir. Bugün masa birleştirebilen her rolde ve kişide açık gelir; işletme rol sayfasından kaldırır.
- `GET /pos/terminal/ops` yanıtında `can.mergeAreas` bulunur. Kapalıyken düğme gizlenmez: yetkisi olan yönetici onaylayabilir.
- `MERGE` komutu yetki yoksa her zamanki onay yanıtını verir: 403 `POS_APPROVAL_REQUIRED`, `action: "MERGE"`. `approvers` listesinde yalnız iki izni de olanlar gelir.
- Ürün taşıma (`MOVE_LINES`) ayrı yetkidir (`POS_MOVE_LINES`); başka bölüme ürün taşımak bu izni aramaz. Tamamen kapatmak isteyen işletme onu da kaldırır.
- Aynı bölümde, masasız adisyonda ve birleştirmeyi geri almada yeni izin aranmaz.
