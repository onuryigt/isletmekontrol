import { describe, expect, it } from 'vitest';

import { ApiError } from '../api/client';
import { discountTabs } from '../pages/pos/DiscountDialog';
import {
  approvalHint,
  approvalRequest,
  conflictTickets,
  definedDiscountsFor,
  discountAmount,
  discountLabel,
  discountPreview,
  isDraftLine,
  lineShare,
  minutesLeft,
  noteRequired,
  opsErrorText,
  parsePercentInput,
  percentText,
  reasonError,
  serviceChargeText,
  type TerminalOps,
  ticketDiscountBase,
} from './posTicketOps';

const ops = (over: Partial<TerminalOps> = {}): TerminalOps => ({
  reasons: { VOID: [{ name: 'Müşteri vazgeçti', needsNote: false }, { name: 'Diğer', needsNote: true }] },
  discounts: [
    { id: 'd1', name: 'Öğrenci', type: 'PERCENT', value: 1000, scope: 'ANY' },
    { id: 'd2', name: 'Kalem 5 TL', type: 'AMOUNT', value: 500, scope: 'LINE' },
    { id: 'd3', name: 'Adisyon %15', type: 'PERCENT', value: 1500, scope: 'TICKET' },
  ],
  policy: { serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false },
  rules: [],
  limit: null,
  can: { treat: true, void: true, waste: true, discount: true, priceOverride: true, moveTable: true, mergeTable: true, moveLines: true, approve: false },
  mergeUndoMinutes: 30,
  ...over,
});

describe('taslak kalem (sunucudaki isDraft ile aynı)', () => {
  const since = '2026-12-13T12:00:00.000Z';
  const ticket = { lock: { membershipId: 'm-ayse', name: 'Ayşe', terminalId: 't', terminalName: 'Kasa', since, expiresAt: '2026-12-13T13:00:00.000Z' } };
  const line = (o: object) => ({ sent: false, addedByMembershipId: 'm-ayse', createdAt: '2026-12-13T12:05:00.000Z', ...o });
  it('bu oturumda bu kişinin eklediği gönderilmemiş kalem taslaktır', () => {
    expect(isDraftLine(line({}), ticket, 'm-ayse')).toBe(true);
  });
  it('kayda geçmiş, başkasının eklediği ya da oturumdan önce eklenen kalem taslak değildir', () => {
    expect(isDraftLine(line({ sent: true }), ticket, 'm-ayse')).toBe(false);
    expect(isDraftLine(line({ addedByMembershipId: 'm-ali' }), ticket, 'm-ayse')).toBe(false);
    expect(isDraftLine(line({ createdAt: '2026-12-13T11:59:59.000Z' }), ticket, 'm-ayse')).toBe(false);
    expect(isDraftLine(line({}), { lock: null }, 'm-ayse')).toBe(false);
  });
  it('eski sunucu (sent yok) ve gönderilmekte olan kalem taslak sayılır', () => {
    expect(isDraftLine({}, null, 'm-ayse')).toBe(true);
    expect(isDraftLine({ ...line({ sent: true }), pending: true }, ticket, 'm-ayse')).toBe(true);
  });
});

