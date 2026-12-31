import { businessToken, readBusiness, checkLocation, kitchenOpen, menuPdf, menuToken, readToken, ticketToken, ticketTokenOf, validTicketToken } from './menu';

describe('Masa menüsü', () => {
  const before = process.env.JWT_SECRET;
  beforeAll(() => { process.env.JWT_SECRET = 'örnek-anahtar-'.repeat(4); });
  afterAll(() => { if (before === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = before; });
  it('kod sabit, başka hesaba, şubeye veya masaya taşınamaz', () => {
    const s = { accountId: 'hesap', branchId: 'şube', tableId: 'masa' };
    const token = menuToken(s);
    expect(token).toBe(menuToken(s));
    expect(readToken(token)).toEqual(s);
    for (const part of Object.values(s)) expect(() => readToken(token.replace(part, 'başka'))).toThrow();
  });
  it('X-23/01 · işletme kodu şube ve masa kodlarından ayrıdır, başka hesaba taşınamaz', () => {
    const token = businessToken('hesap', 'işletme');
    expect(readBusiness(token)).toEqual({ accountId: 'hesap', businessId: 'işletme' });
    expect(() => readBusiness(token.replace('hesap', 'başka'))).toThrow();
    expect(() => readToken(token)).toThrow();
  });
  it('adisyon değişir veya süre dolarsa eski menü sipariş gönderemez', () => {
    const token = ticketToken('masa-1', 1000);
    expect(validTicketToken('masa-1', token, 1001)).toBe(true);
    expect(validTicketToken('masa-2', token, 1001)).toBe(false);
    expect(validTicketToken('masa-1', token, 901000)).toBe(false);
    // Hesabını soran misafirin sayfası yemek boyunca açık kalır: süre bitse de belge aynı adisyonundur.
    expect(ticketTokenOf('masa-1', token)).toBe(true);
    expect(ticketTokenOf('masa-2', token)).toBe(false);
    expect(ticketTokenOf('masa-1', 'x.y')).toBe(false);
  });
  it('mutfak ve haftalık çalışma aralıkları gece yarısında da birlikte uygulanır', () => {
    const at = new Date('2027-01-11T21:30:00Z');
    const week = [{ weekday: 0, closed: false, openMinute: 1200, closeMinute: 120 }];
    expect(kitchenOpen(at, 'Europe/Istanbul', '21:00', '01:00', week)).toBe(true);
    expect(kitchenOpen(at, 'Europe/Istanbul', '21:00', '00:00', week)).toBe(false);
    expect(kitchenOpen(at, 'Europe/Istanbul', '00:00', '00:00', [{ ...week[0], closed: true }])).toBe(false);
  });
  it('yarıçap dışı ve konumsuz istek reddedilir', () => {
    const geo = { latitude: 0, longitude: 0, geofenceRadiusM: 100 };
    expect(() => checkLocation(geo, {})).toThrow();
    expect(() => checkLocation(geo, { latitude: 0, longitude: 1 })).toThrow();
    expect(() => checkLocation(geo, geo)).not.toThrow();
  });
  it('yedi masa iki A4 sayfasında', async () => {
    const pdf = await menuPdf(Array.from({ length: 7 }, (_, i) => ({ name: 'Masa ' + i, url: 'https://ornek.invalid/menu#' + i })));
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(2);
  });
});
