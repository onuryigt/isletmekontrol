import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';

import { Prisma } from '@prisma/client';
import type { StaffCtx } from './pos-auth.service';
import { PosOfflineService, replayError } from './offline.service';
import { clientTime, CLIENT_CLOCK_SKEW_MS } from './tickets.service';

describe('POS-10a cihaz saati', () => {
  const now = Date.parse('2026-12-13T10:00:00.000Z');
  it('yok ya da bozuksa null; geçmiş ve 5 dk içindeki ileri saat aynen; daha ilerisi sunucu saatine çekilir', () => {
    expect(clientTime(undefined, now)).toBeNull();
    expect(clientTime('olmaz', now)).toBeNull();
    expect(clientTime('2026-12-13T09:00:00.000Z', now)?.toISOString()).toBe('2026-12-13T09:00:00.000Z');
    expect(clientTime(new Date(now + CLIENT_CLOCK_SKEW_MS).toISOString(), now)?.getTime()).toBe(now + CLIENT_CLOCK_SKEW_MS);
    expect(clientTime(new Date(now + CLIENT_CLOCK_SKEW_MS + 1).toISOString(), now)?.getTime()).toBe(now);
  });
});

describe('POS-10a yeniden oynatma hatası', () => {
  it('kod, ileti ve ek alanlar (details) ayrılır', () => {
    const e = new ConflictException({ statusCode: 409, code: 'TICKET_VERSION', message: 'Adisyon değişti.', ticket: { id: 'x', version: 3 } });
    expect(replayError(e)).toEqual({ status: 409, code: 'TICKET_VERSION', message: 'Adisyon değişti.', details: { ticket: { id: 'x', version: 3 } } });
  });
  it('kodsuz ve ek alansız hata; doğrulama iletisi listesi birleşir', () => {
    expect(replayError(new NotFoundException('Adisyon bulunamadı.'))).toEqual({ status: 404, message: 'Adisyon bulunamadı.' });
    expect(replayError(new BadRequestException(['a olmalı', 'b olmalı']))).toEqual({ status: 400, message: 'a olmalı b olmalı' });
  });
});

describe('POS-10b kasa farkı tekrarları', () => {
  const ctx = { accountId: 'a', branchId: 'b' } as StaffCtx;
  const body = { clientOpId: 'op', ticketId: 't', paymentMethodId: 'cash', amount: 2000, reason: 'TICKET_CLOSED', resolution: 'REFUNDED' } as const;
  const diff = { ...body, id: 'd', branchId: 'b', staffName: 'Ayşe' };
  const paid = { id: 'p', status: 'SUCCESS', paymentMethodId: 'cash', amount: body.amount, ticketId: 't', ticket: { branchId: 'b' } };
  const conflict = { response: { code: 'POS_CASH_DIFF_CONFLICT', statusCode: 409 } };

  function harness(seen: unknown, payment: unknown = null) {
    const tx = {
      posCashDiff: { findUnique: jest.fn().mockResolvedValue(seen), create: jest.fn() },
      posTicketPayment: { findUnique: jest.fn().mockResolvedValue(payment) },
      $executeRaw: jest.fn(),
    };
    const run = jest.fn((_: unknown, fn: (db: typeof tx) => Promise<unknown>) => fn(tx));
    return { service: new PosOfflineService({ run } as never, {} as never), tx };
  }

  it('aynı işlemde ilk kaydı döner', async () => {
    const { service } = harness(diff);
    await expect(service.cashDiff(ctx, body)).resolves.toEqual({ diff, duplicate: true });
  });

  it.each([{ branchId: 'başka' }, { ticketId: 'başka' }, { amount: 3000 }, { resolution: 'KEPT' }, { reason: 'OVERPAID' }, { paymentMethodId: 'başka' }])(
    'farklı kaydı başarılı saymaz %j', async (change) => {
      const { service, tx } = harness({ ...diff, ...change });
      await expect(service.cashDiff(ctx, body)).rejects.toMatchObject(conflict);
      expect(tx.posCashDiff.create).not.toHaveBeenCalled();
    },
  );

  it.each([{ ticket: { branchId: 'başka' } }, { ticketId: 'başka' }, { status: 'VOIDED' }, { paymentMethodId: 'kart' }])('başka ödeme için kuyruktan silme talimatı vermez %j', async change => {
    const { service, tx } = harness(null, { ...paid, ...change });
    await expect(service.cashDiff(ctx, body)).rejects.toMatchObject(conflict);
    await expect(service.cashDiff(ctx, { ...body, reason: 'OVERPAID' })).rejects.toMatchObject(conflict);
    expect(tx.posCashDiff.create).not.toHaveBeenCalled();
  });

  it('aynı şube ve adisyondaki ödemeyi tanır', async () => {
    const { service } = harness(null, paid);
    await expect(service.cashDiff(ctx, { ...body, reason: 'OVERPAID' })).rejects.toMatchObject({ response: {code:'POS_OP_APPLIED'} });
    await expect(service.cashDiff(ctx, body)).rejects.toMatchObject({ response: { code: 'POS_OP_APPLIED', paymentId: 'p' } });
  });

  it('eşzamanlı eklemede kazanan kaydı yeniden kontrol eder', async () => {
    const { service, tx } = harness({ ...diff, ticketId: null });
    const race = new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test' });
    tx.posCashDiff.findUnique.mockResolvedValueOnce(null);
    tx.posCashDiff.create.mockRejectedValue(race);
    await expect(service.cashDiff(ctx, { ...body, ticketId: undefined })).resolves.toMatchObject({ duplicate: true, diff: { id: 'd' } });
    tx.posCashDiff.findUnique.mockResolvedValueOnce(null);
    await expect(service.cashDiff(ctx, { ...body, ticketId: undefined, amount: 5000 })).rejects.toMatchObject(conflict);
  });
});

