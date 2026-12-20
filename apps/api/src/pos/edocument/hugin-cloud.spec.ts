import { cloudLinkEnabled, documentDate, hashCloudKey, huginOrder, kurus, newCloudKey, tl, vatRate } from './hugin-cloud';

const line = (id: string, amount: number, rateBp: number) => ({ id, name: 'Ürün ' + id, amount, rateBp, department: 1, tax: 0 });
const pay = (kind: string, amount: number) => ({ id: kind + amount, kind, amount, method: null, source: 'MANUAL' });

describe('Hugin Cloud Link eşlemesi', () => {
  it('kuruşu ve tutarı iki yönde çevirir', () => {
    expect([tl(0), tl(5), tl(1250), tl(120000), tl(-75)]).toEqual(['0.00', '0.05', '12.50', '1200.00', '-0.75']);
    expect([kurus('12.50'), kurus('1200'), kurus('0.5'), kurus(12.5), kurus('12,50'), kurus(''), kurus(null)]).toEqual([1250, 120000, 50, 1250, null, null, null]);
  });
  it('KDV oranını tam yüzdeye çevirir, kesirli oranı reddeder', () => {
    expect([0, 100, 1000, 2000].map(vatRate)).toEqual([0, 1, 10, 20]);
    expect([150, -100, 10_100].map(vatRate)).toEqual([null, null, null]);
  });
  it('sipariş gövdesi cls-demo alanlarını taşır', () => {
    const r = huginOrder({ number: 'AB12', title: 'Adisyon 7', at: new Date('2026-12-19T22:30:00Z'),
      lines: [line('a', 2000, 1000), line('b', 3050, 2000)], payments: [pay('CASH', 1000), pay('CARD', 4050)] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.amount).toBe(5050);
    expect(r.payload).toMatchObject({
      orderName: 'Adisyon 7', documentTitle: 'AB12', documentDate: '20261220', isWaybill: 'false',
      items: [{ name: 'Ürün a', amount: '20.00', vatRate: 10 }, { name: 'Ürün b', amount: '30.50', vatRate: 20 }],
      allowedPaymentTypes: ['CASH', 'EFT_POS.ICC'], totals: { documentTotal: '50.50' },
    });
  });
  it('eşlenemeyen ödeme, kesirli KDV ve tutmayan toplam emir açmaz', () => {
    const base = { number: 'X', title: 'T', at: new Date(), lines: [line('a', 1000, 1000)] };
    expect(huginOrder({ ...base, payments: [pay('ACCOUNT', 1000)] })).toEqual({ ok: false, reason: expect.stringContaining('ACCOUNT') });
    expect(huginOrder({ ...base, lines: [line('a', 1000, 150)], payments: [pay('CASH', 1000)] })).toEqual({ ok: false, reason: expect.stringContaining('%1,5') });
    expect(huginOrder({ ...base, payments: [pay('CASH', 900)] }).ok).toBe(false);
    expect(huginOrder({ ...base, lines: [], payments: [] }).ok).toBe(false);
  });
  it('anahtar düz metni özetten çıkarılamaz, üretimde kapalı başlar', () => {
    const k = newCloudKey();
    expect(k.key.startsWith('hck_')).toBe(true);
    expect(k.hash).toBe(hashCloudKey(k.key));
    expect(k.hash).not.toContain(k.key.slice(4));
    expect(cloudLinkEnabled({ NODE_ENV: 'production' })).toBe(false);
    expect(cloudLinkEnabled({ NODE_ENV: 'production', HUGIN_CLOUD_LINK: 'on' })).toBe(true);
    expect(cloudLinkEnabled({ NODE_ENV: 'test' })).toBe(true);
    expect(documentDate(new Date('2026-01-01T21:00:00Z'))).toBe('20260102');
  });
});
