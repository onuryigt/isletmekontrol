# Ortak desenler (51. aşama)

Listeler ve raporlar için dört ortak parça. Yeni ekranlar bunları kullanır;
var olan ekranlar dokunuldukça taşınır. Hepsi `apps/web/src/components/table/`
altındadır, yeni bağımlılık getirmez ve tasarım dilinin belirteçlerini kullanır.

## Dışa aktarma: `ExportMenu`

```tsx
import { ExportMenu } from '../../components/table/ExportMenu';
import { toExportTable } from '../../components/table/exportTable';

<ExportMenu
  table={() =>
    toExportTable('Durum akışı', [
      { header: 'Zaman', value: (r) => fmtDateTime(r.at) },
      { header: 'İşlem', value: (r) => r.label },
      { header: 'Tutar', value: (r) => r.amount }, // sayı olarak kalır
    ], rows, 'Son 7 gün')
  }
/>
```

- Menü: Excel (.xlsx), CSV, PDF (tarayıcının yazdırma penceresinde "PDF
  olarak kaydet") ve Yazdır. `formats` ile daraltılır.
- `table` menüden seçim yapılınca çağrılır; ekranda nasıl süzüldüyse o
  satırlar çıkar. Dosya tarayıcıda oluşur, sunucuya istek gitmez.
- CSV: UTF-8 BOM, noktalı virgül ayırıcı, virgüllü ondalık; `=`, `+`, `-`,
  `@` ile başlayan metinlerin önüne `'` konur (formül enjeksiyonuna karşı).
- Excel: kalın ve dondurulmuş başlık satırı, sütun genişlikleri; sayılar sayı
  hücresi olarak yazılır.
- Dosya adı: başlık ve günün tarihi (`Durum akışı 2026-12-16.xlsx`).
- Büyük raporlar (binlerce satır) için sunucu tarafı dışa aktarma ayrı bir
  iştir; bu menü ekrandaki tablo içindir.

## Tarih aralığı: `DateRangeField`

```tsx
<DateRangeField
  label="Tarih aralığı"
  value={{ from: values.bas, to: values.bit }}
  presets={['today', 'yesterday', 'thisWeek', 'lastWeek', 'thisMonth', 'lastMonth', 'last7', 'last30', 'custom']}
  maxDays={92}
  onChange={(r) => set({ bas: r.from, bit: r.to })}
/>
```

- Solda hazır aralıklar, sağda iki aylık takvim; iki tıklamayla aralık
  seçilir, "Uygula" ile kaydedilir.
- `maxDays` verilirse üst sınır her zaman açıkça yazar ("En fazla 92 günlük
  aralık seçilebilir.") ve sınırı aşan günler seçilemez. Sınırı aşan hazır
  aralık pasif görünür.
- `maxDay` (varsayılan bugün) sonrasındaki günler seçilemez.
- Hafta pazartesi başlar. Yardımcılar `lib/dateRange.ts` içindedir
  (`presetRange`, `matchPreset`, `rangeText`, `rangeError`).

## Adreste süzgeç: `useUrlFilters`

```tsx
const { values, set, reset, active } = useUrlFilters({
  tur: { default: '' },
  durum: { default: 'acik', valid: (v) => ['acik', 'kapali', 'hepsi'].includes(v) },
});
```

- Süzgeçler adres satırında tutulur; sayfa yenilenince ya da bağlantı
  paylaşılınca aynı görünüm açılır.
- Varsayılan değer adrese yazılmaz; geçersiz değer yok sayılır.
- Değişiklik tarayıcı geçmişine yeni adım eklemez (`replace`).
- `active`, varsayılandan farklı süzgeç sayısıdır ("Süzgeçleri temizle (2)").
- Adres parametreleri Türkçe ve kısa yazılır: `ara`, `tur`, `durum`, `bas`,
  `bit`, `sube`.

## Arşiv: `ArchiveToggle`

```tsx
const [view, setView] = useState<ArchiveView>('active');
<ArchiveToggle value={view} onChange={setView} counts={{ active: 12, archived: 3 }} />
const rows = splitArchived(all, view); // archivedAt alanına göre
```

- Kayıt silinmez, arşivlenir; "Arşiv" görünümünden geri alınır. Kalıcı
  silme yalnızca hiç kullanılmamış kayıtta ve onayla yapılır.
- Görünüm adreste tutulacaksa `useUrlFilters` ile `isArchiveView`
  doğrulayıcısı birlikte kullanılır.

## Taşınacak ekranlar

Bu desenleri bu aşamada durum akışı, yenilikler ve pano kullanır. Sıradaki
adaylar: Kişiler, Görevler, İzinler, Puantaj, Roller; ardından raporlar ve
cari listeleri. Tasarım koluna ait sayfalar o kolla birlikte taşınır.