describe('ana kasa aktarımı: düzenleme kirası hatası', () => {
  const ctx = { accountId: 'a', branchId: 'b', businessId: 'i', terminalId: 't' } as StaffCtx;
  const ops = [{ kind: 'COMMAND', ticketId: 'tkt', body: { type: 'PAY', clientOpId: 'op', version: 1, amount: 2500, paymentMethodId: 'cash', offline: true } }];

  function harness(code: string) {
    const tx = {
      posCashDiff: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'd' }) },
      posTicketPayment: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
      posPaymentMethod: { findUnique: jest.fn().mockResolvedValue({ kind: 'CASH', businessId: 'i' }) },
      posTicket: { findUnique: jest.fn().mockResolvedValue({ branchId: 'b', number: 1 }) },
      posTerminal: { update: jest.fn() },
      auditLog: { create: jest.fn() },
      $queryRaw: jest.fn(),
      $executeRaw: jest.fn(),
    };
    const command = jest.fn().mockRejectedValue(new ConflictException({ statusCode: 409, code, message: 'Olmadı.' }));
    const run = jest.fn((_: unknown, fn: (db: typeof tx) => Promise<unknown>) => fn(tx));
    return { service: new PosOfflineService({ run } as never, { command, viewIn: jest.fn() } as never), tx, command };
  }

  it('sunucunun gerçek kodu TICKET_LOCKED kalıcı ret sayılmaz: fark yazılmaz, işlem yeniden denenir', async () => {
    const { service, tx, command } = harness('TICKET_LOCKED');
    const { results } = await service.replayRelayed(ctx, { ops } as never, async () => ({ ctx, at: null }));
    expect(results).toEqual([expect.objectContaining({ status: 'error', error: expect.objectContaining({ code: 'TICKET_LOCKED' }) })]);
    expect(tx.posCashDiff.create).not.toHaveBeenCalled();
    // Kirayı aşma hakkını yalnız aktarım ucu verir.
    expect(command.mock.calls[0][3]).toEqual({ at: null });
    await service.replay(ctx, { ops } as never);
    expect(command.mock.calls[1][3]).toBeNull();
  });

  it('kalıcı ret (karşı örnek) bir kez farka yazılır', async () => {
    const { service, tx } = harness('POS_BASKA_RET');
    const { results } = await service.replayRelayed(ctx, { ops } as never, async () => ({ ctx, at: null }));
    expect(results[0]).toMatchObject({ status: 'ok', held: { amount: 2500, reason: 'REJECTED' } });
    expect(tx.posCashDiff.create).toHaveBeenCalledTimes(1);
  });
});
