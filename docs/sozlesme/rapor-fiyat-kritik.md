# Rapor hazırlama, fiyatı geri alma, kritik seviye

Sunucu tarafı `sunucu/sadakat-ve-raporlar` dalında. Teknik alanlar İngilizce yazıldı.

## Denetimden sonra değişen

- `BranchMatrixView.tsx`: seviyesi girilmemiş dolu hücre `status: OK` döner, sesli etiketi "yeterli" dememeli.

## Uçlar ve ekranda gerekenler

- The matching web work for reports already exists, unmerged, in origin/ekran/rapor-bildirimi (309aaf5d, 7f3ed6fa): opening the notified file, the notification setting, and the lost-access case. Review and merge it with this branch.
- POST /report-files is unchanged: { slug, format: 'csv'|'xlsx', params }. It now accepts staff-hours, unusual-treats, staff-demographics, branch-sell-counts and royalty. 404 = unknown report; 403 = missing extra permission, or a branch report on a single-business account. GET /report-files/catalog now returns only the reports this person may prepare: [{ slug, title, group }].
- Notification: kind 'REPORT_FILE_READY' | 'REPORT_FILE_FAILED', entityType 'REPORT_FILE', entityId = file id, link '/panel/raporlar/dosyalar?dosya=<file id>&hesap=<account id>'. A failed notification carries the reason in body. For the lasting Download button use GET /report-files/:id (status, error, fileName) and GET /report-files/:id/download. Downloading marks the person's own notification as read.
- GET /report-files/:id/download can return 403 { statusCode: 403, code: 'REPORT_ACCESS_CHANGED', message }. Show the message and offer to prepare the report again.
- GET /notifications/preferences has a new category { code: 'REPORTS', label: 'Rapor dosyaları', description: 'Arka planda hazırlattığınız rapor dosyası hazır olduğunda ya da hazırlanamadığında.' }. The label and description need the six web translations.
- GET /pos/menu/price-batches/last: batch also has branchPriceCount and branchAvailabilityCount. Show them in the undo dialog. itemCount also counts products where only a branch column changed.
- POST /pos/menu/price-batches/:id/undo returns { prices, taxes, cancelled, skipped: string[], branchPrices, branchAvailability, branchSkipped: [{ itemId, itemName, branchId, branchName, field: 'price'|'available', reason: 'CHANGED'|'NO_ACCESS', previous, imported, current }] }. Prices are in kuruş; null means the branch uses the main price. skipped also contains 'Ürün (Şube)' for each skipped branch row, so do not list it twice. The present text says 'sonradan değiştirildiği için', which is wrong for NO_ACCESS.
- New fields levelProductCount, levelTrackedCount and levelMissingCount: at the top level of GET /stock/overview and GET /purchasing/suggestions, and inside total of GET /stock/levels, /stock/levels/critical, /stock/levels/matrix and /stock/products. They ignore the 'only critical' filter. A product can count in both tracked and missing when one of its branches lacks a level. A level deliberately set to 0 is not counted as missing.
- GET /stock/levels items also carry levelTracked and levelMissing (boolean). Do not label a row 'Yeterli' when levelTracked is false.
- When the critical list is empty: levelProductCount 0 = no products yet; levelTrackedCount 0 = 'Kritik seviye girilmemiş' with a link to enter levels; levelMissingCount > 0 = say how many products lack a level; only otherwise say all are sufficient. Places to fix: stock/CrossBranchCriticalView.tsx:39, stock/OverviewPage.tsx ('Hepsi yeterli' tile and the empty text at :127), pano/PanoSection.tsx:317 ('Kritik ürün yok'), stock/LevelsPage.tsx:478, purchasing/SuggestionsTab.tsx:255.
