import { Access } from './access';
import { PERMISSIONS } from './permissions';
import { ROLE_TEMPLATES } from './role-templates';
import { PIN_PERMISSIONS, PIN_SESSION_PERMISSIONS, TILL_PERMISSIONS, tillRoleProblem } from './till-permissions';

const roleOf = (t: (typeof ROLE_TEMPLATES)[number]) => ({ isOwner: !!t.isOwner, permissions: t.permissions.map(([permission, scope]) => ({ permission: permission as string, scope })) });
const branch = { id: 's1', businessId: 'b1' };
const till = (over: Partial<ConstructorParameters<typeof Access>[0]> = {}) =>
  new Access({
    userId: 'u', accountId: 'a', membershipId: 'm', roleId: 'r', isOwner: false, permissions: [],
    unitBusinessIds: [], unitBranches: [{ branchId: 's1', businessId: 'b1' }], tillOnly: true, ...over,
  });

/** Kasa ekranı izinlerinden bilerek dışarıda bırakılanlar: onay, yönetim, rapor, cari, misafir geçmişi ve panel bildirimleri. */
const POS_BUT_NOT_TILL = ['POS_APPROVE', 'POS_MANAGE', 'POS_REPORTS_VIEW', 'POS_ACCOUNT_MANAGE', 'POS_HUB_MANAGE', 'POS_ORDER_NOTIFY', 'POS_PAYMENT_NOTIFY', 'POS_GUEST_HISTORY', 'POS_WIFI'];

describe('kasa personelinin yetki tavanı', () => {
  it('hazır rollerden yalnız Personel verilebilir', () => {
    const result = Object.fromEntries(ROLE_TEMPLATES.map((t) => [t.name, tillRoleProblem(roleOf(t))?.blockedReason ?? null]));
    expect(result).toEqual({
      'Hesap Sahibi': 'NOT_TILL_PERMISSION',
      'İşletme Yöneticisi': 'NOT_TILL_PERMISSION',
      'Şube Müdürü': 'NOT_TILL_PERMISSION',
      'Vardiya Sorumlusu': 'NOT_TILL_PERMISSION',
      'Denetçi': 'NO_SELL',
      Personel: null,
    });
  });

  // Bu test düşerse: kasada kullanılan yeni bir izin (ör. bütün adisyonları görme) hazır
  // role eklenmiş ama TILL_PERMISSIONS'a eklenmemiştir. İzni listeye ekleyin; yönetici
  // işiyse yukarıdaki POS_BUT_NOT_TILL'e yazın.
  it('POS_SELL olan hazır rollerin hiçbiri kasa izni yitirmez', () => {
    const selling = ROLE_TEMPLATES.filter((t) => t.permissions.some(([p]) => p === 'POS_SELL'));
    expect(selling.map((t) => t.key)).toContain('STAFF');
    for (const t of selling) {
      const access = till({ permissions: roleOf(t).permissions });
      const lost = t.permissions.map(([p]) => p as string).filter((p) => p.startsWith('POS_') && !POS_BUT_NOT_TILL.includes(p) && !access.has(p));
      expect({ role: t.name, lost }).toEqual({ role: t.name, lost: [] });
    }
    const staff = ROLE_TEMPLATES.find((t) => t.key === 'STAFF')!;
    expect(till({ permissions: roleOf(staff).permissions }).permissionMap()).toEqual(Object.fromEntries(staff.permissions));
  });

  it('listede olmayan her izin, kayda yeni eklenen dahil, kasa personelinde yoktur', () => {
    const all = [...PERMISSIONS.map((p) => p.key as string), 'YENI_IZIN'];
    const access = till({ permissions: all.map((permission) => ({ permission, scope: 'BRANCH' as const })) });
    expect(Object.keys(access.permissionMap()).sort()).toEqual([...TILL_PERMISSIONS].sort());
    for (const p of POS_BUT_NOT_TILL) expect(access.has(p)).toBe(false);
  });

  it('genişletilen kapsam şubeye iner: kişi satmayı sürdürür, başka şubeyi kapsamaz', () => {
    const access = till({
      permissions: [{ permission: 'POS_SELL', scope: 'BUSINESS' }, { permission: 'POS_VOID', scope: 'ACCOUNT' }, { permission: 'SHIFT_VIEW', scope: 'OWN' }],
    });
    expect(access.permissionMap()).toEqual({ POS_SELL: 'BRANCH', POS_VOID: 'BRANCH', SHIFT_VIEW: 'OWN' });
    expect(access.coversBranch('POS_SELL', branch)).toBe(true);
    expect(access.coversBranch('POS_SELL', { id: 's2', businessId: 'b1' })).toBe(false);
  });

  it('kişiye özel izin ve sahiplik tavanı aşamaz; geri alma çalışır', () => {
    const access = till({
      isOwner: true,
      permissions: [{ permission: 'POS_SELL', scope: 'BRANCH' }, { permission: 'POS_REPRINT', scope: 'BRANCH' }],
      overrides: [
        { permission: 'POS_APPROVE', effect: 'GRANT', scope: 'ACCOUNT' },
        { permission: 'POS_DISCOUNT', effect: 'GRANT', scope: 'BRANCH' },
        { permission: 'POS_REPRINT', effect: 'REVOKE' },
      ],
    });
    expect(access.isOwner).toBe(false);
    expect(access.permissionMap()).toEqual({ POS_SELL: 'BRANCH', POS_DISCOUNT: 'BRANCH' });
    expect(access.overrideMap()).toEqual({ POS_DISCOUNT: 'GRANT', POS_REPRINT: 'REVOKE' });
    expect(access.canGrant([{ permission: 'POS_APPROVE', scope: 'BRANCH' }])).toBe(false);
  });

  it('daraltılmış yetki de tavanı korur; panel üyesinde tavan yoktur', () => {
    const permissions = [{ permission: 'POS_SELL', scope: 'BRANCH' as const }, { permission: 'POS_APPROVE', scope: 'BRANCH' as const }];
    expect(till({ permissions }).withScopeCeiling('POS_SELL').has('POS_APPROVE')).toBe(false);
    expect(till({ permissions, tillOnly: false }).has('POS_APPROVE')).toBe(true);
  });

  it('satış izni olmayan ya da geniş kapsamlı rol verilemez', () => {
    expect(tillRoleProblem({ isOwner: false, permissions: [{ permission: 'MEMBER_MANAGE', scope: 'BRANCH' }] })).toEqual({ blockedReason: 'NO_SELL', blockedPermissions: [] });
    expect(tillRoleProblem({ isOwner: false, permissions: [{ permission: 'POS_SELL', scope: 'BUSINESS' }] })).toEqual({
      blockedReason: 'NOT_TILL_PERMISSION',
      blockedPermissions: [{ permission: 'POS_SELL', scope: 'BUSINESS' }],
    });
  });
});

