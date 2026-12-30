/**
 * Sunucudan Türkçe gelen rapor yazılarının ekran dilindeki karşılığı
 * (`docs/sozlesme/ag-raporlari.md`, `docs/sozlesme/menu-karliligi.md`).
 * Yalnız başlık, sütun ve sabit açıklamalar çevrilir; ürün, kategori, şube ve
 * cari adları olduğu gibi kalır.
 */
import { t, tx } from '../i18n';
import type { CatalogEntry, ReportCol, ReportRow, SalesReport } from './salesReports';

const TEXTS = new Set<string>([
  // Rapor adları ve açıklamaları
  tx('Menü kârlılığı'),
  tx('Her ürün kendi kategorisinde ne kadar satıyor, adedinden ne kazandırıyor: öne çıkarılacak, fiyatı gözden geçirilecek ve menüden çıkarılabilecek ürünler.'),
  tx('Şube satış adetleri'), tx('Ürünler satırda, şubeler sütunda: hangi şube hangi üründen kaç adet sattı.'),
  tx('Şubelere göre sayım farkı'), tx('Ürünler satırda, şubeler sütunda: onaylı stok sayımlarının eksik ve fazlası.'),
  tx('Şubelere göre KDV'), tx('KDV oranları satırda, şubeler sütunda: satış KDV\'si ve matrahı.'),
  tx('Şubelere göre fatura'), tx('Cariler satırda, şubeler sütunda: ön muhasebedeki onaylı alış ya da satış faturaları.'),
  // Sütun, kart ve bölüm adları
  tx('Ürün'), tx('Kategori'), tx('Birim'), tx('Şube'), tx('Toplam'), tx('Tutar'), tx('Adet'), tx('Ciro'), tx('Pay'), tx('Tür'), tx('Cari'), tx('Fark'), tx('KDV'), tx('Fatura'),
  tx('Sınıf'), tx('Öneri'), tx('Satılan adet'), tx('Kategorideki payı'), tx('Ortalama fiyat (KDV hariç)'), tx('Ortalama adet maliyeti'), tx('Adet başına kâr'), tx('Kategori ortalaması'), tx('Brüt kâr'),
  tx('Sınıflara göre'), tx('Ürün çeşidi'), tx('Toplam adet'), tx('Tek başına'), tx('Menü içinde'), tx('Menü ek ücreti'), tx('Şubelere göre menü içi satış'),
  tx('Net sayım farkı'), tx('Sayım farkı'), tx('Eksik'), tx('Fazla'), tx('Onaylı sayım'), tx('Maliyeti bilinmeyen satır'), tx('Miktarı görünür, tutarı 0 yazılır'),
  tx('KDV oranı'), tx('KDV toplamı'), tx('Matrah'), tx('KDV hariç'), tx('KDV dahil'), tx('Fiş KDV farkı'), tx('Kalemlere dağılmayan'), tx('Oranı bilinmeyen'),
  tx('Satış faturası'), tx('Alış faturası'), tx('KDV dahil, iadeler düşülmüş'), tx('Belge'), tx('İade belgesi'),
  // Menü kârlılığı sınıfları ve önerileri
  tx('Çok satan, çok kazandıran'), tx('Çok satan, az kazandıran'), tx('Az satan, çok kazandıran'), tx('Az satan, az kazandıran'), tx('Maliyeti eksik'), tx('Kıyas için ürün az'),
  tx('Yerini ve kalitesini koruyun.'), tx('Fiyatı ya da reçete maliyetini gözden geçirin.'), tx('Menüde öne çıkarın, garson önersin.'), tx('Yenileyin ya da menüden çıkarmayı düşünün.'), tx('Reçetesini ve malzeme fiyatlarını tamamlayın.'),
  tx('Maliyet sütunları gösterilmedi: raporun bütün şubelerinde stok değerini görme yetkisi gerekir.'), tx('Maliyet için stok modülü açık olmalıdır.'), tx('Şubelerin para birimi farklı. Maliyet ve kârı görmek için tek işletme seçin.'),
  // Notlar
  tx('Ürünler kendi kategorisiyle kıyaslanır. Kategorideki eşit payın en az %70 kadarı satılan ürün çok satan, adet başına kârı kategori ortalamasına ulaşan ürün çok kazandıran sayılır.'),
  tx('İkramlar sayılmaz. Menü içinde satılan ürün menüdeki payına düşen fiyatla girer. Üçten az ürünü olan kategoride kıyas yapılmaz.'),
  tx('İadeler adetten düşülür; ikram adetlere katılır (cirosu 0). Adisyondan silinen kalemler satış değildir, sayılmaz.'),
  tx('"Menü içinde", toplam adedin menüyle satılan kısmıdır. Menü ek ücreti, menü bölümündeki fiyat farkıdır ve menünün cirosuna dahildir; iki tutar toplanmaz.'),
  tx('Dönemde onaylanan sayımların farkı: sayılan ile beklenen miktarın farkı, onay anındaki birim maliyetle. Eksik eksi, fazla artı yazılır. Açık ve arşivli sayımlar girmez.'),
  tx('Miktarlar ürünün stok birimindedir; farklı birimler toplanmadığı için toplam satırı yoktur.'),
  tx('Satış KDV\'si, her şubenin kasa özetindeki KDV dökümüyle aynı hesaptır; iadeler düşülür. Yuvarlama şubede yapılır, toplam şubelerin toplamıdır.'),
  tx('Ön muhasebedeki onaylı alış faturaları, belge tarihine göre; iade belgesi düşülür. Taslak ve silinen belge girmez.'),
  tx('Ön muhasebedeki onaylı satış faturaları, belge tarihine göre; iade belgesi düşülür. Taslak ve silinen belge girmez.'),
  tx('Şubeler arası belgeler "Şube" türüyle ayrı satırdır; ağın dışarıya ödediği ya da dışarıdan aldığı tutar için "Cari" satırlarına bakın.'),
]);

