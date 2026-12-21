# İkinci tur: cari2 (denetim-b madde 12, 13, 14, 19)

Dal: `kardo/t-cari2` (taban `283ded41`). Göç aralığı 20270301126000–126999. Kardo'ya bu turda girilmedi; kaynak `denetim-b.md`, harita uç adları ve ilk tur raporları.

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Cari (`payment_plans`) — madde 12 | Taksitli ödeme planı | Yok | Taksit planı: açık borç ya da seçilen açık faturalar için N taksit, hafta/ay aralığı, eşit dağıtım + elle düzeltme (toplam korunur, kuruş farkı son taksitte), durum (bekliyor/ödendi/gecikti) onaylı ödeme ve tahsilatlardan kendiliğinden hesaplanır, cari ve yön başına tek etkin plan (bir ödeme iki kez sayılmaz), gerekçeli iptal, düzeltmelerde önce/sonra denetim kaydı. `api/src/finance/party-relations/*`, `web/.../finance/PartyPlansTab.tsx` | **Kapandı — Biz** |
| Cari (`payment_promises`) — madde 12 | Ödeme sözü | Yok | Ödeme sözü: tarih, tutar, söz veren, not; durum (bekliyor/tutuldu/kısmen/tutulmadı) yalnız sözün kendi aralığındaki tahsilatlardan; bir ödeme iki söze bölünmez; vadesi geçen sözler listesi. `PartyPromisesTab.tsx` | **Kapandı — Biz** |
| Cari (`statement_rounds/letters`) — madde 12 | Mutabakat mektubu turları | Yalnız cari ekstre vardı | Mutabakat turu: kesim tarihindeki bakiyeyi dondurur (sonraki tahsilat mektubu değiştirmez), mektup başına referans no, kendi metnimizle PDF ("Mutabıkız / Mutabık değiliz", imza alanları), e-posta konu+gövde (kopyala / e-posta programında aç; gerçek gönderim yok), "gönderildi" işareti, cevap takibi (mutabık / değil + karşı tarafın bakiyesi ve fark / cevapsız), tur özeti, XLSX/CSV dışa aktarma. Menü: Cari ve fatura → "Cari mutabakat". `MutabakatPage.tsx`, `letter-pdf.ts` | **Kapandı — Biz** |
| Cari (`invoice_disputes`) — madde 12 | Fatura itirazı | Yok | İtiraz: kim itiraz etti (biz/karşı taraf), gerekçe, tutar, açık/kabul/ret ve çözüm notu; fatura başına tek açık itiraz (veritabanı kısıtı), carinin itirazları, itirazlı faturalar listesi, kabulde "iade/fark belgesi gerekir" hatırlatması; fatura ayrıntısında itiraz paneli. `PartyDisputesTab.tsx`, `InvoiceDetailDialog.tsx` | **Kapandı — Biz** |
| Faturalar (`accountings[move_to_branch]`) — madde 13 | Faturayı başka şubeye taşıma | Yok | `POST /finance/invoices/:id/move-branch`: yalnız taslak/bekleyen/reddedilen belge; onaylıda "önce onayı kaldırın", iptal ve stok transferi belgesi engelli, karşı şubeye taşıma engelli, iki şubede de yazma yetkisi, eski şubenin deposu seçiliyse temizlenir; gerekçe zorunlu, denetim kaydında eski/yeni şube. Tek şubeli hesapta düğme gizli. `invoices.service.ts`, `ledgerCommon.tsx` (MoveBranchDialog) | **Kapandı — Biz** |
| Faturalar (`accountings[waybill_pdf]`) — madde 13 | İrsaliye PDF'i | Yalnız tarayıcı yazdırma | `GET /finance/invoices/:id/pdf`: irsaliyede fiyatsız sevk belgesi (kalem, miktar, birim, teslim eden/alan imza kutuları); aynı düğmeyle fatura ve ödeme/tahsilat makbuzu da iner; her indirme denetimde. `invoice-pdf.ts`, `pdf.ts` | **Kapandı — Biz** |
| Faturalar (`purchase_match`) — madde 13 | Satın alma siparişiyle eşleme | — | Görev tanımı gereği satinalma ekibinde | Bu ekibin kapsamı dışında |
| WEGS Gelen Faturalar (`accept, decline, revert`) — madde 14 | Gelen e-faturaya kabul/ret, geri alma | Gelen kutusu vardı, yanıt yoktu | Sağlayıcı arayüzüne `respondIncoming` ve isteğe bağlı `withdrawResponse`; yalnız TICARIFATURA'da açık, temel faturada nedeniyle kapalı; 8 günlük yanıt süresi geri sayımla, süre dolunca engel ve yasal sonuç açıklaması; ret gerekçesi zorunlu; entegratör yoksa "yalnız burada kayıtlı, GİB'e iletilmedi"; iletim hatası saklanır ve yeniden iletilebilir; geri alma yalnız iletilmemiş ya da kuyrukta bekleyen yanıtta (GİB'e ulaşmışsa dürüstçe "geri alınamaz"); reddedilen fatura alışa aktarılamaz/bağlanamaz, aktarılmış faturayı reddetmek önce taslağın iptalini ister; yanıt süzgeci ve "yanıt bekleyen" kartı. Sahte sağlayıcıyla uçtan uca sınandı. `e-belge/einvoice-*.ts`, `EInvoicePage.tsx` | **Kapandı — Biz** (gerçek GİB iletimi dış hesap ister) |
| Cari tahsilat — madde 19 | Tahsilatta indirim oranı ↔ tahsil edilecek tutar | Yok | Tahsilat ve ödeme belgesine `settlementDiscount`: borcu kapatan = kasaya giren + iskonto. Bakiye, ekstre, özet, açık tutar ve eşleme sınırı tek hesaptan (`ledger.ts` `closingTotal/balanceEffect`). Tahsilatta onayda iskonto gideri (seçilen ya da hazır "İskonto" kategorisi), onay kaldırma/iptalde geri alınır. Ödemede alınan iskonto borcu kapatır, gelir yazılmaz (formda açıkça söylenir). Formda oran (%) ↔ iskonto tutarı ↔ tahsil edilen tutar birbirini günceller, oran seçilen açık faturalardan; ekstre ve CSV/XLSX'te ayrı "İskonto" sütunu (API). `invoice-effects.ts`, `InvoiceFormDialog.tsx`, `settlementDiscount.ts` | **Kapandı — Biz** |

