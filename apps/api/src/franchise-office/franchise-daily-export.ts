/** Franchise günlük raporunun Excel dosyası: şubeler ve şehirler sayfası. Para birimleri toplanmaz; her birimin toplam satırı ayrıdır. */
import { type Lang, t, translateText } from '../i18n/dictionary';
import { buildXlsx, type XlsxCell, type XlsxSheet } from '../timesheet/xlsx';
import type { DailyCurrencyTotal, FranchiseCityRow, FranchiseDailyResult, FranchiseDailyRow } from './franchise-daily';

type Line = Omit<DailyCurrencyTotal, 'currency'> & { currency: string | null };

/** Şubenin birim başına satırları; tek birimde kendisi. */
function linesOf(row: FranchiseDailyRow | FranchiseCityRow): Line[] {
  if (row.currencyTotals.length) return row.currencyTotals;
  const n = (v: number | null) => v ?? 0;
  return [{
    currency: row.currency, net: n(row.net), receipts: row.receipts, avgBasket: n(row.avgBasket), discount: n(row.discount), treat: n(row.treat), cancelledCount: row.cancelledCount,
    cancelledTotal: n(row.cancelledTotal), returnCount: row.returnCount, returnTotal: n(row.returnTotal), prevNet: row.prevNet, change: row.change,
  }];
}

const money = (kurus: number | null) => (kurus === null ? null : kurus / 100);
const HEAD = ['Para birimi', 'Net ciro', 'Önceki dönem', 'Değişim (%)', 'Fiş', 'Ortalama hesap', 'İndirim', 'İkram', 'İptal', 'İptal tutarı', 'İade', 'İade tutarı'];
const cells = (l: Line): XlsxCell[] => [
  l.currency, money(l.net), money(l.prevNet), l.change, l.receipts, money(l.avgBasket), money(l.discount), money(l.treat), l.cancelledCount, money(l.cancelledTotal), l.returnCount, money(l.returnTotal),
];

export function franchiseDailyFile(r: FranchiseDailyResult, lang: Lang): Buffer {
  const totals = (r.currencyTotals.length ? r.currencyTotals : [total(r)]);
  const head = (keys: string[]) => keys.map((k) => t(lang, k));
  const label = t(lang, 'Toplam');
  const sheet = (name: string, first: string[], body: XlsxCell[][], blank: number, last: string[] = []): XlsxSheet => ({
    name: t(lang, name),
    rows: [head([...first, ...HEAD, ...last]), ...body, ...totals.map((l) => [label, ...Array<XlsxCell>(blank).fill(null), ...cells(l)])],
    widths: [...first, ...HEAD, ...last].map((k) => Math.max(12, k.length + 4)),
  });
  return buildXlsx([
    sheet('Şubeler', ['Şube', 'İşletme', 'Şehir'], r.rows.flatMap((b) => linesOf(b).map((l) => [b.branch, b.business, b.city, ...cells(l), b.alerts.map((a) => translateText(lang, a)).join(' · ')])), 2, ['Uyarılar']),
    sheet('Şehirler', ['Şehir', 'Şube sayısı'], r.cities.flatMap((x) => linesOf(x).map((l) => [x.city ?? t(lang, 'Şehir girilmemiş'), x.branchCount, ...cells(l)])), 1),
  ]);
}

/** Ekranın toplam satırı; iptal ve iade tutarı şubelerin toplamıdır. */
function total(r: FranchiseDailyResult): Line {
  const sum = (key: 'cancelledTotal' | 'returnTotal') => r.rows.reduce((a, b) => a + (b[key] ?? 0), 0);
  const n = (v: number | null) => v ?? 0;
  const x = r.totals;
  return {
    currency: r.currency, net: n(x.net), receipts: x.receipts, avgBasket: n(x.avgBasket), discount: n(x.discount), treat: n(x.treat), cancelledCount: x.cancelledCount,
    cancelledTotal: sum('cancelledTotal'), returnCount: x.returnCount, returnTotal: sum('returnTotal'), prevNet: x.prevNet, change: x.change,
  };
}
