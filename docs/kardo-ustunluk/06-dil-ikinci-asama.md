# Panel dili: ikinci aşama yönergesi (sayfa gövdeleri)

Hazırlayan: s-dil. Taban: `kardo/s-dil` (ortak dal `d57048c1` üstüne). Sayımlar bu tabanda `node scripts/i18n-denetim.mjs` çıktısıdır. Başka ekipler sayfa ekledikçe sayılar kayar. İşe başlarken kendi alanınızı yeniden sayın.

Birinci aşamada kabuk, menü, ⌘K, ortak bileşenler, giriş ve kayıt ekranları 7 dile çevrildi (`docs/kardo-ustunluk/s-dil.md`). İkinci aşama sayfa gövdeleri: **25.168 sarılmamış metin**, 10 ekip, ekip başına 2.000–2.800 metin.

## 1. Düzen (bilmeniz gereken her şey)

- **Kaynak dil Türkçe.** Kodda metin Türkçe kalır ve `t('Kaydet')` ile sarılır. Anahtar Türkçe metnin kendisidir. Çevirisi olmayan metin Türkçe görünür; sayfa bozulmaz.
- **Sözlük parçaları:** her dilde her alanın ayrı dosyası vardır: `apps/web/src/i18n/locales/<dil>/<parça>.ts`. Diller `en de fr es ru ar`; Türkçenin dosyası yoktur.
  - Örnek: `en/kabuk.ts` birinci aşamanın 895 anahtarını tutar; `en/finans.ts` d-finans'ındır.
  - **Her ekip yalnız kendi parçasına yazar.** `kabuk.ts`'e ve başka ekibin parçasına dokunmayın.
- **Yükleme:** `src/i18n/index.tsx` `import.meta.glob('./locales/*/*.ts')` ile seçilen dilin bütün parçalarını yükleyip birleştirir. Diğer diller indirilmez. Yeni parça dosyası açmak yeter; kayıt gerekmez.
- **Çevrilecekler listesi:** `src/i18n/cevrilecek/<parça>.json`. `i18n-sar.mjs --alan <parça>` sardığı ve sözlükte bulunmayan anahtarları buraya yazar (boş çeviri değil, Türkçe anahtar listesi). Altı dilde de çevrilen anahtar listeden kendiliğinden düşer. Liste boşalınca dosya silinir. Birleştirmeye boş liste kalmalı.
- **Testler Türkçe koşar.** `src/test/setup.ts` her testten sonra dili Türkçeye döndürür. Test metinleri (`getByText('Kaydet')`) Türkçe kalır; sarma testleri bozmaz.
- **Tarih, sayı ve para biçimi** etkin dile göre değişir. `lib/format.ts` (`fmtMoney`, `fmtMoneyWhole`, `fmtPct`, `fmtDay`, `fmtDate`, yeni `fmtNumber`) ve `i18n` içindeki `numberFormat()`, `dateFormat()`, `currentLocale()` kullanılır. Para birimi her dilde TL'dir (₺).
  - Sayfada `'tr-TR'` sabiti görürseniz `currentLocale()` ya da bu biçimleyicilerle değiştirin.
  - Büyük-küçük harf karşılaştırmasındaki `toLocaleLowerCase('tr-TR')` kalır (arama doğruluğu).

## 2. Araçlar (`apps/web` içinden)

| Komut | Ne yapar |
| --- | --- |
| `node scripts/i18n-denetim.mjs` | Alan alan sarılmamış metin; her dilin parçaları, eksik anahtar, yer tutucu uyumsuzluğu, **parçalar arası çelişki**; çevrilecek listeleri |
| `node scripts/i18n-denetim.mjs --dosya <yol>…` | Dosyada kalan sarılmamış metinler, satır satır |
| `node scripts/i18n-denetim.mjs --genis [--dosya <yol>…]` | Geniş kip: Türkçe harf içermeyen görünür metni ("Kapat", "Gider ekle", `Row k="Tutar"`, `{açık ? 'Kapat' : 'Aç'}`) ve `tx()` sabitinin `t()` olmadan çizildiği yeri (`{DURUM[x]}`) de sayar. Ölçüt `scripts/i18n-lib.mjs` `looksVisibleWide` yorumunda. Varsayılan sayım ve birinci aşama bekçisi değişmez. |
| `node scripts/i18n-sar.mjs --kuru --alan <parça> <klasör/dosya>…` | Ne sarılacağını gösterir, dokunmaz |
| `node scripts/i18n-sar.mjs --alan <parça> <klasör/dosya>…` | Sarar (`t`/`tx`/şablon dizgi), içe aktarmayı ekler, çevrilecekleri `cevrilecek/<parça>.json`'a yazar |
| `node scripts/i18n-parca.mjs durum <parça>` | Listede kaç anahtar, dil başına kaç eksik |
| `node scripts/i18n-parca.mjs eksik <parça> <dil> <çıktı.json>` | O dilde eksik anahtarları `{ "anahtar": "" }` kalıbıyla yazar; çeviriyi buraya doldurun |
| `node scripts/i18n-parca.mjs yaz <parça> <dil> <çeviriler.json>` | Çevirileri `<dil>/<parça>.ts`'e sıralı ekler. Boş çeviri, yer tutucu uyumsuzluğu ve başka parçadaki **farklı** çeviri reddedilir; hiçbir şey yazılmaz. |

