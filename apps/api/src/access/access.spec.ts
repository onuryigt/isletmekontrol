import { Access, AccessInput, anyBranchWhere } from './access';
import { PERMISSIONS } from './permissions';

const base: AccessInput = {
  userId: 'u',
  accountId: 'acc',
  membershipId: 'm',
  roleId: 'r',
  isOwner: false,
  permissions: [],
  unitBusinessIds: [],
  unitBranches: [],
};

const make = (over: Partial<AccessInput>) => new Access({ ...base, ...over });

describe('Access', () => {
  it('varsayılan kapalı: rolde olmayan izin yok', () => {
    const a = make({});
    expect(a.has('BRANCH_VIEW')).toBe(false);
    expect(a.coversBusiness('BUSINESS_VIEW', 'b1')).toBe(false);
    expect(a.branchWhere('BRANCH_VIEW')).toBeNull();
    expect(a.visibleBusinessIds('BUSINESS_VIEW')).toBeNull();
  });

  it('süzgeçlerden biri bütün hesapsa birleşim de bütün hesaptır', () => {
    const narrow = { businessId: { in: ['b1'] } };
    expect(anyBranchWhere([{}, narrow])).toEqual({});
    expect(anyBranchWhere([narrow, {}])).toEqual({});
    expect(anyBranchWhere([narrow])).toEqual({ OR: [narrow] });
    // Hiç süzgeç yoksa hiçbir şube eşleşmez.
    expect(anyBranchWhere([])).toEqual({ OR: [] });
  });

  it('hesap kapsamı her şeyi kapsar', () => {
    const a = make({ permissions: [{ permission: 'BRANCH_UPDATE', scope: 'ACCOUNT' }] });
    expect(a.coversBranch('BRANCH_UPDATE', { id: 'x', businessId: 'y' })).toBe(true);
    expect(a.branchWhere('BRANCH_UPDATE')).toEqual({});
  });

  it('tek işletmeye daraltılan sahip: öteki işletme, hesap düzeyi izinler ve sahiplik düşer', () => {
    const owner = make({ isOwner: true, permissions: PERMISSIONS.map((p) => ({ permission: p.key, scope: 'ACCOUNT' as const })) });
    const a = owner.withinBusiness('b1', 'gorusme', new Set(['AI_USE']));
    expect([a.isOwner, a.userId, a.membershipId]).toEqual([false, 'gorusme', 'gorusme']);
    expect([a.coversBusiness('BUSINESS_VIEW', 'b1'), a.coversBusiness('BUSINESS_VIEW', 'b2')]).toEqual([true, false]);
    expect([a.coversBranch('BRANCH_VIEW', { id: 'x', businessId: 'b1' }), a.coversBranch('BRANCH_VIEW', { id: 'y', businessId: 'b2' })]).toEqual([true, false]);
    for (const key of ['ROLE_MANAGE', 'ACCOUNT_MANAGE', 'BUSINESS_CREATE', 'AI_USE']) expect(a.has(key)).toBe(false);
    expect(Object.values(a.permissionMap())).not.toContain('ACCOUNT');
    // Sahipte bulunmayan izin (kapalı modül, rol) daraltmayla gelmez.
    expect(make({}).withinBusiness('b1', 'g', new Set()).permissionMap()).toEqual({});
  });

  it('işletme kapsamı yalnızca üyenin işletmelerini kapsar', () => {
    const a = make({
      permissions: [{ permission: 'BRANCH_UPDATE', scope: 'BUSINESS' }],
      unitBusinessIds: ['b1'],
    });
    expect(a.coversBranch('BRANCH_UPDATE', { id: 's1', businessId: 'b1' })).toBe(true);
    expect(a.coversBranch('BRANCH_UPDATE', { id: 's2', businessId: 'b2' })).toBe(false);
    expect(a.coversBusiness('BRANCH_UPDATE', 'b1')).toBe(true);
  });

  it('şubeye bağlı biri işletme kapsamında o şubenin işletmesini kapsar', () => {
    const a = make({
      permissions: [{ permission: 'MEMBER_VIEW', scope: 'BUSINESS' }],
      unitBranches: [{ branchId: 's1', businessId: 'b1' }],
    });
    expect(a.coversBranch('MEMBER_VIEW', { id: 's9', businessId: 'b1' })).toBe(true);
  });

  it('şube kapsamı yalnızca üyenin şubelerini kapsar, işletmenin tamamını kapsamaz', () => {
    const a = make({
      permissions: [{ permission: 'BRANCH_UPDATE', scope: 'BRANCH' }],
      unitBranches: [{ branchId: 's1', businessId: 'b1' }],
    });
    expect(a.coversBranch('BRANCH_UPDATE', { id: 's1', businessId: 'b1' })).toBe(true);
    expect(a.coversBranch('BRANCH_UPDATE', { id: 's2', businessId: 'b1' })).toBe(false);
    expect(a.coversBusiness('BRANCH_UPDATE', 'b1')).toBe(false);
  });

  it('kendi kaydı kapsamı hiçbir birimi kapsamaz', () => {
    const a = make({
      permissions: [{ permission: 'ATTENDANCE_VIEW', scope: 'OWN' }],
      unitBranches: [{ branchId: 's1', businessId: 'b1' }],
    });
    expect(a.has('ATTENDANCE_VIEW')).toBe(true);
    expect(a.coversBranch('ATTENDANCE_VIEW', { id: 's1', businessId: 'b1' })).toBe(false);
  });

  it('dar kapsamda kişi çalıştığı işletmeleri görür', () => {
    const a = make({
      permissions: [{ permission: 'BUSINESS_VIEW', scope: 'BRANCH' }],
      unitBranches: [{ branchId: 's1', businessId: 'b1' }],
    });
    expect(a.visibleBusinessIds('BUSINESS_VIEW')).toEqual(['b1']);
  });

  it('aynı izin iki kez gelirse geniş kapsam geçerli', () => {
    const a = make({
      permissions: [
        { permission: 'MEMBER_VIEW', scope: 'BRANCH' },
        { permission: 'MEMBER_VIEW', scope: 'BUSINESS' },
      ],
    });
    expect(a.scopeOf('MEMBER_VIEW')).toBe('BUSINESS');
  });

  describe('canGrant (yetki yükseltme koruması)', () => {
    it('şubede verme: izin o şubede kendisinde yoksa verilemez', () => {
      const there = { id: 'yeni', businessId: 'b1' };
      const a = make({
        permissions: [{ permission: 'POS_SELL', scope: 'BUSINESS' }, { permission: 'FINANCE_VIEW', scope: 'BRANCH' }, { permission: 'SHIFT_VIEW', scope: 'BRANCH' }],
        unitBranches: [{ branchId: 'eski', businessId: 'b1' }],
      });
      expect(a.canGrantAt([{ permission: 'POS_SELL', scope: 'BRANCH' }, { permission: 'SHIFT_VIEW', scope: 'OWN' }], there)).toBe(true);
      expect(a.canGrant([{ permission: 'FINANCE_VIEW', scope: 'BRANCH' }])).toBe(true);
      expect(a.canGrantAt([{ permission: 'FINANCE_VIEW', scope: 'BRANCH' }], there)).toBe(false);
      expect(a.canGrantAt([{ permission: 'FINANCE_VIEW', scope: 'BRANCH' }], { id: 'eski', businessId: 'b1' })).toBe(true);
      expect(a.canGrantAt([{ permission: 'POS_SELL', scope: 'BRANCH' }], { id: 'x', businessId: 'b2' })).toBe(false);
      expect(a.canGrantAt([{ permission: 'POS_SELL', scope: 'ACCOUNT' }], there)).toBe(false);
      expect(make({ isOwner: true }).canGrantAt([{ permission: 'ROLE_MANAGE', scope: 'ACCOUNT' }], there)).toBe(true);
    });

    const manager = make({
      permissions: [
        { permission: 'MEMBER_VIEW', scope: 'BRANCH' },
        { permission: 'SHIFT_VIEW', scope: 'BRANCH' },
      ],
    });
    it('sahip olunan izni aynı veya dar kapsamla verebilir', () => {
      expect(manager.canGrant([{ permission: 'SHIFT_VIEW', scope: 'OWN' }])).toBe(true);
      expect(manager.canGrant([{ permission: 'SHIFT_VIEW', scope: 'BRANCH' }])).toBe(true);
    });
    it('daha geniş kapsam veya sahip olunmayan izin veremez', () => {
      expect(manager.canGrant([{ permission: 'SHIFT_VIEW', scope: 'BUSINESS' }])).toBe(false);
      expect(manager.canGrant([{ permission: 'ROLE_MANAGE', scope: 'ACCOUNT' }])).toBe(false);
    });
    it('hesap sahibi her şeyi verebilir', () => {
      expect(make({ isOwner: true }).canGrant([{ permission: 'ROLE_MANAGE', scope: 'ACCOUNT' }])).toBe(true);
    });
  });
});
