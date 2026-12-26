import { canChange, guestPhone, seatOperation } from './reservations';

describe('rezervasyon kuralları', () => {
  it('Türk cebi her yazımda aynıdır; yabancı numara ülke koduyla kabul edilir', () => {
    for (const p of ['0532 111 22 33', '+90 532 1112233', '5321112233']) expect(guestPhone(p)).toBe('905321112233');
    expect(guestPhone('+49 151 23456789')).toBe('4915123456789');
    expect(guestPhone('0049 151 23456789')).toBe('4915123456789');
    expect(guestPhone('')).toBeNull();
    for (const p of ['151 23456789', '+90 212 1112233', 'telefon', '+12']) expect(() => guestPhone(p)).toThrow();
  });

  it('oturtma kimliği aynı sürümde aynı, sonraki sürümde başkadır', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    expect(seatOperation(id, 1)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(seatOperation(id, 1)).toBe(seatOperation(id, 1));
    expect(seatOperation(id, 1)).not.toBe(seatOperation(id, 2));
  });

  it('istek ve iptal elle "oturdu" yapılamaz', () => {
    expect(canChange('REQUESTED', 'SEATED')).toBe(false);
    expect(canChange('REQUESTED', 'NO_SHOW')).toBe(false);
    expect(canChange('CANCELLED', 'BOOKED')).toBe(true);
  });
});