`src/i18n/i18n.test.ts` birleştirmenin bekçisidir. Şunları denetler:
- her dilde kaynaktaki her anahtarın çevirisi var ve yer tutucular aynı;
- aynı anahtar iki parçada farklı çevrilmemiş;
- her dilde aynı parça dosyaları var;
- birinci aşama kapsamında sarılmamış metin yok;
- modül düzeyinde `t()` yok.

## 3. Bir alan ekibinin işi, adım adım

1. **Çalışma kopyası.** `git worktree add ~/Projects/isletmekontrol-wt/d-<ad> -b kardo/d-<ad> origin/kardo/ustunluk`. Ağır komutlar `~/Projects/isletmekontrol-wt/agir.sh` ile (Node 22).
2. **Say.** `node scripts/i18n-denetim.mjs --dosya <dosyalarınız>` ile başlangıç sayısını not edin (rapora girer).
3. **Kuru sarma.** `node scripts/i18n-sar.mjs --kuru --alan <parça> <dosyalar>` ile dosya başına kaç yer sarılacağına bakın.
4. **Sar.** Aynı komutu `--kuru` olmadan çalıştırın. Bir seferde 5–10 dosya sarın, sonra `git diff` ile gözden geçirin. Araç yalnız bulduğunu sarar ve cümle bütünlüğünü bilmez; 4. bölümdeki durumları elle düzeltin.
5. **Elle düzelt.** 4. bölüme bakın. Düzelttikten sonra `--alan` ile yeniden çalıştırın; çevrilecekler listesi güncellenir (sarılmış dosyada yalnız anahtarları toplar).
6. **Tip ve test.** `npx tsc --noEmit -p .` ve alanınızın testleri. Testlerde Türkçe metin aranır; kırılan test çoğunlukla elle bölünen cümleyi gösterir.
7. **Çevir.** Her dil için:
   - `node scripts/i18n-parca.mjs eksik <parça> <dil> /tmp/<dil>.json` ile kalıbı alın;
   - doldurun (kendiniz; dış çeviri hizmeti yok; 5. bölümdeki terim sözlüğü zorunlu);
   - `node scripts/i18n-parca.mjs yaz <parça> <dil> /tmp/<dil>.json` ile yazın.

   Altı dil bitince `durum` 0 göstermeli ve liste dosyası silinmiş olmalı.
8. **Kalite.** 6. bölümdeki denetimi yapın.
9. **Son denetim.** `node scripts/i18n-denetim.mjs --dosya <dosyalarınız>` sonucu 0 olmalı; kalan varsa her birini `// i18n-ignore` ile gerekçelendirin. `npx vitest run src/i18n/i18n.test.ts` geçmeli.
10. **Gönder.** Küçük Türkçe commit'ler: sarma, elle düzeltme, çeviri (dil başına ayrı olabilir). Raporu `docs/kardo-ustunluk/d-<ad>.md`'ye yazın: başlangıç/bitiş sayısı, dil başına eksik, emin olunmayan çeviriler, ortak dosyaya dokunduysanız hangisi.

## 4. Elle bakılacak durumlar

- **Bölünmüş cümleler.** `Toplam <b>{n}</b> ürün` gibi JSX içinde bölünen cümleyi araç parça parça sarar (`t('Toplam')`, `t('ürün')`). Bunlar tek anahtar olmalı: `t('Toplam {n} ürün', { n })`. Diller söz dizimini değiştirir; parçalar çevrilemez.
  - Kalın ya da bağlantılı parça gerekiyorsa cümleyi yer tutucuyla bölün ve parçayı ayrı çizin. `components/EmailVerification.tsx` içindeki `withStrong` kalıbına bakın.
- **Değişkenli metin.** Şablon dizgi `` `${n} ürün seçildi` `` → `t('{n} ürün seçildi', { n })`. Araç değişken adını ifadeden türetir (`{v}`, `{slice}` gibi); anlamlı ada çevirin (`{urun}`, `{tarih}`). Çevirmen değişkenin ne olduğunu addan anlar.
  - Sayı ve tarih değişkenini biçimlenmiş verin: `{ n: fmtNumber(n) }`, `{ tutar: fmtMoney(k) }`.
- **Çoğul.** Türkçede sayıdan sonra tekil gelir ("3 ürün"); İngilizce, Rusça ve Arapça ayrı biçim ister. Çoğul önemliyse iki ya da üç anahtar kullanın:
  ```ts
  n === 1 ? t('{n} ürün (tekil)') : t('{n} ürün')
  ```
  Rusçada yalnız "{n} шт." gibi sayı sonrası kalıplar tek biçimle idare eder. Sözlükte çoğul kural motoru **yok**; bilinçli olarak yok. Gerekirse kendi alanınızda `Intl.PluralRules(currentLocale())` ile seçin ve her biçimi ayrı anahtar yapın.
