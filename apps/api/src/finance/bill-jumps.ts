/**
 * Bu kez yüksek gelen fatura (saf mantık; docs/sozlesme/yuksek-fatura.md): ayda bir yazılan gider (elektrik, su,
 * internet, muhasebeci) kendi olağanından belirgin yüksekse bulunur. Geçen yıl bu zamanlarda da böyle yükseldiyse söylenmez.
 */
import { median } from './expense-budgets';

const DAY_MS = 86_400_000;
const dayNumber = (day: string) => Math.round(Date.parse(day) / DAY_MS);

export interface BillFact {
  id: string;
  categoryId: string;
  supplierId: string | null;
  supplierName: string | null;
  note: string | null;
  amount: number;
  day: string;
  /** "Baktım, doğru" denilen tutar; sonradan değiştirilen gider yeniden sorulur. */
  checkedAmount: number | null;
}

/** ZERO: tutara fazladan sıfır yazılmış olabilir. LONG: önceki dönem yazılmamış, ikisi birden gelmiş olabilir. */
export type JumpReason = 'ZERO' | 'LONG' | 'HIGH';

export interface BillJump {
  bill: BillFact;
  usual: number;
  reason: JumpReason;
  /** Bir önceki kayıttan bu yana geçen gün. */
  gapDays: number;
  /** Öncekiler, en yenisi önce. */
  previous: BillFact[];
  /** Geçen yılın bu zamanına en yakın kaydı. */
  lastYear: BillFact | null;
}

/** Yazılışının üstünden bu kadar gün geçen gider artık sorulmaz. */
export const ASK_DAYS = 45;
/** Olağan, önceki bu kadar kayda bakılarak bulunur. */
const PRIOR = 6;
const MIN_PRIOR = 4;
/** Geçen yılın aynı zamanında olağanı bulmak için yetecek kayıt. */
const MIN_PRIOR_LAST_YEAR = 3;
/** Ayda bir ya da iki ayda bir yazılan gider. */
const CYCLE = { min: 20, max: 70 };
const OVER_USUAL = 1.3;
const OVER_MAX = 1.1;
/** Zaten oynak giderde olağan sapmanın katı kadar üstünde olmalı. */
const OVER_SPREAD = 4;
/** Bundan küçük fark sorulmaz (kuruş). */
const MIN_EXTRA = 10_000;
/** Mevsim geçen yıla göre bu kadar gün kayabilir. */
const SEASON_SHIFT = 40;
const SEASON_SLACK = 1.15;
/** Geçen yılın olağanı bilinmiyorsa tutarı geçen yılın aynı zamanındakiyle kıyaslanır; bu kadarına kadar artış bir yılın zammı sayılır. */
const YEAR_RISE = 1.5;
/** Geçen yılki kaydın öncesi bu kadar gün biliniyorsa (ayda bir ya da iki ayda bir, yarım yıl) olağanı da bilinir. */
const KNOWN_DAYS = 165;
/** Geçen yılın aynı zamanında da bu düzeydeyse (üç katına kadar) fazladan sıfır değildir. */
const ZERO_OVER_YEAR = 3;
/** Geriye bu kadar gün okunur: geçen yılın aynı zamanı ve ondan önceki kayıtlar. */
export const LOOKBACK_DAYS = ASK_DAYS + 365 + SEASON_SHIFT + 240;

const wordsOf = (s: string) => s.toLocaleLowerCase('tr-TR').split(/[^\p{L}]+/u).filter((w) => w.length >= 2);
const nameKey = (s: string | null) => (s ? s.toLocaleLowerCase('tr-TR').replace(/[^\p{L}\p{N}]/gu, '') : '');
const MONTHS = new Set(['ocak', 'şubat', 'mart', 'nisan', 'mayıs', 'haziran', 'temmuz', 'ağustos', 'eylül', 'ekim', 'kasım', 'aralık']);
const FILLER = ['fatura', 'ödeme', 'ödendi', 'bedel', 'dönem', 'aylık', 'ayı'];
const KINDS: [string, string][] = [['elektrik', 'elektrik'], ['su', 'su'], ['doğalgaz', 'gaz'], ['gaz', 'gaz'], ['internet', 'internet'], ['telefon', 'telefon'], ['kira', 'kira'], ['aidat', 'aidat'], ['muhasebe', 'muhasebe'], ['müşavir', 'muhasebe']];

/** Tedarikçisi yazılmayan giderin işi, açıklamasından: "Aralık elektrik faturası" ile "Elektrik" aynıdır. */
function noteKey(note: string | null): string {
  const words = wordsOf(note ?? '');
  for (const w of words) {
    const kind = KINDS.find(([k]) => (k.length < 4 ? w === k || w.startsWith(`${k}y`) : w.startsWith(k)));
    if (kind) return kind[1];
  }
  const own = words.find((w) => w.length >= 3 && !MONTHS.has(w) && !FILLER.some((f) => w.startsWith(f)));
  return own ? own.slice(0, 5) : '';
}

/** Aynı iş bir dizidir: aynı kategoride aynı tedarikçi; tedarikçi yoksa açıklaması aynı işi söyleyenler. */
function series(list: BillFact[]): BillFact[][] {
  const idOf = new Map<string, string>();
  for (const e of list) if (e.supplierId && e.supplierName) idOf.set(nameKey(e.supplierName), e.supplierId);
  const groups = new Map<string, BillFact[]>();
  for (const e of list) {
    const name = nameKey(e.supplierName);
    const who = e.supplierId ?? (name ? (idOf.get(name) ?? name) : `?${noteKey(e.note)}`);
    const key = `${e.categoryId}|${who}`;
    groups.get(key)?.push(e) ?? groups.set(key, [e]);
  }
  return [...groups.values()].map((g) => g.sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id)));
}

