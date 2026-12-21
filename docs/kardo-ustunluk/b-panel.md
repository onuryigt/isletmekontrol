# b-panel: dil son tur (panel1, panel2, panel3, genel, kabuk)

Görev: `14-dil-son-tur.md`. Dal: `kardo/b-panel`. Yalnız dil; davranış değişmedi. Türkçe görünen metin değişmedi (bağlamlı anahtarın etiketi Türkçede görünmez).

## Sonuç

| Ölçüt | Durum |
|---|---|
| `i18n-denetim` (kendi 271 dosyam, birleştirmeden sonra) | 0 |
| `i18n-denetim --genis` (kendi 271 dosyam) | 0 (başta 154) |
| `i18n-parca durum` panel1/panel2/panel3/genel/kabuk | altı dilde 0 eksik |
| Bütün sözlük: eksik, yer tutucu uyumsuz, parçalar arası çelişki | 0 / 0 / 0 |
| `npx vitest run src/i18n` | 31/31 |
| web `tsc --noEmit` | 0 hata |
| Alanımın web testleri (panel kök, inspections, person, genel alt klasörleri, components, api, i18n, legal/privacy/public, pages kök testleri), `kardo/ustunluk` birleştirildikten sonra | 126 dosya, 1117 test geçti |

Geniş sayım için yapılanlar: `tx()` sabitlerinin gösterildiği yerler `t(...)`/`translate(...)` ile sarıldı; şablon dizgeleri yer tutuculu anahtara çevrildi (`'{n} talebi onayla'`, `'{sira}. kademeye {kalan}'` vb.); `settings/settingsIndex.ts` içindeki `keywords` satırları `// i18n-ignore: arama sözcükleri Türkçe kalır`; `OpenApiPage.tsx` curl örneği `i18n-ignore-next-line: komut örneği çevrilmez`. Araçların yakalamadığı birkaç çıplak metin de sarıldı (gün kısaltmaları, CSV başlıkları, grafik dizi adları, `'Ayrılmış kişi'`, `'Tek seferlik'` vb.).

## Bağlamlı anahtarlar (34)

Ortak kanon (b-finstok `kanon.md` A) ve b-pos ekleriyle harfi harfine aynı çeviri kullanıldı; yeni açtıklarım iki ekibe bildirildi.

