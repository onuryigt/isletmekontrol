/** İşten ayrılma: kim sayılır, şube satırları, kim görür. */
import { addDays } from '../src/workforce/leave-terms';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const today = istanbulDay();

describe('işten ayrılma', () => {
  let k: MerkezKit;
  let calisan: Kisi;
  let mudur: Kisi;
  const report = async (p: { token: string }, q = '', account = k.A) => (await k.api(p, account).get(`/personnel/turnover${q}`).expect(200)).body;

  beforeAll(async () => {
    k = await merkezKit('İşten Ayrılma');
    const kisi = async (ad: string, branchId: string, hiredAgo: number, leftAgo?: number, reason = 'RESIGNED') => {
      const p = await k.davet('Personel', ad, [{ branchId }]);
      await k.db.query('UPDATE memberships SET hired_on = $2::date WHERE id = $1', [p.membershipId, addDays(today, -hiredAgo)]);
      if (leftAgo !== undefined) await k.api(k.A).post(`/personnel/people/${p.membershipId}/departure`).send({ leftOn: addDays(today, -leftAgo), reason }).expect((r) => { if (r.status >= 300) throw new Error(JSON.stringify(r.body)); });
      return p;
    };
    calisan = await kisi('Çalışan Bir', k.A.branchId, 700);
    for (let i = 0; i < 4; i += 1) await kisi(`Çalışan ${i}`, k.A.branchId, 700);
    await kisi('Erken Giden', k.A.branchId, 60, 10);
    await kisi('Uzun Kalan', k.A.branchId, 700, 100, 'DISMISSED');
    await kisi('Öteki Giden', k.sube2, 300, 50);
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    await k.db.query('UPDATE memberships SET hired_on = $2::date WHERE id = $1', [mudur.membershipId, addDays(today, -700)]);
    // Hesap iki yılı aşkın süredir kayıt tutuyor olsun.
    await k.db.query('UPDATE memberships SET created_at = $2::date WHERE account_id = $1 AND role_id IN (SELECT id FROM roles WHERE is_owner)', [k.A.accountId, addDays(today, -800)]);
  });
  afterAll(() => k.kapat());

  it('hesap eski olsa da personeli yeni girildiyse dönem o günden başlar', async () => {
    expect(await report(k.A)).toMatchObject({ from: today, months: 1, rate: null, previous: null });
    await k.db.query('UPDATE memberships SET created_at = $2::date WHERE account_id = $1', [k.A.accountId, addDays(today, -800)]);
  });

  it('ayrılan, oran, neden ve kalış süresi; şube satırları; kişi adı dönmez', async () => {
    const d = await report(k.A);
    expect(d).toMatchObject({ to: today, months: 12, left: 3, reasons: [{ reason: 'RESIGNED', count: 2 }, { reason: 'DISMISSED', count: 1 }], stay: { early: 1, firstYear: 1, longer: 1, unknown: 0 }, previous: { left: 0 } });
    expect(d.rate).toBeGreaterThan(30);
    expect(d.branches.map((b: any) => [b.branchName, b.left, b.early])).toEqual([[expect.any(String), 2, 1], ['Kadıköy', 1, 0]]);
    expect(JSON.stringify(d)).not.toContain('Giden');
    expect((await report(k.A, `?branchId=${k.sube2}`)).left).toBe(1);
  });

  it('şube müdürü yalnız kendi şubesini görür; çalışan göremez; başka hesap karışmaz', async () => {
    const d = await report(mudur);
    expect([d.left, d.branches.length]).toEqual([2, 1]);
    await k.api(calisan).get('/personnel/turnover').expect(403);
    expect((await report(k.B, '', k.B)).left).toBe(0);
  });
});
