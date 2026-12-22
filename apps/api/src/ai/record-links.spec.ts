/**
 * k4-sadakat (78): asistan kaynağı tek kayda iner.
 * - kayıt kaynağı o kaydın ayrıntı yolunu taşır;
 * - açma izni (ya da modülü) olmayan kullanıcıya bağlantı verilmez;
 * - kimliği aracın ham çıktısında geçmeyen (uydurma) kayıt düşer.
 */
import { Access, AccessInput } from '../access/access';
import { MODULE_KEYS } from '../modules/modules';
import { applyCitations, numberSources } from './citations';
import { canOpenRecord, idsIn, recordSources, ToolRecord } from './record-links';
import { AiToolsService } from './tools';

const BIZ = 'aaaaaaaa-0000-4000-8000-000000000001';
const BRANCH_A = 'bbbbbbbb-0000-4000-8000-00000000000a';
const BRANCH_B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const AYSE = 'cccccccc-0000-4000-8000-000000000001';
const MEHMET = 'cccccccc-0000-4000-8000-000000000002';
const SUT = 'dddddddd-0000-4000-8000-000000000001';
const MADE_UP = 'eeeeeeee-0000-4000-8000-000000000009';

const base: AccessInput = {
  userId: 'u1',
  accountId: 'acc1',
  membershipId: 'm1',
  roleId: 'r1',
  isOwner: false,
  permissions: [],
  unitBusinessIds: [],
  unitBranches: [{ branchId: BRANCH_A, businessId: BIZ }],
};
const make = (permissions: AccessInput['permissions'], over: Partial<AccessInput> = {}) => new Access({ ...base, permissions, ...over });

const owner = make([
  { permission: 'MEMBER_VIEW', scope: 'ACCOUNT' },
  { permission: 'STOCK_VIEW', scope: 'ACCOUNT' },
  { permission: 'SALES_VIEW', scope: 'ACCOUNT' },
  { permission: 'FINANCE_VIEW', scope: 'ACCOUNT' },
]);

const person = (id: string, label: string, branch = BRANCH_A): ToolRecord => ({ kind: 'person', id, label, branch: { id: branch, businessId: BIZ } });

describe('k4-sadakat 78: asistan kayıt kaynakları', () => {
  it('her kayıt türü kendi ayrıntı yoluna gider', () => {
    const recs: ToolRecord[] = [
      person(AYSE, 'Ayşe'),
      { kind: 'stockProduct', id: SUT, label: 'Süt' },
      { kind: 'sale', id: MEHMET, label: 'Masa 4' },
      { kind: 'invoice', id: MADE_UP, label: 'A-12' },
    ];
    const out = recordSources(owner, recs, { ids: [AYSE, SUT, MEHMET, MADE_UP] });
    expect(out.map((s) => s.path)).toEqual([
      `/panel/kisiler/${AYSE}`,
      `/panel/stok/urunler/${SUT}`,
      `/panel/fisler?fis=${MEHMET}`,
      `/panel/finans/faturalar?belge=${MADE_UP}`,
    ]);
    expect(out[0]).toEqual({ label: 'Ayşe', path: `/panel/kisiler/${AYSE}`, kind: 'person', id: AYSE });
  });

  it('kimliği araç çıktısında olmayan kayıt düşer', () => {
    const out = recordSources(owner, [person(AYSE, 'Ayşe'), person(MADE_UP, 'Uydurma')], { late: [{ membershipId: AYSE }] });
    expect(out.map((s) => s.id)).toEqual([AYSE]);
    expect(idsIn({ a: [{ b: AYSE.toUpperCase() }], c: 'kimlik değil' })).toEqual(new Set([AYSE]));
  });

  it('izni olmayan kullanıcıya bağlantı verilmez', () => {
    const noMember = make([{ permission: 'STOCK_VIEW', scope: 'ACCOUNT' }]);
    const out = recordSources(noMember, [person(AYSE, 'Ayşe'), { kind: 'stockProduct', id: SUT, label: 'Süt' }], [AYSE, SUT]);
    expect(out.map((s) => s.kind)).toEqual(['stockProduct']);
    expect(canOpenRecord(noMember, { kind: 'invoice' })).toBe(false);
  });

  it('modülü kapalıysa izin rolde olsa da bağlantı verilmez', () => {
    const stockOff = make([{ permission: 'STOCK_VIEW', scope: 'ACCOUNT' }], { modules: MODULE_KEYS.filter((k) => k !== 'STOCK') });
    expect(recordSources(stockOff, [{ kind: 'stockProduct', id: SUT, label: 'Süt' }], [SUT])).toEqual([]);
  });

  it('şube kapsamlı izin yalnız kendi şubesindeki kayda bağlantı verir', () => {
    const branchOnly = make([{ permission: 'MEMBER_VIEW', scope: 'BRANCH' }]);
    const out = recordSources(branchOnly, [person(AYSE, 'Ayşe', BRANCH_A), person(MEHMET, 'Mehmet', BRANCH_B)], [AYSE, MEHMET]);
    expect(out.map((s) => s.id)).toEqual([AYSE]);
  });

  it('aynı kayıt bir kez, en çok sınır kadar gösterilir; geçersiz kimlik düşer', () => {
    const many = Array.from({ length: 12 }, (_, i) => person(`cccccccc-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`, `K${i}`));
    const out = recordSources(owner, [person(AYSE, 'Ayşe'), person(AYSE, 'Ayşe'), { kind: 'person', id: '../../x', label: 'x' }, ...many], [AYSE, ...many.map((m) => m.id)]);
    expect(out[0].id).toBe(AYSE);
    expect(out).toHaveLength(8);
  });

  it('model kayda yalnız numaralı imle atıf yapabilir; listede olmayan im silinir', () => {
    const numbered = numberSources([{ label: 'Geç kalanlar', path: '/panel/gec-kalanlar' }, ...recordSources(owner, [person(AYSE, 'Ayşe')], [AYSE])]);
    const cited = applyCitations(`Ayşe geç kaldı [K2]. Mehmet de [K7] /panel/kisiler/${MADE_UP}`, numbered.sources);
    expect(cited.text).not.toContain('[K7]');
    expect(cited.sources.find((s) => s.ref === 'K2')).toMatchObject({ cited: true, kind: 'person', path: `/panel/kisiler/${AYSE}` });
    expect(cited.sources.some((s) => s.path.includes(MADE_UP))).toBe(false);
  });
});

