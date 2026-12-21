# k4-muhasebe (kapatma turu) raporu

Dal `kardo/k4-muhasebe`. Göç: `20270301171000_k4_muhasebe`. Görev: `13-kapatma-turu.md` "Ekip k4-muhasebe".

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç: kim iyi |
|---|---|---|---|---|
| Fişler (A1) | e-Adisyon için satır satır seçim | Yalnız "sayfadaki kapalıların hepsi" | Satırda ve başlıkta seçim kutusu, "Seçilenleri e-Adisyon XML olarak indir (n)" düğmesi, "sayfadaki hepsi" duruyor (`web/.../ReceiptsPage.tsx`) | Biz: iki yol birden, seçilebilir yalnız kapalı adisyonlar |
| Vade hatırlatması (B13) | Borçluya hatırlatma gider | Yalnız panel bildirimi | İşletme ayarında e-posta ve SMS anahtarı (varsayılan kapalı); borçlu cariye (alacak tarafı) e-posta varsa e-posta, telefon varsa SMS; var olan posta/SMS soyutlamaları; her gönderim `ledger_due_reminder_sends` kaydında (kime, kanal, sonuç), aynı vade ve kanal için tek satır; cari kartında "Bu cariye vade hatırlatması gönderme"; ayar sekmesinde ve cari kartında gönderim geçmişi (`api/.../controls/controls.service.ts`, `controls.controller.ts`, `controls.ts`, `parties.service.ts`; `web/.../VatLockTab.tsx`, `PartyDetailPage.tsx`) | Biz: kanal bazında açma, cari bazında kapatma, gönderim geçmişi, tekrar yok |
| Mal kabul (C6) | Fiyat sapması mal kabulde de sorulur | Yalnız elle stok girişinde ve alış faturasında | Sipariş teslim alımında son alış fiyatından eşiği aşan satır 409 `PRICE_DEVIATION`; ekranda sapan satırlar ve onay kutusu; onaylanınca denetim kaydına `priceDeviations` (`api/.../purchasing.service.ts`, `purchasing.dto.ts`, `stock-entries.service.ts`; `web/.../OrderDetail.tsx`) | Biz: üç giriş yolunda da aynı kural, çift soru yok |
| Reçete sürümü (D4) | — | Bekleyen kutusunda "Onayla" not gerekince hata veriyordu; ortak dalda onarım ekibi sürümler penceresini açar yaptı | Kutu önceden söyler ("Birim maliyet %x artıyor; onaylarken karar notu istenir") ve notu doğrudan kutudaki pencerede sorar; liste eskiyse sunucunun `COST_NOTE_REQUIRED` yanıtı da aynı pencereyi açar (`api/.../production-setup.service.ts` `pendingVersions` → `noteRequired`, `costPct`; `web/.../production/Recipes.tsx`). Onarım ekibinin "sürümler penceresine git" davranışının yerine geçti. | Biz |
| Personel ödemeleri (A13) | 8 işlem türü süzgeci | Tür (hak ediş/ödeme) × 7 kalem süzgeci | Yapılmadı (aşağıda) | Belirsiz |
| Stok tüketimi (49–50) | Rapordan eyleme geçiş | Sapma yalnız toplamda | Ürün satırında sapma sütunu; eşiği aşan satır işaretli, "Sayım iste" (o ürün için o günün sayım kartını yalnız o ürünle açar; varsa var olanı açar) ve "Reçeteyi düzelt" (reçeteler sayfası `?malzeme=` ile yalnız o malzemeyi kullananlar); eşik işletme stok ayarı, varsayılan %10, boş: kapalı, rapordan değiştirilir (`api/.../stock-reports.service.ts`, `stock-counts.service.ts` `productIds`, `stock-recipes.service.ts` `ingredientId`, `stock-sales.service.ts`, `stock2.dto.ts`; `web/.../ConsumptionPage.tsx`, `RecipesPage.tsx`) | Biz |
| Gelir ve gider (41) | Önceki döneme göre değişim | Yalnız bu dönem kaynak dağılımı | Sunucu önceki eş uzunluktaki dönemi hesaplar (`previousRange`, `previousRevenueSources`, `revenueSourceChanges`: tutar farkı ve yüzde); ekranda kaynak tablosu (`api/.../finance.ts`, `finance-reports.service.ts`; `web/.../FinanceReportsPage.tsx`) | Biz |
| Alış faturası fiyat sapması (koordinatör ek işi) | — | Stok kartı tabanında g ile kg çevrilmeden kıyaslanıyordu (önceden var olan hata) | Önceki fiyat birim ailesi içinde şimdiki satırın birimine çevrilir; aile farklıysa ya da birim bağı yoksa ve yazılı birim aynı değilse sapma hesaplanmaz (`api/.../controls.ts` `comparablePrevious`, `controls.service.ts`) | Düzeldi |

## Yapılmayanlar

