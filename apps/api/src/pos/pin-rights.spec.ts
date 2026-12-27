import { Access, type AccessInput } from '../access/access';
import { PERMISSIONS } from '../access/permissions';
import { ROLE_TEMPLATES } from '../access/role-templates';
import { PIN_PERMISSIONS } from '../access/till-permissions';
import { pinRight, type PinRight } from './pin-rights';

const M1 = { id: 'm1', businessId: 'M' };
const M2 = { id: 'm2', businessId: 'M' };
const K1 = { id: 'k1', businessId: 'K' };
const BRANCHES = [M1, M2, K1];

let seq = 0;
function person(role: string, at: typeof BRANCHES, more: Partial<AccessInput> = {}, lasting?: Partial<AccessInput>) {
  const tpl = ROLE_TEMPLATES.find((r) => r.key === role)!;
  const membershipId = `p${(seq += 1)}`;
  const input: AccessInput = {
    userId: membershipId, accountId: 'a', membershipId, roleId: role, isOwner: !!tpl.isOwner,
    permissions: tpl.permissions.map(([permission, scope]) => ({ permission, scope })),
    unitBusinessIds: [], unitBranches: at.map((b) => ({ branchId: b.id, businessId: b.businessId })),
    ...more,
  };
  const access = new Access(input);
  return { membershipId, access, lasting: lasting ? new Access({ ...input, ...lasting }) : access };
}
const right = (actor: ReturnType<typeof person>, target: ReturnType<typeof person>) => pinRight(actor.access, target, BRANCHES);

