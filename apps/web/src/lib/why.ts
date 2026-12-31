/** "Neden değişti?" pencerelerinin ortak yazımı. */
import { fmtDate, fmtMoney } from './format';

/** Artı, eksinin durduğu yere konur: Arapçada ikisi de rakamın aynı yanında kalır. */
export const signedMoney = (n: number, currency?: string | null) => (n > 0 ? fmtMoney(-n, currency).replace(/[-−]/, '+') : fmtMoney(n, currency));
export const whyTone = (n: number) => (n < 0 ? 'error.main' : n > 0 ? 'success.main' : undefined);
export const whyRange = (r: { from: string; to: string }) => (r.from === r.to ? fmtDate(r.from) : `${fmtDate(r.from)} – ${fmtDate(r.to)}`);
