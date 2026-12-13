/** D1a: oturum iptali kuralı ve önceki adisyonlar tarih aralığı (saf mantık). */
import { issuedAt, SESSION_TTL_MS, sessionRevoked, type StaffSessionClaims } from './pin';
import { dayRange, RECEIPT_MAX_DAYS, receiptRow } from './receipts.service';

const claims = (o: Partial<StaffSessionClaims> = {}): StaffSessionClaims => ({ a: 'a', t: 't', m: 'm', v: 'v', exp: 2_000_000, ...o });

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
  it('satır: ürün toplamı, ödeme toplamı ve fark', () => {
    const v = { id: 'x', number: 1, status: 'PAID', tableName: null, areaName: null, customerLabel: null, customerName: null, guestCount: null, itemCount: 2, total: 900, changeGiven: 0, openedAt: now, openedByName: 'A', closedAt: now, closedByName: 'A', waiterName: null, terminalName: 'K', lines: [{ name: 'Çay', quantity: 2, displayTotal: 1000 }], payments: [{ name: 'Nakit', amount: 1000 }] };
    expect(receiptRow(v as never)).toMatchObject({ productTotal: 1000, total: 900, paymentTotal: 1000, paymentDiff: 100, paymentNames: ['Nakit'] });
  });
});
