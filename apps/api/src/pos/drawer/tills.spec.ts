import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import type { FinBranch } from '../../finance/finance-common';
import { render, t, TRANSLATED_LANGUAGES } from '../../i18n/dictionary';
import { categoryOf } from '../../notifications/preferences';
import { DrawerRules, SpotCount } from './drawer.dto';
import { countedCash, expected } from './rules';
import { branchTills, openMinutes, overdueTill, tillNoticeDue, tillTooLong } from './tills';

// İş günü İstanbul saatiyle 04.00'te biter.
const site = { id: 'şube', tz: 'Europe/Istanbul', shift: 240 } as FinBranch;
const session = { businessDate: new Date('2026-12-20'), openedAt: new Date('2026-12-20T07:00:00Z') };
const at = (iso: string) => new Date(iso);

describe('Açık kalan kasa', () => {
  it('iş günü bitmeden gecikmiş sayılmaz, bitince hemen sayılır', () => {
    expect(overdueTill(session, '2026-12-20')).toBe(false);
    expect(overdueTill(session, '2026-12-21')).toBe(true);
    expect(tillTooLong(session, '2026-12-20', at('2026-12-21T00:59:00Z'))).toBe(false);
    expect(tillTooLong(session, '2026-12-21', at('2026-12-21T01:00:00Z'))).toBe(true);
  });
  it('bildirim, gece yarısını geçen iş gününün bitişinden 60 dakika sonra gider', () => {
    expect(tillNoticeDue(session, site, at('2026-12-21T01:59:59Z'))).toBe(false);
    expect(tillNoticeDue(session, site, at('2026-12-21T02:00:00Z'))).toBe(true);
  });
  it('süre sınırı yalnız seçildiyse ve dolunca uyarır', () => {
    const early = at('2026-12-20T14:59:59Z'), due = at('2026-12-20T15:00:00Z');
    expect(tillTooLong(session, '2026-12-20', due, null)).toBe(false);
    expect(tillTooLong(session, '2026-12-20', early, 8)).toBe(false);
    expect(tillTooLong(session, '2026-12-20', due, 8)).toBe(true);
    expect(tillNoticeDue(session, site, early, 8)).toBe(false);
    expect(tillNoticeDue(session, site, due, 8)).toBe(true);
    expect(openMinutes(session, due)).toBe(480);
    expect(openMinutes(session, at('2026-12-20T06:00:00Z'))).toBe(0);
  });
  it('şube özeti kapalı ve açık kasayı aynı alanlarla verir', async () => {
    const tx = (row: object | null) => ({ posDrawerSession: { findMany: async () => row ? [{ drawerId: 'k', ...row }] : [] } }) as never;
    const now = at('2026-12-21T07:00:00Z');
    expect(await branchTills(tx(null), site, now, [])).toEqual({ tills: [], late: [] });
    const closed = await branchTills(tx(null), site, now, [{ id: 'k', name: null, main: true, maxOpenHours: 1 }]);
    expect(closed).toEqual({ late: [], tills: [{ id: 'k', name: 'Ana kasa', open: false, cashier: null, openedAt: null, businessDate: null, overdue: false }] });
    const open = await branchTills(tx({ ...session, cashier: 'Ece' }), site, now, [{ id: 'k', name: null, main: true, maxOpenHours: null }, { id: 'b', name: 'Bahçe', main: false, maxOpenHours: null }]);
    expect(open.tills[1]).toMatchObject({ name: 'Bahçe', open: false });
    expect(open.late).toEqual([{ name: 'Ana kasa', minutes: 1440 }]);
    expect(open.tills[0]).toMatchObject({ open: true, cashier: 'Ece', businessDate: '2026-12-20', overdue: true });
  });
  it('bildirim Gider ve kasa kategorisindedir ve altı dilde değerleri taşır', () => {
    expect(categoryOf('POS_TILL_OPEN')).toBe('FINANCE');
    const body = '{kasa} {saat} saattir açık. Son kasiyer {ad}. Kasayı sayıp kapatın.';
    const values = { kasa: 'KASA-1', saat: 26, ad: 'Ece' };
    expect(render(body, values)).toBe('KASA-1 26 saattir açık. Son kasiyer Ece. Kasayı sayıp kapatın.');
    for (const lang of TRANSLATED_LANGUAGES) {
      const text = t(lang, body, values);
      expect(text).not.toContain('saattir');
      for (const v of ['KASA-1', '26', 'Ece']) expect(text).toContain(v);
    }
  });
  it('süre 1 ile 48 arasındadır, null kapatır, gönderilmezse geçerlidir', () => {
    const rules = { noSaleLimit: 3, treatPoints: 5, deviation: 50, resetStock: false };
    const errors = (maxOpenHours?: unknown) => validateSync(plainToInstance(DrawerRules, { ...rules, ...(maxOpenHours === undefined ? {} : { maxOpenHours }) })).length;
    for (const ok of [undefined, null, 1, 48]) expect(errors(ok)).toBe(0);
    for (const bad of [0, 49, 1.5, '8', -1]) expect(errors(bad)).toBe(1);
  });
});

describe('Ara sayım kuralları', () => {
  it('toplam ya da küpürden yalnız biri verilir', () => {
    expect(countedCash({ cash: 0 })).toEqual({ cash: 0, denominations: [] });
    expect(countedCash({ denominations: [{ value: 20000, count: 7 }, { value: 10000, count: 1 }, { value: 2000, count: 1 }] }).cash).toBe(152000);
    const one = [{ value: 100, count: 1 }];
    for (const bad of [{}, { cash: 100, denominations: one }, { denominations: [{ value: 30, count: 1 }] }, { denominations: [...one, ...one] }]) {
      expect(() => countedCash(bad)).toThrow('Nakit toplamını');
    }
  });
  it('ara sayım hareketi beklenen parayı değiştirmez', () => {
    const moves = [{ kind: 'IN', amount: 500 }];
    expect(expected(1000, [...moves, { kind: 'COUNT', amount: 99999 }], 0, [], [], [])).toEqual(expected(1000, moves, 0, [], [], []));
  });
  it('istek ve oturum kimliği uuid, not en çok 300 harftir', () => {
    const id = '7f0c2f0a-6f0f-4c52-9d0a-0a4e6a0c1b11';
    const errors = (body: object) => validateSync(plainToInstance(SpotCount, { clientRequestId: id, sessionId: id, cash: 1, ...body })).length;
    expect(errors({ note: 'a'.repeat(300) })).toBe(0);
    expect(errors({ note: 'a'.repeat(301) })).toBe(1);
    expect(errors({ clientRequestId: 'x' })).toBe(1);
    expect(errors({ sessionId: 'x' })).toBe(1);
    expect(errors({ sessionId: undefined })).toBe(1);
    expect(errors({ cash: -1 })).toBe(1);
    expect(errors({ cash: 1.5 })).toBe(1);
  });
});
