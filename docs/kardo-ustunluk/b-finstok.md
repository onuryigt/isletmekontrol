# b-finstok: panel dili son tur (finans, stok, lib)

Dal: `kardo/b-finstok` (taban `origin/kardo/ustunluk`, teslimden önce yeniden birleştirildi). Görev: `14-dil-son-tur.md`. Parçalar: `finans` (`pages/panel/finance`), `stok` (`pages/panel/stock`, `purchasing`, `production`), `lib` (`lib/` — `tours`, `printRender` hariç — ve `pages/staff`). Üç yardımcı (parça başına bir) kullanıldı; ortak kararlar tek dosyadan verildi, diff ve denetimler tarafımdan koşuldu.

## Sayımlar

| Ölçüt | Önce | Sonra |
|---|---:|---:|
| `i18n-denetim --genis --dosya <kendi dosyalarım>` | 55 | **0** |
| `i18n-denetim` (varsayılan, kendi alanım) | 0 | 0 |
| `i18n-parca durum finans / stok / lib` | 0 | 0 / 0 / 0 |
| Eksik / yer tutucu uyumsuz / parçalar arası çelişki (6 dil) | 0 / 0 / 0 | 0 / 0 / 0 |
| Bağlamlı anahtar (sözlükte, benzersiz) | 0 | **49** (finans 16, stok 30, lib 8) — yaklaşık 125 çağrı yeri |

Geniş sayımın 55 satırından 48'i sarıldı; 7'si gerekçeli `// i18n-ignore`: `stock/fixtures.ts` 5 satır (test verisi), `lib/stockOutReasons.ts` `STOCK_OUT_REASON_CHOICES` (modül düzeyi liste; çizim yerinde çevrilmeli), `lib/taxId.ts` (yalnız satış ekranında gösterilen ileti; o ekran kendi dil altyapısını kullanır).

## Bağlam etiketleri

14'teki ortak etiketlerden kullanılanlar (çeviriler b-panel ve b-pos ile harfi harfine aynı; ikisine de yazıldı): `İptal|durum`, `İptal|sayı`, `İşlem|eylem`, `İşlemler|eylem`, `Kaldı|sınav`, `Puan|skor`, `Kalem|belge`, `Kalemler|belge`, `Kart|stok`, `Bakiye|stok`, `Parti|stok`, `Giriş|stok`, `Hedef|varış`, `Önceki|değer`.

Yeni etiketler (en | de | fr | es | ru | ar):

| anahtar | anlam | çeviri |
|---|---|---|
| `Teslim|stok` | teslim alınan miktar sütunu | Received / Erhalten / Reçu / Recibido / Получено / المستلم |
| `Teslim al|stok` | malı teslim almak | Receive / Annehmen / Réceptionner / Recibir / Принять / استلام |
| `Talep|stok`, `Yeni talep|stok`, `Talebi gönder|stok`, `Talebi reddet|stok`, `Açık talep yok|stok`, `Onay bekleyen talepler|stok`, `Talepler yükleniyor|stok` | ürün/satın alma talebi (de Anforderung; bağlamsızları personel/franchise talebi = Anfrage) | Request… / Anforderung… / demande… / solicitud… / заявка… / طلب توريد… |
| `Açılış|stok`, `Kapanış|stok` | dönem başı/sonu miktar | Opening, Closing / Anfangsbestand, Endbestand / Ouverture, Clôture / Inicial, Final / Начальный остаток, Конечный остаток / الافتتاحي, الختامي |
| `Eksik|miktar` | eksik miktar sütunu | Shortage / Fehlmenge / Manque / Faltante / Недостача / النقص |
| `Eksi bakiye|stok` | eksi stok | Negative stock / Negativer Bestand / Stock négatif / Existencias negativas / Отрицательный остаток / مخزون سالب |
| `Geri al|kayıt`, `Geri alındı|kayıt`, ` (geri alındı)|kayıt` | ters kayıtla geri alma | Reverse(d) / Stornieren, Storniert / Contrepasser, contrepassé / Revertir, Revertido / Сторнировать, Сторнировано / عكس القيد |
| `Geri al|arşiv`, `geri al|arşiv` | arşivden geri alma (önce "Undo") | Restore / Wiederherstellen / Restaurer / Restaurar / Восстановить / استعادة |
| `Kapananlar|kayıt` | kapatılmış geri çağırma kayıtları | Closed / Geschlossen / Clôturés / Cerrados / Закрытые / المغلقة |
| `Kapananlar|fatura`, `Kapanan|tutar` | ödemesi kapanan fatura/tutar | Settled / Ausgeglichen(e) / Soldé(es) / Liquidado(as) / Погашено, Погашенные / المسدَّد(ة) |
| `Açan|kişi`, `Açan:|kişi`, `Giren|kişi` | kaydı açan/giren kişi | Opened by / Eröffnet von / Ouvert par / Abierto por / Открыл / فتحه; Entered by / Erfasst von / Saisi par / Registrado por / Внёс / أدخله |
| `Puan yok|skor` | tedarikçi puanı yok | No score / Keine Bewertung / Aucun score / Sin puntuación / Нет оценки / لا يوجد تقييم |
| `Giriş|para`, `Çıkış|para` | para girişi/çıkışı (ar önce oturum açma/kapama) | Inflow, Outflow / Eingang, Ausgang / Entrée, Sortie / Entrada, Salida / Поступление, Списание / وارد, صادر |
| `Parti|okuma` | banka/fatura okuma partisi | Batch / Stapel / Lot / Lote / Партия / الدفعة |
| `Satış ekranı|kaynak` | ödeme/gider kaynağı | Sales screen / Verkaufsbildschirm / Écran de vente / Pantalla de ventas / Экран продаж / شاشة البيع |
| `Görünüm|liste`, `Konu|eposta`, `Turu kapat|mutabakat` | kabukta "görünüm (tema) / konu / ekran turu" diye çevrilmiş | View…, Subject…, Close round… |
| `Kişi|sayı` | misafir sayısı sıralaması | Guests / Gäste / Couverts / Comensales / Гостей / عدد الأشخاص |
| `Uygun|müsait` | personel müsait | Available / Verfügbar / Disponible / Disponible / Доступен / متاح |
| `Açık|tema` | açık renk teması (b-pos ile aynı) | Light / Hell / Clair / Claro / Светлая / فاتح |