- **`aria-label`, `title`, `placeholder`, `helperText`, `alt`, `Tooltip title`** görünmese de çevrilir (ekran okuyucu). Araç bunları yakalar.
  - `aria-label` testlerde sık aranır. Sararken testteki Türkçe ad aynı kalır, çünkü testler Türkçe koşar.
- **Sabit listeler (modül düzeyi).** Durum adları, sekmeler, seçenek listeleri gibi `const X = { A: 'Bekliyor' }` sabitleri `tx('Bekliyor')` ile işaretlenir. `tx` çevirmez, yalnız anahtar olarak sayılır. Çizildiği yerde **ayrıca** `t(X[a])` gerekir.
  - Modül düzeyinde `t()` yasak; test yakalar. `t()` yükleme anında bir kez çalışır ve dil değişimini görmez.
  - `lib/` sabitleri (`LEAVE_STATUS` gibi) d-lib'in işidir. Sayfanızda başka alanın sabitini çiziyorsanız çizim yerine `t(...)` ekleyin. Anahtar sahibinin parçasında olur, sizin parçanıza girmez.
- **Sunucudan gelen metin.** API hata iletileri, sunucunun döndüğü durum adları ve kullanıcı verisi (ürün adı, not) sarılmaz. Sunucu iletisi şimdilik Türkçe kalır (ayrı iş).
- **Satış ekranı (`pages/pos/`)** kendi dil altyapısını kullanır; bu yönergenin dışındadır. `pages/panel/pos/` ise panel sayfasıdır ve bu yönergeye girer.
- **Yasal metinler** (`pages/legal/texts.ts`, gizlilik): çevrilir, ama Türkçe metin bağlayıcıdır. Çeviri sayfasında "Türkçe metin esastır" notu kalmalı. Emin değilseniz `// i18n-ignore` ile bırakıp raporda yazın.
- **Görünmeyen dizgiler.** Araç Türkçe harf taşıyan her dizgiyi görünür sayar: CSV başlığı, dosya adı, arama sözcüğü, olay kodu gibi. Görünmüyorsa satır sonuna `// i18n-ignore` ekleyin, sarmayın.
  - Dışa aktarılan dosyanın sütun başlıkları kullanıcıya görünür; sarılır.
  - Arama sözcüğü tabloları (`keywords`) sarılmaz.
- **İçe aktarma çakışması.** Dosyada `t` adında başka bir değişken varsa araç `import { t as translate }` ekler. Elle sararken de aynısını yapın.
- **Tur metinleri** (`lib/tours/`): menü ve sayfa adlarını anar. Turdaki ad, menüdeki adın kabuk çevirisiyle **aynı** olmalı. Önce `kabuk.ts`'te nasıl çevrildiğine bakın.

### Bağlamlı anahtar (`Metin|bağlam`)

Aynı Türkçe sözcük farklı yerlerde farklı anlam taşıyorsa (ör. "İptal": vazgeç düğmesi / iptal sayısı; "Puan": sadakat puanı / değerlendirme puanı; "İşlem": hareket / eylem sütunu; "Kurulum": yükleme / kurulum sihirbazı; "Aralık": ay adı / aralık; "İzin": personel izni / yetki; "Son gün") anahtara bağlam etiketi ekleyin:

```ts
t('İptal|sayı')          // iptal sayısı sütunu
t('Puan|değerlendirme')  // denetim puanı
tx('Aralık|ay')          // ay adı (sabit listede)
```

- **Kural:** yalnız SON `|` ayırıcıdır; ondan sonrası 1–24 karakterlik, boşluksuz, küçük harfli bir etikettir (harfle başlar; harf, rakam, tire). `|`'dan önceki metin boş olmaz ve boşlukla bitmez. Uymayan `|` metnin parçasıdır (`'Nakit | Kart'`, `'Nakit|Kart'`).
- **Görünüm:** Türkçede ve çevirisi olmayan dilde etiket atılır, "İptal" görünür. Çalışma anında sözlükte önce tam anahtar (`'İptal|sayı'`), yoksa bağlamsız anahtarın (`'İptal'`) çevirisi aranır.
- **Sözlük:** bağlamlı anahtar ayrı anahtardır ve kendi çevirisini ister (`i18n.test.ts`, `i18n-denetim`, `i18n-parca eksik/durum` tam anahtara bakar). Çevirisi bağlamsızdan farklı olabilir; bu çelişki sayılmaz. `i18n-parca eksik` bağlamlı anahtarları bağlamsız çevirisiyle birlikte ipucu olarak yazar.
- Yer tutucular aynen çalışır: `t('{n} iptal|sayı', { n })`.
- Ne zaman: yalnız aynı Türkçe metin başka yerde **farklı** çevrilmesi gereken anlamdaysa. Etiket kısa ve açıklayıcı olsun (`sayı`, `sadakat`, `yetki`, `ay`). `i18n-sar` metni zaten bu biçime uyan dizgiyi sarmaz, uyarır.

