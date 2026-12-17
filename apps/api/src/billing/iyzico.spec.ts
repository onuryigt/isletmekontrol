/**
 * iyzico sağlayıcısı: ağa çıkılmaz, iyzico yanıtları sahte `fetch` ile
 * taklit edilir. İmza ve biçim beklentileri iyzico'nun resmi belgeleri ve
 * resmi Node.js kütüphanesindeki (iyzipay) hesaplarla aynıdır.
 */
import { createHmac } from 'node:crypto';

import {
  conversationId,
  decodeCardRef,
  encodeCardRef,
  formatIyzicoPrice,
  gsmNumber,
  iyzicoAuthorization,
  iyzicoConfigFromEnv,
  IyzicoPaymentProvider,
  parseConversationId,
  responseSignature,
  signaturePrice,
  splitName,
  webhookSignature,
} from './iyzico';
import { paymentProviderFromEnv } from './payment-provider';

const API_KEY = 'sandbox-api-anahtari';
const SECRET = 'sandbox-gizli-anahtar';
const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const PAYMENT = '22222222-2222-4222-8222-222222222222';
const CONV = `${ACCOUNT}:${PAYMENT}`;

const buyer = { name: 'Deneme Gıda Ltd. Şti.', email: 'fatura@ornek.test', taxId: '1234567890', address: 'Örnek Mah. 1', city: 'İstanbul', phone: '0532 123 45 67' };
const req = { accountId: ACCOUNT, reference: PAYMENT, description: 'Abonelik: 1 şube, aylık', totalKurus: 118_800, currency: 'TRY' as const, buyer };

type Call = { url: string; method: string; headers: Record<string, string>; body: any };

function provider(responses: Array<object | Error | ((c: Call) => object)>) {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    const call = { url, method: String(init.method), headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) };
    calls.push(call);
    const next = responses.shift();
    if (!next) throw new Error('beklenmeyen istek');
    if (next instanceof Error) throw next;
    const json = typeof next === 'function' ? next(call) : next;
    return { status: 200, json: async () => json } as Response;
  }) as unknown as typeof fetch;
  const p = new IyzicoPaymentProvider({ apiKey: API_KEY, secretKey: SECRET, environment: 'sandbox', fetchFn, serverIp: '10.0.0.1' });
  return { p, calls };
}

const sign = (...fields: unknown[]) => responseSignature(SECRET, fields);

function retrieveResponse(over: Record<string, unknown> = {}) {
  const r: Record<string, unknown> = {
    status: 'success',
    paymentStatus: 'SUCCESS',
    paymentId: '24232079',
    currency: 'TRY',
    basketId: PAYMENT,
    conversationId: CONV,
    paidPrice: 1188,
    price: 1188,
    token: 'tok-12345678',
    fraudStatus: 1,
    cardUserKey: 'cuk-1',
    cardToken: 'ctk-1',
    cardAssociation: 'MASTER_CARD',
    lastFourDigits: '0006',
    ...over,
  };
  r.signature = sign(r.paymentStatus, r.paymentId, r.currency, r.basketId, r.conversationId, signaturePrice(r.paidPrice), signaturePrice(r.price), r.token);
  return r;
}

describe('iyzico yardımcıları', () => {
  it('tutar biçimi resmi kütüphaneyle aynı', () => {
    expect(formatIyzicoPrice(118_800)).toBe('1188.0');
    expect(formatIyzicoPrice(105)).toBe('1.05');
    expect(formatIyzicoPrice(150)).toBe('1.5');
    expect(formatIyzicoPrice(100)).toBe('1.0');
    expect(() => formatIyzicoPrice(1.5)).toThrow();
    expect(signaturePrice('10.50')).toBe('10.5');
    expect(signaturePrice('10.0')).toBe('10');
    expect(signaturePrice(1188)).toBe('1188');
  });

  it('IYZWSv2 yetki başlığı', () => {
    const body = '{"locale":"tr"}';
    const header = iyzicoAuthorization(API_KEY, SECRET, '/payment/auth', body, '123abc');
    const expected = createHmac('sha256', SECRET).update('123abc/payment/auth' + body).digest('hex');
    expect(header.startsWith('IYZWSv2 ')).toBe(true);
    expect(Buffer.from(header.slice(8), 'base64').toString()).toBe(`apiKey:${API_KEY}&randomKey:123abc&signature:${expected}`);
  });

  it('webhook imzası: ödeme sayfası ve doğrudan ödeme', () => {
    const hpp = { iyziEventType: 'CHECKOUT_FORM_AUTH', iyziPaymentId: 1, token: 't', paymentConversationId: CONV, status: 'SUCCESS' };
    expect(webhookSignature(SECRET, hpp)).toBe(createHmac('sha256', SECRET).update(`${SECRET}CHECKOUT_FORM_AUTH1t${CONV}SUCCESS`).digest('hex'));
    const direct = { iyziEventType: 'API_AUTH', paymentId: 5, paymentConversationId: CONV, status: 'SUCCESS' };
    expect(webhookSignature(SECRET, direct)).toBe(createHmac('sha256', SECRET).update(`${SECRET}API_AUTH5${CONV}SUCCESS`).digest('hex'));
    expect(webhookSignature(SECRET, { status: 'x' })).toBeNull();
  });

  it('anahtarlar, telefon ve ad', () => {
    expect(parseConversationId(conversationId(ACCOUNT, PAYMENT))).toEqual({ accountId: ACCOUNT, reference: PAYMENT });
    expect(parseConversationId('a:b')).toBeNull();
    expect(parseConversationId(`${CONV}:fazla`)).toBeNull();
    expect(decodeCardRef(encodeCardRef('k', 't'))).toEqual({ cardUserKey: 'k', cardToken: 't' });
    expect(decodeCardRef('fake_pm_1')).toBeNull();
    expect(gsmNumber('0532 123 45 67')).toBe('+905321234567');
    expect(gsmNumber('+90 532 123 4567')).toBe('+905321234567');
    expect(splitName('Ayşe Nur Yılmaz')).toEqual({ name: 'Ayşe Nur', surname: 'Yılmaz' });
    expect(splitName('Tek')).toEqual({ name: 'Tek', surname: 'Tek' });
  });
});

