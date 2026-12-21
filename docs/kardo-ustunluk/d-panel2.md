# d-panel2 — panel dili ikinci aşama raporu

Dal: `kardo/d-panel2` · Sözlük parçası: `panel2` · Alan: `pages/panel/` kök dosyaları (K ≤ ad < RolesPage.tsx, büyük/küçük harf duyarsız; 38 dosya, yeni `richText.tsx` dahil) ve `pages/panel/person/` (13 dosya). Test dosyaları Türkçe bırakıldı.

## Sayılar

| | Değer |
| --- | --- |
| Başlangıçta sarılmamış metin (`i18n-denetim --dosya`) | 2573 |
| Bitişte sarılmamış metin | 0 (ASCII-only Türkçe metinler ayrı tarayıcıyla elle tarandı ve sarıldı) |
| `i18n-parca durum panel2` | 0 (çevrilecekler listesi boşaldı) |
| `panel2` parçasındaki anahtar | 1912 / dil |
| Dil başına eksik | en 0 · de 0 · fr 0 · es 0 · ru 0 · ar 0 |
| Web tip denetimi | 0 hata |
| `vitest src/i18n` | 21/21 |
| Alan testleri (`pages/panel/*.test.*` + `pages/panel/person/*.test.*`) | 71 dosya, 645/645 (birleşimden sonra ayrıca leaves + leaveBalance 12/12) |

## Yapılanlar

- Bölünmüş cümleler tek anahtara toplandı. Bağlantı ya da kalın yazı içeren cümleler için yeni yardımcı `pages/panel/richText.tsx` eklendi (`rich(t('… {sayfa} …', { sayfa: slot('sayfa') }), { sayfa: <Link/> })`). Kullanıldığı yerler: KiosksPage, PeopleDialogs, ReceiptDetail, ReceiptsPage, ModulesPage, AccountTab, PermissionOverridesTab.
- Yer tutucu adları anlamlı hâle getirildi (`{n}`, `{tarih}`, `{tutar}`, `{kisi}`, `{sure}`, `{tur}` …). Koşullu ek metinler (`{v}`) ayrı anahtarlara bölündü.
- `tr-TR` sabitleri etkin dile bağlandı: `fmtNumber`, `numberFormat()`, `dateFormat()`, `currentLocale()`. Modül düzeyindeki `Intl` nesneleri, her çağrıda etkin dili okuyan `{ format }` nesneleriyle değiştirildi (PersonProfilePage, WorkTabs, ReceiptDiscounts, NextInvoiceCard, PeoplePage…). Arama için kullanılan `toLocaleLowerCase('tr')` dokunulmadı.
- Modül düzeyindeki sabitler `tx()` ile işaretlendi, çizildikleri yerde `t()` ile sarıldı. Lib sabitlerinin (LEAVE_STATUS, LEAVE_TYPE_LABEL, SCOPE_LABEL, RECORD_KIND, PROFILE_SECTIONS, CHANGE_STATUS, DEPARTURE_REASON_LABEL, MODULE_LABEL vb.) kendisine dokunulmadı; yalnız benim sayfalarımda çizim yerinde `t()` eklendi.
- CSV başlıkları sarıldı. Sunucu verisi (kişi adı, şube adı, alan etiketleri, `seniority.text`) sarılmadı.
- Davranış değişikliği yok. Türkçe çıktı aynı kaldı (testler Türkçe metinle geçiyor). Tek istisna `roleInsights.posSubgroupOf`: `'Diğer'` artık `t()` değil `tx()`. Grup anahtarı Türkçede de aynı değer; sabit kalması gruplamayı dil değişiminde bozmaz.
- Ortak dal (`origin/kardo/ustunluk`, `6b50da50`) birleştirildi. LeavesPanelPage'deki çakışma çözüldü; yeni giren "Gerçekleşen" sütunu, özet cümlesi ve uyarı metni sarıldı ve çevrildi.
- Başka parçalarla (finans, panel3, tur) aynı Türkçe anahtarın farklı çevrildiği 337 dil-anahtar çiftinde, koordinatörün yönergesine göre var olan parçanın çevirisi alındı (`i18n.test` "aynı anahtar iki parçada farklı çevrilmemiş" artık geçiyor).
- Ortak dosyalara (`kabuk.ts`, başka ekibin parçası/dosyası) dokunulmadı.

## Çeviri yöntemi

Çevirileri üç yardımcı yaptı (en+de, fr+es, ru+ar). Sonra `i18n-parca yaz` ile her dil ayrı commit'le yazıldı. Sonradan çıkan 10 anahtarı (bağlantılı cümleler, birleşimden gelen izin metinleri) kendim çevirdim. Türkçeyle aynı kalan değerler yalnız CSV, Panel, Kiosk, Net, Liste, Telefon, Rol, e-Adisyon XML gibi dilde de aynı yazılanlar.

## Bağlam gerek

