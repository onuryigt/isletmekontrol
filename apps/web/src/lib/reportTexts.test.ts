import { expect, it } from 'vitest';
import { setLanguage } from '../i18n';
import { localizeReport } from './reportTexts';
import type { SalesReport } from './salesReports';

it('gün hesabının KDV bölümündeki sabit satırlar ekran dilinde, oran satırı aynı kalır', async () => {
  const report = {
    slug: 'ledger-day', columns: [], rows: [],
    sections: [
      { title: 'VAT breakdown', columns: [{ key: 'rate', label: 'Rate', kind: 'text' }], rows: [{ rate: '%10' }, { rate: 'Fiş KDV farkı' }, { rate: 'Oranı bilinmeyen' }] },
      { title: 'Payments', columns: [{ key: 'label', label: 'Item', kind: 'text' }], rows: [{ label: 'KDV' }] },
    ],
  } as unknown as SalesReport;
  await setLanguage('en', { remember: false });
  try {
    const [tax, other] = localizeReport(report).sections!;
    const names = tax!.rows.map((r) => r.rate);
    expect(names[0]).toBe('%10');
    expect(names).not.toContain('Fiş KDV farkı');
    expect(names).not.toContain('Oranı bilinmeyen');
    expect(other).toBe(report.sections![1]);
  } finally {
    await setLanguage('tr', { remember: false });
  }
});
