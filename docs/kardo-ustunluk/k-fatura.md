# Kapanış turu: k-fatura

Dal: `kardo/k-fatura` (`origin/kardo/ustunluk` ucundan; `2215d55e` düzeltmesi ve teslimden önce `origin/kardo/ustunluk` yeniden birleştirildi). Göç aralığı 20270301154000–154999. PG portu 54464. Kardo'ya girilmedi; haritadan ve denetim raporlarından (denetim2-b A10, B2, B14, B17) çalışıldı.

Göçler:
- `20270301154000_statement_letter_email`: `ledger_statement_letters` tablosuna e-posta gönderim alanları (`emailed_at`, `emailed_to`, `email_count`, `link_opened_at`, `answered_via` + CHECK).
- `20270301154100_invoice_read_batches`: yeni tablolar `invoice_read_batches` ve `invoice_read_items`. Her ikisinde RLS + FORCE + `tenant_isolation` var, `tenant-filter.ts`'e kayıtlı, `rls-coverage` geçiyor.

## Kapanan (5/5)

| # | İş | Yapılan (dosya) | Kardo'da olmayan fazlalık |
|---|---|---|---|
| 1 | Toplu fatura okuma (çok dosya, sıra, yeniden okuma, eşleşme onayı) | **Sunucu**: `finance/e-belge/invoice-batch.service.ts` + `invoice-batch.controller.ts`. Bir partide en çok 20 dosya (fotoğraf, PDF, e-Fatura XML) olur. Desteklenmeyen dosya "okunamadı" kaydıyla partide kalır. Belgeler sırayla, arka planda mevcut belge okuyucuyla okunur; XML yerelde, kredisiz ayrıştırılır. Sıra değiştirilebilir. Belge yeniden okunur, atlanır ya da geri alınır. Eşleşme ekranı tedarikçiyi (vergi numarasıyla), kalemlerin stok eşleşmesini ve önerisini gösterir. Onaylanan belge taslak alış faturası olur (tedarikçi seçilir ya da kartı açılır, öneriler kabul edilir). Toplu onay da var. Sunucu yeniden başlarsa yarım kalan okuma sıraya döner. **Web**: `pages/panel/finance/InvoiceBatchPage.tsx` (`/panel/finans/toplu-fatura-okuma`, Muhasebe › e-Belge'nin altında "Toplu fatura okuma" satırı, `ResponsiveTable`, okuma sürerken kendiliğinden yenilenir). Rehber turu: `muh-toplu-fatura-okuma` | **Mükerrer belge uyarısı**: aynı dosya özeti (sha256) ya da aynı tedarikçi VKN'si + belge no daha önce kayıtlı. **Belge toplamı–okunan kalem toplamı farkı** uyarısı. **Toplu onayda belge başına atlama nedeni** (mükerrer, tarih yok, tedarikçi yok…). Partide **XML ile fotoğraf karışık** yüklenebilir; XML kredisiz okunur. |
| 2 | Gelen e-Fatura kutusunu Excel'e aktarma | `GET /finance/e-belge/incoming/export` (xlsx/csv). Listedeki süzgeçlerin hepsine uyar, en çok 5000 satır. Sayfadaki "Excel'e aktar" düğmesi (`EInvoicePage.tsx`). Dışa aktarma denetim kaydına yazılır | Excel'de ikinci sayfa **"Kalemler"** (belge başına kalem dökümü). **"Yanıt son günü" ve "Yanıta kalan gün"** sütunları (ticari faturada 8 günlük kabul/ret süresi). CSV seçeneği. |
| 3 | SAP için Excel dışa aktarma | Yevmiye dışa aktarmaya `SAP` düzeni eklendi (`accounting/accounting.ts`). Alanlar: BLDAT, BUDAT, BLART=SA, BUKRS, WAERS, XBLNR, BKTXT, BUZEI, BSCHL 40/50, HKONT, WRBTR, SGTXT, GSBER. Metinler SAP alan uzunluklarına kırpılır. Şirket kodu sorgu alanı ve sayfadaki alan (`JournalTab.tsx`) | xlsx'te ek **"SAP denetimi"** sayfası: fiş başına borç/alacak dengesi, 999 kalem sınırı aşımı, kırpılan alanlar. **Şirket kodu** (BUKRS) doğrulaması. |
| 4 | Mutabakat mektubunu e-postayla gönderme | `statement-mail.service.ts` + `statement-mail.controller.ts`: tek mektup (`POST /finance/statement-letters/:id/email`, alıcı değiştirilebilir) ve tur geneli (`POST /finance/statement-rounds/:id/email`, `resend`). Mevcut posta altyapısı (`MAIL_SENDER`) kullanılır. E-postada imzalı (HMAC) cevap bağlantısı vardır. Mutabakat sayfasında "Sistemden gönder / Yeniden gönder", "Tümüne e-posta gönder" ve gönderim sonuç penceresi var. Oturumsuz cevap sayfası `/mutabakat/:token` (`pages/public/MutabakatAnswerPage.tsx`) | **Karşı taraf cevabı bağlantıdan kendisi verir**: Mutabıkız / Mutabık değiliz + kendi bakiyesi + açıklama + ad. Cevap tura düşer (`answeredVia: LINK`) ve PDF bağlantıdan indirilir. **Bağlantının açılma takibi.** **Toplu gönderimde cari başına atlama nedeni** (e-posta yok, geçersiz, daha önce gönderildi, cevap var, tur kapalı). Gönderim sayısı ve son alıcı görünür. |
| 5 | Muhasebe menüsünde "Hesaplar" günlük hesap özetine gitsin | `PanelLayout.tsx` satış kayıtları grubunda iki satırın yalnız etiketi ve anahtar sözcükleri değişti. Günlük hesap satırı "Hesaplar" oldu (eski "Günlük hesap" sözcüğü aramada kalıyor). Önceden "Hesaplar" diye görünen `?sekme=cari` satırı "Cari bakiyeleri" oldu. `panelLanguage.ts` İngilizce karşılıkları | Arama anahtar sözcükleri (günlük özet, gün sonu, ödeme yöntemi…). |

## Açık kalan

Yok: 5 maddenin hepsi kodla kapandı.

Kodla kapanmayanlar:
- Gerçek posta sağlayıcısıyla gönderim. Testte bellek içi sahte sağlayıcı (`MemoryMailSender`) kullanıldı.
- Fotoğraf ve PDF'in gerçek yapay zekâ okuyucusuyla okunması. Testte deneme okuyucusu (`INVOICE_READER_DRIVER=fake`) kullanıldı.
- SAP dosyasının gerçek bir SAP sistemine (LSMW / F-02 yükleme şablonu) yüklenip denenmesi.

## Kararlar

- Mutabakat e-postasına PDF eklenmedi; PDF imzalı bağlantıdan indirilir. Gerekçe: `mail.ts`'e ek desteğini başka ekip (s-rapor) ekliyor, çakışma riski var. Bağlantı aynı zamanda cevap verme yolunu da açıyor.
- Bağlantıdan gelen cevap, panelden cevap yazılınca kilitlenir. Bağlantıdan verilen cevap, tur açıkken bağlantıdan yeniden değiştirilebilir.
- Toplu okuma, Kardo'daki gibi doğrudan fatura açmaz. Her belge önce "onay bekliyor" durumunda kalır; onaylanınca **taslak** alış faturası olur. Stoğa ve bakiyeye fatura onaylanınca işler (mevcut fatura akışı).
- Toplu okumanın arka plan kuyruğu süreç içidir (ayrı iş kuyruğu yok). Sunucu yeniden başlarsa 5 dakikadan eski "okunuyor" kaydı, sayfa açılınca sıraya geri döner.
- Menüde "Hesaplar" etiketi günlük hesaba taşındı. Cari bakiyeleri satırı silinmedi, adı değişti.

## Testler

- API tip denetimi (`tsc --noEmit`, 8 GB, birleştirmeden sonra): 0 hata.
- Web tip denetimi (birleştirmeden sonra): 0 hata.
- API birim: `src/accounting/accounting.spec.ts` 10/10 geçti (yeni SAP testi dahil).
- API veritabanı (PG 54464): `k-fatura` (yeni, 9 test), `party-relations`, `ebelge-sadakat`, `rls-coverage`, `accounting-close`. 5/5 dosya, 58/58 test geçti (birleştirmeden önce ve sonra).
- Web (vitest): `partyRelations`, `accounting`, `ebelge`, `einvoiceResponse`, `navMenu`, `rehber`, `design` — 7 dosyada 77 test, 76'sı geçti.
- **Koordinatörün istediği iki test** (`git merge origin/kardo/ustunluk` sonrası, `npx vitest run src/lib/rehber.test.tsx src/design/design.test.tsx`):
  - `rehber.test.tsx` 13/13 geçti.
  - `design.test.tsx` 18/19 geçti. Düşen test "kaynak dosyalarda #rrggbb renk yok"; bulduğu 5 dosyanın hiçbiri bu ekibin değil, hepsi birleştirmeyle gelen kodda: `components/Barcode128.tsx:21`, `components/assistant/AssistantPanel.tsx:91`, `components/charts/chartExport.tsx:39`, `pages/panel/ShiftCalendarViews.tsx:755`, `pages/panel/report-delivery/ReportDeliveryPage.tsx:584`. Bu ekibin yeni ekranlarında sabit renk yok.

## Çakışma beklenen dosyalar

- Ortak dosyalar, yalnız ekleme yapıldı: `prisma/schema.prisma` (LedgerStatementLetter'a 5 alan, sona 2 model), `db/tenant-filter.ts`, `audit/audit.ts` (sona 9 eylem), `finance/finance.parts.ts`, `finance/e-belge/ebelge.parts.ts`, `web/src/routes.tsx` (iki lazy import, iki rota), `lib/ebelge.ts` (`EBELGE_PATHS.batch`), `lib/navDescriptions.ts`, `lib/tours/partB.ts`, `panelLanguage.ts`.
- Var olan satırı değişen dosyalar:
  - `web/src/pages/panel/PanelLayout.tsx`: iki satırın etiketi değişti, bir satır eklendi.
  - `finance/e-belge/einvoice.service.ts`: `list` gövdesi `listOrWhere`'e taşındı.
  - `party-relations.service.ts`: `letterRow` public oldu, görünüme 5 alan eklendi, `respond` `answeredVia` yazıyor.
  - `accounting/accounting.ts` ve `accounting.service.ts`: `layoutColumns` imzasına `opts` eklendi.
  - `pages/panel/finance/MutabakatPage.tsx`: e-posta penceresinin bilgi metni değişti.

## Yapılmayanlar

- Mutabakat e-postasına PDF eki: kasıtlı (yukarıdaki karar). Ek desteği birleşince eklenebilir.
- Toplu okumada belge görüntüsünün ekran içinde önizlenmesi. Şimdilik "Belgeyi indir" var.
- Toplu onayda depo seçimi (stoğa giriş). Tekil onayda da depo sorulmuyor; depo, taslak fatura onaylanırken mevcut fatura ekranından seçilir.
- Banka ve satın alma sayfalarına dokunulmadı (s-finans, s-stok).
