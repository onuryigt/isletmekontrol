# d-lib: panel dili ikinci aşama (lib + personel ekranları)

Alan: `apps/web/src/lib/` (`lib/tours` ve `lib/printRender` hariç) ve `apps/web/src/pages/staff/`; 136 kaynak dosya. Dal `kardo/d-lib` (son `origin/kardo/ustunluk` birleştirildi, alanımda yeni metin gelmedi).

## Sayılar

- Sarılmamış metin (`i18n-denetim --dosya`, 136 dosya): başta **2773**, sonda **0**.
- Alanın anahtarları: 2552; sözlükte karşılığı olmayan 1950 anahtar `lib` parçasına altı dilde yazıldı.
- `i18n-parca durum lib`: liste 0; en/de/fr/es/ru/ar eksik **0**. `cevrilecek/lib.json` kalktı.
- Kalite: boş çeviri 0, yer tutucu uyuşmazlığı 0, başka parçalarla çelişki 0. Çeviri = kaynak olan 13–21 anahtar marka/banka adı (İş Bankası, Multinet, Pluxee, Edenred, Metropol, Gong, Marimba…).
- Web `tsc`: 0 hata. Testler: `src/lib`, `src/pages/staff`, `src/i18n` ve bu dosyaları içe aktaran 167 test dosyası birlikte 205 dosya / 2375 test geçti.

## Yapılanlar (davranış değişmedi)

