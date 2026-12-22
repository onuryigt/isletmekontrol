/**
 * k5-kapanis (78): tek kayıt araçlarının metin eşleşmesi ve bağlantı süzgeci.
 * - fiş/fatura ancak metinde numara varsa, cari ancak ad kalınca eşleşir;
 *   eski genel sorular (vadesi geçen faturalar, cari borçları) eski araçta kalır;
 * - araç sonucu tek kayda bağlanır; şubesi kapsam dışı kayda bağlantı verilmez.
 */
import { Access, AccessInput } from '../access/access';
import { matchTool, TOOL_CATALOG, toolQuery } from './catalog';
import { AiToolsService } from './tools';

const BIZ = 'aaaaaaaa-0000-4000-8000-000000000001';
const BRANCH_A = 'bbbbbbbb-0000-4000-8000-00000000000a';
const BRANCH_B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const INV_A = 'cccccccc-0000-4000-8000-00000000000a';
const INV_B = 'cccccccc-0000-4000-8000-00000000000b';
const PARTY = 'dddddddd-0000-4000-8000-000000000001';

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
const make = (permissions: AccessInput['permissions']) => new Access({ ...base, permissions });

describe('k5-kapanis · tek kayıt araçları: metin', () => {
  it('fiş ve fatura numarası, cari adı çıkarılır', () => {
    expect(matchTool('1234 numaralı fiş')).toBe('find_sale');
    expect(toolQuery('find_sale', '1234 numaralı fiş')).toBe('1234');
    expect(matchTool("A-77'li adisyonu göster")).toBe('find_sale');
    expect(toolQuery('find_sale', "A-77'li adisyonu göster")).toBe('A-77');
    expect(matchTool('ABC2026000000123 numaralı fatura')).toBe('find_invoice');
    expect(toolQuery('find_invoice', 'ABC2026000000123 numaralı fatura?')).toBe('ABC2026000000123');
    expect(matchTool('Hal Sebze carisinin bakiyesi nedir')).toBe('find_party');
    expect(toolQuery('find_party', "Hal Sebze'nin cari kartını göster")).toBe('Hal Sebze');
  });

  it('numara ya da ad yoksa eski araç (davranış değişmez)', () => {
    expect(matchTool('Vadesi geçen faturalar ne kadar?')).toBe('overdue_invoices');
    expect(matchTool('fatura borçlarımız')).toBe('overdue_invoices');
    expect(matchTool('cari borçları ne kadar')).toBe('overdue_invoices');
    expect(matchTool('fişler')).toBeNull();
    // Tarih numara sayılmaz.
    expect(toolQuery('find_sale', '12.05 tarihli fiş')).toBe('');
    for (const t of TOOL_CATALOG) expect(matchTool(t.question)).toBe(t.key);
  });
});

describe('k5-kapanis · tek kayıt araçları: bağlantı', () => {
  const invoices = {
    list: jest.fn(async () => ({
      items: [
        { id: INV_A, branchId: BRANCH_A, branchName: 'Merkez', documentNo: 'F-1', kind: 'PURCHASE', kindLabel: 'Alış faturası', partyName: 'Hal', documentDate: '2026-12-01', dueDate: null, grandTotal: 1000, open: 1000, status: 'APPROVED', statusLabel: 'Onaylı' },
        // Hatalı bir servis başka şubenin belgesini döndürse bile bağlantı verilmez.
        { id: INV_B, branchId: BRANCH_B, branchName: 'Kadıköy', documentNo: 'F-1', kind: 'PURCHASE', kindLabel: 'Alış faturası', partyName: 'Hal', documentDate: '2026-12-01', dueDate: null, grandTotal: 1000, open: 0, status: 'APPROVED', statusLabel: 'Onaylı' },
      ],
    })),
  };
  const parties = {
    list: jest.fn(async () => ({ partialScope: true, items: [{ id: PARTY, name: 'Hal Sebze', businessName: 'Kafe', payable: 1000, receivable: 0, overduePayable: 0, overdueReceivable: 0 }] })),
  };
  const db = {
    run: async (_a: unknown, fn: (tx: unknown) => unknown) =>
      fn({ business: { findMany: async () => [{ id: BIZ, currency: 'TRY' }] }, branch: { findMany: async () => [{ id: BRANCH_A, businessId: BIZ }, { id: BRANCH_B, businessId: BIZ }] } }),
  };
  const tools = new AiToolsService(db as never, {} as never, {} as never, {} as never, {} as never, {} as never, {} as never, invoices as never, parties as never, {} as never);

  it('fatura: yalnız kapsamdaki şubenin belgesine ?belge= bağlantısı', async () => {
    const mgr = make([{ permission: 'FINANCE_VIEW', scope: 'BRANCH' }]);
    const r = await tools.run('find_invoice', mgr, new Date(), { q: 'F-1' });
    expect(invoices.list).toHaveBeenCalledWith(mgr, { q: 'F-1' });
    expect(r.sources.filter((s) => 'kind' in s)).toEqual([{ label: 'F-1', path: `/panel/finans/faturalar?belge=${INV_A}`, kind: 'invoice', id: INV_A }]);
  });

  it('cari: ayrıntı rotası; bakiye kısmi kapsam uyarısı', async () => {
    const r = await tools.run('find_party', make([{ permission: 'FINANCE_VIEW', scope: 'BRANCH' }]), new Date(), { q: 'Hal' });
    expect(r.text).toContain('görebildiğiniz şubelerin');
    expect(r.sources).toContainEqual({ label: 'Hal Sebze', path: `/panel/finans/cariler/${PARTY}`, kind: 'party', id: PARTY });
  });

  it('yetkisiz: araç çalışmaz, servis çağrılmaz', async () => {
    invoices.list.mockClear();
    const r = await tools.run('find_invoice', make([{ permission: 'AI_USE', scope: 'BRANCH' }]), new Date(), { q: 'F-1' });
    expect(r.denied).toBe(true);
    expect(r.sources).toEqual([]);
    expect(invoices.list).not.toHaveBeenCalled();
  });

  it('boş arama: soru sorulur, servis çağrılmaz', async () => {
    invoices.list.mockClear();
    const r = await tools.run('find_invoice', make([{ permission: 'FINANCE_VIEW', scope: 'ACCOUNT' }]), new Date(), { q: '  ' });
    expect(r.text).toContain('Hangi faturayı');
    expect(invoices.list).not.toHaveBeenCalled();
  });
});
