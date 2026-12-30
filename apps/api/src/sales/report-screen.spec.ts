import { DEPTH_CATALOG, type ReportResult } from './sales-depth.service';
import { TRANSLATED_LANGUAGES } from '../i18n/dictionary';
import { rateLabel, screenEntry, screenReport } from './report-screen';

type Screen = ReportResult & { slug: string; title: string; description: string };
const report = (over: Partial<Screen> = {}): Screen => ({
  slug: 'removed', title: 'Silinen ürünler', description: 'x',
  columns: [{ key: 'branch', label: 'Şube', kind: 'text' }, { key: 'b_1', label: 'Toplam', kind: 'money' }],
  rows: [{ branch: 'Şube', reason: 'İade' }],
  cards: [{ key: 'lines', label: 'Kalem', value: 3, kind: 'number', hint: '2 adisyonda' }, { key: 'total', label: 'Silinen + atık', value: 1, kind: 'money', hint: 'Satış fiyatıyla' }],
  notes: ['Oranı bilinmeyen tutarlar ayrı sütundadır.'],
  chart: { labels: ['Kalem'], series: [{ name: 'Silinen + atık', values: [1] }, { name: 'Ayran', values: [1] }], kind: 'money' },
  ...over,
});

describe('satış raporu ekran dili', () => {
  it('başlık, sütun, kart ve notlar istek dilinde; satır değerleri ve veri adları aynı kalır', () => {
    const src = report();
    const en = screenReport(src, 'en');
    expect(en.title).not.toBe(src.title);
    expect(en.columns.map((c) => c.label)).toEqual(['Branch', 'Toplam']);
    expect(en.cards!.map((c) => [c.label, c.hint])).toEqual([[expect.not.stringMatching(/^Kalem$/), 'Checks: 2'], ['Deleted + waste', 'At sales price']]);
    expect(en.notes).toEqual(['Amounts with an unknown rate are in a separate column.']);
    expect(en.rows).toBe(src.rows);
    expect(en.chart!.labels).toEqual(['Kalem']);
    expect(en.chart!.series.map((s) => s.name)).toEqual(['Deleted + waste', 'Ayran']);
  });

  it('Türkçede ve yazısını panelin çevirdiği raporda yanıt olduğu gibi döner', () => {
    const src = report();
    expect(screenReport(src, 'tr')).toBe(src);
    const own = report({ slug: 'branch-vat' });
    expect(screenReport(own, 'de')).toBe(own);
  });

  it('kasa özetinin KDV ve iptal bölümü Türkçe adıyla gider (panel adından tanır), öbür bölümü çevrilir', () => {
    const sections = [{ title: 'KDV dökümü', columns: [], rows: [] }, { title: 'Gelir kaynakları', columns: [], rows: [] }];
    const out = screenReport(report({ slug: 'register', sections }), 'en').sections!;
    expect(out[0]).toBe(sections[0]);
    expect(out[1].title).not.toBe('Gelir kaynakları');
  });

  it('KDV bölümü öbür raporlarda çevrilir; ödeme, oran ve iki dönem sütunlarının adı altı dilde Türkçe kalmaz', () => {
    const labels = ['Online / paket platformu', 'Mobil ödeme', 'KDV %', 'KDV %20', 'Adet (2026-12-01 / 2026-12-07)', 'Tutar (2026-12-01 / 2026-12-07)', 'Diğer (4)'];
    const columns = labels.map((label, i) => ({ key: `c${i}`, label, kind: 'text' as const }));
    const sections = [{ title: 'KDV dökümü', columns: ['Oran', 'Matrah', 'KDV'].map((label, i) => ({ key: `s${i}`, label, kind: 'text' as const })), rows: [] }];
    for (const lang of TRANSLATED_LANGUAGES) {
      const out = screenReport(report({ slug: 'ledger-day', columns, sections }), lang);
      expect(out.columns.map((c) => c.label).filter((l) => labels.includes(l))).toEqual([]);
      expect(out.sections![0]!.title).not.toBe('KDV dökümü');
      expect(out.sections![0]!.columns.map((c) => c.label).filter((l) => ['Oran', 'Matrah', 'KDV'].includes(l))).toEqual([]);
    }
    const en = screenReport(report({ slug: 'ledger', columns }), 'en');
    expect(en.columns[3]!.label).toBe('VAT 20%');
    expect(en.columns[4]!.label).toMatch(/ \(2026-12-01 \/ 2026-12-07\)$/);
  });

  it('sabit durum adının çevirisi ayrı gider; satırdaki Türkçesi ve kayıttan gelen ad değişmez', () => {
    const rows = [{ status: 'İptal', channel: 'Gel-al', method: 'Nakit' }, { status: 'Tamamlandı', channel: null, method: 'Kendi kartım' }];
    const res = report({ slug: 'payments', columns: [{ key: 'status', label: 'Durum', kind: 'text' }, { key: 'channel', label: 'Kanal', kind: 'text' }, { key: 'method', label: 'Ödeme tipi', kind: 'text' }], rows, sections: [] });
    const de = screenReport(res, 'de');
    expect(de.rows).toEqual(rows);
    expect(de.valueLabels).toEqual({ İptal: 'Storno', Tamamlandı: 'Abgeschlossen', Nakit: expect.any(String) });
    expect(screenReport(res, 'tr').valueLabels).toBeUndefined();
  });

  it('oranlı sütun adı ekranda ve dosyada aynı çevrilir', () => {
    expect([rateLabel('en', 'KDV %10'), rateLabel('en', 'Matrah %1'), rateLabel('en', 'Matrah'), rateLabel('tr', 'KDV %10')]).toEqual(['VAT 10%', 'Net amount 1%', null, null]);
  });

  it('gün sütununda yalnız günün adı ve saat sözü çevrilir; bilinmeyen kısa ad başka cümleye benzetilmez', () => {
    const labels = ['2026-12-29 Salı', '2026-12-29 (14:00 itibarıyla)', 'Fiş (2026-12-29)', 'Kesinti oranı', 'Kesinti benzeri ad'];
    const out = screenReport(report({ columns: labels.map((label, i) => ({ key: `c${i}`, label, kind: 'text' as const })) }), 'en');
    expect(out.columns.map((c) => c.label)).toEqual(['2026-12-29 Tuesday', '2026-12-29 (as of 14:00)', 'Receipt (2026-12-29)', 'Fee rate', 'Kesinti benzeri ad']);
  });

  it('her raporun adı, grubu ve açıklaması altı dilde var', () => {
    const missing: string[] = [];
    for (const lang of TRANSLATED_LANGUAGES) for (const e of DEPTH_CATALOG) {
      if (e.slug === 'menu-engineering') continue;
      const out = screenEntry(e, lang);
      for (const k of ['title', 'group', 'description'] as const) if (out[k] === e[k]) missing.push(`${lang} ${e.slug} ${k}: ${e[k]}`);
    }
    expect(missing).toEqual([]);
  });
});
