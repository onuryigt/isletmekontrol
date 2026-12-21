# Kardo üstünlük son tur: s-finans (finans, banka, dar ekran)

Bu turda Kardo'ya girilmedi. Kaynak: `04-son-tur.md` s-finans satırı, `t-rapor2.md` C9, `t-cari2.md`, `t-banka.md` (Yapılmayanlar), `t-kapanis.md`, `t-adisyon2.md` ve yöneticinin ek işi için `denetim2-b.md` B9.

Dal: `kardo/s-finans` (`origin/kardo/ustunluk` üstünden; ortak daldaki rol şablonu düzeltmesi `2215d55e` ve uç `023fdb90` birleştirmeyle alındı, çakışma çıkmadı, `prisma validate` temiz). Göç: `20270301144000_treasury_fx_cheque_image` (aralık 20270301144000–144999). Yeni tablo yok; yalnız sütun, CHECK kısıtı ve enum değeri eklendi, bu yüzden RLS ve `tenant-filter.ts` değişmedi (`rls-coverage` yine geçti).

Alt ekip açılamadı: alt ekip açma çağrısı araç izin denetiminde iki kez reddedildi; kural gereği başka yoldan denenmedi, işlerin hepsi bu ekipte yapıldı.

## Maddeler

| # | Madde | Durum | Yapılan |
|---|---|---|---|
| 1 | Finans sayfası gelir–gider grafiği gelir kaynağına göre ayrılsın (t-rapor2 C9) | kapandı | `GET /finance/reports/expenses` her dilim için `revenueBySource {till, manual, collection}` ve toplamlar döndürür: satış ekranı (TILL), elle girilen ciro (MANUAL), onaylı cari tahsilat (COLLECTION faturaları, belge gününe göre). Finans raporları sayfasında "Gelir ve gider" grafiğinin altına yığılmış "Gelir kaynağına göre" grafiği ve açıklama. Cari tahsilat ciroya eklenmez, ayrı katmandır (aynı satış iki kez sayılmasın). |
| 2 | Cari ekstre ekranında "İskonto" sütunu | kapandı | Sunucu zaten `settlementDiscount` ve `discount` döndürüyordu; `PartyDetailPage` ekstre tablosuna sütun, devreden satırında boş hücre, toplam satırında "İskonto toplamı". |
| 3a | Banka: MT940 ekstre dosyası okuma | kapandı | `apps/web/src/lib/mt940.ts`: :20:/:25:/:28C:/:60F-M:/:61:/:86:/:62F-M: etiketleri, çok satırlı :86:, `?20…?33` alt alanları (karşı IBAN ve ad), RC/RD ters kayıtları, Aralık valörü + Ocak kaydı yıl atlaması, birden çok ekstre, açılış + hareket = kapanış denetimi. Dosya tarayıcıda okunur; `readStatementFile` MT940'ı kendisi tanır ve sihirbazın tablosuna çevirir, sütun eşlemesi otomatik oturur (.sta, .940, .mt940, .txt). |
| 3b | Dinî bayram kaydırması (2026–2030 tablosu) | kapandı | `treasury.ts` `RELIGIOUS_HOLIDAYS`: Ramazan (3 gün) ve Kurban (4 gün) bayramları 2026–2030. Arife yarım gün olduğu için son günü kaydırmaz. Vergi takvimi her kaydırılan kalemde nedeni yazar (`shiftReason`: "Kurban Bayramı, Hafta sonu"); ekran "yasal son gün … nedeniyle kaydırıldı" diye gösterir. |
| 3c | Döviz hesabı (elle kur, iki para biriminde bakiye) | kapandı | Hesap para birimi TRY/USD/EUR/GBP/CHF (CHECK). Döviz hesabına elle kur ve kur günü; TL hesabına kur girilmez (400). Satırı olan hesabın para birimi değişmez (409). Hesap kartında döviz bakiyesi ve TL karşılığı; kur yoksa "TL karşılığı hesaplanmıyor". Eşleme ve öneriler TL karşılığıyla çalışır; eşlemede kullanılan kur satıra yazılır, sonradan kur değişse de eşlenmiş satırın TL karşılığı değişmez. Hazinede döviz hesapları TL karşılığıyla toplanır, kursuz olanlar toplama katılmaz ve adıyla bildirilir. |
| 3d | Çek görüntüsü eki | kapandı | `FinanceDocumentOwner` enum'una `CHEQUE`; mevcut belge altyapısı (PNG/JPEG/WEBP/PDF, en çok 3). Çek ayrıntısında "Çek / senet görüntüsü" bölümü, listede görüntü sayısı. Ekleme yetkisi `INVOICE_APPROVE` ya da `FINANCE_MANAGE`; görme `FINANCE_VIEW`. |
| 4 | Dar ekran tabloları → kart (`ResponsiveTable`) | kapandı | Dönüştürülenler: mutabakat mektupları ve mutabakat turları, muhasebe dönem kapanışında şube kırılımı / stok değerinin en büyük kalemleri / kapanış geçmişi, sabit maliyet tanımları ve ödeme planı, KDV raporu (cari tablosu, toplam alta) ve KDV grupları, sayım listesi / sayım satırları (onay kutusu, sayılan miktar girişi ve "stokta yok" kartta) / sayım kontrolü, parti listesi / parti hareketleri / geri çağrılan partiler / geri çağırma listesi. Bu turun finans sayfalarından banka satırları, çekler ve hazinenin haftalık akışı zaten kart görünümündeydi; yeni eklenen ekranlar (gider aç penceresi, döviz alanları) dar ekrana uygun yazıldı. Sığdığı için tablo kalanlar "Yapılmayanlar"da. |
| 5 | Luca / Logo / Mikro örnek dosya üreten test, ekrandaki "denenmedi" notu | kapandı | `apps/api/src/accounting/accounting-ornek.spec.ts`: altı dengeli fişlik örnek dönem (Mart 2027) her düzen için CSV ve XLSX üretir, CSV'yi `apps/api/test/fixtures/muhasebe-ornek/yevmiye-<düzen>-ornek.csv` ile birebir karşılaştırır (yenilemek için `MUHASEBE_ORNEK_YENILE=1`), XLSX'in geçerli zip olduğunu, GG.AA.YYYY tarihi, borç = alacak, TL çevirisi ve 1'den başlayan satır numarasını dener. Yevmiye sekmesinde GENEL dışındaki düzende "Denenmedi: … gerçek {Luca/Logo/Mikro} kurulumuna yüklenerek doğrulanmadı" uyarısı; ekran testi notun yerinde durduğunu dener. |
| 6 | (Yönetici ek işi, denetim2-b B9) Ekstre satırından doğrudan gider kaydı açma | kapandı | `POST /finance/bank-lines/:id/expense` (`FINANCE_MANAGE`): yalnız eşleşmemiş çıkış satırı; kategori zorunlu, şube aynı işletmeden seçilebilir (varsayılan hesabın şubesi), açıklama ve tedarikçi adı satırdan gelir. Gider banka havalesi olarak satırın gününe yazılır, kapalı muhasebe dönemine yazmaz, döviz satırında güncel kurla TL'ye çevrilir (kur yoksa 400) ve açıklamaya döviz tutarı yazılır. Satır bu giderle eşlenmiş sayılır (`expense_created`). Eşleme geri alınınca açılan gider de silinir (yumuşak silme, denetim kaydıyla). Denetim kaydı: `bank.line_expense_created` + `finance.expense_created`. Ekranda eşleşmemiş çıkış satırında "Gider aç" düğmesi ve kategori/şube penceresi. |

