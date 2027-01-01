/**
 * Birikmiş yıllık izin ve izne çıkmak için uygun tarih (saf hesap;
 * docs/sozlesme/birikmis-izin.md). Kişinin kendi izin yılı ve iş günleri
 * kullanılır; öneri yalnız tarih söyler, izin yazmaz.
 */
import { addDays, DayCalendar, LeaveBalance, mondayOf, offReason } from './leave-terms';

/** Öneri bugünden bu kadar sonra başlar: kişi ve plan hazırlansın. */
export const NOTICE_DAYS = 14;
/** Yanacak izinde daha yakın tarih de önerilir. */
const LOST_NOTICE_DAYS = 3;
export const HORIZON_DAYS = 120;
/** Yeni hak bu kadar gün içinde doğacaksa kalan izin söylenir. */
const SOON_DAYS = 90;
const SOON_MIN = 5;
/** Hak doğduktan bu kadar gün sonra eklenen kişinin izni baştan beri kayıtlı sayılır. */
const GRACE_DAYS = 30;
/** Devretmeyecek izin bu kadar önceden söylenir. */
const LOST_DAYS = 180;
/** İş Kanunu 56: bölünen iznin bir bölümü 10 günden az olamaz. */
const BLOCK_DAYS = 10;
const MAX_BLOCK_DAYS = 24;

export type BacklogKind = 'LOST' | 'OLD' | 'SOON';