describe('iyzico ortam seçimi', () => {
  const keys = { IYZICO_API_KEY: 'a', IYZICO_SECRET_KEY: 'b' };
  it('anahtar varsa iyzico seçilir; varsayılan test ortamı', () => {
    const p = paymentProviderFromEnv({ NODE_ENV: 'development', ...keys });
    expect(p).toBeInstanceOf(IyzicoPaymentProvider);
    expect(p.testMode).toBe(true);
    expect(paymentProviderFromEnv({ NODE_ENV: 'production', ...keys, IYZICO_ENV: 'production' }).testMode).toBe(false);
  });
  it('üretimde test ortamı yalnızca açıkça izin verilirse', () => {
    expect(() => paymentProviderFromEnv({ NODE_ENV: 'production', ...keys })).toThrow(/IYZICO_ALLOW_SANDBOX/);
    expect(paymentProviderFromEnv({ NODE_ENV: 'production', ...keys, IYZICO_ALLOW_SANDBOX: '1' }).testMode).toBe(true);
  });
  it('anahtarsız ya da hatalı ayar başlamaz', () => {
    expect(() => paymentProviderFromEnv({ PAYMENT_DRIVER: 'iyzico' })).toThrow();
    expect(() => iyzicoConfigFromEnv({ ...keys, IYZICO_ENV: 'canli' })).toThrow();
    expect(() => iyzicoConfigFromEnv({ ...keys, IYZICO_CARD_CHECK_KURUS: '50' })).toThrow();
  });
});

