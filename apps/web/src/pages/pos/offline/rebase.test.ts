import { describe, expect, it } from 'vitest';

import type { Ticket, TicketLine } from '../../../lib/pos';
import { lineUnchanged, payOptionText, rebase } from './rebase';

const line = (o: Partial<TicketLine> = {}): TicketLine =>
  ({ id: 'l1', menuItemId: 'cay', name: 'Çay', quantity: 1, note: null, sent: false, unitPrice: 1500, total: 1500, displayTotal: 1500, displayUnitPrice: 1500, taxRateBp: 1000, children: [], ...o }) as TicketLine;
const ticket = (lines: TicketLine[] = [line()]): Ticket => ({ id: 't1', number: 12, version: 7, status: 'OPEN', lines }) as unknown as Ticket;
const err = (status: number, code?: string, details?: unknown) => ({ status, code, message: `hata ${code ?? status}`, details });
const opts = { canTakeover: true, now: () => new Date('2026-12-13T10:00:00Z') };

describe('yeniden uygulama kuralları (rebase, §3)', () => {
  it('ağ hatası, 5xx: aynı clientOpId ile sonra', () => {
    for (const s of [0, 500, 502, 503]) expect(rebase({ kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }, err(s), opts)).toEqual({ action: 'retry' });
  });

  it('eklemeli komutlar sürüm farklıysa güncel sürümle yeniden gönderilir', () => {
    for (const cmd of [{ type: 'ADD_ITEM', menuItemId: 'cay' }, { type: 'SET_CUSTOMER', customer: 'Ali' }, { type: 'SET_TICKET_NOTE', ticketNote: 'x' }, { type: 'SET_INFO', guestCount: 3 }, { type: 'SET_STAGE', stage: 'BILL' }] as const) {
      const d = rebase({ kind: 'COMMAND', cmd }, err(409, 'TICKET_VERSION', { ticket: ticket() }), opts);
      expect(d).toMatchObject({ action: 'resend', ticket: { version: 7 } });
    }
  });

  it('kalem komutu: hedef kalem duruyor ve komut anındaki hali değişmemişse yeniden gönderilir', () => {
    for (const cmd of [{ type: 'SET_QUANTITY', lineId: 'l1', quantity: 2 }, { type: 'UPDATE_LINE', lineId: 'l1', quantity: 2 }, { type: 'SET_NOTE', lineId: 'l1', note: 'acılı' }, { type: 'REMOVE_LINE', lineId: 'l1' }] as const) {
      const d = rebase({ kind: 'COMMAND', cmd, base: { lineId: 'l1', quantity: 1, note: null, sent: false } }, err(409, 'TICKET_VERSION', { ticket: ticket() }), opts);
      expect(d.action).toBe('resend');
    }
    // Kuyruktaki eklemenin (geçici) kalemi: karşılaştırılacak hal yok.
    expect(rebase({ kind: 'COMMAND', cmd: { type: 'SET_QUANTITY', lineId: 'l1', quantity: 4 }, base: { fromTmp: true, quantity: 2 } }, err(409, 'TICKET_VERSION', { ticket: ticket() }), opts).action).toBe('resend');
  });

  it('kalem başka cihazda değişti / silindi / kayda geçti: çakışma (benim değişikliğim / sunucudaki)', () => {
    const base = { lineId: 'l1', quantity: 1, note: null, sent: false };
    const changed = rebase({ kind: 'COMMAND', cmd: { type: 'SET_QUANTITY', lineId: 'l1', quantity: 2 }, base }, err(409, 'TICKET_VERSION', { ticket: ticket([line({ quantity: 4 })]) }), opts);
    expect(changed).toMatchObject({ action: 'conflict', conflict: { kind: 'line_changed', message: 'Kalem başka cihazda değişti.', options: ['apply_mine', 'keep_server'] } });
    const noted = rebase({ kind: 'COMMAND', cmd: { type: 'SET_NOTE', lineId: 'l1', note: 'az' }, base }, err(409, 'TICKET_VERSION', { ticket: ticket([line({ note: 'çok' })]) }), opts);
    expect(noted.action).toBe('conflict');
    const gone = rebase({ kind: 'COMMAND', cmd: { type: 'SET_QUANTITY', lineId: 'l1', quantity: 2 }, base }, err(409, 'TICKET_VERSION', { ticket: ticket([]) }), opts);
    expect(gone).toMatchObject({ action: 'conflict', conflict: { message: 'Kalem başka cihazda silindi ya da taşındı.', options: ['keep_server'] } });
    const sent = rebase({ kind: 'COMMAND', cmd: { type: 'REMOVE_LINE', lineId: 'l1' }, base }, err(409, 'TICKET_VERSION', { ticket: ticket([line({ sent: true })]) }), opts);
    expect(sent).toMatchObject({ action: 'conflict', conflict: { message: 'Kalem başka cihazda kayda geçti.', options: ['keep_server'] } });
    expect(lineUnchanged(base, line())).toBe(true);
    expect(lineUnchanged(base, undefined)).toBe(false);
  });

  it('adisyon kapandı: yeni adisyona aktar / vazgeç', () => {
    expect(rebase({ kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }, err(409, 'TICKET_CLOSED'), opts)).toMatchObject({
      action: 'conflict',
      conflict: { kind: 'closed', message: 'Adisyon başka cihazda kapandı ya da iptal edildi.', options: ['to_new_ticket', 'discard'] },
    });
  });

  it('başka personelin kirası: kim, hangi cihaz; devral yalnız yetkiliyse', () => {
    const lock = { lock: { name: 'Ali Demir', terminalName: 'Salon 2' } };
    const yes = rebase({ kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }, err(409, 'TICKET_LOCKED', lock), opts);
    expect(yes).toMatchObject({ action: 'conflict', conflict: { kind: 'locked', message: 'Adisyonu Ali Demir (Salon 2 cihazında) düzenliyor.', options: ['takeover', 'to_new_ticket', 'discard'] } });
    const no = rebase({ kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }, err(423, 'TICKET_LOCKED', lock), { ...opts, canTakeover: false });
    expect(no).toMatchObject({ conflict: { options: ['to_new_ticket', 'discard'] } });
  });

  it('masaya açılış, masa dolu: masadaki adisyona ekle / vazgeç', () => {
    const d = rebase({ kind: 'OPEN' }, err(409, 'TABLE_OCCUPIED', { ticket: { id: 'tk-9', number: 50 } }), opts);
    expect(d).toMatchObject({ action: 'conflict', conflict: { kind: 'table_occupied', message: 'Masa başka cihazda açıldı (#50).', tableTicketId: 'tk-9', options: ['add_to_table_ticket', 'discard'] } });
  });

  it('masa dolu: sunucunun gerçek gövdesi details.tickets[0] okunur', () => {
    const d = rebase({ kind: 'OPEN' }, err(409, 'TABLE_OCCUPIED', { tickets: [{ id: 'tk-7', number: 33 }] }), opts);
    expect(d).toMatchObject({ conflict: { message: 'Masa başka cihazda açıldı (#33).', tableTicketId: 'tk-7', tableTicketNumber: 33 } });
  });

  it('geçici 403 (salt okunur, şube kapalı, terminal rolü): yeniden dene / vazgeç; diğer 403: yalnız vazgeç', () => {
    for (const code of ['ACCOUNT_READ_ONLY', 'POS_BRANCH_CLOSED', 'TERMINAL_ROLE']) {
      expect(rebase({ kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }, err(403, code), opts)).toMatchObject({ conflict: { options: ['retry', 'discard'] } });
    }
    expect(rebase({ kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }, err(403, 'POS_APPROVAL_REQUIRED'), opts)).toMatchObject({ conflict: { options: ['discard'] } });
  });

  it('400 (ürün silinmiş, seçim geçersiz): sunucunun mesajı, vazgeç', () => {
    const d = rebase({ kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: 'yok' } }, { status: 400, code: 'POS_ITEM_NOT_FOUND', message: 'Ürün satışta değil.' }, opts);
    expect(d).toMatchObject({ action: 'conflict', conflict: { kind: 'rejected', message: 'Ürün satışta değil.', options: ['discard'] } });
  });

  it('401 oturum: PIN istenir', () => {
    expect(rebase({ kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }, err(401, 'POS_SESSION_REQUIRED'), opts)).toEqual({ action: 'auth' });
  });
});

