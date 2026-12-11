import { hashPassword, verifyPassword } from './password';

describe('parola özeti', () => {
  it('doğru parolayı kabul eder, yanlışı reddeder', async () => {
    const h = await hashPassword('gizli-parola-123');
    expect(h.startsWith('scrypt$')).toBe(true);
    await expect(verifyPassword('gizli-parola-123', h)).resolves.toBe(true);
    await expect(verifyPassword('yanlis', h)).resolves.toBe(false);
  });

  it('aynı parola için farklı özet üretir (tuz)', async () => {
    expect(await hashPassword('x-12345678')).not.toEqual(await hashPassword('x-12345678'));
  });

  it('bozuk özeti reddeder', async () => {
    await expect(verifyPassword('a', 'bozuk')).resolves.toBe(false);
  });
});
