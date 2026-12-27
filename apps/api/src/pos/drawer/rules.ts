import { BadRequestException, ConflictException, UnprocessableEntityException } from '@nestjs/common';
import { denominationTotal, normalizeDenominations } from '../../finance/finance';
import type { DayEnd } from './drawer.dto';
import { tmsg } from '../../i18n/msg';
import { countForeign } from '../foreign-cash';

export function conflict(code: string, message: string, details: Record<string, unknown> = {}): never {
  throw new ConflictException({ statusCode: 409, code, message, ...details });
}

/** Ekranın gördüğü kasa bu arada kapanıp yenisi açıldıysa işlem yeni kasaya yazılmaz. */
export function sameSession(open: { id: string }, seen?: string) {
  if (seen && seen.toLowerCase() !== open.id) conflict('POS_DRAWER_SESSION_CHANGED', tmsg('Kasa bu arada kapanıp yeniden açıldı. Bu işlem kaydedilmedi. Kasa ekranını yenileyip yeniden girin.'));
}

const shownDay = (day: string) => day.split('-').reverse().join('.');

/**
 * Nakdin geri çevrilme nedeni. `DRAWER_REQUIRED` iki durumda döner: kasa hiç
 * açılmamış (`NOT_OPENED`) ya da açık kasanın süresi dolmuş (`EXPIRED`, önce
 * `businessDate` gününün gün sonu alınır).
 */
export const tillRequired = (expiredDay?: string) => expiredDay ? {
  code: 'DRAWER_REQUIRED', reason: 'EXPIRED', businessDate: expiredDay,
  message: tmsg('Kasa {tarih} gününden beri açık ve süresi doldu. Önce bu günün gün sonunu alın, sonra kasayı yeniden başlatın.', { tarih: shownDay(expiredDay) }),
} : { code: 'DRAWER_REQUIRED', reason: 'NOT_OPENED', message: tmsg('Nakit işlem için kasayı başlatın.') };

export const dayClosed = (day?: string) => day ? {
  code: 'DAY_CLOSED', businessDate: day,
  message: tmsg('{tarih} iş günü kapandı. Yeni satış, tahsilat ve iade sonraki iş gününde yapılır.', { tarih: shownDay(day) }),
} : { code: 'DAY_CLOSED', message: tmsg('Bu iş günü kapandı.') };

const tillClosed = { code: 'TILL_CLOSED', message: tmsg('Bu ödemenin kasası sayılıp kapandı. Ödemeyi silmek yerine iade yapın.') };

/** `pos_check_drawer` tetikleyicisinin hatası; başka hataysa null. Yanıt ve çevrimdışı kuyruk aynı alanları döner. */
export function tillRefusal(e: unknown) {
  if (!(e instanceof Error) || !e.name.startsWith('PrismaClient')) return null;
  const found = /POS8_(DRAWER_REQUIRED|DAY_CLOSED|TILL_CLOSED)(?::(?:NOT_OPENED|EXPIRED))?(?::(\d{4}-\d\d-\d\d))?/.exec(e.message);
  if (!found) return null;
  if (found[1] === 'TILL_CLOSED') return tillClosed;
  return found[1] === 'DAY_CLOSED' ? dayClosed(found[2]) : tillRequired(found[2]);
}

export function refuse({ code, message, ...details }: { code: string; message: string } & Record<string, unknown>): never {
  conflict(code, message, details);
}

export function reason(value?: string) {
  if (!value?.trim()) throw new UnprocessableEntityException({ statusCode: 422, code: 'REASON_REQUIRED', message: 'İşlem gerekçesini yazın.' });
  return value.trim();
}

export function money(n: number) {
  if (!Number.isInteger(n) || Math.abs(n) > 2_147_483_647) throw new BadRequestException('Tutar sınırı aşıldı.');
  return n;
}

export interface Tender {
  kind: string;
  amount: number;
  tip: number;
  tendered: number | null;
  change: number;
  bankName: string | null;
  source: string;
  courierShift?: boolean;
  foreignCode?: string | null;
  foreignAmount?: number | null;
}

export const sum = <T>(rows: T[], value: (row: T) => number) => rows.reduce((a, r) => a + value(r), 0);

/** Ara sayımda kasiyerin elindeki fiş ya da parayla sayabileceği türler. Cari, puan ve ödenmez sayılmaz. */
export const COUNT_KINDS = ['CASH', 'CARD', 'MOBILE', 'MEAL_CARD', 'ONLINE', 'OTHER'] as const;
export type CountKind = typeof COUNT_KINDS[number];

export interface KindMoney { payments: Tender[]; refunds: { kind: string; amount: number; status: string }[]; collections: { method: string | null; amount: number }[] }
/** Bir ödeme türünde alınan net para: bahşiş ve cari tahsilat dahil, başarılı iade düşülmüş. Nakit bahşiş girmez. */
export const kindTotal = (kind: string, { payments, refunds, collections }: KindMoney) => money(sum(payments.filter(p => p.kind === kind), p =>
  kind === 'CASH' ? (p.tendered ?? p.amount + p.tip) - p.change - p.tip : p.amount + p.tip)
  + sum(collections, c => c.method === kind ? c.amount : 0)
  - sum(refunds, r => r.kind === kind && r.status === 'SUCCESS' ? r.amount : 0));

export interface KindCount { kind: CountKind; expected: number; counted: number | null; diff: number | null }
/**
 * Ara sayımın tür satırları. Nakit her zaman ilk satırdır. Beklenen parası olup sayılmayan tür
 * `counted: null` ile saklanır: eksik sayım farksız sayım gibi görünmez. Fark sınırlanmaz: sınırı
 * aşınca dönen hata, beklenen tutarı bilmemesi gereken kasiyere onu deneyerek buldururdu.
 */