## Düzeltilen bilinen yanlışlar

- de **Parti = Stapel** → stokta `Parti|stok` = Charge; finanstaki bütün "Parti" kullanımları okuma partisi (`Parti|okuma` = Stapel).
- de **Bakiye = Saldo** → stokta `Bakiye|stok` = Bestand, `Eksi bakiye|stok` = Negativer Bestand; stok anlamlı ~21 cümlede en/fr/es "balance/solde/saldo" → stock/stock/existencias.
- de **Önceki = Zurück** → değer anlamında `Önceki|değer` = Vorher; sayfalama düğmesindeki Zurück doğru olduğu için kaldı.
- de **Talep Anfrage/Anforderung** → stok/satın almada her yerde Anforderung (bağlamla).
- **Satış ekranı = Kasse** → finans ve lib'deki kaynak etiketlerinde `Satış ekranı|kaynak`; kendi parçalarımda de her yerde Verkaufsbildschirm, es "pantalla de venta" → "pantalla de ventas" (23 anahtar).
- **`{ay} şirket`** → `{ay}` ay etiketi (`monthLabel`); şirket limit doluluğu aria'sı: "Company ({ay})" vb.
- **Palet** (kroki aksesuarı, depo paleti): es/ru/ar renk paleti okuması → Palé / Поддон / منصة نقالة.
- **Kazanım** (sadakat puan kazanımı): altı dilde zaten aynı okuma; değişiklik yok (b-pos aynı anlam için `Kazanım|sadakat` açtı).
- **Yol** (personel yol yardımı) → Travel allowance / Frais de transport / Gastos de transporte / بدل المواصلات.
- **Hatlar** (üretim hatları) ar → خطوط الإنتاج. **Derin** (yapay zekâ hızı Hızlı/Dengeli/Derin): tutarlı, değişiklik yok.
- **Yarıda kaldı** (rehber) → Interrupted / Interrumpido / Прервано / توقف قبل الاكتمال.
- **çalışma saatleri**: satış raporunda işletmenin açık saatleri (es/ar düzeltildi); personel ekranında kişinin saatleri (doğru).
- fr **"1e"**: kendi parçalarımda yok.
- Ayrıca: `Kaldırma` (KDV kilidi kaldırma kaydı; en/de "Don't remove") → Unlock…; `Çekme` (POS ajanı veri çekme; "Withdrawal") → Data pull…; `Vadeli/Vadesiz` (banka hesap türü) → Time deposit / Demand deposit…; `Tedarik eden` → Supplied by…; de `Teslim deposu` → Empfangslager (Lieferlager ile aynıydı).

