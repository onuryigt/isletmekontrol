# İkinci tur: stok2

Kapsam: `denetim-b.md` 1. bölüm madde 16, 18, 21, 24 ve ilk turdan açık kalan "geri çağrılan ya da karantinadaki partinin satış ekranında satılması". Kardo'ya tarayıcıyla girilmedi; kaynak harita, denetim ve ilk tur raporları.

Dal: `kardo/t-stok2`. Göç: `20270301122000_stock_lot_quarantine_branch_levels` (tek göç, verilen aralıkta).

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Parti Geri Çağırmaları (`stock_lots[quarantine]`), madde 16 | Partiyi geri çağırma açmadan karantinaya alma | Yok; yalnız geri çağırma partiyi kullanımdan çekiyordu | Karantinaya al / çıkar (gerekçe zorunlu, STOCK_MANAGE, şube kapsamı, denetim kaydı). İlk biten ilk çıkar kuralı karantinadaki partiyi atlar; açıkça seçilen parti hariç. Parti listesinde "Karantinadakiler" süzgeci, rozet ve sayaç. `api/src/stock/stock-lots.ts`, `stock-lots.service.ts`, `web/.../stock/LotsPage.tsx`, `LotsExtras.tsx` | Kapandı. Biz: karantina satış ekranına da yansıyor (aşağıda) |
| Parti Geri Çağırmaları (`stock_recalls[documents]`), madde 16 | Geri çağırmaya belge ekleme | Yok | PDF/JPG/PNG/WEBP, en çok 10 MB ve 20 belge. Tür, dosyanın baş baytlarından denetlenir. Dosya sunucu diskinde durur; API yetkiyi denetleyip kendisi okur. Kapanmış kayıtta belge eklenebilir ama silinemez. Denetim kaydı var. `stock-recall-docs-storage.ts`, `stock-lots.controller.ts` | Kapandı. Biz: içerik denetimi ve kapanış sonrası silme kilidi |
| Gelen geri çağırmalar (`incoming_recalls[count, confirm]`), madde 16 | Şubede gelen geri çağırmanın sayılıp onaylanması | Yok | Her parti (depo) için "kalan miktar sayıldı" (STOCK_COUNT ya da STOCK_MANAGE). Onayı başka bir yetkili verir (dört göz). Onayda fark partiye sayım düzeltmesi olarak yazılır. Ayrıntıda durum (sayılmadı / onay bekliyor / onaylandı) ve özet var. Onaylanmamış sayım varken kapatmada uyarı çıkar ve denetim kaydına yazılır. Başka işletmede açılıp partisi bizde olan geri çağırma listede görünür. `stock-lots.service.ts`, `LotsExtras.tsx` | Kapandı. Biz: dört göz ve farkın partiye yazılması |
| Satış ekranı (ilk turdan açık) | Geri çağrılan partinin satışının engellenmesi | Düşüm geri çağrılan partiden yapılmıyordu, ama ürün satış ekranında satılabiliyordu | Satış deposunda kullanılabilir miktar (bakiye − geri çağrılan/karantinadaki parti kalanı) sıfıra inerse, o hammaddeyi kullanan menü ürünleri satış ekranında sistemce "tükendi" olur (sebep `LOT_BLOCKED`, yarı mamul reçeteleri dahil). Engel kalkınca işaret kendiliğinden silinir. Elle konan tükendi işaretlerine dokunulmaz. Eşitleme şu anlarda çalışır: geri çağırma açılışı/kapanışı, karantina, sayım onayı, stok girişi. Satıştan düşümde fiş özetine "parti engeli" uyarısı eklenir. POS dosyalarına dokunulmadı. `stock-lot-blocks.ts`, `stock-entries.service.ts`, `stock-sales.service.ts`, `api/src/pos/stock-out-reasons.ts`, `web/src/lib/stockOutReasons.ts` | Kapandı |
| Stok Durumu (`franchise_matrix`), madde 18 | Şube × ürün stok matrisi | Yalnız depo bazlı bakiye vardı | "Şube matrisi" görünümü: satırda ürün, sütunda şube (şubenin bütün depolarının toplamı). Etkin kritik/azami seviyeye göre durum gösterilir, toplam sütunu, arama, kategori ve yalnız-kritik süzgeçleri, Excel. Yalnız kapsanan şubeler görünür; tek şubeli hesapta gizli. `stock-branch-levels.service.ts`, `BranchMatrixView.tsx`, `LevelsPage.tsx` | Kapandı |
| Stok Durumu (`franchise_critical`), madde 18 | Şubeler genelinde kritik liste | Genel bakışta kart değerine göre liste vardı | "Şubeler geneli kritik": ürün × şube satırı, eksik miktar, azamiye tamamlama önerisi, son alış fiyatıyla tahmini tutar, Excel. `CrossBranchCriticalView.tsx` | Kapandı. Biz: tamamlama önerisi ve tutar |
| Stoklu Ürünler (`branch_critical_stock_levels`), madde 18 | Şubeye özel kritik seviye | Kartta tek değer | Ürün kartında "Şubeye özel seviyeler": ezme değeri, boş bırakılırsa kart değerine düşer, 0 izlemeyi kapatır. Durum tablosu, ürün listesi, genel bakış ve kritik bildirimi etkin seviyeyi kullanır. Denetim kaydı var. `stock-branch-levels.ts`, `stock-ledger.ts`, `stock-levels.service.ts`, `stock-products.service.ts`, `BranchLevelsEditor.tsx` | Kapandı. Biz: azami seviye de şubeye özel, bildirim şube eşiğiyle |
| Stok Kartları ayrıntısı (`stock_items[consumption_breakdown]`), madde 21 | Ürün bazında zamana göre tüketim grafiği | Yalnız kutucuklar ve sekmeler | "Zaman grafiği" sekmesi: gün/hafta/ay, tarih aralığı, şube/depo süzgeci. Grafikte giriş ve yığılmış çıkış (satış, zayi, diğer) çubukları ile bakiye çizgisi. Özet kutuları, erişilebilir tablo, CSV/Excel. Maliyet yalnız yetkiliye gösterilir. Tüketim tanımı raporlarla aynı. `stock-timeline.ts`, `stock-timeline.service.ts`, `ProductTimelineChart.tsx` | Kapandı. Biz: zayi ve bakiye de aynı grafikte |
| Stok Durumu "Düzenleme Modu", madde 24 | Tabloda toplu miktar düzenleme | Satır satır gerekçeli düzeltme vardı | "Düzenleme modu": hücreler yazılabilir olur, değişen satırlar vurgulanır, "N satır değişti — Kaydet/Vazgeç" çubuğu çıkar. Tek gerekçeyle tek toplu düzeltme yazılır (tek defter çağrısı, ortak kaynak kimliği, en çok 500 satır, STOCK_ADJUST). Denetim kaydına satır sayısı ve toplam fark yazılır. `BulkAdjust.tsx`, `stock-branch-levels.service.ts` | Kapandı. Biz: değişiklikler tek belgede izlenebilir |

