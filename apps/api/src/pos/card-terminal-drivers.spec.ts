import { cardTerminalFromEnv, FakeCardTerminal, NoneCardTerminal } from './card-terminal-drivers';

const req = (paymentId: string, channel = 'CARD') => ({ paymentId, amount: 1000, tip: 100, channel });

describe('POS-5 kart terminali sürücüleri', () => {
  it('sürücü seçimi: geliştirmede fake, üretimde none; üretimde fake reddedilir; bilinmeyen sürücü hata', () => {
    expect(cardTerminalFromEnv({}).driver).toBe('fake');
    expect(cardTerminalFromEnv({ NODE_ENV: 'production' }).driver).toBe('none');
    expect(cardTerminalFromEnv({ CARD_TERMINAL_DRIVER: 'none' })).toBeInstanceOf(NoneCardTerminal);
    expect(() => cardTerminalFromEnv({ NODE_ENV: 'production', CARD_TERMINAL_DRIVER: 'fake' })).toThrow(/üretimde/);
    expect(() => cardTerminalFromEnv({ CARD_TERMINAL_DRIVER: 'ingenico' })).toThrow(/Bilinmeyen/);
  });

  it('fake: kuyruk sırayla tüketilir, boşsa olağan sonuç; künye yalnız son dört hane', async () => {
    const t = new FakeCardTerminal();
    t.queue('DECLINED', 'TIMEOUT');
    expect((await t.charge(req('a'))).outcome).toBe('DECLINED');
    expect((await t.charge(req('b'))).outcome).toBe('TIMEOUT');
    const ok = await t.charge(req('c'));
    expect(ok).toMatchObject({ outcome: 'APPROVED', bankName: 'Sahte Banka', cardLast4: '4242' });
    expect(ok.authCode).toMatch(/^\d{6}$/);
    expect(t.calls.map((c) => c.amount)).toEqual([1100, 1100, 1100]);
  });

  it('fake: aynı ödeme kimliğiyle ikinci çekim ilk sonucu döner (tekil istek)', async () => {
    const t = new FakeCardTerminal();
    const first = await t.charge(req('x'));
    t.queue('DECLINED');
    expect(await t.charge(req('x'))).toEqual(first);
    expect(t.calls).toHaveLength(1);
  });

  it('fake: bekleyen ödeme yoklamada onaylanır, iptal CANCELLED, banka QR çekimi PENDING ve QR içeriği', async () => {
    const t = new FakeCardTerminal();
    t.queue('TIMEOUT');
    expect((await t.charge(req('p'))).outcome).toBe('TIMEOUT');
    expect((await t.status('p')).outcome).toBe('APPROVED');
    expect((await t.cancel('q')).outcome).toBe('CANCELLED');
    const qr = await t.charge(req('r', 'BANK_QR'));
    expect(qr.outcome).toBe('PENDING');
    expect(qr.qrPayload).toContain('FAKEQR:r');
    expect((await t.void('s', 'tx')).outcome).toBe('APPROVED');
    expect((await t.refund('s', 'tx', 500)).outcome).toBe('APPROVED');
    t.reset();
    expect(t.calls).toHaveLength(0);
  });

  it('none: terminal yok, çağrı hata verir', async () => {
    const t = new NoneCardTerminal();
    expect(t.available).toBe(false);
    await expect(t.charge()).rejects.toThrow(/tanımlı değil/);
  });
});
