import { Prisma } from '@prisma/client';

import type { PrismaService } from '../db/prisma.service';
import { inPinLine, PIN_LINE, runPinTx } from './pin-queue';

const tick = () => new Promise((r) => setImmediate(r));
/** Elle bitirilen iş. */
function job(log: string[], name: string) {
  let finish!: () => void;
  const done = new Promise<void>((r) => (finish = r));
  return { finish, run: async () => { log.push(`${name} başladı`); await done; log.push(`${name} bitti`); return name; } };
}

describe('PIN işlemlerinin sırası', () => {
  const settings = { ...PIN_LINE };
  afterEach(() => {
    Object.assign(PIN_LINE, settings);
    jest.useRealTimers();
  });

  it('aynı hesabın işleri geliş sırasıyla tek tek yürür, başka hesap beklemez', async () => {
    const log: string[] = [];
    const [a1, a2, a3, b1] = ['a1', 'a2', 'a3', 'b1'].map((n) => job(log, n));
    const all = [inPinLine('A', a1.run), inPinLine('a', a2.run), inPinLine('A', a3.run), inPinLine('B', b1.run)];
    await tick();
    expect(log).toEqual(['a1 başladı', 'b1 başladı']);
    a3.finish();
    a2.finish();
    a1.finish();
    b1.finish();
    expect(await Promise.all(all)).toEqual(['a1', 'a2', 'a3', 'b1']);
    expect(log.filter((l) => l.startsWith('a'))).toEqual(['a1 başladı', 'a1 bitti', 'a2 başladı', 'a2 bitti', 'a3 başladı', 'a3 bitti']);
  });

  it('hata veren iş sırayı tıkamaz', async () => {
    const bad = inPinLine('A', async () => { await tick(); throw new Error('olmadı'); });
    const next = inPinLine('A', async () => 'sıradaki');
    await expect(bad).rejects.toThrow('olmadı');
    expect(await next).toBe('sıradaki');
  });

  it('sıra doluysa ya da bekleme uzarsa POS_PIN_BUSY döner; vazgeçen iş hiç başlamaz', async () => {
    PIN_LINE.max = 2;
    PIN_LINE.waitMs = 30;
    const log: string[] = [];
    const [first, late, later] = ['ilk', 'geç', 'daha geç'].map((n) => job(log, n));
    const running = inPinLine('A', first.run);
    const waiting = [late, later].map((j) => inPinLine('A', j.run).catch((e) => e.getResponse()));
    const busy = { statusCode: 409, code: 'POS_PIN_BUSY', message: 'Şu anda başka personel ve PIN işlemleri sürüyor. Biraz sonra yeniden deneyin.' };
    await expect(inPinLine('A', async () => 'sığmaz')).rejects.toMatchObject({ response: busy });
    expect(await Promise.all(waiting)).toEqual([busy, busy]);
    first.finish();
    await running;
    expect(log).toEqual(['ilk başladı', 'ilk bitti']);
    expect(await inPinLine('A', async () => 'yeniden açık')).toBe('yeniden açık');
  });

  it('bağlantı bulunamaz ya da işlem süresi dolarsa 500 yerine POS_PIN_BUSY; başka hata olduğu gibi kalır', async () => {
    const fail = (error: Error) => runPinTx({ run: () => Promise.reject(error) } as unknown as PrismaService, { accountId: 'A' }, async () => null);
    const known = (code: string) => new Prisma.PrismaClientKnownRequestError('x', { code, clientVersion: '0' });
    for (const code of ['P2028', 'P2024']) await expect(fail(known(code))).rejects.toMatchObject({ response: { code: 'POS_PIN_BUSY' } });
    await expect(fail(known('P2002'))).rejects.toMatchObject({ code: 'P2002' });
    await expect(fail(new Error('başka'))).rejects.toThrow('başka');
  });
});
