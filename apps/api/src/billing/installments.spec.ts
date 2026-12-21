import { configuredInstallments, installmentPreview, installmentsFor } from './installments';
import { IyzicoPaymentProvider } from './iyzico';

describe('abonelik taksitleri', () => {
  it('yapılandırmayı süzer: yalnız sağlayıcının kabul ettiği sayılar, sıralı ve tekil', () => {
    expect(configuredInstallments('6, 3,3,5,abc,12')).toEqual([3, 6, 12]);
    expect(configuredInstallments('')).toEqual([]);
    expect(configuredInstallments(undefined)).toEqual([]);
  });
  it('yalnız yıllık ve yeterli tutarda taksit sunar; tek çekim hep başta', () => {
    expect(installmentsFor('YEARLY', 500_000, [2, 3])).toEqual([1, 2, 3]);
    expect(installmentsFor('MONTHLY', 500_000, [2, 3])).toEqual([1]);
    expect(installmentsFor('YEARLY', 99_999, [2, 3])).toEqual([1]);
    expect(installmentsFor('YEARLY', 500_000, [])).toEqual([1]);
  });
  it('önizlemede vade farksız yaklaşık taksiti yukarı yuvarlar', () => {
    expect(installmentPreview('YEARLY', 1_000_000, [3, 6])).toEqual([
      { count: 3, perInstallmentKurus: 333_334 },
      { count: 6, perInstallmentKurus: 166_667 },
    ]);
    expect(installmentPreview('MONTHLY', 1_000_000, [3])).toEqual([]);
  });
  it('iyzico ödeme sayfasına seçenekleri iletir, yoksa tek çekim', async () => {
    const bodies: any[] = [];
    const fetchFn = (async (_url: string, init: any) => {
      bodies.push(JSON.parse(init.body));
      return { status: 200, json: async () => ({ status: 'failure', errorMessage: 'deneme' }) } as Response;
    }) as unknown as typeof fetch;
    const p = new IyzicoPaymentProvider({ apiKey: 'k', secretKey: 's', environment: 'sandbox', fetchFn, serverIp: '10.0.0.1' });
    const req = {
      accountId: '00000000-0000-4000-8000-000000000001', reference: '00000000-0000-4000-8000-000000000002', description: 'Abonelik', totalKurus: 1_200_000, currency: 'TRY' as const,
      buyer: { name: 'Deneme Gıda Ltd. Şti.', email: 'a@b.test', taxId: '1234567890', address: 'Adres', city: 'İstanbul' },
      returnUrl: 'https://app/panel/abonelik', callbackUrl: 'https://app/api/billing/return/iyzico',
    };
    await p.startCheckout({ ...req, installments: [1, 3, 6] });
    await p.startCheckout(req);
    expect(bodies[0].enabledInstallments).toEqual([1, 3, 6]);
    expect(bodies[1].enabledInstallments).toEqual([1]);
  });
});
