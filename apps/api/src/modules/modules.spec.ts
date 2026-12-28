import { Access } from '../access/access';
import { PERMISSIONS } from '../access/permissions';
import { activeModules, enabledModules, entitledModules, getModule, isModuleKey, MODULE_CATEGORIES, moduleCategoryLabel, MODULES, paidModules, STANDARD_MODULES, moduleOfPermission, normalizeModuleSelection } from './modules';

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

  it('gider ve kasa modülü varsayılan kapalı, tek başına çalışır; kasa ve fatura izinlerini kapsar', () => {
    expect(getModule('FINANCE')).toMatchObject({
      defaultEnabled: false,
      requires: [],
      permissions: ['FINANCE_VIEW', 'FINANCE_MANAGE', 'FINANCE_APPROVE', 'CASH_CLOSE_SUBMIT', 'CASH_CLOSE_EDIT', 'CASH_CLOSE_DELETE', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE'],
    });
    expect(moduleOfPermission('CASH_CLOSE_SUBMIT')).toBe('FINANCE');
    // Kör sayım modüle bağlı değil: gider ve kasa kapalıyken de çalışır.
    expect(moduleOfPermission('COUNT_SUBMIT')).toBeUndefined();
  });

  it('stok modülü varsayılan kapalı, tek başına çalışır ve yedi iznini kapsar', () => {
    expect(getModule('STOCK')).toMatchObject({
      defaultEnabled: false,
      requires: [],
      permissions: ['STOCK_VIEW', 'STOCK_MANAGE', 'STOCK_ENTRY', 'STOCK_WASTE', 'STOCK_ADJUST', 'STOCK_COUNT', 'STOCK_TRANSFER', 'STOCK_REQUEST', 'PRODUCTION_MANAGE', 'PRODUCTION_APPROVE'],
    });
    expect(moduleOfPermission('STOCK_ADJUST')).toBe('STOCK');
    // 50. aşama: envanter sayımı ve depo transferi de stok modülündedir.
    expect(moduleOfPermission('STOCK_COUNT')).toBe('STOCK');
    expect(moduleOfPermission('STOCK_TRANSFER')).toBe('STOCK');
    // Kör sayım stok modülüne bağlı değil.
    expect(moduleOfPermission('COUNT_MANAGE')).toBeUndefined();
  });

  it('modüllerin izinleri kayıtlı izinler ve bir izin tek modüle bağlı', () => {
    const known = new Set<string>(PERMISSIONS.map((p) => p.key));
    const all = MODULES.flatMap((m) => [...m.permissions]);
    expect(all.filter((p) => !known.has(p))).toEqual([]);
    expect(new Set(all).size).toBe(all.length);
  });

  it('her modülün bilinen bir kategorisi var; kategori anahtarları ve adres adları tekil (57. aşama)', () => {
    const keys = new Set<string>(MODULE_CATEGORIES.map((c) => c.key));
    for (const m of MODULES) expect(keys.has(m.category)).toBe(true);
    expect(new Set(MODULE_CATEGORIES.map((c) => c.slug)).size).toBe(MODULE_CATEGORIES.length);
    expect(getModule('STOCK')!.category).toBe('finance');
    expect(getModule('FINANCE')!.category).toBe('finance');
    expect(getModule('BONUS')!.category).toBe('staff');
    expect(getModule('SALES')!.category).toBe('sales');
    expect(getModule('LOYALTY')!.category).toBe('sales');
    expect(getModule('POS_HUB')!.category).toBe('sales');
    expect(getModule('API_ACCESS')!.category).toBe('connections');
    expect(getModule('AI')!.category).toBe('connections');
    expect(moduleCategoryLabel('connections')).toBe('Bağlantılar ve yapay zekâ');
  });

  it('kaydı olmayan modül varsayılanı alır, bilinmeyen kayıt yok sayılır', () => {
    expect(enabledModules([])).toEqual([]);
    expect(enabledModules([{ module: 'SALES', enabled: true }])).toEqual(['SALES']);
    expect(enabledModules([{ module: 'SALES', enabled: false }, { module: 'ESKI', enabled: true }])).toEqual([]);
  });
});