describe('ödeme çakışması (POS-10b)', () => {
  const pay = { type: 'PAY', paymentMethodId: 'pm-cash', amount: 2000, mode: 'AMOUNT', tendered: 2000, expectedRemaining: 2000 } as const;
  it('hesap başka kasada kapanmışsa "bulunamadı" değil "kapandı" yazar (sunucu sürüm farkı bildirse de)', () => {
    const d = rebase({ kind: 'COMMAND', cmd: pay }, err(409, 'TICKET_VERSION', { ticket: { ...ticket(), status: 'PAID' } }), opts);
    expect(d).toMatchObject({ action: 'conflict', conflict: { message: expect.stringContaining('başka cihazda kapandı'), pay: { closed: true } } });
  });
  const open = (total: number, paidTotal = 0) => ({ id: 't1', number: 12, version: 7, status: 'OPEN', total, paidTotal, lines: [] }) as unknown as Ticket;
  const money = (k: number) => `${(k / 100).toFixed(2)} ₺`;

  it('sürüm farkı ama adisyon açık: güncel sürümle yeniden gönderilir (beklenen kalan sunucuda denetlenir)', () => {
    expect(rebase({ kind: 'COMMAND', cmd: pay }, err(409, 'TICKET_VERSION', { ticket: open(2000) }), opts)).toMatchObject({ action: 'resend' });
  });

  it('adisyon kapandı: yalnız kasa farkı seçenekleri; ödeme asla "vazgeç" ile düşmez', () => {
    const d = rebase({ kind: 'COMMAND', cmd: pay }, err(409, 'TICKET_CLOSED', { ticket: { ...open(2000), status: 'PAID' } }), opts);
    expect(d).toMatchObject({ action: 'conflict', conflict: { kind: 'payment', options: ['pay_diff_refunded', 'pay_diff_kept'], pay: { amount: 2000, remaining: 0, closed: true } } });
  });

  it('kesintide tahsil edilen avro güncel kasa birimiyle değişmez, birimi bilinmeyen tutara simge eklenmez', () => {
    const entry = { kind: 'COMMAND' as const, cmd: pay };
    const stale = err(409, 'POS_OFFLINE_PAY_STALE', { remaining: 500 });
    const saved = rebase({ ...entry, paymentCurrency: 'EUR' }, stale, opts);
    expect(saved).toMatchObject({ conflict: { pay: { currency: 'EUR' }, message: expect.stringContaining('€5,00, bu cihazda €20,00') } });
    expect(rebase(entry, stale, opts)).toMatchObject({ conflict: { message: expect.stringContaining('kalan 5,00, bu cihazda 20,00') } });
  });

  it('kalan değişti: tutar kalana sığıyorsa "bu adisyona işle", sığmıyorsa "kalanı işle, fazlasını iade et"', () => {
    const up = rebase({ kind: 'COMMAND', cmd: pay }, err(409, 'POS_OFFLINE_PAY_STALE', { ticket: { ...open(8000), currency: 'TRY' }, remaining: 8000, expectedRemaining: 2000 }), opts);
    expect(up).toMatchObject({ action: 'conflict', conflict: { options: ['pay_apply', 'pay_diff_refunded', 'pay_diff_kept'], message: 'Ödeme işlenemedi: sunucuda kalan ₺80,00, bu cihazda ₺20,00 görünüyordu.' } });
    const down = rebase({ kind: 'COMMAND', cmd: pay }, err(409, 'POS_OFFLINE_PAY_STALE', { ticket: open(2000, 1500), remaining: 500, expectedRemaining: 2000 }), opts);
    expect(down).toMatchObject({ conflict: { options: ['pay_part_refunded', 'pay_diff_refunded', 'pay_diff_kept'] } });
    const paidElsewhere = rebase({ kind: 'COMMAND', cmd: pay }, err(409, 'POS_OFFLINE_PAY_STALE', { remaining: 0, expectedRemaining: 2000 }), opts);
    expect(paidElsewhere).toMatchObject({ conflict: { options: ['pay_diff_refunded', 'pay_diff_kept'] } });
  });

  it('kilit: devral / yeniden dene ya da kasa farkı', () => {
    const d = rebase({ kind: 'COMMAND', cmd: pay }, err(423, 'TICKET_LOCKED', { lock: { name: 'Ali Demir' } }), opts);
    expect(d).toMatchObject({ conflict: { options: ['takeover', 'retry', 'pay_diff_refunded', 'pay_diff_kept'] } });
  });

  it('seçenek metinleri tutarları söyler', () => {
    const p = { amount: 12000, remaining: 3000, expectedRemaining: 12000, closed: false };
    expect(payOptionText('pay_part_refunded', p, money).label).toBe('Kalanı (30.00 ₺) işle, fazlasını (90.00 ₺) müşteriye iade et');
    expect(payOptionText('pay_apply', { ...p, remaining: 15000 }, money)).toEqual({ label: 'Alınan 120.00 ₺ nakdi bu adisyona işle', hint: 'Adisyon açık kalır: kalan 30.00 ₺. Başka tutar alınmaz.' });
    expect(payOptionText('pay_apply', { ...p, remaining: 12000 }, money).hint).toBe('Adisyon kapanır. Başka tutar alınmaz.');
    expect(payOptionText('pay_diff_kept', p, money).label).toBe('120.00 ₺ kasada fazla olarak kalsın');
  });
});

