import { describe, expect, it } from 'vitest';

import type { Ticket, TicketLine } from '../../../lib/pos';
import { lineUnchanged, rebase } from './rebase';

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