## 5. Çeviri kuralları

- Çevirileri kendiniz yazın; dış çeviri hizmeti ya da API çağrılmaz.
- Ton: kısa, doğrudan, kibar ikinci şahıs. Almancada `Sie`, Fransızcada `vous`, İspanyolcada `usted`, Rusçada `вы`. Arapçada Modern Standart Arapça.
- Düğmeler emir kipinde ve kısa: "Kaydet" → Save / Speichern / Enregistrer / Guardar / Сохранить / حفظ.
- Yer tutucular (`{n}`) aynen korunur, çevrilmez; sırası dile göre değişebilir.
- Marka ve resmî sistem adları çevrilmez: Kardo, e-Fatura, e-Arşiv, e-İrsaliye, GİB, WEGS, Paraşüt, Getir, Yemeksepeti, Trendyol Yemek, SGK, ÖKC (ilk geçtiği yerde açıklama: "ÖKC (fiscal register)").
- Para birimi ₺ / TL kalır; dönüştürülmez.
- Fransızcada iki noktadan, noktalı virgülden, soru ve ünlem işaretinden önce bölünmez boşluk; tırnak ve kesme işareti için tipografik `’`.
- Arapçada Latin rakamları kalır (biçimleyiciler `ar` yerel ayarında Latin rakam üretir). Yön işaretleri eklenmez; yönü `LanguageDirection` verir.
- **Emin olmadığınız çeviriyi raporda belirtin.** Rusça ve Arapça birinci aşamada da "emin değilim" olarak işaretlendi.

### Terim sözlüğü (zorunlu; ekipler aynı terimi farklı çevirmez)

Kabukta (`kabuk.ts`) zaten kullanılan karşılıklar esas alındı. Burada olmayan terimde önce `kabuk.ts`'te ve diğer ekiplerin birleşmiş parçalarında arayın. Yeni bir alan terimi çıkarsa ekibiniz raporda önersin; koordinatör bu tabloya ekler.