const amounts = (list: BillFact[]) => list.map((e) => e.amount);

/** Kaydın kendi olağanına oranı; öncesi yetmiyorsa bilinmez. */
function ratioAt(s: BillFact[], i: number, min: number): number | null {
  const prior = s.slice(Math.max(0, i - PRIOR), i);
  return prior.length >= min ? s[i].amount / median(amounts(prior)) : null;
}

/** Dizinin olağan aralığı; düzensiz yazılan gider (onarım, günlük alış) için null. */
function cycleOf(days: number[]): number | null {
  const gaps = days.slice(1).map((d, i) => d - days[i]);
  const usual = median(gaps);
  if (usual < CYCLE.min || usual > CYCLE.max) return null;
  const odd = gaps.filter((g) => g < usual * 0.6 || g > usual * 1.6).length;
  return odd <= 1 ? usual : null;
}

function jumpAt(s: BillFact[], days: number[], i: number): BillJump | null {
  const bill = s[i];
  if (bill.checkedAmount === bill.amount) return null;
  const from = Math.max(0, i - PRIOR);
  const prior = s.slice(from, i);
  if (prior.length < MIN_PRIOR) return null;
  const usual = median(amounts(prior));
  const ratio = bill.amount / usual;
  if (ratio <= OVER_USUAL || bill.amount - usual < MIN_EXTRA) return null;
  // Yanlış yazılmış eski kayıt (fazladan sıfır) bundan sonrakileri örtmesin; bakılıp doğru denen sayılır.
  const top = Math.max(...prior.filter((e) => e.amount <= usual * 5 || e.checkedAmount === e.amount).map((e) => e.amount));
  const spread = median(prior.map((e) => Math.abs(e.amount - usual)));
  if (bill.amount <= top * OVER_MAX || bill.amount <= usual + spread * OVER_SPREAD) return null;
  const cycle = cycleOf(days.slice(from, i));
  if (cycle === null) return null;
  const gapDays = days[i] - days[i - 1];
  // Arada yazılan ek gider başka iştir; birkaç gün geç kesilen fatura da o kadar fazla gelir.
  if (gapDays < cycle * 0.5 || (gapDays > cycle * 1.2 && ratio < 1.5 && ratio <= (gapDays / cycle) * 1.1)) return null;

  const near = days.flatMap((d, k) => (k < i && Math.abs(days[i] - 365 - d) <= SEASON_SHIFT ? [k] : []));
  const season = Math.max(0, ...near.map((k) => ratioAt(s, k, MIN_PRIOR_LAST_YEAR) ?? 0));
  // Mevsimle değişen giderde bir önceki kayıt, olağandan daha iyi ölçüdür.
  const closest = [...near].sort((a, b) => Math.abs(days[i] - 365 - days[a]) - Math.abs(days[i] - 365 - days[b]))[0];
  const lastYearTop = Math.max(0, ...near.map((k) => s[k].amount));
  const zero = bill.amount > lastYearTop * ZERO_OVER_YEAR && [ratio, bill.amount / s[i - 1].amount].some((r) => [10, 100].some((z) => r >= z * 0.75 && r <= z * 1.35));
  // Geçen yılın olağanı yalnız bir mevsimin kayıtlarından çıkmışsa oranı küçük kalır: yeni işletmede de bir yılın zammı düşülür.
  if (bill.amount <= lastYearTop * (days[closest] - days[0] >= KNOWN_DAYS ? SEASON_SLACK : YEAR_RISE)) return null;
  if (!zero && ratio <= season * SEASON_SLACK) return null;
  // Geçen yıl bilinmiyorsa adım adım yükselen gider (kışa girerken doğal gaz) mevsimden sayılır.
  const last = s[i - 1].amount;
  if (!zero && !season && bill.amount <= last * Math.max(OVER_USUAL, (last / s[i - 2].amount) * OVER_MAX) && last > usual * OVER_MAX && last <= usual * 5) return null;
  const reason: JumpReason = zero ? 'ZERO' : gapDays >= cycle * 1.6 && ratio <= (gapDays / cycle) * 1.3 ? 'LONG' : 'HIGH';
  return { bill, usual, reason, gapDays, previous: [...prior].reverse(), lastYear: closest === undefined ? null : s[closest] };
}

/** Bir şubenin giderlerinden yüksek gelenler, farkı büyük olan önce. Yalnız `from` ve sonrasında yazılanlara bakılır. */
export function billJumps(list: BillFact[], from: string): BillJump[] {
  const out: BillJump[] = [];
  for (const s of series(list)) {
    if (s.length <= MIN_PRIOR || s[s.length - 1].day < from) continue;
    const days = s.map((e) => dayNumber(e.day));
    s.forEach((e, i) => {
      const jump = e.day >= from ? jumpAt(s, days, i) : null;
      if (jump) out.push(jump);
    });
  }
  return out.sort((a, b) => b.bill.amount - b.usual - (a.bill.amount - a.usual) || a.bill.id.localeCompare(b.bill.id));
}
