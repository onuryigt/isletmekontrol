import { pinProblem, pinVersion, signStaffSession, verifyStaffSession } from './pin';

describe('POS PIN ve personel oturumu', () => {
  beforeAll(() => {
    process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-1234';
  });

  it('PIN kuralları', () => {
    expect(pinProblem('2580')).toBeNull();
    expect(pinProblem('914273')).toBeNull();
    expect(pinProblem('123')).toMatch(/4 ile 6/);
    expect(pinProblem('1234567')).toMatch(/4 ile 6/);
    expect(pinProblem('12a4')).toMatch(/rakam/);
    expect(pinProblem('0000')).toMatch(/aynı rakam/);
    expect(pinProblem('1234')).toMatch(/ardışık/);
    expect(pinProblem('9876')).toMatch(/ardışık/);
    expect(pinProblem('7890')).toMatch(/ardışık/);
  });

  it('oturum jetonu imzalı ve süreli', () => {
    const now = Date.now();
    const t = signStaffSession({ a: 'acc', t: 'term', m: 'mem', v: pinVersion('h1'), exp: now + 1000 });
    expect(verifyStaffSession(t, now)).toMatchObject({ a: 'acc', t: 'term', m: 'mem' });
    expect(verifyStaffSession(t, now + 2000)).toBeNull();
    const [head, sig] = t.split('.');
    const forged = `${head.slice(0, -2)}xx.${sig}`;
    expect(verifyStaffSession(forged, now)).toBeNull();
    expect(verifyStaffSession('pss_abc', now)).toBeNull();
    expect(verifyStaffSession(undefined, now)).toBeNull();
  });

  it('PIN değişince sürüm değişir', () => {
    expect(pinVersion('a')).not.toBe(pinVersion('b'));
  });
});
