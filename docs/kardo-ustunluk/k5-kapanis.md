# k5-kapanis · beşinci denetimin kapanış işleri

Görev: `17-kapanis.md`, Ekip k5-kapanis. Dal `kardo/k5-kapanis`. Göçler: `20270301175000_k5_uye_izin_kaynagi`, `20270301175100_k5_finans`.
Kardo'ya tarayıcıyla girilmedi.

| Madde | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|
| 1 · B13 takılı gönderim | Süreç düşerse satır PENDING kalıyor, teklik yüzünden bir daha gitmiyordu. FAILED satır yeniden denenmiyordu. | Tabloya `attempts` ve `last_attempt_at` eklendi. PENDING satır 15 dk sonra, FAILED satır 15/30 dk arayla yeniden deneniyor; kendiliğinden en çok 3 deneme. Satır atomik talep ediliyor (`claimSend`, koşullu `updateMany`). `POST /finance/due-reminder-sends/:id/retry` ucu FINANCE_MANAGE/APPROVE ister. Ekranda deneme sütunu (n/3), sonraki deneme zamanı ve "Yeniden dene" var. Dosyalar: `api/src/finance/controls/controls{,.service}.ts`, `web/.../finance/VatLockTab.tsx`, `web/src/lib/controls.ts`. Test: `api/test/k5-finans.e2e-spec.ts` (eşzamanlı 3 tur tek e-posta; eşzamanlı 2 elle deneme sonucu 200+409) ve `controls.spec.ts`. | Biz |
| 2 · 49–50 "Sayım iste" | Bugünün kartı varsa `skipped` dönüyor, ürün karta eklenmiyordu. | Yanıta depo başına `results` eklendi (CREATED / ADDED / ALREADY / CLOSED / EXISTS). Ürün açık karta ekleniyor ve denetim kaydı (`stock.count_lines_added`) yazılıyor. Ekran hangi depoda hangi karta ne olduğunu söylüyor. Dosyalar: `api/src/stock/stock-counts.service.ts`, `web/.../stock/ConsumptionPage.tsx`. Test: `k5-sadakat.e2e-spec.ts`, `stock2.test.tsx`. | Biz (kapalı kart için aşağıya bakın) |
| 3a · Üyenin kendi izni | İzin yalnız panelden giriliyordu; kaynağı kayıtlı değildi. | `PUT /mobile-app/consent` ucu yalnız oturumdaki üyeye yazar. Alan `contact_consent_source`: PANEL ya da MEMBER. `/uye` kartında açık rıza metni ve anahtar var, varsayılanı kapalı. Panelde kaynak görünüyor. Dosyalar: `mobile-extras.{service,controller}.ts`, `loyalty-birthday.service.ts`, `MemberAppExtras.tsx`, `LoyaltyBirthday.tsx`. Test: `k5-sadakat.e2e-spec.ts` (başka üyeye ya da işletmeye yazamaz), `MemberAppPage.test.tsx`, `loyaltyBirthday.test.tsx`. | Biz |
| 3b · E-posta kanalı | Üyenin e-postası yalnız özet olarak saklanıyor. | **Eklenmedi: Onur'un kararı** (e-posta adresini saklamak kişisel veri kararı). | — |
| 3c · Yılda tek puan | Yalnız "uygulama önce verdiyse biz vermeyiz" yönü engelliydi. | O yıl bizim kutlama puan verdiyse uygulamanın doğum günü kuralı bildirimi gönderiyor, puanı 0 yazıyor. Test: `k5-sadakat.e2e-spec.ts`. | Biz |
| 4 · 78 asistan kaynağı | Bağlantı kuralı vardı ama adisyon, fatura ve cari döndüren araç yoktu. | Üç araç eklendi: `find_sale`, `find_invoice`, `find_party`. Yetki ve şube kapsamı sunucuda denetleniyor (liste servisleriyle aynı). Kaynak bağlantısı tek kayda iniyor (`?fis=`, `?belge=`, `/cariler/<id>`). MCP'de de var. Dosyalar: `api/src/ai/{catalog,tools,ai.service,mcp.controller}.ts`. Test: `k5-kayit-araclari.spec.ts`, `k5-asistan.e2e-spec.ts` (başka şube, yalnız AI_USE yetkisi, başka hesap). | Biz |
| 5 · 9 not kapsamı | Ayıklanan not yalnız olay kaydına düşüyordu; ekran bilmiyordu. | Yanıta ek alan `droppedNotes` eklendi: komut, çevrimdışı yeniden oynatma, paket siparişi ve onun tekrarı. Kasa bilgi gösteriyor; paket formu ve paket panosu da gösteriyor. Çevrimdışı kuyrukta eşitlemeden sonra kısa bildirim çıkıyor. Dosyalar: `api/src/pos/{tickets.service,offline.service}.ts`, `delivery/orders.service.ts`, `web/src/pages/pos/{droppedNotes.ts,SaleScreen.tsx,delivery/*,offline/{sync,runtime}.ts}`. Test: `k5-not-kapsam.e2e-spec.ts`, `k5-not-kapsam.test.tsx`. | Biz |
| 6 · A1 e-Adisyon | Yalnız seçili adisyonların XML zip'i vardı. | `POST /sales/receipts/e-adisyon/pdf`: tek PDF, birleşik PDF ya da zip (pdfkit / `PdfReport`). `POST /sales/receipts/e-adisyon/sap`: xlsx. SAP sütunları muhasebe aktarımındaki `sapColumns` ve `sapCheck` ile aynı; fiş `ticket-journal.ts` `ticketEntry` ile kuruluyor. Seçim, `E_ADISYON_MAX`, 403 ve `X-Skipped` XML ucuyla aynı. Ekranda düğmeler ve PDF biçimi seçimi var; SAP şirket kodu yalnız FINANCE_VIEW sahibine görünüyor. Test: `k5-adisyon.e2e-spec.ts`, `receipts.test.tsx`. | Biz (kodla kapanan kısım). Gerçek iletim entegratöre bağlı. |
| 7 · A13 personel ödemesi | Havalede banka yalnız serbest metindi; hesap süzgeci yoktu. Tür ve şekil süzgeci ile dışa aktarım vardı. | İsteğe bağlı `bank_account_id` (yalnız ödeme + havale). Yeni hazine hareketi yazılmıyor; banka ekstresi satırı `STAFF` eşlemesiyle ödemeye bağlanıyor, böylece çift kayıt olmuyor. Eşli ödemede değişiklik ve silme 409 dönüyor. Listeye hesap süzgeci, dışa aktarıma hesap ve "ekstreye eşlendi" sütunları eklendi. Enum eklenmedi. Dosyalar: `api/src/staff-payments/*`, `api/src/treasury/{bank.service,treasury.dto}.ts`, `StaffLedger.tsx`, `StaffPaymentsPage.tsx`, `BankAccountsPage.tsx`. Test: `k5-finans.e2e-spec.ts`. | Biz |
| 8 · Kurulum dosyaları | `BILLING_JOBS_INTERVAL_MINUTES` iki deploy dosyasında yoktu. `ACCOUNTING_TRANSFER_INTERVAL_MINUTES` ve `PRINT_QUEUE_TICK_MS` `apps/api/.env.example`'da yorum satırıydı. | Üçü de eklendi; varsayılanlar öteki dosyalarla aynı (0, 60, 2000). Yeni bekçi `api/src/config/timer-env-files.spec.ts`: koddaki bütün `*_INTERVAL_MINUTES` ve `*_TICK_MS` adlarını tarar (22 değişken), üç dosyada yorum dışı atama arar. Eski hâliyle düştüğü doğrulandı. | Kapandı |
| 9 · t-onarim | 33. satır artık güncel değildi. | Tek cümlelik "Sonraki not" eklendi. | Kapandı |

