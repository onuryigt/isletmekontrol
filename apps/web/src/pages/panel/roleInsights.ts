/** Roller sayfası için saf hesaplar (derinlik turu). */
import type { Member, PermissionDef, Role, Scope } from '../../api/types';
import { SCOPE_ORDER } from '../../lib/permissions';

/** Dikkat isteyen izinler: kimin neyi değiştirebileceği bir bakışta görünsün. */
export const SENSITIVE: Record<string, string> = {
  ACCOUNT_MANAGE: 'hesap ayarlarını yönetir',
  ROLE_MANAGE: 'rolleri değiştirir',
  MEMBER_MANAGE: 'kişi ekler ve çıkarır',
  PAYROLL_VIEW: 'ücretleri görür',
  PAYROLL_MANAGE: 'ücretleri değiştirir',
  PERSONNEL_SENSITIVE: 'kimlik numarası ve IBAN görür',
  SALES_MANAGE: 'satış kaynaklarını yönetir',
  POS_HUB_MANAGE: 'kasa bağlantısını yönetir',
};

export function sensitiveOf(role: Pick<Role, 'isOwner' | 'permissions'>): string[] {
  if (role.isOwner) return [];
  const keys = new Set(role.permissions.map((p) => p.permission));
  return Object.entries(SENSITIVE)
    .filter(([k]) => keys.has(k))
    .map(([, v]) => v);
}

export const SCOPE_SHORT: Record<Scope, string> = { ACCOUNT: 'Hesap', BUSINESS: 'İşletme', BRANCH: 'Şube', OWN: 'Kendisi' };

export interface MatrixRow {
  key: string;
  label: string;
  group: string;
  cells: (Scope | null)[];
  /** Roller arasında fark var mı (sahip sütunu hariç). */
  differs: boolean;
}

/** İzin × rol tablosu; sahip rolü her izne katalogun en geniş kapsamıyla sahiptir. */
export function permissionMatrix(roles: Role[], catalog: PermissionDef[]): MatrixRow[] {
  return catalog.map((def) => {
    const cells = roles.map((r) => (r.isOwner ? def.scopes[0] ?? null : (r.permissions.find((p) => p.permission === def.key)?.scope ?? null)));
    const others = cells.filter((_, i) => !roles[i].isOwner);
    return { key: def.key, label: def.label, group: def.group, cells, differs: new Set(others).size > 1 };
  });
}

/**
 * Bir rolün izinlerini yeni role kopyalar. Veren kişinin veremeyeceği kapsam
 * bir alt kapsama iner; hiç veremiyorsa izin alınmaz ve sayılır.
 */
export function copyPermissions(
  source: Pick<Role, 'permissions'>,
  catalog: PermissionDef[],
  optionsOf: (def: PermissionDef) => Scope[],
): { perms: Record<string, Scope>; dropped: number; narrowed: number } {
  const perms: Record<string, Scope> = {};
  let dropped = 0;
  let narrowed = 0;
  for (const p of source.permissions) {
    const def = catalog.find((d) => d.key === p.permission);
    if (!def) continue;
    const options = optionsOf(def);
    if (options.includes(p.scope)) {
      perms[p.permission] = p.scope;
      continue;
    }
    const lower = SCOPE_ORDER.slice(SCOPE_ORDER.indexOf(p.scope) + 1).find((s) => options.includes(s));
    if (lower) {
      perms[p.permission] = lower;
      narrowed += 1;
    } else dropped += 1;
  }
  return { perms, dropped, narrowed };
}

/** Roldeki etkin kişiler, ada göre. */
export function membersOfRole(members: Member[], roleId: string): { id: string; name: string }[] {
  return members
    .filter((m) => m.role.id === roleId && m.status === 'ACTIVE')
    .map((m) => ({ id: m.id, name: m.user.fullName }))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}
