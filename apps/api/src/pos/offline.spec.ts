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
  const diff = { ...body, id: 'd', branchId: 'b', staffName: 'Ayşe', createdAt: new Date() };
  const paid = { id: 'p', status: 'SUCCESS', paymentMethodId: 'cash', amount: body.amount, ticketId: 't', ticket: { branchId: 'b' } };
  const conflict = { response: { code: 'POS_CASH_DIFF_CONFLICT', statusCode: 409 } };

  /** `byHub`: farkı ana kasa kopyasının yazdığını gösteren işlem kaydı. */
  function harness(seen: unknown, payment: unknown = null, byHub: unknown = null) {
    const tx = {
      $queryRaw: jest.fn(),
      auditLog: { findFirst: jest.fn().mockResolvedValue(byHub) },
      posCashDiff: { findUnique: jest.fn().mockResolvedValue(seen), create: jest.fn() },
      posTicketPayment: { findUnique: jest.fn().mockResolvedValue(payment) },
      posTicketEvent: { findUnique: jest.fn().mockResolvedValue(null) },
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

  it.each([{ branchId: 'başka' }, { paymentMethodId: 'başka' }])('farkı ana kasa yazmış olsa da başka şube ya da yöntem çakışmadır %j', async (change) => {
    const { service } = harness({ ...diff, ...change }, null, { id: 'iz' });
    await expect(service.cashDiff(ctx, body)).rejects.toMatchObject(conflict);
  });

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