| Türkçe | en | de | fr | es | ru | ar |
| --- | --- | --- | --- | --- | --- | --- |
| adisyon | ticket | Bon | addition | comanda | счёт (гостя) | الطلب |
| fatura | invoice | Rechnung | facture | factura | счёт | فاتورة |
| fiş | receipt | Beleg | ticket | tique | чек | إيصال |
| cari (hesap) | account | Konto | compte | cuenta | расчёты / контрагент | الحساب |
| cari bakiye | account balance | Kontosaldo | solde du compte | saldo de cuenta | сальдо расчётов | رصيد الحساب |
| mutabakat | reconciliation | Abstimmung | rapprochement | conciliación | сверка | مطابقة |
| mahsup | offsetting | Verrechnung | compensation | compensación | взаимозачёт | مقاصة |
| ekstre | statement | Kontoauszug | relevé | extracto | выписка | كشف حساب |
| fire / zayi | waste | Schwund | perte | merma | потери | الهدر |
| vardiya | shift | Schicht | créneau | turno | смена | مناوبة |
| puantaj | timesheet | Stundenzettel | feuille de temps | hoja de horas | табель | كشف الدوام |
| izin | leave | Urlaub | congé | permiso | отпуск | إجازة |
| fazla mesai | overtime | Überstunden | heures supplémentaires | horas extra | сверхурочные | العمل الإضافي |
| bordro | payroll | Lohnabrechnung | paie | nómina | расчёт зарплаты | كشف الرواتب |
| avans | advance | Vorschuss | avance | anticipo | аванс | سلفة |
| prim | bonus | Prämie | prime | prima | премия | مكافأة |
| bahşiş | tip | Trinkgeld | pourboire | propina | чаевые | إكرامية |
| ikram | complimentary | aufs Haus | offert | invitación | комплимент | ضيافة |
| iade | refund (para) / return (mal) | Erstattung / Rückgabe | remboursement / retour | reembolso / devolución | возврат | استرداد / إرجاع |
| iptal | void (kalem) / cancel | Storno / Stornieren | annulation | anulación | отмена | إلغاء |
| indirim | discount | Rabatt | remise | descuento | скидка | خصم |
| promosyon / kampanya | promotion | Aktion | promotion | promoción | акция | عرض ترويجي |
| kupon | coupon | Gutschein | coupon | cupón | купон | قسيمة |
| servis ücreti | service charge | Servicegebühr | frais de service | cargo por servicio | плата за обслуживание | رسوم الخدمة |
| kasa | register | Kasse | caisse | caja | касса | الصندوق |
| gün sonu | end of day | Tagesabschluss | clôture de journée | cierre del día | закрытие дня | إقفال اليوم |
| Z raporu | Z report | Z-Bericht | rapport Z | informe Z | Z-отчёт | تقرير Z |
| yazar kasa (ÖKC) | fiscal register | Registrierkasse | caisse enregistreuse | caja registradora | кассовый аппарат | آلة تسجيل النقد |
| tahsilat | collection | Zahlungseingang | encaissement | cobro | поступление | تحصيل |
| ödeme | payment | Zahlung | paiement | pago | платёж | دفعة |
| masraf | expense | Ausgabe | dépense | gasto | расход | مصروف |
| çek / senet | check / note | Scheck / Wechsel | chèque / effet | cheque / pagaré | чек / вексель | شيك / سند |
| KDV | VAT | MwSt. | TVA | IVA | НДС | ضريبة القيمة المضافة |
| şube | branch | Filiale | établissement | sucursal | филиал | فرع |
| genel merkez / merkez ofis | head office | Zentrale | siège | central | головной офис | المقر الرئيسي |
| franchise | franchise | Franchise | franchise | franquicia | франшиза | الامتياز |
| ürün | product | Artikel | produit | producto | товар | منتج |
| kategori | category | Kategorie | catégorie | categoría | категория | فئة |
| seçenek (ürün seçeneği) | option | Option | option | opción | опция | خيار |
| set menü | set menu | Menü | menu | menú | комплексное меню | وجبة مجمعة |
| reçete | recipe | Rezept | recette | receta | рецепт | وصفة |
| stok sayımı | stock count | Inventur | inventaire | recuento de stock | инвентаризация | جرد المخزون |
| depo | warehouse | Lager | entrepôt | almacén | склад | مستودع |
| transfer (stok) | transfer | Umlagerung | transfert | traspaso | перемещение | تحويل |
| tedarikçi | supplier | Lieferant | fournisseur | proveedor | поставщик | مورد |
| satın alma siparişi | purchase order | Bestellung | bon de commande | pedido de compra | заказ поставщику | أمر شراء |
| sipariş (paket) | order | Bestellung | commande | pedido | заказ | طلب |
| paket servis | delivery | Lieferservice | livraison | reparto a domicilio | доставка | التوصيل |
| masa | table | Tisch | table | mesa | стол | طاولة |
| salon | floor | Gastraum | salle | sala | зал | الصالة |
| garson | waiter | Servicekraft | serveur | camarero | официант | نادل |
| mutfak ekranı | kitchen display | Küchenmonitor | écran cuisine | pantalla de cocina | кухонный экран | شاشة المطبخ |
| üretim | production | Produktion | production | producción | производство | الإنتاج |
| personel | staff | Personal | personnel | personal | персонал | الموظفون |
| rol / yetki | role / permission | Rolle / Berechtigung | rôle / autorisation | rol / permiso | роль / право | دور / صلاحية |
| onay | approval | Freigabe | validation | aprobación | подтверждение | موافقة |
| denetim | inspection | Prüfung | contrôle | inspección | проверка | تفتيش |
| kontrol listesi | checklist | Checkliste | liste de contrôle | lista de control | чек-лист | قائمة تحقق |
| sadakat / puan | loyalty / points | Treue / Punkte | fidélité / points | fidelización / puntos | лояльность / баллы | الولاء / النقاط |
| kredi (asistan) | credit | Guthaben | crédit | crédito | кредиты | رصيد |
| parti (stok/üretim) | batch | Charge | lot | lote | партия | دفعة |
| SKT | expiry date | MHD | DLC | fecha de caducidad | срок годности | تاريخ انتهاء الصلاحية |
| iş emri | work order | Fertigungsauftrag | ordre de fabrication | orden de producción | производственное задание | أمر عمل |
| hat (üretim) | line | Linie | ligne | línea | линия | خط إنتاج |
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
| kazanım (sadakat) | earning | Gutschrift | gain | acumulación | начисление | الكسب |
| ciro dışı | non-revenue | umsatzneutral | hors chiffre d’affaires | fuera de ventas | вне выручки | خارج الإيرادات |
| açık fiyat | open price | offener Preis | prix libre | precio abierto | свободная цена | سعر مفتوح |
| senet | promissory note | Solawechsel | billet à ordre | pagaré | вексель | سند لأمر |
| iskonto (satır) / (kırdırma) | discount / discounting | Rabatt / Diskontierung | remise / escompte | descuento / descuento financiero | скидка / дисконтирование | خصم / خصم الأوراق التجارية |
| matrah | tax base | Bemessungsgrundlage | base imposable | base imponible | налоговая база | الوعاء الضريبي |
| muhtasar | Muhtasar (withholding return) | Muhtasar (Lohnsteueranmeldung) | Muhtasar (déclaration de retenues) | Muhtasar (declaración de retenciones) | Muhtasar (декларация по удержаниям) | Muhtasar (إقرار الاستقطاع) |
| Ba-Bs | Ba-Bs forms | Ba-Bs-Formulare | formulaires Ba-Bs | formularios Ba-Bs | формы Ba-Bs | نماذج Ba-Bs |
| valör | value date | Valuta | date de valeur | fecha valor | дата валютирования | تاريخ الاستحقاق الفعلي |
| karşılıksız | bounced | geplatzt | impayé | sin fondos | неоплаченный | مرتجع |
| borç / alacak | debit / credit | Soll / Haben | débit / crédit | debe / haber | дебет / кредит | مدين / دائن |
| maliyet | cost | Kosten | coût | coste | себестоимость | التكلفة |
| satış ekranı | sales screen | Verkaufsbildschirm | écran de vente | pantalla de venta | экран продаж | شاشة البيع |
| Market (modül pazarı) | Marketplace | Marketplace | Marketplace | Marketplace | Маркетплейс | سوق التطبيقات |
| gel-al | takeaway | zum Mitnehmen | à emporter | para llevar | на вынос | سفري |
| izin (personel) / izin (yetki) | leave / permission | Urlaub / Berechtigung | congé / autorisation | permiso de ausencia / autorización | отпуск / разрешение | إجازة / صلاحية |