## Yapılmayanlar

- **2, kapalı kart için yeni kart:** `stock_counts_warehouse_day_key` tekil dizini (depo + gün, arşivlenmemiş) aynı gün ikinci kartı engelliyor. Bu kuralı gevşetmek sayım raporlarının "günde bir kart" varsayımına dokunur. Bu yüzden dizine dokunulmadı. Kapalı kartta ürün eklenmiyor; ekran sebebini açıkça söylüyor (CLOSED: "aynı gün ikinci kart açılamaz"). Karar Onur'da.
- **3b e-posta kanalı:** Onur'un kararı.
- **6 gerçek e-Adisyon iletimi:** dış hesap (entegratör) gerekiyor.

## Sınama (birleştirmeden sonra, `e95ae4e4` üstünde)

- `npm run prisma:generate -w apps/api`: tamam.
- API tip denetimi: 0 hata. Web tip denetimi: 0 hata.
- API birim testleri (ai, pos, sales, finance, staff-payments, treasury, loyalty, mobile-app, stock, config): 157 dosya, 1577 test, hepsi geçti.
- Web vitest (`src/i18n`, receipts, k5-not-kapsam, MemberAppPage, pos/delivery, pos/offline, components/assistant, stock2, loyaltyBirthday, ledger, treasury, staffPayments): 45 dosya, 663 test, hepsi geçti.
- `i18n-denetim --kapsam` ve `--kapsam --genis`: ikisi de 0.
- db testleri (PG_PORT 54465): k5-finans, k5-adisyon, k5-sadakat, k5-asistan, k5-not-kapsam, k4-muhasebe, k4-sadakat-dogum-gunu, k4-sadakat-not-kapsam, u-muhasebe. 9 dosya, 47 test, hepsi geçti.
- Alt ekiplerin birleştirmeden önce ayrıca koştukları: treasury, sfinans ve staff-payments e2e (36/36); ai, u-ai, ai-write, ai-s, k4-ai-anahtar, pos-kitchen-replay ve pos-e13 (73/73); pos-print-queue, pos-options ve pos-cross-account (32/32); mobile-extras (geçti).
- i18n'e yalnız yeni anahtarlar eklendi, altı dilde: finans 13, panel2 9, tur 9, stok 6, pos2 2.

