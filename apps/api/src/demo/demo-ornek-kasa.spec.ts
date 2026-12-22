import { paymentBody } from './demo-ornek-kasa';

describe('Demo kasa ödemesi', () => {
  const connected = [{ id: 'nakit' }, { id: 'kart' }];
  const none = connected.map((m) => ({ ...m, terminalAvailable: false }));

  it('bağlı kart cihazı yoksa kartı tutarıyla ve ayrı cihaz onayıyla yazar', () => {
    expect(paymentBody(none, 'CARD', 'kart', 15_500, true)).toEqual({ paymentMethodId: 'kart', mode: 'FULL', amount: 15_500, externalCardConfirmed: true });
    expect(paymentBody(none, 'CARD', 'kart', 5_000, false)).toEqual({ paymentMethodId: 'kart', mode: 'AMOUNT', amount: 5_000, externalCardConfirmed: true });
  });

  it('cihaz bağlıysa ve nakitte onay göndermez', () => {
    expect(paymentBody(connected, 'CARD', 'kart', 15_500, true)).toEqual({ paymentMethodId: 'kart', mode: 'FULL' });
    expect(paymentBody(none, 'CASH', 'nakit', 5_000, false)).toEqual({ paymentMethodId: 'nakit', mode: 'AMOUNT', amount: 5_000, tendered: 5_000 });
  });
});