Özet: kapsamdaki 9 alt maddenin 8'i kapandı; 1'i (satın alma eşleme) görev tanımı gereği satinalma ekibinde.

## Yapılmayanlar

- **Gerçek e-fatura yanıtı iletimi** (GİB/entegratör): entegratör hesabı gerekir. Kabul/ret mantığı sahte sağlayıcıyla çalışıyor; entegratör yokken yanıt yalnız yerelde kaydediliyor ve arayüz bunu açıkça yazıyor.
- **Mutabakat mektubunun e-postayla gönderimi**: bilinçli olarak yok (kişisel veriyi dışarı gönderme ve dış hesap). Metin kopyalanır ya da e-posta programında açılır; "gönderildi" elle işaretlenir.
- **e-Fatura yanıt süresinin başlangıcı**: faturanın sisteme düştüğü an (`createdAt`). Elle yüklenen XML'de gerçek ulaşma anı daha önce olabilir; entegratör ulaşma tarihini verdiğinde ayrı alan eklenmeli.
- **e-Fatura gelen kutusu Excel dışa aktarma**: sayfada hiç yoktu; bu turda eklenmedi.
- **Cari ekstre ekranında "İskonto" sütunu**: API satır ve toplamda veriyi döndürüyor, CSV/XLSX'te var; `PartyDetailPage` ekstre tablosunda ayrı sütun henüz yok (alacak sütunu iskonto dahil tutarı gösteriyor).
- **`apps/web/src/lib/ledger.ts` tipleri**: iskonto ve taşıma alanları şimdilik `settlementDiscount.ts` içindeki yerel `Cari2Fields` tipiyle; ortak tipe taşınabilir.
- **Dar ekran (360–390 px)**: MUI kırılımları ve sütun gizleme kullanıldı; tarayıcıda gözle bakılmadı.

## Sınama

Hepsi bu dalda, son commit'ler üzerinde koşuldu.

- API tip denetimi `npx tsc --noEmit`: çıkış 0.
- Web tip denetimi `npx tsc --noEmit`: çıkış 0.
- Web vitest `src/pages/panel/finance` + `src/lib/partyRelations.test.tsx`: 10 dosya, 83/83 geçti (yeni: `cari2.test.tsx`, `einvoiceResponse.test.tsx`, `partyRelations.test.tsx`; `ledger.test.tsx` menü beklentisine "Cari mutabakat" eklendi).
- Veritabanlı (PG_PORT 54427): `einvoice-response`, `ledger-cari2`, `party-relations`, `ledger`, `ebelge-sadakat` e2e → 5 paket geçti; `rls-coverage` 1 test düştü. Toplam 91/92.
  - Düşen test: filtrede kayıtsız modeller `PosPriceVersion`, `PosPriceVersionItem`, `AiOwnKey`, `ShiftDraft`. Bunlar başka ekiplerin modelleri; taban commit `283ded41`'de de kayıtsız, `origin/kardo/ustunluk`'ta sonradan kaydedilmiş. Bu ekibin 6 yeni modeli filtrede kayıtlı ve listede yok.
- Alt ekip birim testleri (jest): `ebelge.spec.ts` 17/17, `settlement-discount.spec.ts` + `ledger.spec.ts` 20/20, `party-relations.calc.spec.ts` 15/15.

## Bizde zaten daha iyi olanlar

- Cari ekstre, açık fatura eşleme, onay/onay kaldırma akışı ve her adımda denetim kaydı (ilk turdan).
- e-Fatura gelen kutusunda XML yükleme, eşleme ve taslak alış faturasına aktarma (ilk turdan).

## Yönetici için notlar

- Göçler: `20270301126000_ledger_settlement_discount` (sütun + CHECK), `20270301126100_einvoice_response` (enum + sütunlar + dizin), `20270301126200_party_relations` (6 tablo, RLS + FORCE + tenant_isolation).
- Çakışma beklenen ortak dosyalar: `schema.prisma` (IncomingEInvoice ve LedgerInvoice'a alan, sona 6 model), `audit.ts`, `tenant-filter.ts`, `finance.parts.ts`, `routes.tsx`, `PanelLayout.tsx` (cari grubuna tek satır), `ledger.test.tsx` (menü beklentisi).
- Onay bekleyen kararlar: mutabakat turları yalnız tüm işletme kapsamındaki kullanıcıya açık (mektup bakiyesi tüm şubeleri kapsar); itirazı `INVOICE_APPROVE` ya da `FINANCE_MANAGE` sahibi çözer; kabul edilen itiraz bakiyeyi kendiliğinden değiştirmez, iade/fark belgesi hatırlatır.