Aynı Türkçe anahtar bu alanda başka parçadakinden farklı anlam taşıyor. Var olan parçanın çevirisi alındı; kabukta bağlamlı anahtar gelince düzeltilmeli.

| Anahtar | Dosya | Burada kastedilen | Alınan çeviri (en) |
| --- | --- | --- | --- |
| İşlem | OvertimePanel, PosReceiptActions, PlanningSettingsPage, person/PermissionOverridesTab | eylem sütunu (Action) | Transaction (panel3) |
| Giriş / Çıkış | PersonProfilePage, person/WorkTabs | personelin giriş/çıkış saati (Clock-in/out) | In / Out (finans) |
| Giren | ReceiptDetail | fişi giren kişi (Entered by) | In (finans) |
| İptal | ReceiptAlerts | iptal edilen kalem/fiş türü (Void) | Cancel (finans) |
| Son gün | PosHubPage | son gün (Last day) | Due date (panel3) |
| Süresi dolan | PersonnelDocumentsPage | süresi dolmuş belge (Expired) | Expiring (panel3) |
| Süresi geçen | PersonProfilePage, ReportsPage, reportInsights | süresi geçmiş (Overdue) | Expired (panel3) |
| Verilen | ReportsPage | verilen/atanan (Assigned) | Issued (finans) |
| Kalem | ReceiptsPage | fiş satırı (fr Ligne) | fr Poste (finans) |
| Bu | person/parts.tsx | "Bu modülü…" içinde modül adı yerine (kişisiz) | This / Dieser / Ce / Este |

## Emin olunmayan çeviriler

- **Mesai** ("Mesai aktif/kapalı", "Yeni mesai", "mesai ekle"). Sözlükte yalnız "fazla mesai" var. en "hours", de "Arbeitszeit", fr "Planification"/"créneau", es "Turnos", ru "рабочее время", ar "الدوام" yazıldı. Terim tablosuna eklenmeli.
- **Sözlükte olmayan yeni terimler (öneri):**

  | Türkçe | en | de | fr | es | ru | ar |
  | --- | --- | --- | --- | --- | --- | --- |
  | ajan | Agent | Agent | agent | agente | агент | الوكيل |
  | istasyon | Station | Station | poste de travail | estación | станция | المحطة |
  | hazır vardiya | shift template | Schichtvorlage | créneau type | turno predefinido | шаблон смены | مناوبة جاهزة |
  | kadro kuralı | staffing rule | Besetzungsregel | règle d'effectif | regla de plantilla | правило штата | قاعدة الملاك |
  | giriş-çıkış kaydı | clock-in/out record | Stempelung | pointage | fichaje | — | — |
  | karne | — | — | bulletin | boletín | табель успеваемости | بطاقة الأداء |
  | kiosk | — | — | borne | quiosco | киоск | الكشك |
  | kalem | — | — | ligne | línea | — | — |

  Bu terimlerin bir kısmı finans/panel3'te farklı çevrilmiş olabilir.
- **İzin (yetki) ve izin (tatil):** İspanyolcada ikisi de "permiso" olduğu için rol ve istisna ekranlarında ayırt edilemiyor. Fransızca ayırıyor (autorisation / congé). Rol ekranlarında İngilizce "permission" ve Almanca "Berechtigung" kullanıldı.
- **e-Adisyon XML:** ru ve ar resmî ad diye çevirmedi; en "e-Ticket XML", de "e-Bon XML" yazdı. GİB belge adıysa her dilde "e-Adisyon" kalmalı.
- **Ad (A–Z) / Ad (Z–A):** ru ve ar yerel alfabe aralığına çevrildi; sıralamanın gerçek davranışıyla uyuşmayabilir.
- **"Koptu" say:** bağlamsız kısa etiket.
- **Sıra sayıları:** fr "{n}e" biçiminde 1 için "1er" olmalı ("{n}. kıdem yılı", "ekipte {sira}./{ekip}").
- **Cinsiyet:** fr "parti(e)/arrivé(e)" ve ru "Уволен(а)" kişi cinsiyeti bilinmediği için.
- **Rusça sayılar:** sayı kalıpları "Дней: {n}" biçiminde yazıldı (çoğul uyumu için).
- **Arapça soru cümleleri:** "؟" yerine "?" ile bitiyor.
- **Arapça gün kısaltmaları:** kısa biçim olmadığından tam ad kullanıldı.
- **Ana dili konuşan biri gözden geçirmeli:** Rusça ve Arapça çevirinin tamamı.

## Yapılmayanlar

- PanelLayout'taki menü etiketleri (Onay kutusu, Personel…) bu alanda sarılmadı. Bunlar `DATA_FILES` listesinde ve kabuk parçasında çevrili; `keywords` alanları görünmeyen arama sözcükleri.
- Bağlamlı anahtar desteği yok; yukarıdaki "bağlam gerek" tablosu son taramaya bırakıldı.
- Dosya adı (`*.csv`, `kasa-ajani.zip`) ve `data-testid` değerleri bilerek Türkçe kaldı.