export function kindCounts(cash: { expected: number; counted: number }, counted: { kind: CountKind; amount: number }[], rows: KindMoney): { counts: KindCount[]; totalDiff: number } {
  const counts = COUNT_KINDS.flatMap((kind): KindCount[] => {
    if (kind === 'CASH') return [{ kind, ...cash, diff: cash.counted - cash.expected }];
    const expected = kindTotal(kind, rows);
    const line = counted.find(c => c.kind === kind);
    if (line) return [{ kind, expected, counted: line.amount, diff: line.amount - expected }];
    return expected ? [{ kind, expected, counted: null, diff: null }] : [];
  });
  return { counts, totalDiff: sum(counts, c => c.diff ?? 0) };
}

// Nakit bahşiş doğrudan personele gider. Kart ve mobil bahşişi çekmeceden ödenir.
export function expected(opening: number, movements: { kind: string; amount: number }[], expenses: number,
  payments: Tender[], refunds: { kind: string; amount: number; status: string }[], collections: { method: string | null; amount: number }[]) {
  const flow = sum(movements, r => r.kind === 'IN' ? r.amount : ['OUT', 'DROP'].includes(r.kind) ? -r.amount : 0);
  const cashPayout = sum(payments, p => p.kind === 'CASH' ? 0 : p.tip);
  const byKind = (kind: string) => kindTotal(kind, { payments, refunds, collections });
  return {
    cash: money(opening + flow - expenses - cashPayout + byKind('CASH')), card: byKind('CARD'), mobile: byKind('MOBILE'),
    cashPayout, expenses, flow, collections: sum(collections, c => c.amount),
    courier: sum(payments, p => p.source === 'DELIVERY' && p.courierShift && p.kind === 'CASH' ? p.amount : 0),
    refund: sum(refunds, r => r.status === 'SUCCESS' ? r.amount : 0),
  };
}

/** Sayılan nakit: ya toplam ya da küpür adetleri verilir. Gün sonu ve ara sayım aynı kuralı kullanır. */
export function countedCash(input: Pick<DayEnd, 'cash' | 'denominations'>) {
  const denominations = normalizeDenominations(input.denominations);
  if (!denominations || (input.cash == null) === (input.denominations == null)) throw new BadRequestException('Nakit toplamını veya küpür adetlerini girin.');
  return { cash: money(input.cash ?? denominationTotal(denominations)), denominations };
}

/** `payments`: bu sayımın ödemeleri. Sayılan döviz karşılığıyla nakde eklenir; kasada yalnız işletme birimi bırakılır. */
export function declaration(input: DayEnd, system: ReturnType<typeof expected>, payments: Tender[] = []) {
  const { cash: local, denominations } = countedCash(input);
  if (input.carryOver > local) throw new BadRequestException('Bırakılan tutar sayımı aşamaz.');
  const foreign = countForeign(payments, input.foreign);
  const cash = money(local + foreign.value);
  const banks = input.banks.map(b => ({ name: b.name.trim(), amount: b.amount }));
  if (banks.some(b => !b.name) || new Set(banks.map(b => b.name.toLocaleLowerCase('tr'))).size !== banks.length)
    throw new BadRequestException('Her banka için tek satır ve bir ad gerekli.');
  const card = money(sum(banks, b => b.amount));
  const diff = { cash: money(cash - system.cash), card: money(card - system.card), mobile: money(input.mobile - system.mobile) };
  const note = Object.values(diff).some(Boolean) ? reason(input.reason) : input.reason?.trim();
  return { cash, banks, card, mobile: input.mobile, denominations, diff, note, totalDiff: money(diff.cash + diff.card + diff.mobile), ...(foreign.lines.length ? { foreign: foreign.lines } : {}) };
}

export function attention(opened: Date, now: Date, minutes: number) {
  return +now - +opened >= minutes * 60_000;
}

export function treatWarning(today: number, history: number, minimum: number, deviation: number) {
  return today > 0 && today - history >= minimum && (history === 0 || (today - history) * 100 >= history * deviation);
}

export function mean(tickets: { total: number; account: boolean; treat: boolean }[], policy?: { excludeAccountFromAvg: boolean; excludeTreatFromAvg: boolean } | null) {
  const rows = tickets.filter(t => !(policy?.excludeAccountFromAvg && t.account) && !(policy?.excludeTreatFromAvg && t.treat));
  return rows.length ? Math.round(sum(rows, t => t.total) / rows.length) : 0;
}

/** `expired`: süresi dolan kasa açık adisyonu beklemez; adisyon açık kalır ve sonraki kasada tahsil edilir. */
export function checkEnd(checks: { pending: number; pendingVoid: number; approvals: number; couriers?: number; open: unknown[] }, expired = false) {
  if (checks.pending || checks.pendingVoid) conflict('PENDING_PAYMENTS', tmsg('Bekleyen ödeme, iade veya cihaz iptalini sonuçlandırın.'));
  if (checks.couriers) conflict('COURIER_CASH_PENDING', tmsg('Nakit taşıyan kuryelerin vardiyalarını kapatın.'));
  if (checks.approvals) conflict('PENDING_APPROVALS', tmsg('Önce bekleyen yönetici onaylarını sonuçlandırın.'));
  if (checks.open.length && !expired) conflict('OPEN_TICKETS', tmsg('Önce açık adisyonları kapatın.'));
}