describe('PIN oturumunun izinleri', () => {
  const key = (p: { key: string }) => p.key;

  it('panel yetkisi yoktur: kişi, rol, özlük, ücret, finans, rapor ve hesap izinleri listede değildir', () => {
    const outside = PERMISSIONS.filter((p) => PIN_SESSION_PERMISSIONS.has(p.key) && !p.key.startsWith('POS_')).map(key).sort();
    // Bu test düşerse: PIN'i bilen kişi yeni bir panel izni kazanıyor demektir. İzin kasada gerçekten kullanılıyor olmalı.
    expect(outside).toEqual(['AI_USE', 'ATTENDANCE_SELF', 'ATTENDANCE_VIEW', 'LOYALTY_OPERATE', 'STOCK_MANAGE', 'STOCK_VIEW', 'TASK_MANAGE', 'TASK_VIEW']);
    expect([PIN_PERMISSIONS.has('AI_USE'), PIN_PERMISSIONS.has('LOYALTY_OPERATE')]).toEqual([false, false]);
  });

  it('kasa ekranının bütün izinleri sayılır; merkez kasa, bildirim ve Wi-Fi izinleri panel işidir', () => {
    const left = PERMISSIONS.map(key).filter((p) => p.startsWith('POS_') && !PIN_PERMISSIONS.has(p)).sort();
    expect(left).toEqual(['POS_HUB_MANAGE', 'POS_ORDER_NOTIFY', 'POS_PAYMENT_NOTIFY', 'POS_WIFI']);
  });

  it('daraltılan yetki hiçbir şey eklemez; birim, modül, şube kapaması ve sahiplik aynı kalır', () => {
    const base = { userId: 'u', accountId: 'a', membershipId: 'm', roleId: 'r', unitBusinessIds: [], unitBranches: [{ branchId: 's1', businessId: 'b1' }], branchBlocks: [{ branchId: 's1', blocked: ['STOCK' as const] }] };
    const all = PERMISSIONS.map((p) => ({ permission: p.key as string, scope: 'BRANCH' as const }));
    const full = new Access({ ...base, isOwner: false, permissions: all, modules: ['POS', 'SALES', 'STOCK'] });
    const pin = full.only(PIN_SESSION_PERMISSIONS);
    for (const p of PERMISSIONS.map(key)) expect({ p, has: pin.has(p) }).toEqual({ p, has: full.has(p) && PIN_SESSION_PERMISSIONS.has(p) });
    expect([pin.coversBranch('POS_SELL', branch), pin.coversBranch('STOCK_VIEW', branch), pin.isOwner, pin.membershipId]).toEqual([true, false, false, 'm']);
    expect(new Access({ ...base, isOwner: true, permissions: [] }).only(PIN_SESSION_PERMISSIONS).isOwner).toBe(true);
  });
});
