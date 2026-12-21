# b-pos: panel dili son tur (pos1, pos2, tur)

Dal `kardo/b-pos`. Görev: `14-dil-son-tur.md`. Ortak dal (`origin/kardo/ustunluk`) teslimden önce alındı.

## Sonuç

| Ölçüt | Durum |
|---|---|
| `i18n-denetim` (varsayılan) benim dosyalarımda | 0 |
| `i18n-denetim --genis` benim dosyalarımda | 72 → 0 |
| `i18n-parca durum pos1 / pos2 / tur` | altı dilde 0 eksik |
| Tüm ağaç: eksik / yer tutucu / parçalar arası çelişki | 0 / 0 / 0 |
| web `tsc` | 0 hata |
| `vitest` (src/i18n, panel/pos, panel/loyalty, panel/ai, rehber, tourOptional, phase51) | 68 dosya, 708 test geçti |

Türkçe görünen metin değişmedi; davranış değişmedi. `--genis` düzeltmeleri: 47 tx sabiti çizimi `t()`'ye alındı; 25 düz metin `t()`'ye ya da adlandırılmış yer tutuculu tek anahtara çevrildi (`'{istek} istek · {jeton} jeton'`, `'KDV {oran} · net {tutar}'`, `'Yeni {tur}'` vb.). Gerekçeli `i18n-ignore` gerekmedi.

## İş 1: bağlamlı anahtarlar (43)