describe('PIN yönetme yetkisi', () => {
  it('hazır rollerin çizelgesi: aynı şubede kim kimin PIN’ini yönetir', () => {
    const roles = ['OWNER', 'BUSINESS_MANAGER', 'BRANCH_MANAGER', 'SHIFT_LEAD', 'STAFF', 'AUDITOR'];
    const row = (actor: string) => Object.fromEntries(roles.map((r) => [r, right(person(actor, [M1]), person(r, [M1]))]));
    const OK = (over: Partial<Record<string, PinRight>>) => ({ OWNER: 'OK', BUSINESS_MANAGER: 'OK', BRANCH_MANAGER: 'OK', SHIFT_LEAD: 'OK', STAFF: 'OK', AUDITOR: 'NOT_SELLER', ...over });
    expect(row('OWNER')).toEqual(OK({}));
    expect(row('BUSINESS_MANAGER')).toEqual(OK({ OWNER: 'WIDER_RIGHTS' }));
    expect(row('BRANCH_MANAGER')).toEqual(OK({ OWNER: 'WIDER_RIGHTS', BUSINESS_MANAGER: 'WIDER_RIGHTS' }));
    expect(row('SHIFT_LEAD')).toEqual({ OWNER: 'NOT_COVERED', BUSINESS_MANAGER: 'NOT_COVERED', BRANCH_MANAGER: 'NOT_COVERED', SHIFT_LEAD: 'NOT_COVERED', STAFF: 'NOT_COVERED', AUDITOR: 'NOT_SELLER' });
  });

  it('kasa personeli (yalnız PIN’le çalışan) geniş rolle bile şube müdüründe kalır', () => {
    for (const role of ['STAFF', 'SHIFT_LEAD', 'BUSINESS_MANAGER']) expect(right(person('BRANCH_MANAGER', [M1]), person(role, [M1], { tillOnly: true }))).toBe('OK');
  });

  it('süreli geri alınan izin de sayılır: kalıcı geri almada yöneten, sürelide yönetemez', () => {
    const revoked = { overrides: [{ permission: 'POS_APPROVE', effect: 'REVOKE' as const }] };
    const limited = person('BRANCH_MANAGER', [M1], revoked);
    expect(right(limited, person('BRANCH_MANAGER', [M1], revoked))).toBe('OK');
    const timed = person('BRANCH_MANAGER', [M1], revoked, { overrides: [] });
    expect(right(limited, timed)).toBe('WIDER_RIGHTS');
    expect(right(timed, timed)).toBe('OK');
    expect(right(person('OWNER', [M1]), timed)).toBe('OK');
  });

  it('kişi kendi PIN’ini her zaman yönetir', () => {
    const me = person('STAFF', [M1]);
    expect(pinRight(me.access, me, BRANCHES)).toBe('OK');
    const auditor = person('AUDITOR', [M1]);
    expect(pinRight(auditor.access, auditor, BRANCHES)).toBe('NOT_SELLER');
  });

  it('ortak şube yoksa yönetemez; iki şubede çalışan kasiyeri iki müdür de yönetir', () => {
    const cashier = person('STAFF', [M1, M2]);
    expect(right(person('BRANCH_MANAGER', [M1]), cashier)).toBe('OK');
    expect(right(person('BRANCH_MANAGER', [M2]), cashier)).toBe('OK');
    expect(right(person('BRANCH_MANAGER', [K1]), cashier)).toBe('NOT_COVERED');
  });

  it('onay verebilen kişinin bütün şubeleri yetkilide de olmalı', () => {
    const both = person('BRANCH_MANAGER', [M1, M2]);
    expect(right(person('BRANCH_MANAGER', [M1]), both)).toBe('WIDER_RIGHTS');
    expect(right(both, person('BRANCH_MANAGER', [M1]))).toBe('OK');
    expect(right(person('BUSINESS_MANAGER', [M1]), both)).toBe('OK');
    expect(right(person('BUSINESS_MANAGER', [M1]), person('BUSINESS_MANAGER', [M1, K1]))).toBe('WIDER_RIGHTS');
  });

  it('onay ve kasa yönetimi izinlerinin her biri tek başına da sayılır', () => {
    for (const permission of ['POS_APPROVE', 'POS_MANAGE']) {
      const grant = { overrides: [{ permission, effect: 'GRANT', scope: 'BRANCH' }] } satisfies Partial<AccessInput>;
      expect(right(person('BRANCH_MANAGER', [M1]), person('STAFF', [M1, M2], grant))).toBe('WIDER_RIGHTS');
      expect(right(person('BRANCH_MANAGER', [M1, M2]), person('STAFF', [M1, M2], grant))).toBe('OK');
    }
  });

  it('hesap sahibi, rolünün kayıtlı izinleri eksik olsa da yalnız hesap sahibince yönetilir', () => {
    const owner = person('OWNER', [M1], { permissions: [] });
    expect(person('BUSINESS_MANAGER', [M1]).access.holdsAllOf(owner.access)).toBe(false);
    expect(person('OWNER', []).access.holdsAllOf(owner.access)).toBe(true);
  });

  it('kişinin satış yapmadan onay verdiği şube de sayılır', () => {
    // K işletmesindeki şubesi kapatılmış: K1'de satış yapmaz ama işletme kapsamıyla orada onay verir.
    const permissions = ROLE_TEMPLATES.find((r) => r.key === 'BUSINESS_MANAGER')!.permissions.map(([permission, scope]) => ({ permission, scope: permission === 'POS_SELL' ? ('BRANCH' as const) : scope }));
    const target = person('BUSINESS_MANAGER', [M1, { id: 'kapali', businessId: 'K' }], { permissions });
    expect(right(person('BUSINESS_MANAGER', [M1]), target)).toBe('WIDER_RIGHTS');
    expect(right(person('BUSINESS_MANAGER', [M1, K1]), target)).toBe('OK');
  });

  it('satış ekranının yetkilide kapalı göründüğü şube yetkiyi daraltmaz', () => {
    const actor = person('BRANCH_MANAGER', [M1, M2], { branchBlocks: [{ branchId: 'm2', blocked: ['POS'] }] });
    expect(right(actor, person('BRANCH_MANAGER', [M1, M2]))).toBe('OK');
  });

  it('kişiye özel istisnalar iki tarafta da sayılır; "kendisi" kapsamı sayılmaz', () => {
    const grant = { overrides: [{ permission: 'POS_VOID', effect: 'GRANT', scope: 'BUSINESS' }] } satisfies Partial<AccessInput>;
    expect(right(person('BRANCH_MANAGER', [M1]), person('STAFF', [M1], grant))).toBe('WIDER_RIGHTS');
    expect(right(person('BRANCH_MANAGER', [M1], grant), person('STAFF', [M1], grant))).toBe('OK');
    const revoked = { overrides: [{ permission: 'POS_REPRINT', effect: 'REVOKE' }] } satisfies Partial<AccessInput>;
    expect(right(person('BRANCH_MANAGER', [M1], revoked), person('STAFF', [M1]))).toBe('WIDER_RIGHTS');
    expect(right(person('BRANCH_MANAGER', [M1], revoked), person('STAFF', [M1], revoked))).toBe('OK');
    const own = { overrides: [{ permission: 'TASK_VIEW', effect: 'REVOKE' }] } satisfies Partial<AccessInput>;
    expect(right(person('BRANCH_MANAGER', [M1], own), person('STAFF', [M1]))).toBe('OK');
  });

  it('PIN’le kullanılamayan panel izinleri sayılmaz, kasada kullanılanların her biri sayılır', () => {
    const custom = (...keys: string[]) => person('STAFF', [M1], { permissions: keys.map((permission) => ({ permission, scope: 'BRANCH' as const })) });
    const till = custom('POS_SELL', 'POS_MANAGE', 'POS_TAKE_PAYMENT');
    expect(right(till, custom('POS_SELL', 'POS_TAKE_PAYMENT', 'BUSINESS_VIEW', 'BRANCH_VIEW'))).toBe('OK');
    for (const { key } of PERMISSIONS) {
      const target = person('STAFF', [M1], { permissions: ['POS_SELL', key].map((permission) => ({ permission, scope: 'BRANCH' as const })) });
      const mine = ['POS_SELL', 'POS_MANAGE', 'POS_TAKE_PAYMENT'].includes(key);
      expect({ key, right: right(till, target) }).toEqual({ key, right: mine || !PIN_PERMISSIONS.has(key) ? 'OK' : 'WIDER_RIGHTS' });
    }
    expect(right(till, person('OWNER', [M1]))).toBe('WIDER_RIGHTS');
  });
});
