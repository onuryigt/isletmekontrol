import { describe, expect, it, vi } from 'vitest';

import type { Ticket, TicketCommand } from '../../../lib/pos';
import type { TerminalOps } from '../../../lib/posTicketOps';
import type { TicketView } from '../ticketModel';
import { moneyRoute, type MoneyContext, prepareMoney } from './moneyAccess';

const NOW = Date.parse('2026-12-30T12:00:00.000Z');
const can = { treat: true, void: true, waste: true, discount: true, approve: false } as TerminalOps['can'];
const ops = (o: Partial<TerminalOps> = {}): TerminalOps => ({
  offlineOps: { moveTable: false, soleTerminal: false, allowed: true }, reasons: {}, rules: [], limit: null, can, mergeUndoMinutes: 0,
  usage: { day: '2026-12-30', treatAmount: 0, voidCount: 0, voidAmount: 0 },
  policy: { serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: [], allowedDiscountRates: [], onlyDefinedDiscounts: false },
  discounts: [{ id: 'd1', name: 'Personel', type: 'PERCENT', value: 2_000, scope: 'ANY', maxAmount: 1_500 }] as TerminalOps['discounts'], ...o,
});
const line = (o: Record<string, unknown> = {}) => ({ id: 'l1', name: 'Tost', quantity: 2, total: 20_000, displayTotal: 20_000, unitPrice: 10_000, sent: true, children: [], treat: null, discount: null, ...o });
const view = (o: Partial<Ticket> = {}, l: Record<string, unknown> = {}) => ({ id: 'a', status: 'OPEN', paidTotal: 0, pendingTotal: 0, promoTotal: 0, payments: [], discount: null, lines: [line(l)], ...o }) as unknown as TicketView;
const ctx = (o: Partial<MoneyContext> = {}): MoneyContext => ({
  ops: ops(), view: view(), entries: [], scope: { membershipId: 'm', timezone: 'Europe/Istanbul', pending: [] }, currency: 'TRY', now: NOW,
  preview: () => ({ localPriceIssue: undefined }) as TicketView, ...o,
});
const run = (cmd: Record<string, unknown>, o: Partial<MoneyContext> = {}) => prepareMoney({ reason: 'Sebep', ...cmd } as unknown as TicketCommand, ctx(o));
const refused = (r: ReturnType<typeof run>) => ('reason' in r ? r.reason : null);

describe('kesintide işlem açık mı', () => {
  const base = { ops: ops(), enabled: true, hub: { role: 'none' as const, shellCode: undefined } };
  it('ikinci kasada yalnız bu işlemleri tanıyan, yanıt veren ana kasa üzerinden açılır', () => {
    const hub = { role: 'client', shellCode: null, route: 'hub', light: 'green', moneyOps: true as const };
    expect(moneyRoute({ ...base, hub })).toBe('hub');
    for (const o of [{ moneyOps: undefined }, { route: 'cloud' }, { light: 'yellow' }, { shellCode: 'HUB_X' }]) expect(moneyRoute({ ...base, hub: { ...hub, ...o } })).toBeNull();
    expect(moneyRoute({ ...base, hub: { role: 'hub', shellCode: null } })).toBe('local');
  });

  it('yalnız sunucu izin verdiyse açılır', () => {
    expect(moneyRoute(base)).toBe('local');
    expect(moneyRoute({ ...base, enabled: false })).toBeNull();
    expect(moneyRoute({ ...base, ops: null })).toBeNull();
    expect(moneyRoute({ ...base, ops: ops({ offlineOps: { moveTable: true, soleTerminal: true } }) })).toBeNull();
    expect(moneyRoute({ ...base, hub: { role: 'client', shellCode: undefined } })).toBeNull();
    expect(moneyRoute({ ...base, hub: { role: 'none', shellCode: 'HUB_X' } })).toBeNull();
  });
});

