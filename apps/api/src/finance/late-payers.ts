/**
 * Bu kez geç kalan müşteri (saf mantık): docs/sozlesme/gec-kalan-musteri.md.
 * Vade herkes için aynıdır, ödeme alışkanlığı değildir: her ay 40. günde ödeyen
 * firma vadeyi hep geçer, 10 günde ödeyen firma 25. günde hâlâ ödemediyse bir şey olmuştur.
 * Birçok firma faturaları biriktirip ayda bir öder: örnek fatura değil ödemedir, ödemenin
 * süresi kapattığı en eski faturanın beklediği gündür.
 */

/** Alışkanlık sayılması için ödenmiş en az fatura, ayrı en az ödeme günü ve bakılan en yeni ödeme sayısı. */
export const MIN_SETTLED = 4;
const MIN_PAYMENTS = 3;
const RECENT = 12;
/**
 * Fatura günü ya da ertesi gün ödenen peşin alıştır; olağan uzun beklemesinin dörtte biri içinde ödenen küçük alış da
 * öyledir. Veresiye ödediği günler varken bunlar alışkanlığı göstermez.
 */
const CASH_DAYS = 1;
const CASH_SHARE = 0.25;
/** Olağan uzun bekleyiş son bir yılın ödemelerinden bulunur: yıllar önceki geç ödemeler bugünkü alışkanlığı peşin göstermesin. */
const LONG_WITHIN_DAYS = 365;
/** Son veresiye ödemesinin üstünden en az bu kadar gün (ve olağan uzun bekleyiş) geçmeden alışkanlık değişti denmez. */
const CHANGED_AFTER_DAYS = 30;
/** Veresiyeyi üç ayda bir ödeyenin iki ödemesi arasındaki peşin alışlar değişiklik sayılmaz: en uzun aranın bu katı geçmelidir. */
const CHANGED_GAPS = 1.5;
/** Yeni ödemelerin olağan fatura tutarı veresiyelerinkinin en az bu kadarı olmalı: küçük peşin alışlar alışkanlığı değiştirmez. */
const CHANGED_SIZE = 0.5;
/** Alışılmış günün üstüne tanınan süre: hafta sonu ve banka günü gecikme sayılmasın. */
const GRACE_DAYS = 7;
/** Ödemelerin beşte dördünün bittiği gün: arada bir geç ödeyene de haksızlık edilmez. */
const MOST = 0.8;

export interface SaleInvoice {
  id: string;
  documentNo: string;
  day: string;
  dueDate: string | null;
  /** Cariye borç yazılan tutar, bağlı onaylı iadeler düşülmüş. */
  total: number;
  /** Faturaya eşlenen onaylı tahsilatlar. */
  payments: { day: string; amount: number }[];
  /** Ödeme planında ya da açık itirazda: beklenen bir gecikmedir, sayılmaz. */
  excused: 'PLAN' | 'DISPUTE' | null;
}

export interface LatePayer {
  /** Ödemelerin, kapattıkları en eski faturadan kaç gün sonra geldiğinin ortancası. */
  usualDays: number;
  settled: number;
  /** Alışkanlığı aşan açık faturalar: en eskisi, sayısı ve kalan toplamı. */
  oldest: { id: string; documentNo: string; day: string; dueDate: string | null; daysOpen: number };
  count: number;
  amount: number;
}

/** Kuruş farkı: bu kadar kalanı olan fatura ödenmiştir, müşteri bunun için aranmaz. */
const ROUNDING = 100;

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

const middle = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;

/** Faturayı kapatan tahsilatın günü; kapanmadıysa boş. Tahsilat görmeden kapanan (tamamı iade) fatura alışkanlık göstermez. */
export function settledOn(i: SaleInvoice): string | null {
  let got = 0;
  for (const p of [...i.payments].sort((a, b) => a.day.localeCompare(b.day))) {
    got += p.amount;
    if (got > 0 && got >= i.total - ROUNDING) return p.day;
  }
  return null;
}

/**
 * `receivable`: carinin güncel alacağı. Faturaya eşlenmeden yazılan tahsilat en eski faturadan düşülür; itirazdaki
 * fatura en sona kalır, müşteri onu değil ötekileri öder. `planned`: fatura seçilmeden yapılan ödeme planlarının
 * ödenmemiş tutarı; o da en eski faturalardan düşülür.
 */
