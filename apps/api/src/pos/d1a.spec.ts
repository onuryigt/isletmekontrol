/** D1a: oturum iptali kuralı ve önceki adisyonlar tarih aralığı (saf mantık). */
import type { Tx } from '../db/prisma.service';
import { checkDailyLimit, limitDay } from './daily-limits.service';
import type { StaffCtx } from './pos-auth.service';
import { issuedAt, SESSION_TTL_MS, sessionRevoked, type StaffSessionClaims } from './pin';
import { dayRange, RECEIPT_MAX_DAYS, receiptRow } from './receipts.service';
import { effectiveSettings, normalizePartial, SettingsError } from './settings';

const claims = (o: Partial<StaffSessionClaims> = {}): StaffSessionClaims => ({ a: 'a', t: 't', m: 'm', v: 'v', exp: 2_000_000, ...o });

it('ödeme sonrası yönlendirme ile masa rengi ve süre eşiği birlikte devralınır', () => {
  const { values } = effectiveSettings({
    business: { afterPayment: 'PIN', colorBase: 'OPENED' },
    profile: { staleMinutes: 180 },
    terminal: { onScreenKeyboard: true },
  });
  expect(values).toMatchObject({ afterPayment: 'PIN', colorBase: 'OPENED', staleMinutes: 180, onScreenKeyboard: true });
  expect(() => normalizePartial({ afterPayment: 'OPENED' })).toThrow(SettingsError);
  expect(() => normalizePartial({ colorBase: 'PIN' })).toThrow(SettingsError);
});

describe('D1-13 oturum iptali', () => {
  it('veriliş anı yoksa bitişten geriye sayılır', () => {
    expect(issuedAt(claims({ i: 5 }))).toBe(5);
    expect(issuedAt(claims({ exp: SESSION_TTL_MS + 10 }))).toBe(10);
  });
  it('iptal anında ve öncesinde verilmiş jeton geçersiz, sonrakiler geçerli', () => {
    const at = new Date(1000);
    expect(sessionRevoked(claims({ i: 999 }), at)).toBe(true);
    expect(sessionRevoked(claims({ i: 1000 }), at)).toBe(true);
    expect(sessionRevoked(claims({ i: 1001 }), at)).toBe(false);
    expect(sessionRevoked(claims({ i: 1 }), null)).toBe(false);
  });
});

describe('D1-2 önceki adisyonlar tarih aralığı', () => {
  const now = new Date('2026-12-13T21:30:00Z'); // İstanbul'da 14 Aralık 00:30
  it('varsayılan son 7 gün, şubenin saat diliminde', () => {
    const r = dayRange({}, 'Europe/Istanbul', now);
    expect(r).toMatchObject({ fromDay: '2026-12-08', toDay: '2026-12-14' });
    expect(r.from.toISOString()).toBe('2026-12-07T21:00:00.000Z');
    expect(r.to.toISOString()).toBe('2026-12-14T21:00:00.000Z');
  });
  it('ters aralık düzeltilir; en çok 92 gün', () => {
    expect(dayRange({ from: '2026-12-10', to: '2026-12-01' }, 'UTC', now)).toMatchObject({ fromDay: '2026-12-01', toDay: '2026-12-10' });
    const long = dayRange({ from: '2025-01-01', to: '2026-12-01' }, 'UTC', now);
    expect((Date.parse(long.toDay) - Date.parse(long.fromDay)) / 86_400_000 + 1).toBe(RECEIPT_MAX_DAYS);
  });
  it('yalnız başlangıç verilirse bugüne kadar', () => {
    expect(dayRange({ from: '2026-12-01' }, 'UTC', now)).toMatchObject({ fromDay: '2026-12-01', toDay: '2026-12-13' });
  });
  it('geçmişte yalnız başarılı ve cihazda iptal bekleyen ödeme sayılır, bahşiş ayrı kalır', () => {
    const payments = ['SUCCESS', 'PENDING_DEVICE_VOID', 'FAILED', 'PENDING', 'VOIDED'].map((status, i) => ({
      name: 'Yöntem ' + i, status, amount: 450, tip: 50,
    }));
    const row = receiptRow({ status: 'PAID', lines: [], total: 900, payments } as never);
    expect(row).toMatchObject({ paymentNames: ['Yöntem 0', 'Yöntem 1'], paymentTotal: 900, paymentDiff: 0 });
  });
  it('satır: ürün toplamı, ödeme toplamı ve fark', () => {
    const v = { id: 'x', number: 1, status: 'PAID', tableName: null, areaName: null, customerLabel: null, customerName: null, guestCount: null, itemCount: 2, total: 900, changeGiven: 0, openedAt: now, openedByName: 'A', closedAt: now, closedByName: 'A', waiterName: null, terminalName: 'K', lines: [{ name: 'Çay', quantity: 2, displayTotal: 1000 }], payments: [{ name: 'Nakit', amount: 1000 }] };
    expect(receiptRow(v as never)).toMatchObject({ productTotal: 1000, total: 900, paymentTotal: 1000, paymentDiff: 100, paymentNames: ['Nakit'] });
  });
});

