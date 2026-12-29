import { pinProblem } from '../pos/pin';
import { type DemoPosContext, seedDemoPos } from './demo-pos';

describe('Demo satış ekranı', () => {
  it('etkin kuralları yazmadan önce aynı hesabın sahibine geçerli PIN tanımlar', async () => {
    const owner = { accountId: 'deneme', token: 'oturum' };
    const calls: string[] = [];
    const scopes: string[][] = [];
    let policy: unknown;
    const call: DemoPosContext['call'] = async <T>(session: typeof owner, method: string, path: string, body?: unknown) => {
      expect(session).toBe(owner);
      if (path === '/pos/payment-methods?businessId=işletme') {
        expect(method).toBe('GET');
        return { methods: [{ id: 'yemek', kind: 'MEAL_CARD', name: 'Deneme kartı' }] } as T;
      }
      if (path === '/pos/payment-methods/yemek') {
        expect(method).toBe('PATCH');
        expect(body).toMatchObject({ loyaltyAllowed: false });
        calls.push('yemek kartı');
      }
      if (path === '/pos/ops?businessId=işletme') return { policy } as T;
      if (path === '/pos/ops/policy') {
        if (policy) expect(body).toMatchObject({ ...policy, accountsEnabled: true, tipDistribution: 'WAITER' });
        // Lokantada servis ücreti alınamaz; örnek işletme de göstermez.
        expect(body).toMatchObject({ serviceChargeType: 'NONE', serviceChargeAuto: false });
        policy = body;
      }
      if (path === '/pos/me/pin') {
        expect(method).toBe('PUT');
        expect(pinProblem((body as { pin: string }).pin)).toBeNull();
        calls.push('PIN');
      }
      if (path === '/pos/ops/rules') {
        expect(method).toBe('PUT');
        if (calls.includes('kurallar')) {
          expect(body).toMatchObject({ businessId: 'işletme', rules: [
            { action: 'PAYMENT_DELETE', enabled: true, threshold: 0 },
            { action: 'REFUND', enabled: true, threshold: 50_000 },
            { action: 'REOPEN', enabled: true, threshold: 0 },
          ] });
          calls.push('ödeme kuralları');
          return {} as T;
        }
        expect(body).toMatchObject({ businessId: 'işletme', rules: [
          { action: 'LINE_VOID', enabled: true, threshold: 25_000 },
          { action: 'WASTE', enabled: true, threshold: 25_000 },
          { action: 'TICKET_CANCEL', enabled: true, threshold: 0 },
          { action: 'DISCOUNT', enabled: true, threshold: 10_000 },
          { action: 'TREAT', enabled: true, threshold: 20_000 },
        ] });
        calls.push('kurallar');
      }
      if (path === '/pos/ops/promotions') scopes.push((body as { categoryIds: string[] }).categoryIds);
      if (path === '/roles') return [] as T;
      // Büyük İ ile başlayan ad da içecek sayılır; yiyecek kampanyaya girmez.
      return { soldProducts: [], items: [], categories: [{ id: 'sicak', name: 'Sıcak İçecekler' }, { id: 'yemek', name: 'Ana Yemek' }], settings: {} } as T;
    };
    await seedDemoPos({ call, owner, businessId: 'işletme', branchIds: [], log: jest.fn(), bump: jest.fn() });
    expect(calls).toEqual(['PIN', 'kurallar', 'yemek kartı', 'ödeme kuralları']);
    expect(scopes).toEqual([['sicak'], ['sicak']]);
  });
});