## Terim tablosu (kendi parçalarımda uygulanan)

| TR | en | de | fr | es | ru | ar |
|---|---|---|---|---|---|---|
| parti (stok/üretim) | batch | Charge | lot | lote | партия | دفعة |
| SKT | expiry date (Exp.) | MHD | DLC | fecha de caducidad (Cad.) | срок годности | تاريخ انتهاء الصلاحية |
| iş emri | work order | Fertigungsauftrag | ordre de fabrication | orden de producción | производственное задание | أمر عمل |
| hat | line | Linie | ligne | línea | линия | خط إنتاج |
| yarı mamul | semi-finished product | Halbfertigprodukt | produit semi-fini | producto semielaborado | полуфабрикат | منتج نصف مصنّع |
| talep (ürün/satın alma) | request | Anforderung | demande | solicitud | заявка | طلب توريد |
| sevk | dispatch | Versand | expédition | envío | отгрузка | شحن |
| karantina | quarantine | Sperre (gesperrt) | quarantaine | cuarentena | карантин | الحجر |
| malzeme | ingredient | Zutat | ingrédient | ingrediente | ингредиент | مكوّن |
| zimmet | assigned asset | Ausgabe an Mitarbeitende | dotation | asignación | закрепление за сотрудником | عهدة |
| demirbaş | fixed asset | Anlagegut | immobilisation | activo fijo | основное средство | أصل ثابت |
| kesim saati | cut-off time | Annahmeschluss | heure limite | hora de corte | время отсечки | آخر موعد |
| royalty | royalty | Lizenzgebühr | redevance | regalía | роялти | إتاوة |
| ekran turu | guided tour | Tour | visite guidée | recorrido guiado | тур по экрану | جولة تعريفية |
| mesai | work hours | Arbeitszeit | temps de travail | jornada | рабочее время | ساعات العمل |
| ajan | agent | Agent | agent | agente | агент | وكيل |
| istasyon | station | Station | poste | estación | станция | محطة |
| hazır vardiya | shift template | Schichtvorlage | modèle de créneau | plantilla de turno | шаблон смены | قالب مناوبة |
| kadro kuralı | staffing rule | Besetzungsregel | règle d'effectif | regla de plantilla | правило укомплектования | قاعدة التوظيف |
| giriş-çıkış kaydı | clock-in/out record | Stempelung | pointage | fichaje | отметка прихода и ухода | سجل الحضور والانصراف |
| karne | scorecard | Bewertungsbogen | fiche d'évaluation | ficha de evaluación | карта оценки | بطاقة تقييم |
| kiosk | kiosk | Kiosk | borne | quiosco | киоск | كشك |
| kalem | line item | Position | ligne | línea | позиция | بند |
| servis / marş | course / fire | Gang / Abruf | service / envoi | pase / marchar | подача / запуск | دفعة التقديم / إطلاق |
| kroki | floor plan | Grundriss | plan de salle | plano | схема зала | مخطط القاعة |
| kademe | tier | Stufe | palier | nivel | уровень | مستوى |
| damga | stamp | Stempel | tampon | sello | штамп | ختم |
| para puan | cash points | Geldpunkte | points monétaires | puntos monetarios | денежные баллы | نقاط نقدية |
| ciro dışı | non-revenue | umsatzneutral | hors chiffre d'affaires | fuera de ventas | вне выручки | خارج الإيرادات |
| açık fiyat | open price | offener Preis | prix libre | precio abierto | свободная цена | سعر مفتوح |
| senet | promissory note | Solawechsel | billet à ordre | pagaré | вексель | سند لأمر |
| iskonto (satır) / (kırdırma) | discount / discounting | Rabatt / Diskontierung | remise / escompte | descuento / descuento financiero | скидка / дисконтирование | خصم / خصم الأوراق التجارية |
| matrah | tax base | Bemessungsgrundlage | base imposable | base imponible | налоговая база | الوعاء الضريبي |
| muhtasar | Muhtasar (withholding return) | Muhtasar (Lohnsteueranmeldung) | Muhtasar (déclaration de retenues) | Muhtasar (declaración de retenciones) | Muhtasar (декларация по удержаниям) | Muhtasar (إقرار الاستقطاع) |
| Ba-Bs | Ba-Bs forms | Ba-Bs-Formulare | formulaires Ba-Bs | formularios Ba-Bs | формы Ba-Bs | نماذج Ba-Bs |
| valör | value date | Valuta | date de valeur | fecha valor | дата валютирования | تاريخ الاستحقاق الفعلي |
| karşılıksız | bounced | geplatzt | impayé | sin fondos | неоплаченный | مرتجع |