## Onur'a söylenecek

1. **B13 varsayılan değişti:** başarısız ya da yarıda kalan vade hatırlatması artık kendiliğinden yeniden gönderiliyor. En çok 3 deneme; 15 dk, sonra 30 dk arayla. Vadesi geçmiş, kanalı kapanmış, "istemiyorum" işaretli ya da adresi silinmiş kayda gönderim gitmiyor; gerekçe kayda yazılıyor.
2. **A13:** personel ödemesi için ayrı hazine hareketi yazılmıyor; ekstredeki çıkış satırı ödemeye eşleniyor. Eşli ödeme, eşleme geri alınmadan değiştirilemiyor ve silinemiyor. Ekstrede eşli satırda kişi adı görünüyor (FINANCE_VIEW sahibi görür).
3. **Doğum günü:** uygulamanın doğum günü kuralı, o yıl bizim kutlama puan verdiyse artık puan vermiyor; yalnız bildirim gönderiyor. Var olan izinlerin kaynağı göçte PANEL yazıldı. **E-posta kanalı sizin kararınız** (adresi düz saklamak gerekir).
4. **Sayım iste:** ürün artık o günün açık kartına ekleniyor. Kapalı kartta ikinci kart açmak için günlük tekil dizinin değişmesi gerekiyor; değiştirilmedi.
5. **Asistan:** içinde fiş ya da fatura numarası, ya da cari adı geçen serbest sorular yeni tek kayıt araçlarına gidiyor. Fiş aramasında `receipt_no` için dizin yok; arama görünen şubelerle ve en çok 6 satırla sınırlı.
6. **Not kapsamı:** `droppedNotes` yanıta eklenen yeni bir alan. Android/iOS kasa uygulamaları güncellenene kadar göstermez. Kasa ekranları kendi `tr()` dilini kullanıyor; yeni ileti panel `t()` ile yazıldı, panel dilinde görünür.
7. **e-Adisyon:** SAP Excel, satış görme yetkisine ek olarak şubede finans görme (FINANCE_VIEW) istiyor; yevmiye aktarımıyla aynı kural. PDF imzasız bir arşiv kopyasıdır ve resmî belge yerine geçmez; bu her sayfada yazıyor. Tahsilatı ciroya girmeyen adisyon SAP dosyasında fiş olmuyor, atlananlar sayılıyor.
8. **Kurulum:** `BILLING_JOBS_INTERVAL_MINUTES` deploy dosyalarına `deploy/api.env.example` ile aynı varsayılanla, yani **0 (kapalı)** yazıldı. Abonelik e-postalarının canlıda çalışması için açıkça değer (önerilen 15) verilmeli.