describe('A·S-06 günlük satış sınırı', () => {
  it('şube ve hesap sınırındaki son gram satılır, fazlası reddedilir', async () => {
    const ctx = { accountId: 'hesap', branchId: 'şube', timezone: 'Europe/Istanbul' } as StaffCtx;
    const groupBy = jest.fn().mockResolvedValue([{ menuItemId: 'ürün', _sum: { quantity: 19.999 } }]);
    const findMany = jest.fn().mockResolvedValue([{ itemId: 'ürün', limits: [20, 0, 0, 0, 0, 0, 0] }]);
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ item_id: 'ürün' }]),
      posDailyLimit: { findMany }, posTicketLine: { groupBy },
      branch: { findFirstOrThrow: jest.fn().mockResolvedValue({ dayCutoffHour: 5, salesTarget: null }) },
    } as unknown as Tx;
    const effects = { menu: false };
    const check = (qty: number, createdAt?: Date) => checkDailyLimit(tx, ctx, 'ürün', 'Ürün', qty, effects, createdAt);
    jest.useFakeTimers().setSystemTime(new Date('2026-12-15T01:30:00Z'));
    try {
      await expect(check(0.001)).resolves.toEqual(new Date('2026-12-14T02:00:00Z'));
      expect(effects.menu).toBe(true);
      expect(findMany).toHaveBeenCalledWith({ where: { accountId: 'hesap', branchId: 'şube', itemId: 'ürün' } });
      expect(groupBy.mock.calls[0][0].where).toMatchObject({
        accountId: 'hesap', ticket: { accountId: 'hesap', branchId: 'şube' },
        createdAt: { gte: new Date('2026-12-14T02:00:00Z'), lt: new Date('2026-12-15T02:00:00Z') },
      });
      await expect(check(0.002)).rejects.toMatchObject({ response: { code: 'POS_ITEM_UNAVAILABLE', remaining: 0.001 } });
      await expect(check(0.001, new Date('2026-12-14T01:59:59Z'))).rejects.toMatchObject({ response: { code: 'POS_QUANTITY_INVALID' } });
      jest.setSystemTime(new Date('2026-12-15T02:00:00Z'));
      await expect(check(21)).resolves.toEqual(new Date('2026-12-15T02:00:00Z'));
      expect(groupBy).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });
  it('hafta şubenin gece yarısında değişir, pazartesi ilk gündür', () => {
    expect(limitDay('Europe/Istanbul', new Date('2026-12-13T20:59:59Z')).index).toBe(6);
    expect(limitDay('Europe/Istanbul', new Date('2026-12-13T21:00:00Z'))).toEqual({
      index: 0, gte: new Date('2026-12-13T21:00:00Z'), lt: new Date('2026-12-14T21:00:00Z'),
    });
  });
  it('yaz saatine geçişte iki yerel gece yarısı arasında 23 saat olabilir', () => {
    const { gte, lt } = limitDay('Europe/Berlin', new Date('2026-03-29T12:00:00Z'));
    expect(lt.getTime() - gte.getTime()).toBe(23 * 3600_000);
  });
  it('gece açık şube kapanışta yenilenir, şubeye girilen kesim saati önceliklidir', () => {
    const hours = { openHour: 18, closeHour: 3 };
    const at = (now: string, cutoff: number | null = null) => limitDay('Europe/Istanbul', new Date(now), cutoff, hours);
    expect(at('2026-12-13T23:59:59Z').index).toBe(6);
    expect(at('2026-12-14T00:00:00Z').index).toBe(0);
    expect(at('2026-12-14T00:00:00Z', 5)).toEqual({
      index: 6, gte: new Date('2026-12-13T02:00:00Z'), lt: new Date('2026-12-14T02:00:00Z'),
    });
    expect(at('2026-12-13T21:00:00Z', 0).index).toBe(0);
  });
});