| Anahtar | en | de | fr | es | ru | ar |
|---|---|---|---|---|---|---|
| İşlem\|eylem, İşlemler\|eylem | Actions | Aktionen | Actions | Acciones | Действия | إجراءات |
| İşlem\|olay (kayıttaki tek eylem) | Action | Aktion | Action | Acción | Действие | الإجراء |
| İptal\|durum | Cancelled | Storniert | Annulé | Anulado | Отменено | ملغى |
| İptal\|sayı | Cancellations | Stornos | Annulations | Anulaciones | Отмены | الإلغاءات |
| İptal\|sertifika (geri alma düğmesi) | Revoke | Widerrufen | Révoquer | Revocar | Отозвать | إلغاء |
| Açık\|anahtar / Kapalı\|anahtar (modül, 2FA, rapor aboneliği) | On / Off | An / Aus | Activé / Désactivé | Activado / Desactivado | Вкл. / Выкл. | مفعّل / معطّل |
| Kullan\|eylem | Use | Verwenden | Utiliser | Usar | Использовать | استخدام |
| Yayında\|durum | Published | Veröffentlicht | Publié | Publicado | Опубликовано | منشور |
| Yayın\|tarih | Published | Veröffentlicht am | Publication | Publicación | Опубликовано | النشر |
| Giriş\|mesai / Çıkış\|mesai | Clock-in / Clock-out | Kommen / Gehen | Arrivée / Départ | Entrada / Salida | Приход / Уход | الحضور / الانصراف |
| İzin\|yetki | Permission | Berechtigung | Autorisation | Autorización | Разрешение | صلاحية |
| Puan\|skor | Score | Bewertung | Score | Puntuación | Оценка | التقييم |
| Eksik\|skor (puan derecesi) | Lacking | Lückenhaft | Incomplet | Incompleto | Неполно | ناقص |
| Kurulum\|sihirbaz | Setup | Einrichtung | Configuration | Configuración | Настройка | الإعداد |
| Tur\|rehber | Tour | Tour | Visite guidée | Recorrido | Тур | جولة |
| Fiş\|belge (muhasebe fişi) | Voucher | Buchungsbeleg | Pièce comptable | Comprobante | Бухгалтерский документ | قيد |
| Kalem\|belge / Kalemler\|belge | Line item(s) | Position(en) | Ligne(s) | Línea(s) | Позиция / Позиции | بند / البنود |
| Süresi geçen\|gecikme | Overdue | Überfällig | En retard | Vencido | Просрочено | متأخر |
| Süresi dolan\|durum | Expired | Abgelaufen | Expirés | Vencidos | Истёк срок | منتهية |
| Giren\|kişi | Entered by | Erfasst von | Saisi par | Registrado por | Внёс | أدخله |
| Son gün\|aralık | Last day | Letzter Tag | Dernier jour | Último día | Последний день | اليوم الأخير |
| Verilen\|atama | Assigned | Zugewiesen | Attribuées | Asignadas | Назначено | المسندة |
| Verildi\|vardiya (açık vardiya doldu) | Filled | Vergeben | Attribué | Asignado | Назначено | مُسندة |
| Kalan\|denetim (denetimden kalan) | Failed | Nicht bestanden | Échoués | No superados | Не пройдены | الراسبة |
| Tekrar\|sayı | Repeats | Wiederholungen | Répétitions | Repeticiones | Повторы | مرات التكرار |
| Planlar\|takvim (denetim planları) | Schedules | Zeitpläne | Planifications | Programaciones | Расписания | الجداول |
| Aktarıldı\|prim | Transferred | Übertragen | Transféré | Transferido | Перенесено | تم الترحيل |
| Bağlama\|boş (seçenek: bağlama) | Don’t link | Nicht verknüpfen | Ne pas rattacher | No vincular | Не привязывать | بدون ربط |
| Kalem\|stok (sayım kalemi, CountsPage) | Item | Artikel | Article | Artículo | Позиция | صنف |
| Çalışma saatleri\|şube | Opening hours | Öffnungszeiten | Horaires d’ouverture | Horario de apertura | Часы работы | ساعات العمل |

Yeni etiketler (ortak listede yoktu): `olay`, `anahtar`, `tarih`, `gecikme`, `kişi`, `atama`, `vardiya`, `denetim`, `takvim`, `prim`, `sertifika`, `şube`, `boş` (`anahtar` ve `boş` b-pos ile ortak).

Bilerek çıplak bırakılanlar: iptal düğmesi olarak `İptal`, kapalı gün olarak `Kapalı` (çalışma saatleri, tatiller, dönemler), durum olarak `Açık`, BonusPage `Puan`/`Planlar` (mevcut çeviri doğru), franchise/muhasebe `Bakiye` (zaten Balance/Saldo), sayfalama `Önceki`.

## Bilinen yanlışlar

| Anahtar | Parça | Önce | Şimdi |
|---|---|---|---|
| Market (modül pazaryeri) | kabuk | Market / Markt / Épicerie / Supermercado / Магазин продуктов / بقالة | Marketplace / Marktplatz / Marketplace / Marketplace / Маркетплейс / سوق التطبيقات |
| Satış ekranı | kabuk | de Kasse, fr Caisse, ru Касса (kasa ile çakışıyordu) | Sales screen / Verkaufsbildschirm / Écran de vente / Pantalla de venta / Экран продаж / شاشة البيع |
| Veriliş (sertifika/belge tarihi) | panel2, genel | Issued / Ausgabe / Attribution / Entrega / Выдача / التسليم | Issue date / Ausstellungsdatum / Date de délivrance / Fecha de expedición / Дата выдачи / تاريخ الإصدار |
| Yarıda (yarıda kalan eğitim) | genel | — | Unfinished / Unvollständig / Inachevés / Sin terminar / Не завершено / غير مكتملة |
| fr sıra eki | panel2 | `{n}. kıdem yılı`, `ekipte {sira}./{ekip}` | « année d’ancienneté n° {n} », « rang {sira} sur {ekip} dans l’équipe » |
| Çalışma saatleri | genel/panel | iş saatleriyle karışıyordu | şube açılış saati için `Çalışma saatleri\|şube` |

Doğrulandı, değiştirilmedi: `{gun} net ciro` ({gun} "Bugün" ya da tarih; altı dilde okunuyor). `{ay} şirket` alanımda yok.