export function latePayer(invoices: SaleInvoice[], receivable: number, today: string, planned = 0): LatePayer | null {
  const sorted = [...invoices].sort((a, b) => a.day.localeCompare(b.day) || a.documentNo.localeCompare(b.documentNo));
  const closed = new Map<string, { days: number; count: number; sizes: number[] }>();
  const open: { inv: SaleInvoice; left: number }[] = [];
  for (const inv of sorted) {
    if (inv.total <= 0) continue;
    const end = settledOn(inv);
    // Peşin alınan para faturadan önce yazılmış olabilir: sıfır gün.
    if (end) {
      const c = closed.get(end) ?? { days: 0, count: 0, sizes: [] };
      closed.set(end, { days: Math.max(c.days, daysBetween(inv.day, end)), count: c.count + 1, sizes: [...c.sizes, inv.total] });
    } else open.push({ inv, left: inv.total - inv.payments.reduce((a, p) => a + p.amount, 0) });
  }
  const all = [...closed].sort(([a], [b]) => a.localeCompare(b)).map(([on, c]) => ({ ...c, on }));
  const newest = all.at(-1)?.on ?? today;
  // En uzun üçüncü bekleyiş: bir iki kez çok geç ödeme ölçüyü değiştirmesin.
  const long = all.filter((c) => daysBetween(c.on, newest) < LONG_WITHIN_DAYS).sort((a, b) => b.days - a.days)[MIN_PAYMENTS - 1]?.days ?? 0;
  const credit = all.filter((c) => c.days > Math.max(CASH_DAYS, long * CASH_SHARE));
  // Son veresiye ödemesinden beri hep çabuk ve benzer tutarda ödüyorsa alışkanlığı değişmiştir: yalnız yeni ödemelere bakılır.
  const lastCredit = credit.at(-1)?.on ?? newest;
  const since = all.filter((c) => c.on > lastCredit);
  const rarest = Math.max(0, ...credit.slice(1).map((c, i) => daysBetween(credit[i].on, c.on)));
  const changed =
    since.length >= MIN_PAYMENTS &&
    since.reduce((a, c) => a + c.count, 0) >= MIN_SETTLED &&
    daysBetween(lastCredit, newest) > Math.max(CHANGED_AFTER_DAYS, long, CHANGED_GAPS * rarest) &&
    middle(since.flatMap((c) => c.sizes)) >= middle(credit.flatMap((c) => c.sizes)) * CHANGED_SIZE;
  const onCredit = !changed && credit.length >= MIN_PAYMENTS && credit.slice(-RECENT).reduce((a, c) => a + c.count, 0) >= MIN_SETTLED;
  const payments = (changed ? since : onCredit ? credit : all).slice(-RECENT);
  const settled = payments.reduce((a, c) => a + c.count, 0);
  if (settled < MIN_SETTLED || payments.length < MIN_PAYMENTS || !open.length) return null;
  const days = payments.map((c) => c.days).sort((a, b) => a - b);
  const mid = days.length >> 1;
  const usualDays = days.length % 2 ? days[mid] : Math.round((days[mid - 1] + days[mid]) / 2);
  const limit = Math.max(usualDays + GRACE_DAYS, onCredit ? days[Math.ceil(days.length * MOST) - 1] : Math.max(0, ...(changed ? payments : credit).map((c) => c.days)));

  const loose = Math.max(0, open.reduce((a, o) => a + o.left, 0) - receivable);
  const late: { inv: SaleInvoice; left: number; daysOpen: number }[] = [];
  const spread = (from: typeof open, amount: number) => {
    for (const o of from) {
      const used = Math.min(amount, o.left);
      amount -= used;
      o.left -= used;
    }
  };
  spread([...open].sort((a, b) => Number(a.inv.excused === 'DISPUTE') - Number(b.inv.excused === 'DISPUTE')), loose);
  spread(open.filter((o) => !o.inv.excused), planned);
  for (const { inv, left } of open) {
    const daysOpen = daysBetween(inv.day, today);
    if (left > ROUNDING && !inv.excused && daysOpen > limit) late.push({ inv, left, daysOpen });
  }
  if (!late.length) return null;
  const { inv, daysOpen } = late[0];
  return {
    usualDays,
    settled,
    oldest: { id: inv.id, documentNo: inv.documentNo, day: inv.day, dueDate: inv.dueDate, daysOpen },
    count: late.length,
    amount: late.reduce((a, l) => a + l.left, 0),
  };
}
