/** Vardiyaya yazılan kişinin belgesi: kim listelenir, hangi gün, kim görür. */
import { addDays } from '../src/workforce/leave-terms';
import { Kisi, merkezKit, MerkezKit } from './merkez-kit';
import { istanbulDay } from './saat-kit';

const today = istanbulDay();
/** Yarın başlayan yedi gün: testin koştuğu haftanın gününe bağlı kalmasın. */
const from = addDays(today, 1);

describe('vardiya haftasında belgesi olmayan', () => {
  let k: MerkezKit;
  let dolan: Kisi;
  let eksik: Kisi;
  let tamam: Kisi;
  let oteki: Kisi;
  let mudur: Kisi;
  let hijyen: string;
  const gaps = async (p: { token: string }, branchId = k.A.branchId, weekStart = from) => (await k.api(p).get(`/personnel/documents/shift-gaps?branchId=${branchId}&weekStart=${weekStart}`).expect(200)).body.rows;
  /** `hour`: o günün dünya saatiyle saati (İstanbul üç saat ileride). */
  const shift = (p: Kisi, day: string, branchId = k.A.branchId, hour = '09') =>
    k.db.query(`INSERT INTO shifts (id, account_id, branch_id, membership_id, created_by_id, starts_at, ends_at, updated_at) SELECT gen_random_uuid(), $1, $2, id, user_id, $4::timestamp, $4::timestamp + interval '6 hours', now() FROM memberships WHERE id = $3`, [k.A.accountId, branchId, p.membershipId, `${day}T${hour}:00:00Z`]);

  beforeAll(async () => {
    k = await merkezKit('Vardiya Belgesi');
    dolan = await k.davet('Personel', 'Dolan Kişi', [{ branchId: k.A.branchId }]);
    eksik = await k.davet('Personel', 'Eksik Kişi', [{ branchId: k.A.branchId }]);
    tamam = await k.davet('Personel', 'Tamam Kişi', [{ branchId: k.A.branchId }]);
    oteki = await k.davet('Personel', 'Öteki Şube', [{ branchId: k.sube2 }]);
    mudur = await k.davet('Şube Müdürü', 'Müdür Merkez', [{ branchId: k.A.branchId }]);
    const type = async (name: string, required: boolean) => (await k.api(k.A).post('/personnel/document-types').send({ name, hasExpiry: true, warnDays: 30, required }).expect(201)).body.id as string;
    hijyen = await type('Hijyen belgesi', true);
    const ehliyet = await type('Ehliyet', false);
    const doc = (p: Kisi, typeId: string, expiresOn: string) => k.api(k.A).post(`/personnel/people/${p.membershipId}/documents`).send({ typeId, expiresOn }).expect(201);
    await doc(dolan, hijyen, addDays(from, 1));
    await doc(tamam, hijyen, addDays(from, 200));
    await doc(tamam, ehliyet, addDays(today, -5));
    for (const n of [1, 2, 4]) await shift(dolan, addDays(from, n));
    // Dünya saatiyle bir önceki gün 22.00, İstanbul'da ertesi gün 01.00.
    await shift(eksik, addDays(from, 2), k.A.branchId, '22');
    await shift(tamam, addDays(from, 1));
    await shift(oteki, addDays(from, 1), k.sube2);
  });
  afterAll(() => k.kapat());

  it('bittiği gün çalışan sayılmaz; gün şube saatine göredir; zorunlu olmayan belge ve geçerli belge gelmez', async () => {
    expect((await gaps(k.A)).map((r: any) => [r.personName, r.typeName, r.expiresOn, r.days])).toEqual([
      ['Dolan Kişi', 'Hijyen belgesi', addDays(from, 1), [addDays(from, 2), addDays(from, 4)]],
      ['Eksik Kişi', 'Hijyen belgesi', null, [addDays(from, 3)]],
    ]);
    expect((await gaps(k.A, k.sube2)).map((r: any) => r.personName)).toEqual(['Öteki Şube']);
    expect(await gaps(k.A, k.A.branchId, addDays(from, -14))).toEqual([]);
  });

  it('takip listesi belgesiz çalışacağı ilk günü söyler', async () => {
    const rows = (await k.api(k.A).get('/personnel/documents/tracking?status=ALL').expect(200)).body.rows;
    const of = (name: string, type: string) => rows.find((r: any) => r.personName === name && r.typeName === type)?.uncoveredShiftOn;
    expect(of('Dolan Kişi', 'Hijyen belgesi')).toBe(addDays(from, 2));
    expect(of('Eksik Kişi', 'Hijyen belgesi')).toBe(addDays(from, 3));
    expect(of('Tamam Kişi', 'Hijyen belgesi')).toBeNull();
    expect(of('Tamam Kişi', 'Ehliyet')).toBe(addDays(from, 1));
  });

  it('şube müdürü yalnız kendi şubesinin kişisini görür; çalışan ve başka hesap göremez', async () => {
    expect((await gaps(mudur)).map((r: any) => r.personName)).toEqual(['Dolan Kişi', 'Eksik Kişi']);
    expect(await gaps(mudur, k.sube2)).toEqual([]);
    await k.api(dolan).get(`/personnel/documents/shift-gaps?branchId=${k.A.branchId}&weekStart=${from}`).expect(403);
    expect((await k.api(k.B, k.B).get(`/personnel/documents/shift-gaps?branchId=${k.A.branchId}&weekStart=${from}`).expect(200)).body.rows).toEqual([]);
    await k.api(k.A).get(`/personnel/documents/shift-gaps?branchId=${k.A.branchId}&weekStart=2027-02-31`).expect(400);
  });
});
