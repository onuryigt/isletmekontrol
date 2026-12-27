/** Roller sayfası için saf hesaplar (derinlik turu). */
import type { Member, PermissionDef, Role, Scope } from '../../api/types';
import { SCOPE_ORDER } from '../../lib/permissions';
import { tx } from '../../i18n';

/** Dikkat isteyen izinler: kimin neyi değiştirebileceği bir bakışta görünsün. */
export const SENSITIVE: Record<string, string> = {
  ACCOUNT_MANAGE: tx('hesap ayarlarını yönetir'),
  ROLE_MANAGE: tx('rolleri değiştirir'),
  MEMBER_MANAGE: tx('kişi ekler ve çıkarır'),
  PAYROLL_VIEW: tx('ücretleri görür'),
  PAYROLL_MANAGE: tx('ücretleri değiştirir'),
  PERSONNEL_SENSITIVE: tx('kimlik numarası ve IBAN görür'),
  SALES_MANAGE: tx('satış kaynaklarını yönetir'),
  POS_HUB_MANAGE: tx('kasa bağlantısını yönetir'),
};

export function sensitiveOf(role: Pick<Role, 'isOwner' | 'permissions'>): string[] {
  if (role.isOwner) return [];
  const keys = new Set(role.permissions.map((p) => p.permission));
  return Object.entries(SENSITIVE)
    .filter(([k]) => keys.has(k))
    .map(([, v]) => v);
}

export const SCOPE_SHORT: Record<Scope, string> = { ACCOUNT: tx('Hesap'), BUSINESS: tx('İşletme'), BRANCH: tx('Şube'), OWN: tx('Kendisi') };

/** Gruplama ve karşılaştırma bununla yapılır; `group` istek dilindedir. Eski sunucuda `group` hep Türkçedir. */
export const groupKeyOf = (def: Pick<PermissionDef, 'group' | 'groupKey'>): string => def.groupKey || def.group;

export interface MatrixRow {
  key: string;
  label: string;
  group: string;
  groupKey: string;
  cells: (Scope | null)[];
  /** Roller arasında fark var mı (sahip sütunu hariç). */
  differs: boolean;
}