/** Bilinen sabit yazıyı çevirir; bilinmeyeni (ör. şube adı) değiştirmez. */
export const reportText = (text: string) => (TEXTS.has(text) ? t(text) : text);

const SLUGS = ['menu-engineering', 'branch-sell-counts', 'branch-count-diff', 'branch-vat', 'branch-invoices'];
/** Değeri sabit bir ad olan sütunlar; öbür hücreler kullanıcının verisidir. */
const FIXED_CELLS = ['kind', 'advice', 'type', 'rate'];

const columns = (cols: ReportCol[]) => cols.map((c) => (c.key.startsWith('b_') ? c : { ...c, label: reportText(c.label) }));
const rows = (list: ReportRow[]) => list.map((row) => {
  const next = { ...row };
  for (const key of FIXED_CELLS) if (typeof next[key] === 'string') next[key] = reportText(next[key] as string);
  return next;
});

export function localizeEntry(entry: CatalogEntry): CatalogEntry {
  return SLUGS.includes(entry.slug) ? { ...entry, title: reportText(entry.title), description: reportText(entry.description) } : entry;
}

/** Sabit bölüm adları ve satırları; raporun öbür yazıları sunucudan geldiği gibi kalır. */
const NEW_TEXTS = new Set<string>([
  tx('Sebebe göre iptal ve iade'), tx('Sebep'), tx('İptal edilen fiş'), tx('İptal|fiş'), tx('İade fişi'), tx('İade'), tx('Sebep girilmemiş'),
  tx('KDV dökümü'), tx('Oran'), tx('Matrah'), tx('KDV'), tx('Fiş KDV farkı'), tx('Kalemlere dağılmayan'), tx('Oranı bilinmeyen'), tx('Bölüm bilgisi yok'),
]);
const newText = (text: string) => (text === 'İptal' ? t('İptal|fiş') : NEW_TEXTS.has(text) ? t(text) : text);
const NO_SECTION = 'Bölüm bilgisi yok';
const noSection = (row: ReportRow) => (row.label === NO_SECTION ? { ...row, label: t(NO_SECTION) } : row);

export function localizeReport(report: SalesReport): SalesReport {
  if (report.slug === 'matrix') return { ...report, rows: report.rows.map(noSection) };
  if (report.slug === 'register') {
    return {
      ...report,
      rows: report.rows.map(noSection),
      sections: report.sections?.map((s) => {
        const key = s.title === 'KDV dökümü' ? 'rate' : s.title === 'Sebebe göre iptal ve iade' ? 'label' : null;
        if (!key) return s;
        return {
          ...s,
          title: newText(s.title),
          columns: s.columns.map((c) => ({ ...c, label: newText(c.label) })),
          // Sebep adı işletmenin verisidir; yalnız sunucunun sabit satırları çevrilir.
          rows: s.rows.map((r) => (key === 'rate' || r.label === 'Sebep girilmemiş' ? { ...r, [key]: newText(String(r[key])) } : r)),
        };
      }),
    };
  }
  if (report.slug === 'ledger-day' || report.slug === 'ledger-receipts') {
    // Başlık ve sütunlar sunucudan ekran dilinde gelir; KDV bölümünün sabit satır adları Türkçedir.
    return { ...report, sections: report.sections?.map((s) => (s.columns.some((c) => c.key === 'rate') ? { ...s, rows: s.rows.map((r) => ({ ...r, rate: newText(String(r.rate)) })) } : s)) };
  }
  if (!SLUGS.includes(report.slug)) return report;
  return {
    ...report,
    columns: columns(report.columns),
    rows: rows(report.rows),
    cards: report.cards?.map((c) => ({ ...c, label: reportText(c.label), ...(c.hint ? { hint: reportText(c.hint) } : {}) })),
    sections: report.sections?.map((s) => ({ ...s, title: reportText(s.title), columns: columns(s.columns), rows: rows(s.rows) })),
    notes: report.notes?.map(reportText),
    ...(report.chart ? { chart: { ...report.chart, series: report.chart.series.map((s) => ({ ...s, name: reportText(s.name) })) } } : {}),
    ...(report.costInfo ? { costInfo: { ...report.costInfo, text: reportText(report.costInfo.text) } } : {}),
  };
}