- **A13 personel ödeme türleri:** Harita (`00-rea-harita.md`) yalnız "personel ve işlem türü (8) süzgeci" diyor; türlerin adları hiçbir belgede yok, Kardo'ya girmek yasak. `ALTER TYPE … ADD VALUE` geri alınamadığı için tahminle tür eklenmedi. Bizde süzgeç Tür (hak ediş/ödeme) × Kalem (maaş, prim, emekli, mesai, avans, yol, diğer) olarak zaten 14 birleşim veriyor. Türlerin adları bakılıp yazılırsa eklenir.

## C6: teslim alımı ve fiyat sapmasını çağıran yollar

Temel: onarım ekibinin tablosu (`t-onarim.md` "Ekranı olmayan çağıranlar").

| Yol | Çağıran | Durum |
|---|---|---|
| Sipariş teslim alımı `POST /purchasing/orders/:id/receipts` | Panel `OrderDetail` → teslim penceresi | Yeni kural: sapma gösterilir, onay kutusuyla yinelenir. |
| Aynı uç, fatura zaten stoğa işlemişse (`invoiceStocked`) | — | Stok girişi yapılmadığı için sorulmaz (faturada A8 sordu). |
| Mobil, dış API (`/v1`), Windows uygulamaları | — | Teslim alım ucu yok (`/v1` yalnız fiş ve stok seviyesi okur). |
| Elle stok girişi | Panel `EntriesPage` | Değişmedi (zaten soruyor). |
| Alış faturası onayı | Panel fatura onay penceresi | A8 soruyor; ardından `createIn` ikinci kez sormaz (çift soru yok). |
| e-Fatura kutusu, toplu belge okutma | Taslak üretir | Onay panelde, A8 ile. |
| Faturalı depo transferi | `stock-transfers.service` | Onarım ekibinin kararı geçerli: kural uygulanmaz, sapma `ledger.invoice_price_deviation_recorded` kaydına düşer. Birim çevirme düzeltmesi bu kaydı da doğru yapar. |

## Onur'a söylenecek

- **Sıkılaşma (C6):** Sipariş teslim alımında son alış fiyatından %20 (satın alma ayarı `entryPriceAlert`, elle girişle aynı eşik) ya da daha fazla sapan satır artık onaysız kaydedilmez. Bugüne kadar sessiz geçiyordu. Eşik boşaltılırsa kapanır. Var olan bir veritabanı testi (`u-stok` karne testi, kasıtlı fiyat oynatıyor) onay bayrağıyla güncellendi.
- **Davranış değişikliği (A8):** Fatura fiyat sapması artık g/kg gibi birimleri çeviriyor. Önceden yanlış "%99 sapma" çıkan satırlar artık çıkmaz; birimi çevrilemeyen (aile farklı ya da bağsız ve yazılı birimi farklı) satırda hiç sapma hesaplanmaz.
- **B13 varsayılan kapalı:** Borçluya e-posta/SMS gönderimi her işletmede kapalı başlar; açılması işletmenin kararı. SMS, sunucudaki SMS sürücüsü (`SMS_DRIVER`) kapalıysa kayda "Gönderilemedi" olarak düşer. Yalnız alacak tarafındaki (cari bize borçlu) taksit ve ödeme sözü için gider.
- **D4:** Onarım ekibinin "Onayla → sürümler penceresi" davranışı, kutuda doğrudan not soran pencereyle değiştirildi (testi de buna göre).
- **Göç** `20270301171000_k4_muhasebe`: `finance_control_settings` iki sütun (varsayılan false), `ledger_parties.no_due_reminder` (false), yeni tablo `ledger_due_reminder_sends` (RLS + FORCE + `tenant_isolation`, `TENANT_MODELS`), `stock_settings.usage_deviation_alert` (varsayılan 10). Geri alınamaz adım yok.

## Sınama

- Tip denetimi: API 0 hata, web 0 hata (ortak dal birleştikten sonra).
- Web: dokunulan alanlar ve `src/i18n` 32 dosya, 309 test geçti.
- API birim: finance, stock, purchasing, production, sales 31 dosya, 320 test geçti.
- Veritabanı (`PG_PORT=54461`): `k4-muhasebe` (6 yeni test) ve dokunulan modüllerin testleri (purchasing, production, u-muhasebe, u-stok, stock-recipes, stock-shipping, ledger, ledger-cari2, finance, sfinans, rls) 12 dosya, 198 test geçti.
- Dil: eklenen 38 metin `panel2`, `finans`, `stok` parçalarına altı dilde eklendi; `--genis` dokunulan dosyalarda yeni satır göstermiyor (kalan 5 satır öncekiler).

## Bizde zaten daha iyi olanlar

- Fiyat sapması üç giriş yolunda (elle giriş, mal kabul, fatura) aynı eşik mantığıyla ve denetim kaydıyla çalışıyor; fatura yolunda tedarikçi bazlı geçmiş de var.
- Reçete sürümünde dört göz kuralı ve maliyet artışında zorunlu not.
- Vade hatırlatmasında "kaç gün önce" ayarı ve tekil kayıtla tekrar önleme.