describe('iyzico sağlayıcısı', () => {
  it('ödeme sayfası açar: imzalı istek, doğru sepet, tek çekim', async () => {
    const { p, calls } = provider([
      { status: 'success', token: 'tok-12345678', conversationId: CONV, paymentPageUrl: 'https://sandbox-cpp.iyzipay.com?token=tok', signature: sign(CONV, 'tok-12345678') },
    ]);
    const r = await p.startCheckout({ ...req, returnUrl: 'https://app/panel/abonelik', callbackUrl: 'https://app/api/billing/return/iyzico', buyerIp: '1.2.3.4', paymentMethodRef: encodeCardRef('cuk-1', 'ctk-1') });
    expect(r).toEqual({ kind: 'redirect', url: 'https://sandbox-cpp.iyzipay.com?token=tok', providerRef: 'tok-12345678' });
    const c = calls[0];
    expect(c.url).toBe('https://sandbox-api.iyzipay.com/payment/iyzipos/checkoutform/initialize/auth/ecom');
    const rnd = c.headers['x-iyzi-rnd'];
    expect(c.headers.Authorization).toBe(iyzicoAuthorization(API_KEY, SECRET, '/payment/iyzipos/checkoutform/initialize/auth/ecom', JSON.stringify(c.body), rnd));
    expect(c.body).toMatchObject({
      conversationId: CONV,
      basketId: PAYMENT,
      price: '1188.0',
      paidPrice: '1188.0',
      currency: 'TRY',
      paymentGroup: 'SUBSCRIPTION',
      callbackUrl: 'https://app/api/billing/return/iyzico',
      enabledInstallments: [1],
      cardUserKey: 'cuk-1',
      buyer: { id: ACCOUNT, name: 'Deneme Gıda Ltd.', surname: 'Şti.', identityNumber: '1234567890', gsmNumber: '+905321234567', ip: '1.2.3.4' },
    });
    expect(c.body.basketItems).toEqual([expect.objectContaining({ itemType: 'VIRTUAL', price: '1188.0' })]);
  });

  it('ödeme sayfası açılamazsa başarısız sonuç; imza tutmazsa hata', async () => {
    const { p } = provider([
      { status: 'failure', errorCode: '1000', errorMessage: 'Geçersiz imza' },
      { status: 'success', token: 'tok-12345678', conversationId: CONV, paymentPageUrl: 'https://x', signature: 'bozuk' },
    ]);
    const checkout = { ...req, returnUrl: 'r', callbackUrl: 'c' };
    expect(await p.startCheckout(checkout)).toEqual({ kind: 'completed', result: { ok: false, providerRef: `error:${PAYMENT}`, reason: 'Geçersiz imza' } });
    await expect(p.startCheckout(checkout)).rejects.toThrow(/imza/);
  });

  it('dönüşte sonucu token ile sorar; kart saklandıysa anahtarı döner', async () => {
    const { p, calls } = provider([retrieveResponse()]);
    const ev = await p.completeReturn({ token: 'tok-12345678' });
    expect(calls[0].url).toBe('https://sandbox-api.iyzipay.com/payment/iyzipos/checkoutform/auth/ecom/detail');
    expect(calls[0].body).toEqual({ locale: 'tr', token: 'tok-12345678' });
    expect(ev).toEqual({
      accountId: ACCOUNT,
      reference: PAYMENT,
      providerRef: 'tok-12345678',
      amountKurus: 118_800,
      result: { ok: true, providerRef: '24232079', paymentMethodRef: 'iyz:cuk-1:ctk-1', paymentMethodLabel: 'Mastercard •••• 0006' },
    });
    expect(await p.completeReturn({ token: 'kısa' })).toBeNull();
    expect(await p.completeReturn({})).toBeNull();
  });

  it('eksik tutar, farklı para birimi veya bilinmeyen durum ödemeyi kesinleştirmez', async () => {
    const { p } = provider([
      retrieveResponse({ paidPrice: undefined }),
      retrieveResponse({ currency: 'EUR' }),
      retrieveResponse({ paymentStatus: 'WAITING' }),
    ]);
    for (let i = 0; i < 3; i++) expect(await p.completeReturn({ token: 'tok-12345678' })).toBe('PENDING');
  });

  it('dönüş: reddedilen, 3D bekleyen, incelemedeki ve imzası bozuk sonuç', async () => {
    const { p } = provider([
      retrieveResponse({ paymentStatus: 'FAILURE', errorMessage: 'Kart limiti yetersiz' }),
      retrieveResponse({ paymentStatus: 'INIT_THREEDS' }),
      retrieveResponse({ fraudStatus: 0 }),
      retrieveResponse({ fraudStatus: -1 }),
      { ...retrieveResponse(), paidPrice: 1 },
      retrieveResponse({ conversationId: 'baska' }),
      { status: 'failure', errorMessage: 'Sistem hatası' },
    ]);
    const failed = await p.completeReturn({ token: 'tok-12345678' });
    expect(failed && failed !== 'PENDING' && failed.result).toEqual({ ok: false, providerRef: '24232079', reason: 'Kart limiti yetersiz' });
    expect(await p.completeReturn({ token: 'tok-12345678' })).toBe('PENDING');
    expect(await p.completeReturn({ token: 'tok-12345678' })).toBe('PENDING');
    const fraud = await p.completeReturn({ token: 'tok-12345678' });
    expect(fraud && fraud !== 'PENDING' && fraud.result.ok).toBe(false);
    await expect(p.completeReturn({ token: 'tok-12345678' })).rejects.toThrow(/imza/);
    expect(await p.completeReturn({ token: 'tok-12345678' })).toBeNull();
    await expect(p.completeReturn({ token: 'tok-12345678' })).rejects.toThrow(/sorulamadı/);
  });

  it('kayıtlı karttan çeker; tutar ya da ödeme farklıysa kabul etmez', async () => {
    const ok = (over: Record<string, unknown> = {}) => {
      const r: Record<string, unknown> = { status: 'success', paymentId: '99', currency: 'TRY', basketId: PAYMENT, conversationId: CONV, paidPrice: 1188.0, price: 1188.0, ...over };
      r.signature = sign(r.paymentId, r.currency, r.basketId, r.conversationId, signaturePrice(r.paidPrice), signaturePrice(r.price));
      return r;
    };
    const { p, calls } = provider([ok(), { status: 'failure', errorMessage: 'Yetersiz bakiye' }, ok({ paidPrice: 1 })]);
    expect(await p.chargeSaved('iyz:cuk-1:ctk-1', req)).toEqual({ ok: true, providerRef: '99' });
    expect(calls[0].url).toBe('https://sandbox-api.iyzipay.com/payment/auth');
    expect(calls[0].body).toMatchObject({ paymentCard: { cardUserKey: 'cuk-1', cardToken: 'ctk-1' }, installment: 1, buyer: { ip: '10.0.0.1' } });
    expect(await p.chargeSaved('iyz:cuk-1:ctk-1', req)).toEqual({ ok: false, providerRef: `error:${PAYMENT}`, reason: 'Yetersiz bakiye' });
    await expect(p.chargeSaved('iyz:cuk-1:ctk-1', req)).rejects.toThrow(/tutar/);
    expect(await p.chargeSaved('fake_pm_1', req)).toMatchObject({ ok: false });
  });

  it('yanıt gelmezse çekimin sonucunu kendi anahtarımızla sorar', async () => {
    const detail = { status: 'success', paymentStatus: 'SUCCESS', paymentId: '77', currency: 'TRY', basketId: PAYMENT, conversationId: CONV, paidPrice: '1188.0', price: '1188.0' };
    const { p, calls } = provider([new Error('zaman aşımı'), detail, new Error('zaman aşımı'), { status: 'failure', errorMessage: 'Ödeme bulunamadı' }]);
    expect(await p.chargeSaved('iyz:cuk-1:ctk-1', req)).toEqual({ ok: true, providerRef: '77' });
    expect(calls[1].url).toBe('https://sandbox-api.iyzipay.com/payment/detail');
    expect(calls[1].body).toMatchObject({ paymentConversationId: CONV });
    await expect(p.chargeSaved('iyz:cuk-1:ctk-1', req)).rejects.toMatchObject({ unknownOutcome: true });
  });

  it('bildirim: imza doğrulanır, sonuç iyzico\'ya sorulur', async () => {
    const body = { iyziEventType: 'CHECKOUT_FORM_AUTH', iyziPaymentId: 24232079, token: 'tok-12345678', paymentConversationId: CONV, status: 'SUCCESS' };
    const good = webhookSignature(SECRET, body)!;
    const { p, calls } = provider([retrieveResponse(), retrieveResponse({ paymentStatus: 'INIT_THREEDS' })]);
    expect(await p.parseEvent({ 'x-iyz-signature-v3': 'yanlis' }, body)).toBeNull();
    expect(calls).toHaveLength(0);
    const ev = await p.parseEvent({ 'x-iyz-signature-v3': good }, body);
    expect(ev !== 'IGNORED' && ev?.result.ok).toBe(true);
    expect(await p.parseEvent({}, body)).toBe('IGNORED'); // imza özelliği kapalıysa da sonuç sorulur
    expect(await p.parseEvent({}, { iyziEventType: 'SUBSCRIPTION_ORDER_SUCCESS', status: 'SUCCESS' })).toBe('IGNORED');
  });

  it('kayıtlı karttan çekim bildirimi ödeme ayrıntısıyla karşılaştırılır', async () => {
    const { p, calls } = provider([{ status: 'success', paymentStatus: 'SUCCESS', paymentId: 5, paidPrice: 1188, conversationId: CONV }]);
    const ev = await p.parseEvent({}, { iyziEventType: 'API_AUTH', paymentId: 5, paymentConversationId: CONV, status: 'SUCCESS' });
    expect(calls[0].url).toBe('https://sandbox-api.iyzipay.com/payment/detail');
    expect(ev).toEqual({ accountId: ACCOUNT, reference: PAYMENT, providerRef: '5', amountKurus: 118_800, result: { ok: true, providerRef: '5' } });
    expect(await p.parseEvent({}, { iyziEventType: 'API_AUTH', paymentId: 5, paymentConversationId: 'baskasi', status: 'SUCCESS' })).toBe('IGNORED');
  });

  it('iade ve kart silme', async () => {
    const { p, calls } = provider([{ status: 'success' }, { status: 'success' }]);
    expect(await p.cancelCharge('24232079', { accountId: ACCOUNT, reference: PAYMENT })).toBe(true);
    expect(calls[0].body).toMatchObject({ paymentId: '24232079', ip: '10.0.0.1', conversationId: CONV });
    expect(await p.deletePaymentMethod('iyz:cuk-1:ctk-1')).toBe(true);
    expect(calls[1]).toMatchObject({ method: 'DELETE', url: 'https://sandbox-api.iyzipay.com/cardstorage/card', body: { cardUserKey: 'cuk-1', cardToken: 'ctk-1' } });
    expect(await p.deletePaymentMethod('fake_pm_1')).toBe(false);
  });
});