Uygulanan düzeltmeler: senet 11, matrah 4, muhtasar/Ba-Bs 1 (fr/es'de çevrilmemiş Türkçe kalmıştı), de karne 8+3, de SKT 8, es SKT kısaltması 2, ar talep 33, kroki 5, karşılıksız/valör/royalty/ciro dışı/kadro kuralı/malzeme/sevk birkaç anahtar.
Yazım: ru `{n}` + çekimli ad kalıbı 40 anahtarda sayıdan bağımsız biçime ("Товаров: {n}" düzeni); ar noktalama 2; fr bölünmez boşluk parçalarımda zaten temizdi, yeni anahtarlar U+00A0 ile; es Latin Amerika sözcüğü bulunmadı.

## Anadil denetimi gerek (ru/ar geneli hariç)

| dil | anahtar | neden |
|---|---|---|
| de | Solawechsel (11 anahtar) | gündelikte "Wechsel" yeterli olabilir |
| de | `Kapanış|stok` = Endbestand | "Schlussbestand" da olabilir |
| de | `Açan|kişi` = Eröffnet von | sayım için "Gestartet von" daha doğal olabilir |
| de/fr/es | Vadesiz / Vadeli | banka hesap türü adı |
| fr | `{ay} şirket` = "de l’entreprise ({ay})" | aria cümlesi içinde okunuş |
| fr | Karşılama = Couverture | tedarikçi teslim oranı; "Taux de service" olabilir |
| fr | Facture de redevances (Ücret faturası) | franchise ücret faturası karşılığı |
| es | Liquidado(as) (`Kapanan|tutar`, `Kapananlar|fatura`) | parçadaki diğer metinler "cancelado" kullanıyor |
| es | `Kapanış|stok` = Final, `Açılış|stok` = Inicial; Palé; Factura de cuotas | kısa sütun başlığı / terim |
| fr/es | `Kişi|sayı` = Couverts / Comensales | sıralama başlığı olarak doğallık |
| en | fatura cümlelerinde "items" | "kalem" finansta ödeme/gider kalemi de demek; yalnız kısa sütun/aria anahtarlarına bağlam verildi |

## Başka parçalarda görülen hatalar (dokunulmadı)

- **kabuk**: `Satış ekranı` de/fr/ru "Kasse/Caisse/Касса" (b-panel düzelttiğini bildirdi). `receipts.ts SOURCE_KIND_LABEL.POS`'a bağlam verilemedi: `posPanel.test.tsx:169` değeri doğrudan bekliyor.
- **Bağlam verilemeyen lib sabitleri** (değer başka ekibin sayfasında `t()`'siz çiziliyor; önce çizim yeri düzeltilmeli):
  - `posFloor.ts FIXTURE_LABEL.POOL` "Havuz" (yüzme havuzu; panel1'de bahşiş havuzu diye çevrilmiş): `pages/pos/FloorScreen.tsx:671`, `fixtureName`.
  - `training.ts LESSON_KIND_LABEL.LINK` "Bağlantı" (link; fr/es/ru/ar "bağlanma"): `TrainingCoursePage.tsx:287, 382`.
  - `franchiseOffice.ts BILL_STATUS_LABEL.VOID` (`franchise/BillsTab.tsx:36`), `salesReports.ts STATES` (`SalesReportPage` `Pick`): "İptal" durumu.
  - `format.ts SHIFT_REQUEST_TYPE_LABEL.HANDOVER` "Devir" (vardiya devri; genel'de "Carried over"): `ShiftRequestsPage.tsx:87, 297`.
  - `phase54.ts` destek kategorisi "Kurulum" (panel3/tur'da Installation): `HqConversationPage:211`, `SupportPage:236`.
  - `apiAccess OUTCOME_LABEL` "Kabul" (panel2'de fiil): `posAgent.tsx`.
  - `t()`'siz çizimler: `posAgent.tsx:404, 412, 487, 489`, `loyalty/*` `TX_KIND_LABEL`, `PosStockOutsPage.tsx:387` `STOCK_OUT_REASON_CHOICES`.
- **ortak bağlamsız anahtarlar**: `Giriş`/`Çıkış` ar الدخول/الخروج (oturum anlamı); `Kalem` fr "Poste", es "Partida" (belge satırı anlamında değil); `Para puan` pos1'de en "Money points", es "Puntos en dinero" (terim tablosuyla uyuşmuyor).
- **tur**: `lib/tours/partI.ts` "Yeni talep" stok talebini anlatıyor, de "Neue Anfrage" → `Yeni talep|stok` olmalı.
- **pos2/panel1**: `PosPriceVersionDetail:192` `t('Önceki')` değer anlamında → `Önceki|değer`.
- **satış ekranı** (kapsam dışı): `pages/pos/ApprovalPage.tsx:176` "Talepler yükleniyor", `RequesterTable.tsx:31` "Talep" sarılmamış.
- `lib/rehber.test.tsx:37` "Başlangıç" bölüm değerini doğrudan beklediği için bağlam verilmedi.

## Yapılmayanlar

- Yukarıdaki bağlam verilemeyen lib sabitleri (çizim yerleri başka ekiplerde).
- Finans uzun cümlelerinde "items" → "line items" toplu yeniden yazımı (kalem anlamı karışık).
- "Önerilen" için ayrı bağlam (anahtar panel3/tur ile ortak, mevcut "Recommended" kabul edilebilir).
- `taxId.ts`, `STOCK_OUT_REASON_CHOICES` gerekçeli ignore.

## Sınama

- `node scripts/i18n-denetim.mjs --genis --dosya <218 kendi dosyam>`: 0. `node scripts/i18n-denetim.mjs`: altı dilde 0 eksik, 0 yer tutucu uyumsuz, 0 çelişki (birleştirmeden sonra da).
- `node scripts/i18n-parca.mjs durum finans|stok|lib`: hepsi 0.
- Web `npx tsc --noEmit -p tsconfig.json`: 0 hata (birleştirmeden sonra).
- `npx vitest run src/i18n src/lib src/pages/staff src/pages/panel/finance src/pages/panel/stock src/pages/panel/purchasing src/pages/panel/production` + değişen lib dosyalarını içe aktaran diğer 16 test dosyası: 69 dosya, 535 test geçti (birleştirmeden sonra). Test dosyası değiştirilmedi.

## İkinci tur (b-panel `b4cc34fe` birleştikten sonra)

Çizim yerleri artık `t()`/`translate()` ile sarılı olan lib sabitlerine bağlam verildi (çizim yerleri tek tek doğrulandı; Türkçede ham `Metin|bağlam` görünmez):

| sabit | anahtar | çizim yeri | en / de / fr / es / ru / ar |
|---|---|---|---|
| `phase54.ts SUPPORT_CATEGORY_OPTIONS` SETUP | `Kurulum|destek` | SupportPage, HqConversationPage | Setup / Einrichtung / Configuration / Configuración / Настройка / الإعداد |
| `training.ts LESSON_KIND_LABEL.LINK` | `Bağlantı|ders` | TrainingCoursePage, MyTrainingPage | Link / Link / Lien / Enlace / Ссылка / رابط |
| `format.ts SHIFT_REQUEST_TYPE_LABEL.HANDOVER` | `Devir|vardiya` | ShiftRequestsPage, MyShiftsPage | Handover / Übergabe / Passation / Traspaso de turno / Передача смены / تسليم المناوبة |
| `franchiseOffice.ts BILL_STATUS_LABEL.VOID` | `İptal|durum` | franchise/BillsTab | kanon |
| `salesReports.ts STATES` cancelled | `İptal|durum` | SalesReportPage `Pick` | kanon |
| `apiAccess.ts OUTCOME_LABEL.ACCEPTED` | `Kabul|durum` | posAgent | Accepted / Angenommen / Accepté / Aceptado / Принято / مقبول |

Dokunulmayan: `posFloor.ts FIXTURE_LABEL.POOL` ("Havuz") — `pages/pos/FloorScreen.tsx:671`, `lib/posFloor.ts fixtureName` (424'teki iletiye ham girer) ve `pos/floorLayout.ts fixtureName` değeri hâlâ `t()`'siz döndürüyor/çiziyor.

Sınama: `i18n-denetim` 0 eksik/uyumsuz/çelişki; web `tsc` 0 hata; `vitest run src/i18n` + bu sabitleri içe aktaran sayfa testleri: 77 dosya, 838 test geçti.
