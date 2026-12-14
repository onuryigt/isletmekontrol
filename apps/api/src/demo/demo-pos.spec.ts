import { pinProblem } from '../pos/pin';
import { type DemoPosContext, seedDemoPos } from './demo-pos';

describe('Demo satış ekranı', () => {
  it('etkin kuralları yazmadan önce aynı hesabın sahibine geçerli PIN tanımlar', async () => {
    const owner = { accountId: 'deneme', token: 'oturum' };
    const calls: string[] = [];
    const call: DemoPosContext['call'] = async <T>(session: typeof owner, method: string, path: string, body?: unknown) => {
      expect(session).toBe(owner);
      if (path === '/pos/me/pin') {
        expect(method).toBe('PUT');
        expect(pinProblem((body as { pin: string }).pin)).toBeNull();
        calls.push('PIN');
      }
      if (path === '/pos/ops/rules') {
        expect(method).toBe('PUT');
        expect(body).toMatchObject({ businessId: 'işletme', rules: [
          { action: 'LINE_VOID', enabled: true, threshold: 25_000 },
          { action: 'WASTE', enabled: true, threshold: 25_000 },
          { action: 'TICKET_CANCEL', enabled: true, threshold: 0 },
        ] });
        calls.push('kurallar');
      }
      if (path === '/roles') return [] as T;
      return { soldProducts: [], items: [], categories: [], settings: {} } as T;
    };
    await seedDemoPos({ call, owner, businessId: 'işletme', branchIds: [], log: jest.fn(), bump: jest.fn() });
    expect(calls).toEqual(['PIN', 'kurallar']);
  });
});
