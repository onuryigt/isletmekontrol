import { chainOrigins, remainingChain, remainingPaymentKey, restDiffKey } from './pay-chain';

describe('ödeme kimliği zinciri', () => {
  it('türetilen her kimlik asıl kimliğe geri bağlanır; sayaç taşsa ve asıl kimlik hangi sürümde olsa da', () => {
    for (const id of ['3f2b8c1e-5d4a-4b6c-9e7f-0a1b2c3d4e5f', '3f2b8c1e-5d4a-7b6c-9e7f-ffffffffffff', '3F2B8C1E-5D4A-8B6C-9E7F-00000000000A']) {
      const chain = remainingChain(id);
      expect(chain).toHaveLength(16);
      expect(chain[0]).toBe(remainingPaymentKey(id.toLowerCase()));
      for (const key of chain) expect(chainOrigins(key)).toContain(id.toLowerCase());
      // Yakındaki önce: bir önceki halka ilk sıradaki sayaçtadır.
      expect(chainOrigins(chain[1]).slice(0, 16)).toContain(chain[0]);
      expect(chainOrigins(remainingPaymentKey(chain[15])!)).not.toContain(id.toLowerCase());
    }
  });

  it('türetilmemiş kimliğin öncesi yoktur; kalan farkın anahtarı harf büyüklüğünden etkilenmez', () => {
    expect(chainOrigins('3f2b8c1e-5d4a-4b6c-9e7f-0a1b2c3d4e5f')).toEqual([]);
    expect(chainOrigins('gecersiz')).toEqual([]);
    expect(restDiffKey('3F2B8C1E-5D4A-4B6C-9E7F-0A1B2C3D4E5F')).toBe(restDiffKey('3f2b8c1e-5d4a-4b6c-9e7f-0a1b2c3d4e5f'));
  });
});
