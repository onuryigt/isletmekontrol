import { Access } from '../access/access';
import { PERMISSIONS } from '../access/permissions';
import { enabledModules, getModule, isModuleKey, MODULES, moduleOfPermission } from './modules';

describe('modül kaydı', () => {
  it('satış ve kasa modülü varsayılan kapalı ve satış izinlerini kapsar', () => {
    expect(getModule('SALES')).toMatchObject({ defaultEnabled: false, permissions: ['SALES_VIEW', 'SALES_MANAGE'] });
    expect(moduleOfPermission('SALES_VIEW')).toBe('SALES');
    expect(moduleOfPermission('PAYROLL_VIEW')).toBeUndefined();
    expect(isModuleKey('SALES')).toBe(true);
    expect(isModuleKey('sales')).toBe(false);
  });

  it('prim ve hedef modülü varsayılan kapalı ve prim izinlerini kapsar', () => {
    expect(getModule('BONUS')).toMatchObject({ defaultEnabled: false, permissions: ['BONUS_SELF', 'BONUS_MANAGE'] });
    expect(moduleOfPermission('BONUS_SELF')).toBe('BONUS');
    expect(enabledModules([{ module: 'BONUS', enabled: true }])).toEqual(['BONUS']);
  });

  it('kasa bağlantı merkezi modülü varsayılan kapalı ve kendi iznini kapsar', () => {
    expect(getModule('POS_HUB')).toMatchObject({ defaultEnabled: false, permissions: ['POS_HUB_MANAGE'] });
    expect(moduleOfPermission('POS_HUB_MANAGE')).toBe('POS_HUB');
  });

  it('modüllerin izinleri kayıtlı izinler ve bir izin tek modüle bağlı', () => {
    const known = new Set<string>(PERMISSIONS.map((p) => p.key));
    const all = MODULES.flatMap((m) => [...m.permissions]);
    expect(all.filter((p) => !known.has(p))).toEqual([]);
    expect(new Set(all).size).toBe(all.length);
  });

  it('kaydı olmayan modül varsayılanı alır, bilinmeyen kayıt yok sayılır', () => {
    expect(enabledModules([])).toEqual([]);
    expect(enabledModules([{ module: 'SALES', enabled: true }])).toEqual(['SALES']);
    expect(enabledModules([{ module: 'SALES', enabled: false }, { module: 'ESKI', enabled: true }])).toEqual([]);
  });
});

describe('Access ve modüller', () => {
  const base = {
    userId: 'u',
    accountId: 'a',
    membershipId: 'm',
    roleId: 'r',
    isOwner: false,
    unitBusinessIds: ['b1'],
    unitBranches: [],
    permissions: [
      { permission: 'SALES_VIEW', scope: 'BUSINESS' as const },
      { permission: 'SHIFT_MANAGE', scope: 'BUSINESS' as const },
    ],
  };

  it('modül kapalıyken bağlı izinler etkisiz, diğerleri yerinde', () => {
    const a = new Access({ ...base, modules: [] });
    expect(a.has('SALES_VIEW')).toBe(false);
    expect(a.scopeOf('SALES_VIEW')).toBeUndefined();
    expect(a.coversBusiness('SALES_VIEW', 'b1')).toBe(false);
    expect(a.visibleBusinessIds('SALES_VIEW')).toBeNull();
    expect(a.permissionMap()).toEqual({ SHIFT_MANAGE: 'BUSINESS' });
    expect(a.moduleMap()).toEqual({ SALES: false, BONUS: false, POS_HUB: false });
    expect(a.moduleEnabled('SALES')).toBe(false);
    expect(a.blockedByModule('SALES_VIEW')).toBe('SALES');
    // Rolde olmayan izin modül yüzünden değil, yetki yüzünden kapalı.
    expect(a.blockedByModule('SALES_MANAGE')).toBeUndefined();
    expect(a.blockedByModule('SHIFT_MANAGE')).toBeUndefined();
  });

  it('modül açıkken izinler eskisi gibi', () => {
    const a = new Access({ ...base, modules: ['SALES'] });
    expect(a.has('SALES_VIEW')).toBe(true);
    expect(a.coversBusiness('SALES_VIEW', 'b1')).toBe(true);
    expect(a.moduleMap()).toEqual({ SALES: true, BONUS: false, POS_HUB: false });
    expect(a.blockedByModule('SALES_VIEW')).toBeUndefined();
  });

  it('modül kapalı olsa da roldeki izin başkasına verilebilir (rol düzenleme)', () => {
    const a = new Access({ ...base, modules: [] });
    expect(a.canGrant([{ permission: 'SALES_VIEW', scope: 'BRANCH' }])).toBe(true);
    expect(a.canGrant([{ permission: 'SALES_MANAGE', scope: 'BRANCH' }])).toBe(false);
  });
});