- 5–10 dosyalık öbeklerle `i18n-sar`, ardından elle: bölünmüş cümleler tek anahtara toplandı (JSX `{t('…')}{' '}{x}{t('…')}` ve `+` birleştirmeleri, Türkçe şablon dizgileri), anlamsız yer tutucular adlandırıldı (`{tutar}`, `{n}`, `{tarih}`, `{sure}`…), koşula bağlı ek parçalar ayrı tam cümlelere bölündü.
- `'tr-TR'` sabitleri `currentLocale()` / `numberFormat()` / `dateFormat()` ile etkin dile bağlandı; modül düzeyindeki `Intl` nesneleri tembel nesnelere çevrildi. `toLocaleLowerCase('tr')`, `localeCompare`, `Collator` dokunulmadı.
- `dk / sa / sn / saat` süre birimleri ve ay/gün adları sarıldı.
- Koordinatör notu 1: Türkçe harfi olmayan metinler (Kapat, Kaydet, etiket sabitleri…) için TS-AST taraması yapıldı ve sarıldı; ayrıca `prop:name` gibi denetimin görmediği değerler (alerjen adları, `OPS_PERMISSION_TEXT`, `METRIC_LABEL` 'Ciro (TL)', 'Havale/EFT', 'E-posta' vb.) `tx()` ile işaretlendi.
- Koordinatör notu 3: lib'deki `*_LABEL / *_TEXT` sabitlerinin bütün değerleri `tx()` işaretli ve altı dilde anahtarı var. lib içinde bu sabitleri döndüren işlevler (`issueLabel`, `warningText`, `eventText`, `weekdayName`, `monthLabel`, `providerText`…) ve personel ekranlarındaki çizim yerleri `t()` ile sarıldı.
- Bilinçli dışarıda bırakılanlar: marka/kanal adları (Getir, Yemeksepeti, banka adları, işletim sistemi adları), `shellIndex.ts` arama anahtar sözcükleri, URL/XML/`en-CA` biçim dizgileri, sunucu metniyle karşılaştırılan `'Tüm gün'` (`// i18n-ignore` gerekçeli).
- Veri dosyaları `lib/navDescriptions.ts` ve `lib/modules.ts` (denetimin `DATA_FILES` listesinde, çizimde `t()` ile çevriliyor; anahtarları kabuk parçasında) olduğu gibi bırakıldı.
- `lib/format.ts` (s-dil'in ortak dosyası): yalnız `LEAVE_*` ve `SHIFT_REQUEST_*` sabitlerine `tx()` eklendi; başka satıra dokunulmadı.

## Bağlam gerek

| Anahtar | Dosya | Kastedilen anlam | Mevcut çeviri (başka parça) |
|---|---|---|---|
| `İptal` | lib/receipts.ts:265, lib/posPayments.ts:341, lib/posTicketOps.ts:23, lib/posApprovals.ts:167, lib/trainingSessions.ts:18, lib/salesReports.ts:378, lib/franchiseOffice.ts:21 | durum/işlem türü: iptal edildi, (kalem) iptali | Cancel / Abbrechen / Отмена (düğme anlamı) |
| `Kaldı` | lib/inspections.ts:398 | denetimden kaldı (başarısız), `Geçti`nin karşıtı | Left / Verbleibend / Осталось |
| `Aralık` | lib/panoHome.ts, corporate.ts, treasury.ts (ay adları) | Aralık ayı | December (doğru); `aralık yok`, `Aralık ekle` ayrı anahtarlar ve "aralık" olarak çevrildi |
| `Puan` | lib/staff puan ekranları; `Puanınız: {puan}/5` (MyTrainingSessions), `Puanınız %{puan}` (MyTrainingPage) | puan bakiyesi; ayrı anahtarlarda değerlendirme ve sınav notu | Points (tek kelimelik anahtar için uygun) |
| `İzin` | lib/leave* ve personel izin ekranları | yıllık izin (time off) | Leave (uygun); kamera/konum izni ayrı anahtarlarda "permission" |
| `İşlem` | lib (ops kayıtları) | işlem (operation/action) | Transaction / Vorgang |

Bu anahtarlar tek kelimelik olduğundan zorlanmadı; mevcut parçadaki çeviri benimsendi. Doğru anlam için anahtarı bölmek (ör. `İptal edildi`, `Başarısız`) birleştirme sonrası karar ister.

## Emin olunmayan çeviriler

- `Adisyon iptal` / `Adisyon iptali`, `Kalem iptal` / `Kalem iptali`: dört dilde aynı karşılığı aldı (Ticket void, Bon-Storno…).
- `Ciro edildi` (çek ciro), `Karşılıksız` (karşılıksız çek), `Karşılandı` (eğitim ihtiyacı), `Vadeli/Vadesiz`, `Valör`.
- `Palet`: renk paleti mi, depo paleti mi belirsiz (ru/ar renk paleti, fr/es "palette/paleta").
- Eğitim düzeyleri `Lise / Ön lisans / Lisans / Ortaokul`, medeni durum (ru eril/dişil çift biçim, ar yalnız eril).
- `Royalty`, `Pazarlama payı`, `Ortak gider payı` (franchise kalemleri varsayıldı); `Ücret faturası`; `Yol` (yol gideri varsayıldı); `Hatlar`, `Derin`; `Kazanım` (en/de "Earned" puan girişi, fr/es "öğrenim kazanımı" — dillerde farklı okundu).
- `Çekme` / `İlk çekme bekleniyor`: veri çekme varsayıldı.
- `Satır;Stok kodu;Ürün adı;Sonuç;Açıklama`: kullanıcının indirdiği sonuç dosyasının başlığı; çevrildi (testte Türkçe kalır).
- `kalan hak {n}`: deneme hakkı.
- Rusça ve Arapça bütünüyle anadil kontrolü önerilir (Arapça siz biçimi eril çoğul).

## Bilinen ve bu işle ilgisiz

- `src/pages/pos/PosScreenD1c.test.tsx` "aday listesi açılır…" testi yük altında ara sıra düşüyor; değişiklikler geri alınmışken de düştü (aynı makinede), son tam koşuda geçti.
- Paralel yükte PaymentScreen / PosTicketOps testlerinde zaman aşımı görüldü; tek başına koşulunca geçiyorlar.

## Yapılmayanlar

- Bazı metinler hâlâ başında ` · ` olan parça anahtar (ör. ` · {limitMinutes} dakikayı geçti`); çevirileri ön eki koruyor, ama tam cümleye çevirmek ayrı iş.
- `navDescriptions.ts` / `modules.ts` veri dosyalarına dokunulmadı (kabuk sahibi).
