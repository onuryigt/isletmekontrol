/** Gün sonu kör sayım (personel): ilerleme, kasadan çıkan toplamı, son sayımlar. Beklenen değer hiç kullanılmaz. */
import type { MyCounts } from '../../api/types';
import { EntryDraft, parseNumber } from '../../lib/counts';
import { t as translate } from '../../i18n';

type Template = MyCounts['branches'][number]['templates'][number];

/** Kaç kaleme sayı yazıldı, hangileri boş. */
export function countProgress(items: { id: string; name: string }[], drafts: Record<string, EntryDraft>) {
  const missing = items.filter((i) => (drafts[i.id]?.counted ?? '').trim() === '').map((i) => i.name);
  return { filled: items.length - missing.length, total: items.length, missing };
}

/** "Boş kalan: Süt, Simit ve 3 kalem daha". */
export function missingText(missing: string[], show = 3): string | null {
  if (missing.length === 0) return null;
  const head = missing.slice(0, show).join(', ');
  const rest = missing.length - show;
  return rest > 0 ? translate('Boş kalan: {liste} ve {n} kalem daha', { liste: head, n: rest }) : translate('Boş kalan: {liste}', { liste: head });
}

/** Kasadan çıkan paraların toplamı (TL); geçersiz satırlar sayılmaz. */
export function cashOutTotal(d: EntryDraft | undefined): number {
  return (d?.cashOuts ?? []).reduce((a, c) => {
    const n = parseNumber(c.amount, 'CASH');
    return n !== null && !Number.isNaN(n) && n > 0 ? a + n : a;
  }, 0);
}

/** Bu sayım listesinin son girilen sayımları, yeniden eskiye. */
export function recentCounts(t: Pick<Template, 'counts'>, limit = 7) {
  return [...t.counts].sort((a, b) => b.businessDate.localeCompare(a.businessDate) || b.submittedAt.localeCompare(a.submittedAt)).slice(0, limit);
}