describe('POS-8 kasası ve gün sonu (POS-10b)', () => {
  const pay = { type: 'PAY', paymentMethodId: 'pm-cash', amount: 2000, mode: 'AMOUNT', expectedRemaining: 2000 } as const;
  it('süresi dolmuş kasada nakdi otomatik yeniden göndermeden kapanışı tarif eder', () => {
    const decision = rebase({ kind: 'COMMAND', cmd: pay }, err(409, 'DRAWER_REQUIRED', { reason: 'EXPIRED' }), opts);
    if (decision.action !== 'conflict') throw new Error('çakışma bekleniyordu');
    expect(payOptionText('retry', decision.conflict.pay!, String).hint).toContain('gün sonunu');
    expect(decision)
      .toMatchObject({ action: 'conflict', conflict: { message: expect.stringContaining('Gün sonunu'), pay: { drawer: true, amount: 2000 }, options: ['retry', 'pay_diff_refunded', 'pay_diff_kept'] } });
  });
  it('kasa başlatılmamış: "Kasayı başlattım, yeniden dene" ya da kasa farkı; gün kapandı: yalnız kasa farkı', () => {
    const d = rebase({ kind: 'COMMAND', cmd: pay }, err(409, 'DRAWER_REQUIRED'), opts);
    expect(d).toMatchObject({ action: 'conflict', conflict: { kind: 'payment', options: ['retry', 'pay_diff_refunded', 'pay_diff_kept'], pay: { drawer: true } } });
    if (d.action !== 'conflict') throw new Error('çakışma bekleniyordu');
    expect(payOptionText('retry', d.conflict.pay!, (k) => String(k)).label).toBe('Kasayı başlattım, yeniden dene');
    expect(rebase({ kind: 'COMMAND', cmd: pay }, err(409, 'DAY_CLOSED'), opts)).toMatchObject({ conflict: { options: ['pay_diff_refunded', 'pay_diff_kept'] } });
    expect(rebase({ kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }, err(409, 'DAY_CLOSED'), opts)).toMatchObject({ conflict: { kind: 'closed', options: ['to_new_ticket', 'discard'] } });
  });
});

