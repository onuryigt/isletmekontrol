/** Personel maliyeti hedefi: kim yazar, kim görür, kaldırma, kayıt izi. */
import { addDays } from '../src/workforce/availability';
import { mondayOf } from '../src/workforce/shift-template';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const week = mondayOf(addDays(istanbulDay(), 7));

describe('personel maliyeti hedefi', () => {
  let k: MerkezKit;
  let mudur: Kisi;
  let calisan: Kisi;
  const put = (p: { token: string }, targetPct: unknown, branchId = k.A.branchId, account = k.A) => k.api(p, account).put('/shifts/labor-target').send({ branchId, targetPct });
  const seen = async (p: { token: string }, branchId = k.A.branchId) => (await k.api(p).get(`/shifts/week-summary?branchId=${branchId}&weekStart=${week}`).expect(200)).body;

  beforeAll(async () => {
    k = await merkezKit('Maliyet Hedefi');
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    calisan = await k.davet('Personel', 'Çalışan Bir', [{ branchId: k.A.branchId }]);
  });
  afterAll(() => k.kapat());

  it('yazılır, değişir, kalkar; aynı değer yeniden iz bırakmaz; öteki şubeye geçmez', async () => {
    expect((await seen(k.A)).laborTargetPct).toBeNull();
    expect((await put(k.A, 30).expect(200)).body).toEqual({ branchId: k.A.branchId, targetPct: 30 });
    await put(k.A, 30).expect(200);
    await put(k.A, 27).expect(200);
    expect((await seen(k.A)).laborTargetPct).toBe(27);
    expect((await seen(k.A, k.sube2)).laborTargetPct).toBeNull();
    await put(k.A, null).expect(200);
    expect((await seen(k.A)).laborTargetPct).toBeNull();
    expect((await k.izler('shift.labor_target_saved')).map((i) => [(i.meta as any).from, (i.meta as any).to])).toEqual(expect.arrayContaining([[null, 30], [30, 27], [27, null]]));
    expect(await k.izler('shift.labor_target_saved')).toHaveLength(3);
  });

  it('geçersiz değer, çalışan, başka şube ve başka hesap yazamaz', async () => {
    for (const bad of [0, 100, 12.5, '30', undefined]) await put(k.A, bad).expect(400);
    await put(calisan, 30).expect(403);
    await put(mudur, 30, k.sube2).expect(404);
    await put(k.B, 30, k.A.branchId, k.B).expect(404);
  });

  it('ücretleri göremeyen yönetici hedefi görmez ve yazamaz', async () => {
    await put(k.A, 30).expect(200);
    const s = await seen(mudur);
    if (s.costVisible && s.salesVisible) expect(s.laborTargetPct).toBe(30);
    await k.db.query(`DELETE FROM role_permissions WHERE permission = 'PAYROLL_VIEW' AND role_id = (SELECT role_id FROM memberships WHERE id = $1)`, [mudur.membershipId]);
    expect(await seen(mudur)).toMatchObject({ costVisible: false, laborTargetPct: null });
    await put(mudur, 20).expect(403);
  });
});
