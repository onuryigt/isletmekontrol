# k4-personel: personel, satış raporu, ayarlar, kurulum dosyaları (kapatma turu)

Görev: `13-kapatma-turu.md`, "Ekip k4-personel". Kardo'ya girilmedi. Dal `kardo/k4-personel`. Göç: `20270301173000_k4_personel` (yeni tablo yok; bir enum değeri, bir sütun).

| Kardo sayfası | Kardo'da daha iyi olan | Bizde durum (önce) | Yapılan (dosya) | Sonuç |
|---|---|---|---|---|
| Denetim › günlük anket (P19) | Soru ağırlığıyla yüzde | Günlük anket özeti her soruyu eşit sayıyordu; soru bankasında `weight` vardı ama kullanılmıyordu | Sunucu: `inspections/daily-survey.ts` (`weightedYesPct` gün, kişi ve toplamda; soru başına `weight`), `daily-survey.service.ts` (gönderimde soru ağırlığı yanıta yazılır; eski yanıtlarda soru bankasındaki güncel ağırlık). Ekran: `SurveySummaryDialog.tsx` ağırlıklı ve düz yüzde yan yana, açıklama satırı, soru tablosunda "Ağırlık" sütunu | Biz: iki yüzde birlikte; ağırlık sonradan değişse de geçmiş günün yüzdesi kaymaz |
| Prim › hedef ölçütü (P14) | "Abonelik/üyelik satışı" hedefi | Ölçütlerde yoktu | Sunucu: `bonus/bonus.ts` (`SUBSCRIPTIONS`, `countsJoins`, `isSalesMetric(metric, productMatch)`, kime yazılır metni), `bonus.dto.ts`, `bonus.service.ts` (ilerleme: abonelik ürünü satış adedi + yeni sadakat üyesi; modül kapalıysa ilgili kısım düşer), şema `BonusMetric` + göç. Ekran: `lib/bonus.ts` (tür, birim, hedef metni, gövde), `bonus/TargetKinds.tsx` (hedef türü + "Abonelik ürünleri" alanı), `BonusPage.tsx` (kime yazılır seçenekleri, canlı hedef kartı metni) | Biz: kişiye ya da şube toplamına yazılabilir; ne saydığı ekranda yazılı |
| Satış raporu › ortalama hesap (37) | Hariç tutulanların ortalamaya etkisi görünür | Ortalama hariç tutulanlar olmadan tek sayıydı, listesi yoktu | Sunucu: `sales/sales-depth.service.ts` (hariç tutma açıkken iki sütun: "hariç tutulanlar olmadan" ve "bütün fişler"; `averageExcluded` listesi; dışa aktarımda taban ve "Ortalamadan hariç: …" satırları). Ekran: `SalesReportPage.tsx` (`AverageExcluded` etiketleri, yazdırma başlığında da), `lib/salesReports.ts` | Biz: iki sayı yan yana ve neyin hariç olduğu ekranda ve dosyada |
| Rapor aboneliği › uyarılar (51) | Planlanan–gerçekleşen çalışma farkı uyarısı | Abonelik uyarılarında yoktu; fark yalnız Çalışma saatleri raporundaydı | Sunucu: `report-delivery/work-hours-alert.ts` (yeni), `report-subscriptions.service.ts` (eşik verilmişse çalışma saatleri raporundan farkı aşanlar "Eşik uyarıları"na), `workforce/working-hours.service.ts` (şube süzgeci), `sales/sales-report-settings.ts` (`workHoursDiffMin`, 15–6000 dk; alan gönderilmezse eski değer korunur), `digest.ts` açıklama. Ekran: `SalesThresholdsDialog.tsx` "Çalışma saati farkı" alanı (saat), `lib/reportShortcuts.ts` | Biz: eşik işletmece ayarlanır; abonelik e-postasında kişi, şube ve fark |
| Kurulum dosyaları | (iç iş) | `POS_STOCK_OUT_REOPEN_INTERVAL_MINUTES` ve başka 9 zamanlayıcı iki kurulum dosyasında yoktu (verilmezse kapalı kalıyorlardı) | `deploy/docker-compose.yml`, `deploy/.env.example`, `apps/api/.env.example` (aşağıdaki tablo) | Tamam |
| Rapor düzeltmeleri | (iç iş) | `u-rapor-isletme.md` ana tablo 52'yi "yapılmadı · Kardo" diyordu, ek bölüm "Biz"; `u-pano.md` yanlış dosya yolu | İki rapor düzeltildi | Tamam |

### Kurulum dosyalarındaki zamanlayıcılar