describe('indirim önizlemesi', () => {
  it('yüzde on binde, tutar kuruş; tabana kırpılır', () => {
    expect(discountAmount(3000, 'PERCENT', 1000)).toBe(300);
    expect(discountAmount(3333, 'PERCENT', 1250)).toBe(417);
    expect(discountAmount(3000, 'AMOUNT', 5000)).toBe(3000);
    expect(discountAmount(3000, 'PERCENT', 0)).toBe(0);
    expect(discountPreview(3000, 'PERCENT', 1000)).toEqual({ amount: 300, after: 2700, percent: 10 });
    expect(discountPreview(0, 'AMOUNT', 500).amount).toBe(0);
  });
  it('etiketler ve yüzde girişi', () => {
    expect(discountLabel({ type: 'PERCENT', value: 1000 })).toBe('-%10');
    expect(discountLabel({ type: 'AMOUNT', value: 1550 })).toBe('-₺15,50');
    expect(percentText(1250)).toBe('%12,5');
    expect(parsePercentInput('10')).toBe(1000);
    expect(parsePercentInput('%7,5')).toBe(750);
    expect(parsePercentInput('0')).toBeNull();
    expect(parsePercentInput('101')).toBeNull();
    expect(parsePercentInput('abc')).toBeNull();
  });
  it('adisyon indiriminin tabanı kalem indirimi ve ikram sonrasıdır; kısmi adet payı', () => {
    const lines = [{ netTotal: 2700, displayTotal: 3000 }, { netTotal: 0, displayTotal: 6000 }, { displayTotal: 1000 }] as never;
    expect(ticketDiscountBase({ lines })).toBe(3700);
    // Adisyon kapsamlı promosyon (toplam promosyon − kalem promosyonları) tabandan düşer.
    const promoLines = [{ netTotal: 2400, displayTotal: 3000, promo: { name: 'HH', amount: 600 } }, { netTotal: 1000, displayTotal: 1000 }] as never;
    expect(ticketDiscountBase({ lines: promoLines, promoTotal: 900 })).toBe(3100);
    expect(lineShare({ quantity: 3, total: 4500, displayTotal: 4500 }, 1)).toBe(1500);
    expect(lineShare({ quantity: 3, total: 1000, displayTotal: 1000 }, 2)).toBe(667);
  });
  it('sekmeler: yalnız tanımlı indirim; tanımlı yoksa o sekme yok; kapsama göre tanımlılar', () => {
    expect(discountTabs(ops(), 'LINE')).toEqual(['PERCENT', 'AMOUNT', 'DEFINED']);
    expect(discountTabs(ops({ discounts: [] }), 'LINE')).toEqual(['PERCENT', 'AMOUNT']);
    expect(discountTabs(ops({ policy: { ...ops().policy, onlyDefinedDiscounts: true } }), 'TICKET')).toEqual(['DEFINED']);
    expect(definedDiscountsFor(ops(), 'LINE').map((d) => d.id)).toEqual(['d1', 'd2']);
    expect(definedDiscountsFor(ops(), 'TICKET').map((d) => d.id)).toEqual(['d1', 'd3']);
  });
  it('servis ücreti metni', () => {
    expect(serviceChargeText({ serviceChargeType: 'PERCENT', serviceChargeValue: 1000 })).toBe('%10');
    expect(serviceChargeText({ type: 'PER_GUEST', value: 2000 })).toBe('kişi başı ₺20,00');
    expect(serviceChargeText({ type: 'FIXED', value: 5000 })).toBe('₺50,00 sabit');
  });
});

describe('sebep ve açıklama', () => {
  const opts = ops().reasons.VOID!;
  it('ayar ya da "Diğer" gibi sebep açıklama ister', () => {
    expect(noteRequired('VOID', 'Müşteri vazgeçti', opts, {})).toBe(false);
    expect(noteRequired('VOID', 'diğer', opts, {})).toBe(true);
    expect(noteRequired('VOID', 'Müşteri vazgeçti', opts, { noteOnVoid: true })).toBe(true);
    expect(noteRequired('WASTE', null, [], { noteOnVoid: true })).toBe(false);
  });
});

describe('onay ipucu', () => {
  it('yetki yoksa, kural eşiği aşılırsa ya da rol limiti aşılırsa söyler; onaycı muaftır', () => {
    expect(approvalHint(ops({ can: { ...ops().can, void: false } }), 'LINE_VOID', 100)).toMatch(/Yetkiniz yok/);
    expect(approvalHint(ops({ rules: [{ action: 'LINE_VOID', threshold: 5000 }] }), 'LINE_VOID', 4999)).toBeNull();
    expect(approvalHint(ops({ rules: [{ action: 'LINE_VOID', threshold: 5000 }] }), 'LINE_VOID', 5000)).toMatch(/₺50,00 ve üstü/);
    expect(approvalHint(ops({ rules: [{ action: 'TREAT', threshold: 0 }] }), 'TREAT', 100)).toMatch(/her zaman/);
    const limit = { maxDiscountPercent: 10, maxDiscountAmount: null, maxTreatDaily: null, maxVoidCountDaily: null, maxVoidAmountDaily: null, maxPriceDropPercent: 20 };
    expect(approvalHint(ops({ limit }), 'DISCOUNT', 300, 10)).toBeNull();
    expect(approvalHint(ops({ limit }), 'DISCOUNT', 450, 15)).toMatch(/%10/);
    expect(approvalHint(ops({ limit }), 'PRICE_DROP', 450, 25)).toMatch(/%20/);
    expect(approvalHint(ops({ limit, can: { ...ops().can, approve: true } }), 'DISCOUNT', 450, 15)).toBeNull();
    expect(approvalHint(null, 'DISCOUNT', 1)).toBeNull();
  });
});