Alanımda olmayan bilinen yanlışlar (dokunulmadı): "Al (X)/Öde (Y)", "Palet", "Kazanım", "Yol", "Hatlar", "Derin", "S barkodu üret", "Ödemeyi üstlenen" (pos/lib/stok). Stok de kalemleri b-finstok'ta.

## b-finstok raporundan bana düşenler

- lib sabitlerinin çizim yerleri `t()` ile sarıldı: `support/SupportPage.tsx` ve `iletisim/HqConversationPage.tsx` destek kategorisi (etiket ve açıklama), `franchise/BillsTab.tsx` fatura durumu, `ShiftRequestsPage.tsx` talep türü sekmesi, `sales-reports/SalesReportPage.tsx` `Pick` seçenekleri (STATES "İptal" dahil). `TrainingCoursePage` ders türü zaten `t()` ile çiziliyordu. Bundan sonra bağlam lib parçasında verilebilir (b-finstok işletecek): `phase54.ts` "Kurulum" → `Kurulum|destek`, `training.ts LESSON_KIND_LABEL.LINK` → `Bağlantı|ders`, `format.ts SHIFT_REQUEST_TYPE_LABEL.HANDOVER` → `Devir|vardiya`, `franchiseOffice.ts BILL_STATUS_LABEL.VOID` ve `salesReports.ts STATES` iptal → `İptal|durum`.
- `Kalem`: CountsPage'de sayım kalemi anlamındaydı → `Kalem|stok`; personel ödemelerindeki `Kalem` (ödeme kalemi) için fr "Poste", es "Partida" doğru, çıplak kaldı.
- `Giriş`/`Çıkış`: alanımda giriş-çıkış kaydı anlamındaki bütün kullanımlar `|mesai` oldu; çıplak kalanlar oturum anlamında, ar الدخول/الخروج doğru.
- `Önceki`: yanlış kullanım `pages/panel/pos/PosPriceVersionDetail.tsx:192` (pos2'nin dosyası); `Önceki|değer` orada açılmalı. Alanımda `Önceki` yalnız sayfalama.
- `Giren|kişi` ru "Внёс" (üç ekipte aynı). Ortak etiketli anahtarlarda parçalar arası çelişki 0.

## Yazım

- fr: kendi beş parçamda `: ; ? !` önüne ve `« »` içine U+00A0 (panel1 9, panel2 1+, panel3 80, genel 6, kabuk 74 değer).
- ar: `?`→`؟`, `,`→`،`, `;`→`؛` (panel2 18, genel 1, kabuk 1; e-posta örneği ve sayı ayırıcıları korundu).
- ru: sayıdan sonra çekimli ad gelen 110 kalıp sayıdan bağımsız biçime çevrildi ("Смены: {n}", "Ответы: {n}", "и ещё заявок: {n}"); "чел.", "ч", "мин", "дн." kısaltmaları kaldı.
- es: genel'de "costo" → "coste" (İspanya); izin = permiso (de ausencia), yetki = autorización.
- Başka ekibin parçasıyla ortak olduğu için değiştirilemeyenler aşağıda.

## Terim tablosu

b-finstok `kanon.md` B tablosu aynen benimsendi (06 sözlüğü öncelikli). Alanımda geçenler:

| TR | en | de | fr | es | ru | ar |
|---|---|---|---|---|---|---|
| parti | batch | Charge | lot | lote | партия | دفعة |
| SKT | expiry date | MHD | DLC | fecha de caducidad | срок годности | تاريخ انتهاء الصلاحية |
| iş emri | work order | Fertigungsauftrag | ordre de fabrication | orden de producción | производственное задание | أمر عمل |
| hat | line | Linie | ligne | línea | линия | خط إنتاج |
| yarı mamul | semi-finished product | Halbfertigprodukt | produit semi-fini | producto semielaborado | полуфабрикат | منتج نصف مصنّع |
| talep | request | Anforderung | demande | solicitud | заявка | طلب توريد |
| sevk | dispatch | Versand | expédition | envío | отгрузка | شحن |
| karantina | quarantine | Sperre | quarantaine | cuarentena | карантин | الحجر |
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
| kadro kuralı | staffing rule | Besetzungsregel | règle d’effectif | regla de plantilla | правило укомплектования | قاعدة التوظيف |
| giriş-çıkış kaydı | clock-in/out record | Stempelung | pointage | fichaje | отметка прихода и ухода | سجل الحضور والانصراف |
| karne | scorecard | Bewertungsbogen | fiche d’évaluation | ficha de evaluación | карта оценки | بطاقة تقييم |
| kiosk | kiosk | Kiosk | borne | quiosco | киоск | كشك |
| kalem | line item | Position | ligne | línea | позиция | بند |
| servis / marş | course / fire | Gang / Abruf | service / envoi | pase / marchar | подача / запуск | دفعة التقديم / إطلاق |
| kroki | floor plan | Grundriss | plan de salle | plano | схема зала | مخطط القاعة |
| kademe | tier | Stufe | palier | nivel | уровень | مستوى |
| damga | stamp | Stempel | tampon | sello | штамп | ختم |
| para puan | cash points | Geldpunkte | points monétaires | puntos monetarios | денежные баллы | نقاط نقدية |
| ciro dışı | non-revenue | umsatzneutral | hors chiffre d’affaires | fuera de ventas | вне выручки | خارج الإيرادات |
| açık fiyat | open price | offener Preis | prix libre | precio abierto | свободная цена | سعر مفتوح |
| senet | promissory note | Solawechsel | billet à ordre | pagaré | вексель | سند لأمر |
| iskonto | discount / discounting | Rabatt / Diskontierung | remise / escompte | descuento / descuento financiero | скидка / дисконтирование | خصم / خصم الأوراق التجارية |
| matrah | tax base | Bemessungsgrundlage | base imposable | base imponible | налоговая база | الوعاء الضريبي |
| muhtasar | Muhtasar | Muhtasar | Muhtasar | Muhtasar | Muhtasar | Muhtasar |
| Ba-Bs | Ba-Bs forms | Ba-Bs-Formulare | formulaires Ba-Bs | formularios Ba-Bs | формы Ba-Bs | نماذج Ba-Bs |
| valör | value date | Valuta | date de valeur | fecha valor | дата валютирования | تاريخ الاستحقاق الفعلي |
| karşılıksız | bounced | geplatzt | impayé | sin fondos | неоплаченный | مرتجع |
| satış ekranı | sales screen | Verkaufsbildschirm | écran de vente | pantalla de venta(s) | экран продаж | شاشة البيع |
| izin (personel) / izin (yetki) | leave / permission | Urlaub / Berechtigung | congé / autorisation | permiso (de ausencia) / autorización | отпуск / разрешение | إجازة / صلاحية |

Not: kabuktaki "Satış ekranı" es "Pantalla de venta"; kanon "Pantalla de ventas" (bağlamlı `Satış ekranı|kaynak` anahtarında). İkisi ayrı anahtar, çelişki yok; birleştirmede tek biçime çekilebilir.

## Anadil denetimi gerek

ru ve ar parçalarının tamamı anadil denetimi ister. Ayrıca:

| Anahtar | Dil | Neden |
|---|---|---|
| Kuver ortalaması | ar | "متوسط عدد الأغطية" kuver için alışılmış mı |
| Eksik\|skor | de, fr | "Lückenhaft"/"Incomplet" puan derecesi olarak doğal mı |
| Giren\|kişi | ru | "Внёс" erkek biçim; nötr karşılık aranmalı |
| Verildi\|vardiya | ru | "Назначено" açık vardiya için doğru mu ("Закрыта"?) |
| `{n}. kıdem yılı` | fr | "année d’ancienneté n° {n}" |
| `{ekip} ekip · {bireysel} bireysel · {rol} rol` | ru | iki nokta kalıbı uzun |

## Başka ekiplere

- es `Maliyet` / `Toplam maliyet`: pos1, pos2, stok "Costo"; genel'de "Coste" yapılamadı (çelişki). Ortak geçişte hepsi "Coste" olmalı.
- ru `ve {n} ürün daha`: pos2 "и ещё {n} товаров"; genel aynı kaldı. Sayıdan bağımsız "и ещё товаров: {n}" önerilir.
- `Bağlama` çıplak anahtar pos1/pos2'de "Linking" (yanlış; "bağlamayı seç" anlamında `Bağlama|boş` kullanılmalı).
- lib/tours `tx('Market')`: kabuk sözlüğündeki yeni çeviriyi kullanıyor (Marketplace); tur parçası kendi kopyası açarsa aynı çeviriyle yazmalı.