Koddaki bütün `*_INTERVAL_MINUTES`, `*_HOURS` ve `*_TICK_MS` değişkenleri tarandı. Canlı varsayılanlar `deploy/docker-compose.yml` ve `deploy/.env.example`'da aynı. `apps/api/.env.example` yerel geliştirme içindir: zamanlayıcılar orada 0 (kapalı) kalır, önerilen değer açıklamada yazılı. `TRAINING_REMINDER_INTERVAL_MINUTES` orada bilerek 0 bırakıldı; canlı dosyalarda zaten 15.

| Değişken | Varsayılan (canlı) | Ne yapar | Önce |
|---|---|---|---|
| SALES_TARGET_CHECK_INTERVAL_MINUTES | 15 | Ciro hedefi ve gün içi uyarılar | vardı |
| SHIFT_REQUEST_EXPIRY_INTERVAL_MINUTES | 5 | Süresi dolan vardiya taleplerini kapatır | vardı |
| SHIFT_REQUEST_PEER_HOURS / _MANAGER_HOURS | 48 / 72 | Talep yanıt süreleri (saat) | vardı |
| NOTIFICATION_OUTBOX_INTERVAL_MINUTES | 5 | Bildirim kuyruğu gönderimi | vardı |
| BILLING_RENEWAL_INTERVAL_MINUTES | 0 | Abonelik yenileme (gerçek sağlayıcı bağlanınca 60) | vardı |
| BILLING_JOBS_INTERVAL_MINUTES | 0 (deploy/api.env.example) | Abonelik e-postaları, fatura denemeleri | vardı (api.env) |
| ACCOUNT_PURGE_INTERVAL_MINUTES | 60 | Silme günü gelen hesapları siler | vardı |
| POS_HUB_INTERVAL_MINUTES | 5 | Kasa çekme, gecikme, Z uyarısı | vardı |
| API_LOG_PRUNE_HOURS | 24 | Veri API kayıt temizliği | vardı |
| TASK_RECURRENCE_INTERVAL_MINUTES | 15 | Tekrarlı görevlerin günlük görevi | .env.example'a eklendi |
| INSPECTION_SCHEDULE_INTERVAL_MINUTES | 15 | Planlı denetimleri açar, geciken bildirir | vardı |
| TRAINING_REMINDER_INTERVAL_MINUTES | 15 | Eğitimden bir gün önce hatırlatma | vardı |
| ACK_DOCUMENT_INTERVAL_MINUTES | 30 | Belge onayı bildirimleri | .env.example'a eklendi |
| PERSONNEL_DOCUMENT_CHECK_INTERVAL_MINUTES | 60 | Özlük belgesi bitiş bildirimi | vardı |
| PRODUCT_LAUNCH_CHECK_INTERVAL_MINUTES | 10 | Lansman gününde ürünü kasada açar | vardı |
| SCHEDULED_NOTICES_INTERVAL_MINUTES | 1 | Vardiya/görev hatırlatmaları, geç kalma, çıkış unutma, zamanlanmış duyurular | **eklendi** |
| FINANCE_JOBS_INTERVAL_MINUTES | 15 | Eksik kasa kapanışı, sabit maliyet ödemeleri | **eklendi** |
| BREAK_MONITOR_INTERVAL_MINUTES | 5 | Mola hakkı aşımı, unutulan mola | **eklendi** |
| LOT_EXPIRY_SYNC_INTERVAL_MINUTES | 30 | Son kullanması geçen partiye satış engeli | **eklendi** |
| POS_STOCK_OUT_REOPEN_INTERVAL_MINUTES | 1 | Süresi dolan "tükendi" işaretini kaldırır, kasalara menü olayı | **eklendi** |
| BRANCH_DOCUMENT_CHECK_INTERVAL_MINUTES | 60 | Şube belgesi bitiş uyarısı (boşsa özlük aralığı) | **eklendi** |
| ACCOUNTING_TRANSFER_INTERVAL_MINUTES | 60 | Muhasebe aktarım sırası (kodda da 60) | **eklendi** |
| PRINT_QUEUE_TICK_MS | 2000 | Yazdırma kuyruğu adımı, ms (kodda da 2000) | **eklendi** |

Sır (anahtar, parola) örnek dosyalara değerle yazılmadı.

## Yapılmayanlar

- Kalan yok. P14'te ön ödemeli paket ya da müşteri aboneliği diye ayrı bir kayıt kodda yok (yalnız platformun kendi faturalama `Subscription`'ı, `LoyaltyMember`, kasa cüzdanı ve bakiye talebi var). Bu yüzden ölçüt, planda listelenen abonelik ürünlerinin satış adedi (`SaleItem`, iade düşer, ikram sayılmaz) artı dönemde açılan yeni sadakat üyeleri olarak kuruldu. Ayrı abonelik kaydı gelirse ölçüt ona bağlanmalı.
- Kurulum dosyaları için otomatik denetim (her zamanlayıcı iki dosyada mı) yazılmadı; tarama elle yapıldı, tablo yukarıda.