## Yapılmayanlar

- Parti engeli yalnız menü ürününün temel reçetesine bakıyor. Seçenek (opsiyon) reçetesindeki hammadde engeli seçeneği kapatmıyor. Nedeni: seçenek tükendi işareti ayrı bir yol, bu turda kapsam dışı kaldı.
- Stok girişinden doğan engel değişikliği terminallere anlık yenileme olayı göndermiyor; terminal değişikliği bir sonraki menü yenilemesinde görüyor. Geri çağırma ve karantina değişiklikleri anlık gidiyor.
- Satış düşümü engel eşitlemesini yeniden tetiklemiyor; yalnız fiş özetine uyarı satırı ekliyor.
- Toplu düzenleme modunda miktar stok birimiyle girilir; gösterim birimiyle giriş yok (tekil düzeltmede birim seçimi var).
- Dış API (`api-access/v1.service.ts`) ve yapay zekâ aracı kritik seviyeyi hâlâ kart değerinden döndürüyor; kapsam dışı.
- Ürün ayrıntı sayfasında şubeye özel seviye ayrıca gösterilmiyor (şube kırılımı yanıtı etkin değeri döndürüyor).
- Tedarikçi geri çağırma bildiriminin otomatik alınması: dış bağlantı gerekir.
- Satış ekranındaki engel gerçek cihazda gözle denenmedi. Kanıt: e2e testi (tükendi tablosu) ve mevcut tükendi mantığının incelenmesi. Dar ekran düzeni gerçek tarayıcıda açılıp bakılmadı.

## Sınama

- API tip denetimi `npx tsc --noEmit -p tsconfig.json` (apps/api): temiz.
- Web tip denetimi `npx tsc --noEmit -p tsconfig.json` (apps/web): temiz.
- `npx vitest run src/pages/panel/stock src/pages/panel/pos/posStockOuts.test.tsx`: 9 dosya, 89 test geçti.
- Birim: `stock-timeline.spec.ts` 5/5, `pos/stock-out-reasons.spec.ts` 4/4 geçti.
- Veritabanlı (PG_PORT 54423), tek koşu: `stock-lots2`, `stock-levels2`, `stock-timeline`, `stock-lots`, `stock`, `stock-recipes`, `pos-stock-out`, `pos-stock-out-panel` e2e geçti; `rls-coverage` 1 testte düştü. Toplam 105 geçti, 1 düştü.
  - Düşen test "otomatik filtre her hesaba ait modeli tanıyor". Eksik görünen modeller `PosPriceVersion`, `PosPriceVersionItem`, `AiOwnKey`, `ShiftDraft`; hepsi ortak dalda bu turdan önce gelen başka ekiplerin modelleri. Bu ekibin yeni modelleri (`StockRecallDocument`, `StockRecallCount`, `StockBranchLevel`) eksik listesinde yok; `tenant-filter.ts` kayıtları yapıldı.

## Bizde zaten daha iyi olanlar

- Geri çağırma: kaynak, gerekçe, sorumlu, dört gözlü kapanış ve transferle giden kopyaların izlenmesi (ilk tur).
- Zayide parti seçimi, transferde parti taşıma, iptalin miktarı çıktığı partiye geri koyması (ilk tur).
- Kritik bildirimi artık şubenin kendi eşiğiyle gidiyor.