Son satırlar (parti → izin) b-panel, b-pos ve b-finstok terim tablolarının birleşimidir; ayrışan seçimler b-son'da tek karşılığa indirildi (gerekçe: `b-son.md`).

Notlar:
- Rusçada `fatura` ve `adisyon` ikisi de "счёт". İkisi aynı cümlede geçiyorsa adisyon için "счёт гостя" yazın.
- İngilizcede `fiş` "receipt", `adisyon` "ticket" (açık masa hesabı). Mutfak fişi "kitchen ticket" değil "kitchen order" olarak yazılır.
- Fransızcada `vardiya` kabukta "créneau"dır; "poste" ya da "service" kullanmayın.

## 6. Kalite denetimi (birleştirmeden önce)

1. `npx vitest run src/i18n/i18n.test.ts`: eksik anahtar 0, yer tutucu uyumsuzluğu 0, parçalar arası çelişki 0.
   - Çelişki çıkarsa önce birleşen parçanın çevirisini benimseyin ve kendi satırınızı silin. Terim sözlüğünde yoksa koordinatöre yazın.
2. `node scripts/i18n-parca.mjs durum <parça>`: her dilde 0 eksik ve `cevrilecek/<parça>.json` yok.
3. **Boş çeviri yok.** `yaz` boş değeri reddeder. Elle yazdıysanız `grep -n "': ''," src/i18n/locales/*/<parça>.ts` boş dönmeli.
4. **Kopya çeviri yok.** Çevirinin Türkçeyle aynı kalması (`'Kaydet': 'Kaydet'`) yalnız marka ve kısaltmalarda olur. `node scripts/i18n-denetim.mjs` sonrası `grep -c` ile kendi parçanızda bakın; şüpheliyi raporda yazın.
5. **Uzunluk.** Almanca ve Fransızca %30–40 uzar. Düğme ve sekme metinlerinde dar ekranda (375 px) taşma olmasın; uzun çeviriyi kısaltın, düzeni değiştirmeyin.
6. **Arapçada yön.** Sağdan sola düzende:
   - `ml`/`mr`, `left`/`right` ve `textAlign: 'left'` stilleri MUI üzerinden otomatik çevrilir (`src/i18n/rtl.ts`).
   - Ham CSS'te `style={{ marginLeft }}` ve SVG koordinatları **çevrilmez**; bunları `marginInlineStart` / `insetInlineStart` ile yazın.
   - Ok simgeleri (`ArrowBack`, `ChevronRight`) anlamca yön gösteriyorsa `sx={{ transform: dir === 'rtl' ? 'scaleX(-1)' : undefined }}` gerekir (`useLanguage().dir`).
   - Rakam, tutar ve kod (ürün kodu, IBAN) içeren metinde karışık yön doğru görünmeli; gerekirse değişkeni `<bdi>` içine alın.
7. **Biçim.** Sayfadaki `toLocaleString('tr-TR')`, `new Intl.NumberFormat('tr-TR')` ve `toLocaleDateString('tr-TR')` çağrılarını `lib/format.ts` biçimleyicilerine ya da `currentLocale()`'e çevirin. Testler Türkçe koştuğu için değişmez.
8. Raporda dil başına "emin değilim" listesi.

## 7. Birleştirme ve çakışma

- Ortak dosyalar (`src/i18n/index.tsx`, `scripts/i18n-*.mjs`, `kabuk.ts`, `lib/format.ts`) yalnız s-dil'in. Değişiklik gerekiyorsa raporda isteyin.
- Bir sayfa iki ekibin listesinde görünmez; aşağıdaki tablo dosya düzeyinde ayrıktır. Sayfa adı değiştiyse ya da yeni dosya eklendiyse klasör sahibi ekibe aittir.
- Aynı Türkçe anahtar iki ekipte yeni çıkarsa iki parçada da durabilir. Çeviriler **aynı** olmalı (test çelişki sayar). Sık görülen düğme ve durum metinlerinin çoğu (Kaydet, Vazgeç, Sil, Düzenle, Onaylandı …) `kabuk.ts`'te zaten var; `--alan` onları çevrilecekler listesine koymaz.