export interface Backlog {
  kind: BacklogKind;
  /** Bu izin yılında kullanılabilecek gün; onaylı ve bekleyen izinler düşülmüş. */
  left: number;
  /** Önceki yıllardan kalan gün. */
  old: number;
  /** Devir sınırı yüzünden yeni izin yılına geçmeyecek gün. */
  lost: number;
  /** Yeni hakkın doğduğu gün. */
  renewsOn: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const dayGap = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** Kişinin kalan izni; işe girişi bilinmiyorsa null. */
export function leaveLeft(b: LeaveBalance): { raw: number; free: number } | null {
  if (b.status !== 'OK' || !b.current) return null;
  const raw = b.current.remaining - b.current.pending;
  // Sonraki izin yılına yazılmış izin de bugünkü birikimden kullanılır.
  const later = b.years.filter((y) => y.index > b.current!.index).reduce((s, y) => s + y.used + y.pending, 0);
  return { raw: round2(raw), free: round2(Math.max(Math.min(raw, 0), raw - later)) };
}

/**
 * Kişi uygulamaya `addedOn` günü eklendi; ondan önce hakkı doğan izin yılında
 * ne kadar izin kullandığı, açılış bakiyesi ya da o döneme ait izin yazılmadıkça bilinmez.
 * `recorded`: biri yazılmış. Uygulamaya eklendikten sonra alınan izin öncesini anlatmaz.
 */
export function historyUnknown(b: LeaveBalance, addedOn: string, recorded: boolean): boolean {
  if (recorded || !b.current) return false;
  const before = addDays(addedOn, -GRACE_DAYS);
  return b.years.some((y) => y.index <= b.current!.index && y.entitled > 0 && y.from < before);
}

export function backlogOf(b: LeaveBalance, today: string, maxCarryDays: number | null): Backlog | null {
  const left = leaveLeft(b);
  if (!left || !b.nextAccrual) return null;
  const until = dayGap(today, b.nextAccrual.date);
  const old = round2(Math.max(0, left.free - b.current!.entitled));
  const lost = maxCarryDays === null || until > LOST_DAYS ? 0 : round2(Math.max(0, left.raw - maxCarryDays));
  const kind: BacklogKind | null = lost >= 1 ? 'LOST' : old >= 1 ? 'OLD' : until <= SOON_DAYS && left.free >= SOON_MIN ? 'SOON' : null;
  return kind && { kind, left: kind === 'LOST' ? left.raw : left.free, old, lost: lost >= 1 ? lost : 0, renewsOn: b.nextAccrual.date };
}

/** Sıra: önce yanacak olan, sonra eski yıldan kalanı çok olan, sonra hakkı yakında yenilenecek olan. */
const ORDER: Record<BacklogKind, number> = { LOST: 0, OLD: 1, SOON: 2 };
export const byUrgency = (a: Backlog, b: Backlog) =>
  ORDER[a.kind] - ORDER[b.kind] || (a.kind === 'OLD' ? b.old - a.old : 0) || a.renewsOn.localeCompare(b.renewsOn) || b.left - a.left;

export interface Away {
  membershipId: string;
  from: string;
  to: string;
  /** Günün bir bölümü: kişinin kendi tarihini kapatır, şubede yokluk sayılmaz. */
  hourly?: boolean;
}

export interface PlanPerson {
  id: string;
  roleId: string;
  branchIds: readonly string[];
  calendar: DayCalendar;
}

export interface LeaveWindow {
  from: string;
  to: string;
  workDays: number;
  /** Aynı şubelerde o günlerde en çok kaç kişi izinli (onaylı ya da bekleyen). */
  away: number;
  awaySameRole: number;
  /** Geçen yılın aynı günlerinde ciro, dönemin ortalamasının kaç katıydı; bilinmiyorsa null. */
  sales: number | null;
}

/** Aralıkta aynı gün izinli olan en çok kişi. */
function peak(list: readonly Away[], from: string, to: string): number {
  const near = list.filter((a) => a.from <= to && a.to >= from);
  let most = 0;
  for (let d = from; near.length > most && d <= to; d = addDays(d, 1)) most = Math.max(most, new Set(near.filter((a) => a.from <= d && a.to >= d).map((a) => a.membershipId)).size);
  return most;
}

/**
 * Her kişiye, sırayla, en uygun aralık: aynı görevden ve aynı şubeden en az
 * kişinin izinli olduğu, sonra geçen yıl daha sakin geçen, sonra en yakın
 * tarih. Önceki kişiye önerilen tarih sonrakinde dolu sayılır.
 */
export function suggestWindows(input: {
  today: string;
  /** Öneri istenenler, öncelik sırasıyla. */
  asks: { id: string; backlog: Backlog }[];
  people: ReadonlyMap<string, PlanPerson>;
  away: readonly Away[];
  /** Şubelerin o aralıktaki geçen yıl cirosunun ortalamaya oranı. */
  salesRatio(branchIds: readonly string[], from: string, to: string): number | null;
}): Map<string, LeaveWindow | null> {
  const out = new Map<string, LeaveWindow | null>();
  const suggested: Away[] = [];
  const last = addDays(input.today, HORIZON_DAYS);
  for (const { id, backlog } of input.asks) {
    const me = input.people.get(id)!;
    const want = Math.min(Math.floor(backlog.left), MAX_BLOCK_DAYS, Math.max(BLOCK_DAYS, Math.ceil(backlog.lost)));
    const mine = input.away.filter((a) => a.membershipId === id);
    const mates = (role: boolean) => (a: Away) => {
      const p = input.people.get(a.membershipId);
      return !a.hourly && !!p && p.id !== id && (!role || p.roleId === me.roleId) && p.branchIds.some((b) => me.branchIds.includes(b));
    };
    const real = { all: input.away.filter(mates(false)), role: input.away.filter(mates(true)) };
    const full = { all: [...real.all, ...suggested.filter(mates(false))], role: [...real.role, ...suggested.filter(mates(true))] };
    let best: { score: number[]; w: LeaveWindow } | null = null;
    const first = addDays(input.today, backlog.lost ? LOST_NOTICE_DAYS : NOTICE_DAYS);
    for (let from = mondayOf(addDays(first, 6)); want >= 1 && from <= last && (!backlog.lost || from < backlog.renewsOn); from = addDays(from, 7)) {
      // İzin iş günüyle başlar ve biter: baştaki ve sondaki tatil zaten boştur.
      let start = '';
      let to = '';
      let workDays = 0;
      for (let d = from, i = 0; workDays < want && i < 60; d = addDays(d, 1), i++) {
        if (offReason(d, me.calendar)) continue;
        start ||= d;
        to = d;
        workDays++;
      }
      if (!workDays || (backlog.lost && start >= backlog.renewsOn) || mine.some((a) => a.from <= to && a.to >= start)) continue;
      const sales = input.salesRatio(me.branchIds, start, to);
      const score = [peak(full.role, start, to), peak(full.all, start, to), Math.round((sales ?? 1) * 10)];
      const i = best ? score.findIndex((s, n) => s !== best!.score[n]) : -1;
      if (best && (i < 0 || score[i] > best.score[i])) continue;
      best = { score, w: { from: start, to, workDays, away: peak(real.all, start, to), awaySameRole: peak(real.role, start, to), sales: sales === null ? null : round2(sales) } };
    }
    out.set(id, best?.w ?? null);
    if (best) suggested.push({ membershipId: id, from: best.w.from, to: best.w.to });
  }
  return out;
}

/** Günlük cirodan oran: aralığın ortalaması, bütün dönemin ortalamasına bölünür. Günlerin beşte birinden çoğu satışsızsa null. */
export function ratioFrom(daily: ReadonlyMap<string, number>, days: readonly string[], all: readonly string[]): number | null {
  const sum = (list: readonly string[]) => list.reduce((s, d) => s + (daily.get(d) ?? 0), 0);
  const sold = all.filter((d) => (daily.get(d) ?? 0) > 0).length;
  const mean = sum(all) / Math.max(1, all.length);
  if (!days.length || sold < all.length * 0.8 || mean <= 0) return null;
  return sum(days) / days.length / mean;
}