/** İzin × rol tablosu; sahip rolü her izne katalogun en geniş kapsamıyla sahiptir. */
export function permissionMatrix(roles: Role[], catalog: PermissionDef[]): MatrixRow[] {
  return catalog.map((def) => {
    const cells = roles.map((r) => (r.isOwner ? def.scopes[0] ?? null : (r.permissions.find((p) => p.permission === def.key)?.scope ?? null)));
    const others = cells.filter((_, i) => !roles[i].isOwner);
    return { key: def.key, label: def.label, group: def.group, groupKey: groupKeyOf(def), cells, differs: new Set(others).size > 1 };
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

/** Bir izin grubunda kaç izin açık; "tümü" yalnız verilebilen izinlere bakar. */
export function groupState(
  defs: PermissionDef[],
  perms: Record<string, Scope | ''>,
  optionsOf: (def: PermissionDef) => Scope[],
): { on: number; total: number; all: boolean; some: boolean; editable: number } {
  const on = defs.filter((d) => perms[d.key]).length;
  const editable = defs.filter((d) => optionsOf(d).length > 0);
  const editableOn = editable.filter((d) => perms[d.key]).length;
  return { on, total: defs.length, all: editable.length > 0 && editableOn === editable.length, some: on > 0, editable: editable.length };
}

/**
 * Gruptaki bütün izinleri açar ya da kapatır. Açarken seçili olmayan izne
 * verilebilen en geniş kapsam yazılır, seçili kapsamlar korunur. Kapatırken
 * yalnız verilebilen izinler kaldırılır (kişinin veremediği izne dokunulmaz).
 */
export function toggleGroup(
  defs: PermissionDef[],
  perms: Record<string, Scope | ''>,
  optionsOf: (def: PermissionDef) => Scope[],
  on: boolean,
): Record<string, Scope | ''> {
  const next = { ...perms };
  for (const def of defs) {
    const options = optionsOf(def);
    if (!options.length) continue;
    if (on) {
      if (!next[def.key]) next[def.key] = options[0];
    } else next[def.key] = '';
  }
  return next;
}

/** İzin araması: ad, grup ya da anahtar; Türkçe büyük-küçük harf farkı gözetmez. */
export function matchesPermission(def: PermissionDef, q: string): boolean {
  const fold = (s: string) => s.toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i');
  const needle = fold(q.trim());
  if (!needle) return true;
  return fold(def.label).includes(needle) || fold(def.group).includes(needle) || fold(def.key).includes(needle);
}

/** Roldeki etkin kişiler, ada göre. */
export function membersOfRole(members: Member[], roleId: string): { id: string; name: string }[] {
  return members
    .filter((m) => m.role.id === roleId && m.status === 'ACTIVE')
    .map((m) => ({ id: m.id, name: m.user.fullName }))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}

/** Satış ekranı izinlerinin alt başlıkları (rol penceresinde gruplu gösterim). */
export const POS_PERMISSION_GROUP = tx('Satış ekranı');
export const POS_SUBGROUPS = [tx('Genel ve onay'), tx('Adisyon'), tx('Masa'), tx('İndirim ve ikram'), tx('İptal ve iade'), tx('Kasa ve ödeme')] as const;
export type PosSubgroup = (typeof POS_SUBGROUPS)[number] | 'Diğer';

const POS_SUBGROUP_OF: Record<string, PosSubgroup> = {
  POS_SELL: 'Genel ve onay',
  POS_MANAGE: 'Genel ve onay',
  POS_APPROVE: 'Genel ve onay',
  POS_REPORTS_VIEW: 'Genel ve onay',
  POS_ORDER_NOTIFY: 'Genel ve onay',
  POS_PAYMENT_NOTIFY: 'Genel ve onay',
  POS_STOCK_OUT: 'Adisyon',
  POS_REOPEN: 'Adisyon',
  POS_REPRINT: 'Adisyon',
  POS_TABLE_TAKEOVER: 'Masa',
  POS_ASSIGN_WAITER: 'Masa',
  POS_MOVE_TABLE: 'Masa',
  POS_MERGE_TABLE: 'Masa',
  POS_MOVE_LINES: 'Masa',
  POS_DISCOUNT: tx('İndirim ve ikram'),
  POS_TREAT: tx('İndirim ve ikram'),
  POS_PRICE_OVERRIDE: tx('İndirim ve ikram'),
  POS_PRICE_INCREASE: tx('İndirim ve ikram'),
  POS_LOYALTY: tx('İndirim ve ikram'),
  POS_VOID: tx('İptal ve iade'),
  POS_TICKET_CANCEL: tx('İptal ve iade'),
  POS_WASTE: tx('İptal ve iade'),
  POS_REFUND: tx('İptal ve iade'),
  POS_UNPAID: tx('İptal ve iade'),
  POS_PAYMENT_VOID: tx('İptal ve iade'),
  POS_TAKE_PAYMENT: tx('Kasa ve ödeme'),
  POS_PAYMENT_EDIT: tx('Kasa ve ödeme'),
  POS_ACCOUNT_MANAGE: tx('Kasa ve ödeme'),
  POS_CASH_DRAWER: tx('Kasa ve ödeme'),
};

export const posSubgroupOf = (key: string): PosSubgroup => POS_SUBGROUP_OF[key] ?? tx('Diğer');

/**
 * Grubun izinlerini alt başlıklara ayırır. Yalnız satış ekranı grubu alt
 * başlık alır; diğer gruplar tek parça (başlıksız) döner. Boş alt başlık atlanır.
 */
export function subgroupsOf(groupKey: string, defs: PermissionDef[]): { title: PosSubgroup | null; defs: PermissionDef[] }[] {
  if (groupKey !== POS_PERMISSION_GROUP) return [{ title: null, defs }];
  const order: PosSubgroup[] = [...POS_SUBGROUPS, tx('Diğer')];
  return order.map((title) => ({ title, defs: defs.filter((d) => posSubgroupOf(d.key) === title) })).filter((g) => g.defs.length > 0);
}