it.each(['POS_PAYMENT_ABANDONED', 'POS_OP_APPLIED'])('%s sunucu açıklamasını korur ve ikinci ödeme önermez', code => {
  const message = 'Bu nakit kasa farkına yazılmış. Ödemeyi yeniden girmeyin.';
  const result = rebase({ kind: 'COMMAND', cmd: { type: 'PAY', amount: 1500, paymentMethodId: 'cash' } },
    { status: 409, code, message }, opts);
  expect(result).toMatchObject({ action: 'conflict', conflict: { message, options: ['verify_payment'] } });
});

it.each([{ tickets: [{ id: 'secret', number: 42, hidden: true }] }, { ticket: { id: 'secret', number: 42, hidden: true } }, {}])('erişilebilir hedef yoksa masaya ekleme önermez (%j)', details => {
  const result = rebase({ kind: 'OPEN' }, err(409, 'TABLE_OCCUPIED', details), opts);
  expect(result).toMatchObject({ action: 'conflict', conflict: { options: ['to_new_ticket', 'discard'], message: 'Masa başka cihazda açıldı.' } });
  expect(JSON.stringify(result)).not.toContain('secret');
});

it('adisyon notu yalnız başlangıçtaki not değişmediyse güncel sürüme taşınır', () => {
  const cmd = { type: 'SET_TICKET_NOTE', ticketNote: null } as const;
  const run = (note: string | null, current: string | null) => rebase(
    { kind: 'COMMAND', cmd, base: { note } },
    err(409, 'TICKET_VERSION', { ticket: { ...ticket(), ticketNote: current } }), opts);
  expect(run('Acele', 'Acele').action).toBe('resend');
  expect(run('Acele', null).action).toBe('conflict');
  expect(run(null, 'Alerji').action).toBe('conflict');
  expect(run('Acele', 'Alerji').action).toBe('conflict');
});

describe('kesintide yazılan indirim, ikram, iptal ve zayi', () => {
  const treat = { type: 'TREAT', lineId: 'l1', quantity: 1, offlineAmount: 1500 } as const;
  it('ayar ya da yetki sonradan açılabilir: yeniden denenir ya da vazgeçilir', () => {
    for (const code of ['POS_APPROVAL_REQUIRED', 'POS_NO_APPROVER', 'POS_OFFLINE_OPS_DISABLED']) {
      expect(rebase({ kind: 'COMMAND', cmd: treat }, err(403, code), opts)).toMatchObject({ action: 'conflict', conflict: { kind: 'rejected', options: ['retry', 'discard'] } });
    }
  });
  it('kapanan adisyonun ikramı yeni adisyona taşınmaz', () => {
    expect(rebase({ kind: 'COMMAND', cmd: treat }, err(409, 'TICKET_CLOSED', { ticket: { ...ticket(), status: 'PAID' } }), opts)).toMatchObject({ conflict: { options: ['discard'] } });
    expect(rebase({ kind: 'COMMAND', cmd: treat }, err(404), opts)).toMatchObject({ conflict: { options: ['discard'] } });
  });
  it('sürüm değiştiyse güncel sürümle gider; tutarı sunucu karşılaştırır', () => {
    expect(rebase({ kind: 'COMMAND', cmd: treat }, err(409, 'TICKET_VERSION', { ticket: ticket() }), opts).action).toBe('resend');
  });
});