Kapanan: 6 maddenin 6'sı.

## Kararlar ve gerekçeler

- **Gelir kaynağı ayrı grafik**: mevcut grafik bileşeni yığılmış ve gruplu çubuğu aynı anda çizemiyor; "Gelir ve gider" grafiğine dokunmadan altına yığılmış ikinci grafik eklendi. Abonelik katmanı yok, çünkü müşteriye abonelik satışı kaydı sistemde yok.
- **Kur elle**: dış kur servisi dış hesap ve sözleşme ister; kural gereği açılmadı. Kur günü saklanır ve ekranda yazılır.
- **Eşleme kuru satıra yazılır**: cari bakiyesi, eşleme anındaki kurla yazılan belgeden gelir; sonradan kur değişince geçmiş belgelerin tutarı değişmesin.
- **Satırdan açılan gider geri almada silinir**: satır ve gider tek işlem gibi davranır; elle açılmış bir gidere eşleme (var olan yol) geri alınınca gider silinmez.
- **2028–2030 bayram tarihleri hesaplıdır**: Diyanet takvimi bu yıllar için resmî ilan edilmedi; tablo `confirmed: false` işaretli, bir gün kayabilir. 2026 ve 2027 ilan edilmiş tarihlerle.
- **Mutabakat sayfası** `k-fatura` dalı ortak dala girdikten sonra, birleştirilmiş hali üstünde dönüştürüldü.

## Sınama (sayılarla)

