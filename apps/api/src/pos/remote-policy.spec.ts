import { HttpException } from '@nestjs/common';
import type { PosApprovalRequest } from '@prisma/client';
import { applyTenantFilter } from '../db/tenant-filter';
import type { MemberAccess } from './members';
import { approvalError, assertPending, deadlines, defaults, eligible, failureCode, requireVersion, signature, validSignature } from './remote-policy';

describe('Uzaktan onay kuralları', () => {
  const now = new Date('2030-04-10T20:58:00Z');
  const row = { accountId: 'hesap', id: 'talep', decision: 'PENDING', ...deadlines(now, defaults) } as PosApprovalRequest;

  it('şube günü değişse bile beşinci dakikada SMS, onuncu dakikada kesin son', () => {
    expect(row.smsAt.toISOString()).toBe('2030-04-10T21:03:00.000Z');
    expect(row.expiresAt.toISOString()).toBe('2030-04-10T21:08:00.000Z');
    expect(() => assertPending(row, row.smsAt)).not.toThrow();
    expect(() => assertPending(row, row.expiresAt)).toThrow(HttpException);
    expect(() => assertPending({ ...row, decision: 'REJECTED' }, now)).toThrow('Talep daha önce sonuçlandı.');
    expect(deadlines(now, { ...defaults, timeout: 'REJECT' }).expiresAt).toEqual(row.smsAt);
  });

  it('imza kişiye, hesaba, talebe ve bitişe bağlıdır', () => {
    const old = process.env.JWT_SECRET;
    process.env.JWT_SECRET = 'test-oturum-anahtari';
    try {
      const value = signature(row, 'onaycı');
      expect(validSignature(row, 'onaycı', value)).toBe(true);
      expect(validSignature(row, 'başkası', value)).toBe(false);
      for (const diff of [{ accountId: 'diğer' }, { id: 'diğer' }, { expiresAt: now }]) expect(validSignature({ ...row, ...diff }, 'onaycı', value)).toBe(false);
    } finally {
      if (old === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = old;
    }
  });

  it('seçilmiş kişi ve rol de işlemin yetkisini aynı şubede taşımalı', () => {
    const branch = { id: 'şube', businessId: 'işletme' };
    const m = { membershipId: 'a', access: { roleId: 'r', coversBranch: (p: string, b: typeof branch) => b.id === branch.id && ['POS_APPROVE', 'POS_TREAT'].includes(p) } } as unknown as MemberAccess;
    expect(eligible(m, branch, 'TREAT', { ...defaults, people: [{ membershipId: 'b' }] })).toBe(false);
    expect(eligible(m, branch, 'TREAT', { ...defaults, roles: ['r'] })).toBe(true);
    expect(eligible(m, branch, 'WASTE', defaults)).toBe(false);
    expect(eligible(m, { ...branch, id: 'ikinci' }, 'TREAT', defaults)).toBe(false);
  });

  it.each(['PosApprovalRequest', 'PosAccessGrant', 'PosRemotePolicy'])('%s okuma ve yazmada hesap sınırını aşamaz', model => {
    expect(applyTenantFilter(model, 'findMany', {}, { accountId: 'a' })).toEqual({ where: { accountId: 'a' } });
    expect(() => applyTenantFilter(model, 'create', { data: { accountId: 'b' } }, { accountId: 'a' })).toThrow();
    expect(() => applyTenantFilter(model, 'updateMany', {}, {})).toThrow();
  });

  it.each([['TICKET_VERSION', 'targets_changed'], ['TICKET_CLOSED', 'receipt_closed'], ['receipt_locked', 'receipt_locked'], ['POS_TICKET_PAID', 'paid_amount_exceeded'], ['NOTE_REQUIRED', 'note_required']])('%s uygulanamama nedenini saklar', (code, expected) => {
    expect(failureCode(approvalError(409, code, 'Hata'), 'TREAT')).toBe(expected);
  });

  it('asgari sürümden eski ve bozuk istemciye 426 döner', () => {
    const old = process.env.POS_MIN_CLIENT_VERSION;
    process.env.POS_MIN_CLIENT_VERSION = '2';
    try {
      expect(requireVersion('2')).toBe(2);
      for (const v of [undefined, '1', 'bozuk']) expect(() => requireVersion(v)).toThrow(expect.objectContaining({ status: 426 }));
    } finally {
      if (old === undefined) delete process.env.POS_MIN_CLIENT_VERSION; else process.env.POS_MIN_CLIENT_VERSION = old;
    }
  });
});