describe('modül hakkı', () => {
  it('aboneliği olmayan hesap hepsini dener; abonelikte yalnızca satın alınanlar', () => {
    expect(entitledModules('TRIAL', null)).toEqual({ keys: ['SALES', 'BONUS', 'POS_HUB', 'FINANCE', 'STOCK', 'API_ACCESS', 'LOYALTY', 'AI', 'POS', 'QR', 'CHANNELS', 'RESERVATION'], basis: 'TRIAL' });
    expect(entitledModules('ACTIVE', null).basis).toBe('ACCOUNT');
    expect(entitledModules('ACTIVE', { modules: ['BONUS', 'ESKI'] })).toEqual({ keys: ['SALES', 'BONUS', 'POS'], basis: 'SUBSCRIPTION' });
  });

  it('çalışan modül: sahibin açtığı ve hakkı olan', () => {
    const rows = [
      { module: 'SALES', enabled: true },
      { module: 'BONUS', enabled: true },
    ];
    expect(activeModules(rows, entitledModules('ACTIVE', { modules: ['POS_HUB'] }))).toEqual(['SALES']);
    expect(activeModules(rows, entitledModules('TRIAL', null))).toEqual(['SALES', 'BONUS']);
  });

  it('standart modüller her abonelikte var; eski abonelikte yazılı olsa da ayrıca satılmaz', () => {
    expect(STANDARD_MODULES).toEqual(['SALES', 'POS']);
    expect(paidModules(['SALES', 'POS', 'STOCK', 'ESKI'])).toEqual(['STOCK']);
    expect(entitledModules('ACTIVE', { modules: [] }).keys).toEqual(['SALES', 'POS']);
  });

  it('satış ekranının ek modülleri ekran kapalıyken çalışmaz, açılınca geri gelir', () => {
    const on = (...keys: string[]) => keys.map((module) => ({ module, enabled: true }));
    const all = entitledModules('TRIAL', null);
    expect(activeModules(on('SALES', 'QR', 'CHANNELS', 'RESERVATION', 'STOCK'), all)).toEqual(['SALES', 'STOCK']);
    expect(activeModules(on('SALES', 'POS', 'QR', 'CHANNELS', 'RESERVATION'), all)).toEqual(['SALES', 'POS', 'QR', 'CHANNELS', 'RESERVATION']);
    expect(activeModules(on('SALES', 'POS', 'QR', 'STOCK'), entitledModules('ACTIVE', { modules: ['STOCK'] }))).toEqual(['SALES', 'STOCK', 'POS']);
  });

  it('seçim doğrulanır ve sıraya konur; standart modüller listeye yazılmaz', () => {
    expect(normalizeModuleSelection(['QR', 'POS_HUB', 'SALES', 'POS', 'QR'])).toEqual({ ok: true, modules: ['POS_HUB', 'QR'] });
    // Satış ve kasa her abonelikte olduğu için ona bağlı modül tek başına seçilebilir.
    expect(normalizeModuleSelection(['POS_HUB'])).toEqual({ ok: true, modules: ['POS_HUB'] });
    expect(normalizeModuleSelection(['STOK'])).toMatchObject({ ok: false });
    expect(normalizeModuleSelection([])).toEqual({ ok: true, modules: [] });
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
    expect(a.moduleMap()).toEqual({ SALES: false, BONUS: false, POS_HUB: false, FINANCE: false, STOCK: false, API_ACCESS: false, LOYALTY: false, AI: false, POS: false, QR: false, CHANNELS: false, RESERVATION: false });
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
    expect(a.moduleMap()).toEqual({ SALES: true, BONUS: false, POS_HUB: false, FINANCE: false, STOCK: false, API_ACCESS: false, LOYALTY: false, AI: false, POS: false, QR: false, CHANNELS: false, RESERVATION: false });
    expect(a.blockedByModule('SALES_VIEW')).toBeUndefined();
  });

  it('modül kapalı olsa da roldeki izin başkasına verilebilir (rol düzenleme)', () => {
    const a = new Access({ ...base, modules: [] });
    expect(a.canGrant([{ permission: 'SALES_VIEW', scope: 'BRANCH' }])).toBe(true);
    expect(a.canGrant([{ permission: 'SALES_MANAGE', scope: 'BRANCH' }])).toBe(false);
  });
});