describe('k4-sadakat 78: araç yanıtı kayıt kaynağı taşır', () => {
  const now = new Date('2026-12-21T09:00:00Z');
  const shifts = [
    { membershipId: AYSE, personName: 'Ayşe', branchId: BRANCH_A, branchName: 'Merkez', startsAt: now.toISOString(), endsAt: now.toISOString(), lateMinutes: 20, state: 'WORKING', firstClockIn: now.toISOString() },
    { membershipId: MEHMET, personName: 'Mehmet', branchId: BRANCH_B, branchName: 'Kadıköy', startsAt: now.toISOString(), endsAt: now.toISOString(), lateMinutes: 0, state: 'NOT_ARRIVED', firstClockIn: null },
  ];
  const db = { run: async (_a: unknown, fn: (tx: unknown) => unknown) => fn({ branch: { findMany: async () => [{ id: BRANCH_A, businessId: BIZ }, { id: BRANCH_B, businessId: BIZ }] } }) };
  const team = { team: async () => ({ timeZone: 'Europe/Istanbul', day: '2026-12-21', shifts, unplanned: [] }) };
  const tools = new AiToolsService(db as never, team as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never);

  it('geç kalanlar: kişi kayıtları izne göre bağlanır', async () => {
    const r = await tools.run('late_today', make([{ permission: 'ATTENDANCE_VIEW', scope: 'ACCOUNT' }, { permission: 'MEMBER_VIEW', scope: 'ACCOUNT' }]), now);
    expect(r.sources.filter((s) => (s as { kind?: string }).kind === 'person').map((s) => s.path)).toEqual([`/panel/kisiler/${AYSE}`, `/panel/kisiler/${MEHMET}`]);
    expect(r).not.toHaveProperty('records');
  });

  it('kişileri göremeyen yönetici sayfa kaynağını alır, kayıt bağlantısını almaz', async () => {
    const r = await tools.run('late_today', make([{ permission: 'ATTENDANCE_VIEW', scope: 'ACCOUNT' }]), now);
    expect(r.sources.map((s) => s.path)).toEqual(['/panel/gec-kalanlar', '/panel']);
  });

  it('şube kapsamlı kişi izni yalnız kendi şubesinin kişisine bağlantı verir', async () => {
    const r = await tools.run('late_today', make([{ permission: 'ATTENDANCE_VIEW', scope: 'ACCOUNT' }, { permission: 'MEMBER_VIEW', scope: 'BRANCH' }]), now);
    expect(r.sources.filter((s) => (s as { kind?: string }).kind).map((s) => s.path)).toEqual([`/panel/kisiler/${AYSE}`]);
  });
});
