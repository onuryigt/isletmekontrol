/**
 * Ay sonu önerisinin metni. Bütün sayılar ay raporlarının (şube raporu ve satış
 * sayıları) toplam ve satırlarından gelir; burada yeniden hesaplanmaz.
 */
import { intlLocale } from '../finance/finance-i18n';
import { t, type Lang } from '../i18n/dictionary';
import type { Row } from '../sales/sales-depth.service';

export interface MonthFigures {
  /** Şube gelir raporunun toplam satırı. */
  totals: Row;
  /** Satış sayıları raporunun ürün satırları. */
  products: Row[];
}

const DROP = 0.1;
const GIVEN_AWAY = 0.05;
const n = (v: unknown) => Number(v ?? 0);

export function monthlyAdvice(now: MonthFigures, before: MonthFigures | null, names: { month: string; previous: string }, currency: string | null, lang: Lang) {
  const money = (v: unknown) => new Intl.NumberFormat(intlLocale(lang), { style: 'currency', currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : 'TRY' }).format(n(v) / 100);
  const percent = new Intl.NumberFormat(intlLocale(lang), { style: 'percent', maximumFractionDigits: 1 });
  const count = new Intl.NumberFormat(intlLocale(lang));
  const cur = now.totals, prev = before?.totals;
  const lost = (key: string) => (prev && n(prev[key]) > 0 ? (n(prev[key]) - n(cur[key])) / n(prev[key]) : 0);
  const advice: string[] = [];
  if (lost('net') >= DROP) {
    advice.push(t(lang, 'Ciro önceki aya göre {oran} düştü.', { oran: percent.format(lost('net')) }) + ' ' + (lost('receipts') >= lost('avgBasket')
      ? t(lang, 'Asıl düşüş fiş sayısında: misafir çekecek saat ve günlere kampanya planlayın.')
      : t(lang, 'Asıl düşüş ortalama hesapta: ek ürün önerisini ve menü fiyatlarını gözden geçirin.')));
  }
  const given = (r?: Row) => (r && n(r.gross) > 0 ? (n(r.discount) + n(r.treat)) / n(r.gross) : 0);
  if (given(cur) >= GIVEN_AWAY && given(cur) > given(prev)) advice.push(t(lang, 'İndirim ve ikram, satışın {oran} kadarına ulaştı. İndirimler raporunda sebeplere bakın.', { oran: percent.format(given(cur)) }));
  if (prev && n(cur.cancelled) > n(prev.cancelled) * 1.5 && n(cur.cancelled) >= n(cur.gross) * 0.02) advice.push(t(lang, 'İptaller {tutar} oldu; önceki ay {onceki} idi. İptal nedenlerini inceleyin.', { tutar: money(cur.cancelled), onceki: money(prev.cancelled) }));
  const sold = new Map(now.products.map((r) => [String(r.label), n(r.revenue)]));
  const fallen = (before?.products ?? [])
    .map((r) => ({ name: String(r.label), was: n(r.revenue), is: sold.get(String(r.label)) ?? 0 }))
    .filter((p) => p.was > 0 && p.is <= p.was * 0.7)
    .sort((a, b) => b.was - b.is - (a.was - a.is))[0];
  if (fallen) advice.push(t(lang, '{urun} satışı {onceki} tutarından {simdi} tutarına indi. Stokta kalıp kalmadığını ve fiyatını kontrol edin.', { urun: fallen.name, onceki: money(fallen.was), simdi: money(fallen.is) }));
  if (!advice.length) advice.push(t(lang, 'Bu ay öne çıkan bir sorun görünmüyor.'));
  const top = [...now.products].sort((a, b) => n(b.revenue) - n(a.revenue))[0];
  if (top) advice.push(t(lang, 'En çok ciroyu {urun} getirdi: {tutar}.', { urun: String(top.label), tutar: money(top.revenue) }));

  const line = (label: string, key: string, show: (v: unknown) => string) => [t(lang, label), show(cur[key]), prev ? show(prev[key]) : '-'];
  const table = {
    columns: [t(lang, 'Gösterge'), names.month, names.previous],
    rows: [
      line('Net ciro', 'net', money), line('Fiş sayısı', 'receipts', (v) => count.format(n(v))), line('Ortalama hesap', 'avgBasket', money),
      line('İndirim', 'discount', money), line('İkram', 'treat', money), line('İptal', 'cancelled', money),
    ],
  };
  return { advice, table };
}
