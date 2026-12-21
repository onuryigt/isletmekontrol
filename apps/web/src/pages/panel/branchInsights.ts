/** Şubeler sayfası için saf hesaplar (derinlik turu): her şubenin kurulum hazırlığı. */
import type { Branch, BranchSalesTarget, KioskDevice, Member, SalesSource } from '../../api/types';
import { t as translate, tx } from '../../i18n';

/** Şubede çalışan (sahip dışındaki, etkin) kişi sayısı: şubeye ya da şubenin işletmesine bağlı olanlar. */
export function staffCount(branch: Pick<Branch, 'id' | 'businessId'>, members: Member[]): number {
  return members.filter(
    (m) =>
      m.status === 'ACTIVE' &&
      !m.role.isOwner &&
      m.units.some((u) => u.branchId === branch.id || (!u.branchId && u.businessId === branch.businessId)),
  ).length;
}

export interface ReadinessCheck {
  key: 'location' | 'staff' | 'sales' | 'target' | 'kiosk';
  label: string;
  done: boolean;
  /** Tamamlanmamışsa ne eksik; tamamsa kısa özet. */
  text: string;
  /** Hazırlık oranına sayılmaz (ör. kiosk). */
  optional?: boolean;
  link?: string;
}

/**
 * Bilinmeyen (yetki ya da modül yok) kaynak `undefined` gelir ve o madde
 * hiç gösterilmez; böylece kapalı satış modülü "eksik" sayılmaz.
 */
export function branchReadiness(
  branch: Branch,
  ctx: { members?: Member[]; sources?: SalesSource[]; targets?: BranchSalesTarget[]; kiosks?: KioskDevice[] },
): ReadinessCheck[] {
  const checks: ReadinessCheck[] = [];
  const located = branch.latitude != null && branch.longitude != null && !!branch.geofenceRadiusM;
  checks.push({
    key: 'location',
    label: translate('Konum'),
    done: located,
    text: located ? translate('Giriş-çıkış {metre} m çember içinde', { metre: branch.geofenceRadiusM ?? 0 }) : translate('Konum girilmedi; personel her yerden giriş yapabilir'),
  });
  if (ctx.members) {
    const n = staffCount(branch, ctx.members);
    checks.push({ key: 'staff', label: translate('Personel'), done: n > 0, text: n > 0 ? translate('{n} kişi', { n }) : translate('Bu şubeye bağlı kimse yok'), link: '/panel/kisiler' });
  }
  if (ctx.sources) {
    const mine = ctx.sources.filter((s) => s.branchId === branch.id || (!s.branchId && s.businessId === branch.businessId));
    const flowing = mine.some((s) => s.salesCount > 0);
    checks.push({
      key: 'sales',
      label: translate('Satış verisi'),
      done: flowing,
      text: flowing ? translate('Satışlar geliyor') : mine.length ? translate('Kaynak var, henüz satış gelmedi') : translate('Satış kaynağı yok'),
      link: '/panel/satis-kaynaklari',
    });
  }
  if (ctx.targets) {
    const t = ctx.targets.find((r) => r.branchId === branch.id);
    if (t) checks.push({ key: 'target', label: translate('Ciro hedefi'), done: !!t.target, text: t.target ? translate('Hedef tanımlı') : translate('Hedef yok'), link: '/panel/satislar' });
  }
  if (ctx.kiosks) {
    const paired = ctx.kiosks.filter((k) => k.branchId === branch.id && k.status === 'PAIRED').length;
    checks.push({
      key: 'kiosk',
      label: translate('Kiosk'),
      done: paired > 0,
      optional: true,
      text: paired ? translate('{paired} cihaz bağlı', { paired }) : translate('Cihaz yok (isteğe bağlı)'),
      link: '/panel/giris-cikis/kiosk',
    });
  }
  return checks;
}

/** Zorunlu maddelerin yüzde kaçı tamam. */
export function readinessPct(checks: ReadinessCheck[]): number {
  const required = checks.filter((c) => !c.optional);
  if (!required.length) return 100;
  return Math.round((required.filter((c) => c.done).length / required.length) * 100);
}

export type BranchSort = 'name' | 'missing';
export const BRANCH_SORTS: { value: BranchSort; label: string }[] = [
  { value: 'name', label: tx('Ada göre') },
  { value: 'missing', label: tx('Eksiği çok olan önce') },
];

export function arrangeBranches<T extends { branch: Branch; pct: number }>(rows: T[], q: string, sort: BranchSort): T[] {
  const needle = q.trim().toLocaleLowerCase('tr');
  const list = needle
    ? rows.filter((r) => r.branch.name.toLocaleLowerCase('tr').includes(needle) || (r.branch.address ?? '').toLocaleLowerCase('tr').includes(needle))
    : rows;
  return [...list].sort((a, b) => (sort === 'missing' ? a.pct - b.pct : 0) || a.branch.name.localeCompare(b.branch.name, 'tr'));
}

/** Bir maddeyi tamamlamış şube sayısı; madde hiç gösterilmediyse null. */
export function countDone(all: ReadinessCheck[][], key: ReadinessCheck['key']): { done: number; of: number } | null {
  const rows = all.map((c) => c.find((x) => x.key === key)).filter((x): x is ReadinessCheck => !!x);
  if (!rows.length) return null;
  return { done: rows.filter((r) => r.done).length, of: rows.length };
}