- Sunucu ve web tip denetimi temiz (birleştirmeden sonra). Sunucu birim testleri (`--selectProjects unit`, birleştirmeden sonra): 248 takım, 2332/2332 geçti. Yeni: `src/treasury/sfinans.spec.ts` (bayram tablosu, kaydırma ve neden, TL çevirisi), `src/accounting/accounting-ornek.spec.ts` (örnek dosyalar).
- Veritabanı testleri (PG 54455, birleştirmeden sonra): `sfinans`, `treasury`, `finance`, `rls-coverage`, `accounting-close`, `ledger` e2e: 6 takım, 101/101 geçti.
- Yeni `test/sfinans.e2e-spec.ts` (6 test): döviz hesabı ve kur, hazine toplamı ve kursuz hesap bildirimi, döviz satırının cariye TL karşılığıyla eşlenmesi ve kurun satırda kalması, para birimi değişikliğinin 409'u, satırdan gider (TL ve döviz), giriş satırına ve başka işletme kategorisine 400, ikinci kez 409, geri almada giderin silinmesi, başka hesabın 404'ü, çek görüntüsü (ekle, ayrıntı, liste sayısı, başka hesap 404, sil), vergi takviminde Kurban Bayramı kaydırması, gelir kaynağı alanları ve ekstre iskonto toplamı.
- Web testleri (birleştirmeden sonra; finans, stok, muhasebe klasörleri, `components`, `mt940`, `bankStatement`, `rehber.test.tsx`, `design.test.tsx`, `kabuk2.test.tsx`): 38 dosya, 302/302 geçti. Önceki koşuda düşen tek test `rehber.test.tsx` "sahibin menüsündeki her sayfanın elle yazılmış turu var" idi (bildirimler, satış ekranı ödeme raporları, rapor dosyaları sayfalarının turu eksikti; bu dalın sayfaları değil, ortak dalda da düşüyordu); ortak daldaki düzeltme birleşince geçiyor. Bu turda yeni sayfa ve menü satırı eklenmedi.
- Yeni web testleri: `src/lib/mt940.test.ts` (7), `src/pages/panel/finance/sfinans.test.tsx` (5: kur yardımcıları, döviz bakiyesi ve satır tutarı, Gider aç penceresi ve gönderilen gövde, kursuz hesapta kapalı düğme ve giriş satırında düğme yokluğu, dar ekranda KDV grupları ve sabit maliyet kartları), `accounting.test.tsx` içinde "denenmedi" notu.
- Tarayıcıda gözle bakılmadı (yerel sunucu açılmadı); ekranlar yalnız ekran testleriyle sınandı.

## Göç

`20270301144000_treasury_fx_cheque_image`: `bank_accounts.fx_rate` (numeric 18,6, > 0), `bank_accounts.fx_rate_date`, `bank_accounts.currency` CHECK (TRY/USD/EUR/GBP/CHF), `bank_statement_lines.fx_rate`, `bank_statement_lines.expense_created` (varsayılan false), `FinanceDocumentOwner` enum'una `CHEQUE`.

## Çakışma beklenen dosyalar

`apps/api/prisma/schema.prisma`, `apps/api/src/audit/audit.ts`, `apps/api/src/finance/expenses.service.ts`, `apps/api/src/finance/finance.controller.ts`, `apps/api/src/finance/finance-reports.service.ts`, `apps/api/src/treasury/*` (bank.service, cheques.service, tax-calendar.service, treasury.controller/.dto/.service/.ts), `apps/web/src/lib/finance.ts`, `apps/web/src/lib/ledger.ts`, `apps/web/src/lib/treasury.ts`, `apps/web/src/lib/bankStatement.ts`, `apps/web/src/pages/panel/finance/{FinanceReportsPage,PartyDetailPage,BankAccountsPage,BankImportWizard,ChequesPage,TaxCalendarPage,TreasuryPage,RecurringCostsPage,RecurringCostDetailPage,VatReportsPage,common}.tsx`, `apps/web/src/pages/panel/finance/MutabakatPage.tsx`, `apps/web/src/pages/panel/stock/{CountsPage,LotsPage}.tsx`, `apps/web/src/pages/panel/accounting/{JournalTab.tsx,PeriodsTab.tsx,accounting.test.tsx}`.

Canlıya alırken: yalnız göç (`prisma migrate deploy`); yeni ortam değişkeni ya da rol betiği adımı yok.

## Yapılmayanlar

- **Gerçek Luca / Logo / Mikro doğrulaması** kodla kapanmaz: örnek dosyalar üretiliyor ve sınanıyor, ama programların gerçek kurulumuna yüklenmedi (yazılım indirilmez, lisans gerekir). Ekrandaki "denenmedi" notu bu yüzden duruyor.
- **Otomatik kur** yok: kur elle girilir. Merkez Bankası ya da banka kuru çekmek dış servis ister.
- **Bankadan otomatik ekstre / MT940'ın bankadan alınması** kodla kapanmaz (banka sözleşmesi ve kimlik bilgisi); MT940 dosyası elle yüklenir.
- **Kur farkı muhasebesi** (kur değerlemesi, kur farkı geliri/gideri fişi) yok; döviz hesabı TL karşılığını güncel kurla gösterir.
- **2028–2030 bayram günleri** hesaplıdır, ilan edilince tablo güncellenmeli.
- **Dar ekran**: dar ekranda sığdığı için tablo kalanlar: KDV raporunda "orana göre" ve "aya göre" (3 sütun), dönem kapanışının maliyet tablosu (etiket–tutar), mutabakat toplu e-posta sonucundaki "gönderilmeyen mektuplar" (2 sütun). Demirbaş ayrıntısındaki "Amortisman tablosu" yıllara göre çok sütunlu bir döküm; yatay kaydırmalı kutuda bırakıldı.
- **Çek karnesi** (verilecek çek yapraklarının seri takibi) yok.
- **Alt ekip** açılamadı (yukarıda).