Kanon (b-finstok tablosu, harfi harfine aynı çeviri): `İptal|durum`, `Açık|durum`, `Kullan|eylem`, `Kalem|belge`, `Kalemler|belge`, `İşlem|eylem`, `İşlemler|eylem`, `Önceki|değer`, `Hedef|varış`, `Kaldı|sınav`, `Giren|kişi` (ru finans'taki "Внёс" ile aynı).

Yeni açtıklarım (b-finstok ve b-panel'e iletildi; b-panel kendi `Açık|ayar`, `Kapalı|ayar`, `Bağlama|seçenek` anahtarlarını bunlara çevirdi):

| Anahtar | Yer | en / de / fr / es / ru / ar |
|---|---|---|
| `İptal|eylem` | vazgeç düğmeleri | Cancel / Abbrechen / Annuler / Cancelar / Отмена / إلغاء |
| `Açık|anahtar`, `Kapalı|anahtar` | aç-kapa ayarları (15 yer) | On / An / Activé / Activado / Вкл. / مفعّل · Off / Aus / Désactivé / Desactivado / Выкл. / معطّل |
| `Açık|tema` | ekran teması | Light / Hell / Clair / Claro / Светлая / فاتح |
| `Hesap|mutfak` | garson çağrısı "hesap" | Bill / Rechnung / Addition / Cuenta / Счёт / الحساب |
| `Etiket|yazıcı` | yazıcı türü | Label / Etikett / Étiquette / Etiqueta / Этикетка / ملصق |
| `İzin|rıza` | iletişim izni | Consent / Einwilligung / Consentement / Consentimiento / Согласие / الموافقة |
| `Bağlama|boş` | "bağlama" seçeneği | Don’t link / Nicht verknüpfen / Ne pas rattacher / No vincular / Не привязывать / بدون ربط |
| `Tekrar|seçim`, `Tekrar|ses` | seçenek tekrarı, ses tekrarı | Repeatable…, Repeat… |
| `Denetim|kontrol`, `Bölümler|salon`, `Sıcak|mutfak`, `Soğuk|mutfak`, `Kapanan|durum`, `Çalışıyor|cihaz`, `Bağlantı|bağlanma`, `Paket|kredi`, `Çağrı|api`, `Orta|hizalama`, `Az/Orta/Çok|boşluk`, `Ölçü|boyut`, `Teslim|hediye`, `Aktarıldı|muhasebe`, `Aktarılan|muhasebe`, `Kazanım|sadakat`, `Para puan|sadakat`, `Turlar|rehber`, `Puanlar|skor`, `Yeni talep|stok` | | çeviriler `locales/*/pos1|pos2|tur.ts` içinde |

**Yeni etiketler** (ortak listede yok): anahtar, tema, yazıcı, rıza, boş, seçim, ses, kontrol, cihaz, bağlanma, kredi, api, hizalama, boşluk, boyut, kişi, hediye, muhasebe, sadakat. (`eylem`, `belge`, `durum`, `değer`, `varış`, `sınav`, `mutfak`, `salon`, `stok`, `rehber`, `skor` ortak/kanon.)

Bilerek bağlamsız bırakılanlar: sayfalama düğmesi `Önceki` (PosLoyaltyRecords, SetupWizard, DisplayDesigner = "Previous"), olay anlamındaki `İşlem` (PosApprovalsPage, PosOpsLogPage, loyalty, AiWriteLog).

## Bilinen hatalar: düzeltilenler

- **"Al (X)" / "Öde (Y)"**: X al Y öde kampanyası; Buy (X) / Kaufen (X) …, Pay for (Y) / Bezahlen (Y) … (6 dil).
- **Market**: modül pazarı anlamında en/de/fr/es "Marketplace", ru "Маркетплейс", ar "سوق التطبيقات" (kabuktaki son hal; de kabukta "Marktplatz", pos2'de de "Marketplace" kaldı, bkz. açık). Getir/Yemeksepeti "market siparişi" (bakkal) épicerie/supermercado olarak kaldı.
- **de "Satış ekranı" = "Kasse"**: 145 anahtar "Verkaufsbildschirm"e çevrildi (am/vom Verkaufsbildschirm, Kassen-PIN → PIN für den Verkaufsbildschirm…). Kasa anlamındaki Kassenabschluss, Kassenzählung vb. kaldı. Aynı hata fr ("caisse", 62), es ("terminal de venta", 61), ru ("касса", ~38), ar ("نقطة البيع", 38), en ("POS/register", 61) için de düzeltildi.
- **fr "1e"**: `{servis}e service` → `service {servis}` (7), `{n}e tentative` → `tentative n° {n}` (3).
- **"S barkodu üret"**: kısa S barkodu (S + 9 hane) olduğu açıkça yazıldı: "Generate short S barcode" …
- **Kazanım**: sadakat kazanımı `Kazanım|sadakat` (Earning/Gutschrift/Gain/Acumulación/Начисление/الكسب); de cümlelerde Sammeln → Gutschrift (5), es ganancia → acumulación (21).
- **Bağlama**: `Bağlama|boş`. **Yol** (Yol tarifi ↗ = Directions, Yol: {yol} = Path), **Hatlar** (üretim hatları), **Yarıda**, **çalışma saatleri** (opening hours) doğru bulundu.
- **Palet, Derin, Veriliş, Ödemeyi üstlenen, `{ay} şirket`, `{gun} net ciro`**: benim parçalarımda yok.
- Tek parçaya ait yanlış tabanlar: pos2 `Servis` (servis ücreti), tur `Yazıldı`/`Yazılamadı` (yazma, "printed" değil), tur `Bırak` (kullanmayı bırak), pos1 `Aktarma` fr/es (içe aktarmama), pos2 `Sık`/`Zemin`/`Sıcak` (tema adları).
- b-finstok bulguları: `Önceki|değer` (PosPriceVersionDetail:192), `Yeni talep|stok` (partI), `Para puan` (pos1 en/es lib ile ortak anahtar; sadakat çizimi `Para puan|sadakat`'e alındı), `Kalem` (MobilePaymentRefund `Kalem|belge`), `TX_KIND_LABEL` çizimleri `t()`'ye alındı.

## İş 2: terim tablosu (pos1, pos2, tur'da uygulandı)

| TR | en | de | fr | es | ru | ar |
|---|---|---|---|---|---|---|
| parti | batch | Charge | lot | lote | партия | دفعة |
| SKT | expiry date | MHD | DLC | fecha de caducidad | срок годности | تاريخ انتهاء الصلاحية |
| iş emri | work order | Fertigungsauftrag | ordre de fabrication | orden de producción | производственное задание | أمر عمل |
| hat | line | Linie | ligne | línea | линия | خط إنتاج |
| yarı mamul | semi-finished product | Halbfertigprodukt | produit semi-fini | producto semielaborado | полуфабрикат | منتج نصف مصنّع |
| talep | request | Anforderung | demande | solicitud | заявка | طلب توريد |
| sevk | dispatch | Versand | expédition | envío | отгрузка | شحن |
| karantina | quarantine | Sperrbestand | quarantaine | cuarentena | карантин | الحجر |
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
| iskonto | discount | Rabatt | remise | descuento | скидка | خصم |
| matrah | tax base | Bemessungsgrundlage | base imposable | base imponible | налоговая база | الوعاء الضريبي |
| muhtasar | Muhtasar | Muhtasar | Muhtasar | Muhtasar | Muhtasar | Muhtasar |
| Ba-Bs | Ba-Bs forms | Ba-Bs-Formulare | formulaires Ba-Bs | formularios Ba-Bs | формы Ba-Bs | نماذج Ba-Bs |
| valör | value date | Valuta | date de valeur | fecha valor | дата валютирования | تاريخ الاستحقاق الفعلي |
| karşılıksız | bounced | geplatzt | impayé | sin fondos | неоплаченный | مرتجع |
| satış ekranı | sales screen | Verkaufsbildschirm | écran de vente | pantalla de venta | экран продаж | شاشة البيع |
| gel-al | takeaway | zum Mitnehmen | à emporter | para llevar | на вынос | سفري |

Uygulananlar (dil başına): fr kroki 14, kiosk 13, istasyon 13, kalem 13, karne 5, ekran turu 7; es izin/yetki ayrımı ~50 (autorización / permiso de ausencia), kalem 13, kazanım 21; ru sayıdan bağımsız kalıplar ("Баллов: {puan}", "Операций: {adet}"), ekran turu 7, marş → запуск, gel-al → на вынос 5; ar marş/servis, gel-al 5, kazanım 4; en "Cash points" 2, marş adları. es'te Latin Amerika biçimi bulunmadı.

Değiştirilen çeviri sayısı (taban düzeltmesi): pos1 en 4 · de 93 · fr 48 · es 56 · ru 43 · ar 16; pos2 en 38 · de 39 · fr 54 · es 55 · ru 48 · ar 44; tur en 25 · de 31 · fr 41 · es 68 · ru 14 · ar 2.

## Başka parçalardaki hatalar (dokunulmadı; benim ortak anahtarım eskiye döndürüldü)

- **lib** `Para puan`: en "Money points", es "Puntos en dinero" (tablo: Cash points / Puntos monetarios). `Kazanım` de "Sammeln", es "Ganancia" (sadakat anlamında Gutschrift / Acumulación).
- **genel** `Gel-al`: ru "Самовывоз", ar "الاستلام من المكان" (tablo: на вынос / سفري). `ve {n} ürün daha` ru "и ещё {n} товаров" (sayıya bağlı çekim).
- **panel1** `İzin` es "Permiso" (personel izni: Permiso de ausencia).
- **kabuk** `Market` de "Marktplatz"; pos2 de "Marketplace" (genel'in seçimi) — iki ekipte farklı, tek karar gerek.
- Lib sabiti `TX_KIND_LABEL` artık benim sayfalarımda `t()` ile çiziliyor; `salesReports STATES` benim dosyalarımda çizilmiyor.

## Anadil denetimi gerek (ru ve ar tamamı ayrıca)

| Dil | Anahtar | Neden |
|---|---|---|
| de | pos1 Yemeksepeti metni "POS üzerinden kabul ve ret yetkisi" | "über die Kasse" kaldı; "Kassensystem" daha iyi olabilir |
| de | tur "Şubeyi, yönü (benim taleplerim…)" | Anforderung (stok transferi varsayımı) |
| de | tur "Yeni talep" (bağlamsız), "Talepleriniz" | Anfrage bırakıldı (destek ekranı olabilir) |
| en/fr | pos2 "Satış ekranında sat" yetki adı | rol sayfasındaki yetki adıyla eş olmalı |
| es | "Sistema de marcha", "Nombres de marcha" | isim biçimi bırakıldı; tablo "marchar" |
| es | "pase {servis}" | sıra numarası sonda |
| fr | "Image de borne", "Planning" (vardiya planı) | ifade seçimi |
| fr/es | "kasa kapanış kalemi" poste / partida | kasa sayım kalemi; belge satırı değil |
| ru | "{adet}×", "из {adet} подтвержд.", "из {n} участн.", "Штампов: {adet}" | çoğul çekiminden kaçmak için kısaltma |
| ar | kısa "جولة" | tablo yalnız uzun biçim veriyor |

## Yapılmayanlar

- fr bölünmez boşluk (`: ; ? !` ve « » öncesi) ve ar noktalama (`؟ ، ؛`) için toplu betik geçişi yapılmadı; yeni yazılanlarda uygulandı, eskilerde kısmen var.
- ru/ar terim taraması düzenli ifadeyle yapıldı; ~11.000 değerin hepsi tek tek okunmadı.
- 1–2 sözcüklük anahtarların gözden geçirilmesi kullanımı paylaşılan ve anlamı ayrışan anahtarlarla sınırlı tutuldu (654 tek sözcük tarandı, 43 bağlamlı anahtar çıktı).