describe('hata kodları', () => {
  const e = (status: number, body: Record<string, unknown>) => new ApiError(status, String(body.message ?? ''), body.code as string, body);
  it('onay isteği ve sebep listesi gövdeden okunur', () => {
    const err = e(403, { code: 'POS_APPROVAL_REQUIRED', message: 'x', action: 'LINE_VOID', actionLabel: 'Kalem iptali', amount: 3000, reasons: ['PERMISSION'], details: ['Bu işlem için yetkiniz yok.'], approvers: [{ membershipId: 'm1', name: 'Mehmet' }] });
    expect(approvalRequest(err)).toEqual({ action: 'LINE_VOID', actionLabel: 'Kalem iptali', amount: 3000, reasons: ['PERMISSION'], details: ['Bu işlem için yetkiniz yok.'], approvers: [{ membershipId: 'm1', name: 'Mehmet' }] });
    expect(approvalRequest(e(400, { code: 'X' }))).toBeNull();
    expect(reasonError(e(400, { code: 'POS_REASON_INVALID', kind: 'WASTE', options: [{ name: 'Döküldü', needsNote: false }] }))).toEqual({ kind: 'WASTE', options: [{ name: 'Döküldü', needsNote: false }] });
    expect(conflictTickets(e(409, { code: 'TABLE_OCCUPIED', tickets: [{ id: 'secret', number: 42, hidden: true }, { id: 'ok', number: 43 }] }))).toEqual([{ id: 'ok', number: 43 }]);
    expect(conflictTickets(e(409, { code: 'TABLE_OCCUPIED', tickets: [{ id: 't2', number: 40, total: 100 }] }))).toEqual([{ id: 't2', number: 40, total: 100 }]);
  });
  it('Türkçe metinler', () => {
    expect(opsErrorText(e(401, { code: 'POS_APPROVER_PIN_INVALID', attemptsLeft: 3, message: 'Oturumunuz sona erdi.' }))).toBe("Onay PIN'i hatalı. 3 deneme hakkı kaldı.");
    expect(opsErrorText(e(401, { code: 'POS_APPROVER_INVALID', message: 'Oturumunuz sona erdi.' }))).toMatch(/onaylayamaz/);
    expect(opsErrorText(e(423, { code: 'POS_PIN_LOCKED', lockedUntil: '2026-12-13T12:15:00.000Z' }))).toMatch(/kilitli/);
    expect(opsErrorText(e(400, { code: 'POS_APPROVER_SELF' }))).toMatch(/Kendi işleminizi/);
    expect(opsErrorText(e(409, { code: 'POS_MERGE_DISCOUNT', message: 'x' }))).toMatch(/indirimi kaldırın/);
    expect(opsErrorText(e(409, { code: 'POS_UNDO_STALE' }))).toMatch(/geri alınamıyor/);
    expect(opsErrorText(e(409, { code: 'POS_TICKET_PAID' }))).toMatch(/iade/);
    expect(opsErrorText(e(409, { code: 'TABLE_OCCUPIED', message: 'Masa 5 masasında açık adisyon var.' }))).toBe('Masa 5 masasında açık adisyon var.');
    expect(opsErrorText(e(422, { code: 'NOTE_REQUIRED', message: '"Diğer" seçildiğinde açıklama yazın.' }))).toBe('"Diğer" seçildiğinde açıklama yazın.');
    expect(opsErrorText(new ApiError(0, 'x'))).toMatch(/Bağlantı yok/);
    expect(opsErrorText(new TypeError('fetch'))).toMatch(/Bağlantı yok/);
  });
  it('geri alma süresi', () => {
    expect(minutesLeft(10 * 60_000 + 1, 0)).toBe(11);
    expect(minutesLeft(0, 5)).toBe(0);
  });
});