describe('kesintide kuyruğa yazılacak komut', () => {
  it('adet ve ekrandaki tutar hep yazılır', () => {
    expect(run({ type: 'TREAT', lineId: 'l1', quantity: 1 })).toMatchObject({ cmd: { type: 'TREAT', lineId: 'l1', quantity: 1, offlineAmount: 10_000, reason: 'Sebep' } });
    expect(run({ type: 'VOID_LINE', lineId: 'l1' })).toMatchObject({ cmd: { quantity: 2, offlineAmount: 20_000 } });
    expect(run({ type: 'WASTE_LINE', lineId: 'l1' })).toMatchObject({ cmd: { quantity: 2, offlineAmount: 20_000 } });
    expect(run({ type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 1_000 })).toMatchObject({ cmd: { offlineAmount: 2_000 } });
    expect(run({ type: 'DISCOUNT', lineId: 'l1', discountId: 'd1' })).toEqual({
      cmd: { type: 'DISCOUNT', lineId: 'l1', discountId: 'd1', reason: 'Sebep', offlineAmount: 1_500 }, rule: { type: 'PERCENT', value: 2_000, maxAmount: 1_500, name: 'Personel' },
    });
  });

  it('ödeme alınmış, beklenen ya da kuyrukta olan hesapta yapılmaz', () => {
    const cmd = { type: 'TREAT', lineId: 'l1' };
    for (const o of [{ view: view({ paidTotal: 100 }) }, { view: view({ pendingTotal: 100 }) }, { view: view({ payingAt: '2026-12-30T11:59:00.000Z' } as Partial<Ticket>) },
      { entries: [{ state: 'queued', cmd: { type: 'PAY' } }] }, { view: view({ status: 'PAID' }) }]) expect(refused(run(cmd, o as Partial<MoneyContext>))).toMatch(/ödeme|kapalı/i);
    expect(refused(run(cmd, { entries: [{ state: 'conflict', cmd: { type: 'ADD_ITEM' } }] as unknown as MoneyContext['entries'] }))).toMatch(/eşitleme/i);
  });

  it('hesap kesin değilse ya da işlemden sonra kesinleşmiyorsa yapılmaz', () => {
    expect(refused(run({ type: 'TREAT', lineId: 'l1' }, { view: view({ localPriceIssue: 'INCOMPLETE' } as Partial<Ticket>) }))).toMatch(/kesin/);
    const preview = vi.fn(() => ({ localPriceIssue: 'INCOMPLETE' }) as TicketView);
    expect(refused(run({ type: 'TREAT', lineId: 'l1' }, { preview }))).toMatch(/kesin/);
    expect(preview).toHaveBeenCalledOnce();
  });

  it('yönetici onayı gereken işlem kuyruğa yazılmaz', () => {
    const no = (o: Partial<TerminalOps>, cmd: Record<string, unknown> = { type: 'VOID_LINE', lineId: 'l1' }) => refused(run(cmd, { ops: ops(o) }));
    expect(no({ can: { ...can, void: false } })).toMatch(/onay/);
    expect(no({ rules: [{ action: 'LINE_VOID', threshold: 20_000 }] })).toMatch(/onay/);
    expect(no({ rules: [{ action: 'LINE_VOID', threshold: 20_001 }] })).toBeNull();
    const limit = { maxDiscountPercent: 10, maxDiscountAmount: null, maxTreatDaily: null, maxVoidCountDaily: 1, maxVoidAmountDaily: null, maxPriceDropPercent: null };
    expect(no({ limit })).toBeNull();
    expect(no({ limit, usage: { day: '2026-12-30', treatAmount: 0, voidCount: 1, voidAmount: 5 } })).toMatch(/onay/);
    // Kullanım bilinmiyorsa sınır aşılmamış sayılmaz.
    expect(no({ limit, usage: undefined })).toMatch(/doğrulanamadı/);
    expect(no({ limit }, { type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 1_000 })).toBeNull();
    expect(no({ limit }, { type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: 2_001 })).toMatch(/onay/);
    expect(no({ limit, can: { ...can, approve: true } }, { type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 5_000 })).toBeNull();
  });

  it('kampanyalı ya da indirimli hesapta elle indirim yapılmaz', () => {
    const cmd = { type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 1_000 };
    expect(refused(run(cmd, { view: view({ promoTotal: 100 }) }))).toMatch(/kampanya/i);
    expect(refused(run(cmd, { view: view({ selectedPromotionIds: ['p'] } as Partial<Ticket>) }))).toMatch(/kampanya/i);
    expect(refused(run(cmd, { view: view({ discount: { type: 'PERCENT', value: 1, amount: 1, name: null, reason: null } } as Partial<Ticket>) }))).toMatch(/indirim/i);
    expect(refused(run({ ...cmd, lineId: 'l1' }, { view: view({}, { discount: { type: 'PERCENT', value: 1, amount: 1 } }) }))).toMatch(/indirim/i);
    expect(refused(run({ ...cmd, addDiscount: true }))).toMatch(/indirim/i);
    expect(refused(run({ ...cmd, lineId: 'l1' }, { view: view({}, { treat: { reason: null } }) }))).toBe('İkram kaleme indirim yapılamaz.');
    expect(refused(run({ type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: 20_001 }))).toMatch(/aşamaz/);
  });

  it('tanımı kesintide uygulanamayan indirim seçilemez', () => {
    const d = (o: Record<string, unknown>, cmd: Record<string, unknown> = {}) => refused(run({ type: 'DISCOUNT', discountId: 'd1', ...cmd }, { ops: ops({ discounts: [{ ...ops().discounts[0], ...o }] }) }));
    expect(d({})).toBeNull();
    for (const o of [{ active: false }, { archived: true }, { restricted: true }, { staffRequired: true }, { categoryRates: [{ categoryId: 'c', value: 1 }] }, { scope: 'LINE' }]) expect(d(o)).toBeTruthy();
    expect(d({}, { discountId: 'yok' })).toBeTruthy();
    expect(d({}, { discountStaffId: 'p' })).toBeTruthy();
  });

  it('kalem kuralları', () => {
    expect(refused(run({ type: 'TREAT', lineId: 'yok' }))).toBeTruthy();
    expect(refused(run({ type: 'TREAT', lineIds: ['l1'] }))).toBeTruthy();
    expect(refused(run({ type: 'TREAT', lineId: 'l1' }, { view: view({}, { treat: { reason: null } }) }))).toBe('Bu kalem zaten ikram.');
    expect(refused(run({ type: 'TREAT', lineId: 'l1' }, { view: view({}, { packageGrantId: 'g' }) }))).toMatch(/paket/i);
    // Gönderilmemiş kalem sebepsiz çıkarılır; bir kısmı ikram edilirse ürün geri çekilince ikram da kaybolurdu.
    expect(refused(run({ type: 'VOID_LINE', lineId: 'l1' }, { view: view({}, { sent: false }) }))).toMatch(/gönderilmedi/i);
    expect(refused(run({ type: 'TREAT', lineId: 'l1', quantity: 1 }, { view: view({}, { sent: false }) }))).toMatch(/gönder/i);
    expect(refused(run({ type: 'TREAT', lineId: 'l1' }, { view: view({}, { sent: false }) }))).toBeNull();
    const cut = { discount: { type: 'AMOUNT', value: 1, amount: 1 } };
    expect(refused(run({ type: 'VOID_LINE', lineId: 'l1', quantity: 1 }, { view: view({}, cut) }))).toMatch(/amamını seçin/);
    expect(refused(run({ type: 'VOID_LINE', lineId: 'l1' }, { view: view({}, cut) }))).toBeNull();
  });

  it('bölünmüş ikram parçası gönderilene kadar değiştirilemez', () => {
    const entries = [{ opId: '11111111-2222-4333-8444-555555555555', state: 'queued', cmd: { type: 'TREAT', lineId: 'l1', quantity: 1, offlineAmount: 1 } }] as unknown as MoneyContext['entries'];
    expect(refused(run({ type: 'WASTE_LINE', lineId: 'tmp-11111111-2222-4333-8444-555555555555' }, { entries, view: view({}, { id: 'tmp-11111111-2222-4333-8444-555555555555' }) }))).toMatch(/bağlantı/i);
  });
});
