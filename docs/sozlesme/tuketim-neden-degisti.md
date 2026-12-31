# Malzemenin kullanımı neden değişti: ekran sözleşmesi

`GET /stock/products/:id/usage-why?from=&to=&branchId=&warehouseId=`: süzgeç, yetki ve hatalar `consumption-breakdown` ile aynıdır (malzeme-tuketim-dagilimi.md). Yalnız okur. Yetenek bayrağı: `GET /stock/usage` yanıtında `why: true`.

- `previous`: hemen önceki eşit uzunluktaki dönem.
- `before`, `after`: satıştan düşen (`recipe`), `waste`, `count` (eksik artı, fazla eksi) ve toplamı `actual`; stok birimiyle. `value` kuruş, maliyeti görmeyene `null`. `after`, kullanım raporundaki satırla aynıdır.
- `effects`: `sold + perItem + unmatched + waste + count = diff`.
  - `perItem`: iki dönemde de satılmış üründe bir adede düşen miktar farkı çarpı bu dönemki adet. Reçete, boy ya da seçenek değişikliğinden gelebilir; yüzde 1'e kadar fark yuvarlama sayılır.
  - Satılan adede, malzemeyi düşmeden yapılmış satışlar da girer. Malzeme reçeteye sonradan eklendiyse ya da çıkarıldıysa fark `perItem` olur, "önceki dönemde yoktu" denmez. Başka seçenekle satılıp malzemeyi kullanmayan satır sayılmaz.
  - `sold`: gerisi (adet farkı, yeni ve artık satılmayan ürün).
  - `unmatched`: ürüne bağlanamayan düşüm. Malzemesi reçeteden çıkarılmış ürün, malzemeyi kullanmayan başka ürünle satıldıysa adet de miktar da ona yazılır; fişte böyle iki ürün varsa ikisi de yazılmaz.
- `items`: en çok değişen 6 ürün; kalanların toplamı `rest: { count, diff }`.
- `deductSince`: satıştan düşüm önceki dönem başladıktan sonra açıldıysa o gün; önceki dönem eksik sayılmıştır. Değilse `null`.

Üretimde kullanılan miktar bu hesapta yoktur (kullanım raporunda da yoktur).