## 8. Alan–ekip tablosu

Sayılar `d57048c1` + s-dil hazırlığındaki `i18n-denetim` sayımıdır. Toplam 25.168, 10 ekip.

| Ekip | Klasör / dosyalar | Metin | Sözlük parçası |
| --- | --- | ---: | --- |
| `d-panel1` | `pages/panel/` kök dosyaları A–H (34 dosya, liste aşağıda) + `pages/panel/inspections/` (501) | 2.569 | `panel1` |
| `d-panel2` | `pages/panel/` kök dosyaları K–R (34 dosya, liste aşağıda) + `pages/panel/person/` (487) | 2.525 | `panel2` |
| `d-panel3` | `pages/panel/` kök dosyaları R–W (38 dosya, liste aşağıda) | 2.056 | `panel3` |
| `d-pos1` | `pages/panel/pos/` kök dosyaları A–PosO (38 dosya, liste aşağıda) | 2.431 | `pos1` |
| `d-pos2` | `pages/panel/pos/` kök dosyaları PosP–Z (32 dosya) + `pos/receipts/` (287), `pos/complaints/` (212), `pos/printers/` (206), `pos/accounting/` (93) | 2.490 | `pos2` |
| `d-finans` | `pages/panel/finance/` | 2.550 | `finans` |
| `d-stok` | `pages/panel/stock/` (1.911) + `purchasing/` (387) + `production/` (409) | 2.707 | `stok` |
| `d-lib` | `lib/` kök dosyaları (1.828; `lib/tours` ve `lib/printRender` hariç) + `pages/staff/` (823) | 2.651 | `lib` |
| `d-tur` | `lib/tours/` (1.405) + `lib/printRender/` (212) + `pages/panel/loyalty/` (580) + `pages/panel/ai/` (366) | 2.563 | `tur` |
| `d-genel` | `pages/panel/` altında: `sales-reports` 330, `franchise` 265, `staffPayments` 228, `network` 227, `accounting` 212, `pano` 161, `settings` 155, `help` 145, `market` 143, `leave` 130, `report-delivery` 121, `iletisim` 107, `support` 93, `account` 75, `notifications` 34, `bonus` 25; ayrıca `pages/legal/` 77, `pages/privacy/` 41, `pages/public/` 21, `api/client.ts` 25, `routes.tsx` 9, `config.ts` 2 | 2.626 | `genel` |

Sayılar kaba bir AST sayımıdır. Gerçek iş birleştirilmiş cümlelerle %10–20 azalır, elle bakılacak durumlarla artar. Kaba tahmin: ekip başına sarma ve elle düzeltme 1 gün, altı dile çeviri 1–1,5 gün.

`pages/panel/` kök dosyaları büyük-küçük harf gözetmeden alfabetik dilimlere bölündü; benzer adlı sayfalar (Shift…, Sales…) aynı ekipte kalsın diye. `pos/` kökü de aynı biçimde bölündü.

**d-panel1** (2.068): `AckDocumentDetailPage.tsx`, `AckDocumentEditor.tsx`, `AckDocumentsPage.tsx`, `AckRecordPrintPage.tsx`, `AnnouncementEditor.tsx`, `AnnouncementsPage.tsx`, `ApiAccessPage.tsx`, `ApprovalsPage.tsx`, `attendanceInsights.ts`, `AttendancePanelPage.tsx`, `AttendanceRulesPage.tsx`, `AttentionList.tsx`, `AuditTrailPage.tsx`, `billingInsights.ts`, `BillingPage.tsx`, `bonusInsights.ts`, `BonusPage.tsx`, `BonusSharePage.tsx`, `BranchesPage.tsx`, `BranchFilter.tsx`, `branchInsights.ts`, `BranchModuleBatch.tsx`, `BranchModulePolicy.tsx`, `BranchQuietDialog.tsx`, `BreaksPanel.tsx`, `BusinessesPage.tsx`, `businessInsights.ts`, `BusinessModelSwitch.tsx`, `CorrectionHistory.tsx`, `CountsPage.tsx`, `DailyOverview.tsx`, `DownloadsPage.tsx`, `FranchiseRequestsPage.tsx`, `HrScorePage.tsx`