## Sınama

- Tip denetimi: API 0, web 0 hata (ortak dalın son ucuyla ikinci birleşimden sonra; aşağıdaki koşular da o uçta).
- Sunucu birim: `daily-survey.spec.ts`, `bonus.spec.ts`, `work-hours-alert.spec.ts` (yeni), `digest.spec.ts`: 34/34.
- Web: `k4Personel.test.tsx` (yeni: ağırlıklı yüzde ekranı, abonelik hedefi türü/metni/gövdesi ve form alanı, ortalamadan hariç etiketleri, çalışma saati eşiği girişi), `uPersonel.test.tsx`, `sales-reports`, `inspections`, `src/i18n`: 13 dosya, 150/150.
- Veritabanı (PG_PORT 54463): `k4-personel.e2e-spec.ts` (yeni: abonelik ölçütü kişiye/şubeye, sadakat kapalıyken, ürünsüz plan, kategoriyle daraltma reddi; abonelik önizlemesinde eşik yokken uyarı yok, eşik 60 dk → fark 6 sa olan kişi yazılır, farkı küçük olan yazılmaz, 5 dk reddedilir, alan gönderilmeyince eşik korunur), `u-personel` (ağırlıklı yüzde, ağırlık sonradan değişince geçmiş yüzde aynı), `report-network` (iki ortalama sütunu, liste, CSV), `bonus`, `bonus-targets`, `bonus-loyalty`, `inspections`, `u-rapor-satis`, `report-delivery`, `u-rapor-isletme`, `franchise-office`, `rls-coverage`: 12 dosya, 131/131.
- Dil: yeni metinler `t()`/`tx()` ile sarıldı; panel1 (19) ve genel (7) parçalarına altı dilde çeviri yazıldı. `lib/bonus.ts`'in yeni metinleri `lib` parçası ortak dalda olmadığı için panel1 parçasına yazıldı (prim ekranları panel1'de).

## Bizde zaten daha iyi olanlar

- Çalışma saatleri raporu kişi ve gün bazında planlanan/gerçekleşen farkı zaten gösteriyordu; bu turda aynı hesap abonelik e-postasına bağlandı, ikinci bir hesap yazılmadı.
- İzinde planlanan/gerçekleşen fark (52) ek bölümde zaten yapılmıştı; yalnız raporun ana tablosu düzeltildi.

## Onur'a söylenecek

- Göç `ALTER TYPE "BonusMetric" ADD VALUE 'SUBSCRIPTIONS'` geri alınamaz (Postgres enum değeri silinemez). Ayrıca `sales_report_settings.work_hours_diff_min` sütunu eklendi (boş = kapalı).
- "Abonelik/üyelik satışı" neyi sayar: planda yazılan abonelik ürünlerinin satış adedi + dönemde kaydedilen yeni sadakat üyeleri. Ürün listesi boşsa yalnız üyeler sayılır. Kategori ya da ödeme tipiyle daraltılamaz (400). Sadakat modülü kapalıysa üye kısmı, satış modülü kapalıysa ürün kısmı düşer.
- Çalışma saati farkı uyarısının varsayılanı kapalı: mevcut abonelik e-postaları değişmez. Eşiği işletme Satış raporu eşikleri penceresinden açar (0,25–100 saat). Abonelik sahibinin raporları görme izni yoksa bu uyarı atlanır; başka uyarı da yoksa e-postadaki "Uyarı yok." satırına nedeni eklenir.
- Şube gelir raporunun dışa aktarımına (CSV/Excel) altta bir boş satır ve ortalama tabanı satırı eklendi; hariç tutma açıksa "Ortalamadan hariç: …" satırı da. Dosyayı otomatik okuyan biri varsa son satırları görmezden gelmeli.
- Eski istemci eşik kaydederken yeni alanı göndermezse kayıtlı eşik silinmez (korunur); silmek için `null` gönderilir.
- Kurulum: canlıda zamanlayıcılar açık gelecek (ör. `SCHEDULED_NOTICES` 1 dk, `POS_STOCK_OUT_REOPEN` 1 dk, `FINANCE_JOBS` 15 dk, `BREAK_MONITOR` 5 dk). Bunlar şimdiye kadar kurulumda verilmediği için kapalıydı; sunucuya giden ilk sürümde bildirimler (geç kalma, mola, kasa kapanışı hatırlatması) başlar. İstenmeyen varsa sunucu `.env`'inde 0 yapılmalı.
