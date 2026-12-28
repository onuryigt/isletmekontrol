import { DENOMINATIONS } from '../../finance/finance';
import { applyTenantFilter } from '../../db/tenant-filter';
import { attention, checkEnd, tillRefusal, declaration, expected, kindCounts, mean, money, Tender, treatWarning } from './rules';
import { group, net, period } from './report';
import { countLines } from './spot-counts';
import { SpotCount } from './drawer.dto';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import type { DayEnd } from './drawer.dto';

const pay = (kind: string, amount: number, extra: Partial<Tender> = {}): Tender =>
  ({ kind, amount, tip: 0, tendered: null, change: 0, bankName: null, source: 'MANUAL', ...extra });
const input: DayEnd = { sessionId: 'a', carryOver: 0, banks: [], mobile: 0, cash: 0 };
const empty = expected(0, [], 0, [], [], []);

describe('Kasa ve gün sonu', () => {
  it('nakit satışta para üstünü ve doğrudan verilen bahşişi düşer', () => {
    const cash = pay('CASH',1900,{ tendered: 5000, change: 3000, tip: 100 });
    expect(expected(0,[],0,[cash,cash,cash],[],[]).cash).toBe(5700);
  });
  it('ara çekimi, gideri, girişi, çıkışı, kurye ve cariyi bir defa işler', () => {
    const result = expected(5000, ['DROP','OUT','IN','EXPENSE'].map(kind => ({ kind, amount: 150 })), 400,
      [pay('CASH',3000,{ source: 'DELIVERY', courierShift: true }),pay('ACCOUNT',600)],[],[{ method: 'CASH',amount: 500 },{ method: 'EFT',amount: 800 }]);
    expect(result).toMatchObject({ cash: 7950, courier: 3000, collections: 1300, flow: -150 });
  });
  it('kart ve mobil bahşişi kasadan verir, başarılı iadeyi kendi ödeme türünden düşer', () => {
    const r = expected(1000, [], 0, [pay('CARD',2000,{ tip: 100 }), pay('MOBILE',500,{ tip: 25 })],
      [{ kind: 'CARD', amount: 333, status: 'SUCCESS' }, { kind: 'CASH', amount: 100, status: 'SUCCESS' }, { kind: 'MOBILE', amount: 25, status: 'FAILED' }],
      [{ method: 'CARD', amount: 200 }]);
    expect(r).toMatchObject({ cash: 775, cashPayout: 125, card: 1967, mobile: 525, refund: 433 });
  });
  it('200 lira, yarım lira ve 5 kuruş sayılır, açılış adede eklenmez', () => {
    expect(DENOMINATIONS).toEqual([20000,10000,5000,2000,1000,500,100,50,25,10,5]);
    const denominations = [20000,50,5].map(value => ({ value, count: 2 }));
    expect(declaration({ ...input, cash: undefined, denominations }, { ...empty, cash: 40110 }).cash).toBe(40110);
    for (const list of [[...denominations,denominations[0]], [{ value: 50000, count: 1 }], [{ value: 100, count: -1 }], [{ value: 30, count: 1 }]]) {
      expect(() => declaration({ ...input, cash: undefined, denominations: list }, empty)).toThrow();
    }
  });
  it('toplam fark sıfırken de yöntem kayması gerekçe ister', () => {
    const b = { ...input, banks: [{ name: 'A', amount: 300 }, { name: 'B', amount: 500 }] };
    const system = { ...empty, cash: 800 };
    expect(() => declaration({ ...b, reason: '   ' }, system)).toThrow('gerekçe');
    expect(declaration({ ...b, reason: 'Yöntem' }, system)).toMatchObject({ card: 800, totalDiff: 0, diff: { cash: -800, card: 800 } });
    expect(() => declaration({ ...b, banks: [b.banks[0], b.banks[0]] }, empty)).toThrow('banka');
    expect(() => declaration({ ...input, carryOver: 1 }, empty)).toThrow('Bırakılan');
    expect(() => money(2147483648)).toThrow();
  });
  it('ikram veya cari hariç tutulduğunda ortalamanın pay ve paydası birlikte değişir', () => {
    const tickets = [100,201,300,600].map((total,i) => ({ total, account: i === 2, treat: i === 3 }));
    expect(mean(tickets)).toBe(300);
    expect(mean(tickets,{ excludeAccountFromAvg: true, excludeTreatFromAvg: true })).toBe(151);
    expect(mean(tickets.slice(2),{ excludeAccountFromAvg: true, excludeTreatFromAvg: true })).toBe(0);
  });
  it('ciro dışı satırı ve iadeyi ayırır, kategori paylarını ve kesirli adedi korur', () => {
    expect(net({ type: 'RETURN', nonRevenueTotal: 50, total: 1000 })).toBe(-950);
    expect(net({ type: 'SALE', nonRevenueTotal: 50, total: 1000 })).toBe(950);
    expect(group([{ name: 'a', quantity: 0.25, total: 5 },{ name: 'a', quantity: 0.5,total: 5 },{ name: 'b',total: 30 }])[0])
      .toMatchObject({ quantity: 0.75, percent: 25, total: 10 });
  });
  it.each(['pending','pendingVoid','approvals','couriers','open'])('%s varken Z alınmaz', k => {
    expect(() => checkEnd({ pending: 0, pendingVoid: 0, approvals: 0, open: [], [k]: k === 'open' ? [{}] : 1 })).toThrow();
  });
  it('süresi dolan kasa açık adisyonu beklemez, bekleyen ödemeyi bekler', () => {
    expect(() => checkEnd({ pending: 0, pendingVoid: 0, approvals: 0, open: [{}] }, true)).not.toThrow();
    expect(() => checkEnd({ pending: 1, pendingVoid: 0, approvals: 0, open: [{}] }, true)).toThrow();
  });
  it('veritabanı reddi neden ve günle döner, önceki metin de tanınır', () => {
    const db = (message: string) => Object.assign(new Error(message), { name: 'PrismaClientUnknownRequestError' });
    expect(tillRefusal(db('... "POS8_DRAWER_REQUIRED:EXPIRED:2026-03-01" ...'))).toMatchObject({ code: 'DRAWER_REQUIRED', reason: 'EXPIRED', businessDate: '2026-03-01' });
    expect(tillRefusal(db('POS8_DRAWER_REQUIRED:NOT_OPENED'))).toMatchObject({ code: 'DRAWER_REQUIRED', reason: 'NOT_OPENED' });
    expect(tillRefusal(db('POS8_DRAWER_REQUIRED'))).toMatchObject({ code: 'DRAWER_REQUIRED', reason: 'NOT_OPENED' });
    expect(tillRefusal(db('POS8_DAY_CLOSED:2026-03-01'))).toMatchObject({ code: 'DAY_CLOSED', businessDate: '2026-03-01' });
    expect(tillRefusal(db('başka hata'))).toBeNull();
    expect(tillRefusal(new Error('POS8_DAY_CLOSED'))).toBeNull();
  });
  it('ara sayımda her tür ayrı karşılaştırılır; bahşiş, tahsilat ve iade beklenene girer, sayılmayan tür açık kalır', () => {
    const rows = { payments: [pay('CARD', 1000, { tip: 50 }), pay('MEAL_CARD', 700), pay('UNPAID', 400), pay('ACCOUNT', 900)],
      refunds: [{ kind: 'CARD', amount: 300, status: 'SUCCESS' }, { kind: 'CARD', amount: 999, status: 'PENDING' }], collections: [{ method: 'CARD', amount: 200 }] };
    const result = kindCounts({ expected: 500, counted: 450 }, [{ kind: 'CARD', amount: 960 }, { kind: 'MOBILE', amount: 0 }], rows);
    expect(result).toEqual({ totalDiff: -40, counts: [
      { kind: 'CASH', expected: 500, counted: 450, diff: -50 }, { kind: 'CARD', expected: 950, counted: 960, diff: 10 },
      { kind: 'MOBILE', expected: 0, counted: 0, diff: 0 }, { kind: 'MEAL_CARD', expected: 700, counted: null, diff: null }] });
    // Kör sayım: beklenen, fark ve sayılmayan türün adı çıkmaz.
    expect(countLines({ expected: 500, diff: -50, courierOutside: 0, ...result }, false, true)).toEqual({ counts: [{ kind: 'CASH', counted: 450 }, { kind: 'CARD', counted: 960 }, { kind: 'MOBILE', counted: 0 }] });
    // Başkasının sayımında tür tutarı hiç çıkmaz.
    expect(countLines({ expected: 500, diff: -50, courierOutside: 0, ...result }, false, false)).toEqual({});
    expect(countLines({ expected: 500, diff: -50, courierOutside: 0 }, true, true)).toEqual({});
    // Fark sınır hatası vermez; hata beklenen toplamı ele verirdi.
    expect(kindCounts({ expected: 500, counted: 2_000_000_000 }, [{ kind: 'CARD', amount: 2_000_000_000 }], rows).totalDiff).toBe(3_999_998_550);
  });
  it('ara sayım türleri tekildir ve nakdi yinelemez; alan gönderilmeyebilir', () => {
    const id = '7f6cbf2e-7b1a-4f0e-9b43-1f1f1f1f1f1f';
    const errors = (counts?: unknown) => validateSync(plainToInstance(SpotCount, { clientRequestId: id, sessionId: id, cash: 1, ...(counts === undefined ? {} : { counts }) })).length;
    expect([errors(), errors([]), errors([{ kind: 'CARD', amount: -5 }, { kind: 'OTHER', amount: 1 }])]).toEqual([0, 0, 0]);
    for (const bad of [[{ kind: 'CASH', amount: 1 }], [{ kind: 'LOYALTY', amount: 1 }], [{ kind: 'CARD', amount: 1 }, { kind: 'CARD', amount: 2 }], [{ kind: 'CARD' }], [null], 5]) expect(errors(bad)).toBeGreaterThan(0);
  });
  it('şube gün sınırını ve geçen süreyi cihaz saat diliminden bağımsız hesaplar', async () => {
    const now = new Date('2026-01-02T01:59:00Z');
    const tx = { branch: { findUniqueOrThrow: async () => ({ dayCutoffHour: 5 }) }, posDrawerSession: { findMany: async () => [] } };
    const p = await period(tx as never, { shift: 0, tz: 'Europe/Istanbul' } as never, now);
    expect(p.day).toBe('2026-01-01');
    expect(p.from.toISOString()).toBe('2026-01-01T02:00:00.000Z');
    expect(attention(new Date(+now-720*60000),now,720)).toBe(true);
    expect(attention(new Date(+now-719*60000),now,720)).toBe(false);
  });
  it('ikram uyarısı hem puan hem yüzde eşiğini arar', () => {
    expect(treatWarning(15,10,5,50)).toBe(true);
    expect(treatWarning(15,10,6,50)).toBe(false);
    expect(treatWarning(15,10,5,51)).toBe(false);
    expect(treatWarning(6,0,5,50)).toBe(true);
  });
  it.each(['PosDrawer','PosDrawerSession','PosCashMovement','PosSpotCountDecision','PosDayClose','PosFiscalDevice','PosFiscalConfig','PosFiscalTicket','PosFiscalDocument'])('%s başka hesapla yazılamaz', model => {
    expect(() => applyTenantFilter(model, 'create', { data: { accountId: 'b' } }, { accountId: 'a' })).toThrow();
  });
});