**d-panel2** (2.038): `kioskInsights.ts`, `KiosksPage.tsx`, `LaborCostPage.tsx`, `laborInsights.ts`, `LateTodayPage.tsx`, `LeavesPanelPage.tsx`, `ModulesPage.tsx`, `OpenApiPage.tsx`, `openShiftInsights.ts`, `OpenShiftsPanelPage.tsx`, `OvertimePage.tsx`, `OvertimePanel.tsx`, `OverviewPage.tsx`, `PeopleDialogs.tsx`, `PeoplePage.tsx`, `PeriodSales.tsx`, `PersonnelDocumentsPage.tsx`, `PersonProfilePage.tsx`, `personShared.tsx`, `PlanningLimits.tsx`, `PlanningSettingsPage.tsx`, `posAgent.tsx`, `posHubInsights.ts`, `PosHubPage.tsx`, `PosLineProductDialog.tsx`, `PosReceiptActions.tsx`, `ReceiptAlerts.tsx`, `ReceiptDetail.tsx`, `ReceiptDiscounts.tsx`, `ReceiptsPage.tsx`, `ReminderSettingsPage.tsx`, `reportInsights.ts`, `ReportsPage.tsx`, `roleInsights.ts`

**d-panel3** (2.056): `RolesPage.tsx`, `salesFilters.ts`, `SalesInsights.tsx`, `SalesPage.tsx`, `salesSourceInsights.ts`, `SalesSourcesPage.tsx`, `SalesTargets.tsx`, `SalesTargetsTransfer.tsx`, `SetupWizard.tsx`, `ShiftCalendarViews.tsx`, `ShiftDrafts.tsx`, `ShiftDraftTarget.tsx`, `ShiftHistoryTemplate.tsx`, `ShiftListPrintPage.tsx`, `ShiftPlanExtras.tsx`, `ShiftPlanPage.tsx`, `shiftRequestInsights.ts`, `ShiftRequestsPage.tsx`, `ShiftSuggest.tsx`, `ShiftTemplatesPage.tsx`, `ShiftWeekInsights.tsx`, `TaskDayPage.tsx`, `taskForm.tsx`, `taskInsights.ts`, `TaskLibraryPage.tsx`, `taskPages.tsx`, `TaskRecurrences.tsx`, `TaskReportPage.tsx`, `TaskReview.tsx`, `TaskSingleReportPage.tsx`, `TasksPanelPage.tsx`, `TeamToday.tsx`, `templateInsights.ts`, `TimesheetPage.tsx`, `TrainingCoursePage.tsx`, `TrainingPage.tsx`, `WageDialog.tsx`, `WorkingHoursPage.tsx`

**d-pos1** (2.431): `AreaTables.tsx`, `BulkPriceTab.tsx`, `CatalogD1b.tsx`, `CatalogExtras.tsx`, `CatalogReset.tsx`, `CatalogSettings.tsx`, `ChannelLab.tsx`, `ColorRulesEditor.tsx`, `common.tsx`, `customerSheet.ts`, `DeliveryGrant.tsx`, `ExcelPriceDialog.tsx`, `FieldTrials.tsx`, `FloorDesigner.tsx`, `floorLayout.ts`, `HubSelectCard.tsx`, `ItemLinks.tsx`, `KitchenPanel.tsx`, `leaveGuard.tsx`, `LegacyCustomers.tsx`, `loyaltyRange.ts`, `OpsLists.tsx`, `OptionDetailPages.tsx`, `optionEditors.tsx`, `optionShared.tsx`, `pos6Nav.tsx`, `PosApprovalsPage.tsx`, `PosCatalogPage.tsx`, `PosFiscalPage.tsx`, `PosFloorPage.tsx`, `PosItemDetailPage.tsx`, `PosLoyaltyControl.tsx`, `PosLoyaltyProgramPage.tsx`, `PosLoyaltyRecords.tsx`, `PosMyPinPage.tsx`, `PosOpsLogPage.tsx`, `PosOpsRulesPage.tsx`, `PosOptionsPage.tsx`

**d-pos2** (kök 1.692): `PosPaymentMethodsPage.tsx`, `PosPaymentReportsPage.tsx`, `PosPinExtras.tsx`, `PosPinSection.tsx`, `PosPreviewTab.tsx`, `PosPriceVersionDetail.tsx`, `PosPriceVersionsPage.tsx`, `PosPromotionsPage.tsx`, `PosSettingsPage.tsx`, `PosSetupCenter.tsx`, `PosStaffPointsPage.tsx`, `PosStaffWalletsPage.tsx`, `PosStockOutsPage.tsx`, `PosTerminalsPage.tsx`, `productImport.ts`, `ProductImportStep.tsx`, `PromotionCalendar.tsx`, `PromotionEditor.tsx`, `RehearsalLauncher.tsx`, `SettingsEditor.tsx`, `settingsLayers.ts`, `SetupGuide.tsx`, `SetupSource.tsx`, `SetupStudio.tsx`, `SetupWallet.fixture.ts`, `SetupWallet.tsx`, `SetupWizard.tsx`, `Sortable.tsx`, `StockLinkDialog.tsx`, `StockOptionDialog.tsx`, `TerminalSummary.tsx`, `TgoStage.tsx`

Listede olmayan, sarılacak metni bulunmayan dosyalar klasör sahibi ekibe aittir. Bu dosyalara sonradan metin eklenirse sahibi sarar.
