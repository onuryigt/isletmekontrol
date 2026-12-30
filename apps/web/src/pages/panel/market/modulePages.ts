/**
 * Ek paket kartında "bu işletmede şu sayfaları açar" listesi (üstünlük
 * turu, kabuk 44). Liste menünün kendisinden türer: menü satırı paketi
 * doğrudan (`needsModule`) ya da izni üzerinden (ör. Satışları gör → Satış
 * ve kasa) gerektiriyorsa o paketin sayfasıdır. İşletme türüne uymayan
 * sayfa (ör. yalnız franchise) listelenmez; böylece liste bu işletmede
 * gerçekten açılacak sayfaları söyler.
 */
import type { MyAccess } from '../../../api/types';
import { modelAllows } from '../../../lib/businessModel';
import { moduleOfPermission } from '../../../lib/modules';
import type { PermissionKey } from '../../../lib/permissions';
import { t } from '../../../i18n';
import { NAV_GROUPS } from '../PanelLayout';

export interface ModulePage {
  to: string;
  label: string;
  group: string;
}

export function pagesOpenedBy(key: string, access: MyAccess | undefined | null): ModulePage[] {
  const out: ModulePage[] = [];
  const seen = new Set<string>();
  for (const g of NAV_GROUPS) {
    for (const i of g.items) {
      const perms: PermissionKey[] = i.permission ? [i.permission] : i.anyOf ? [...i.anyOf] : [];
      const viaPermission = perms.length > 0 && perms.every((p) => moduleOfPermission(p) === key);
      // Kendi modülünü açıkça söyleyen satır (ör. kasa ekranı raporları) yalnız o modülün sayfasıdır.
      if (i.needsModule ? i.needsModule !== key : !viaPermission) continue;
      if (i.models && !modelAllows(access, i.models)) continue;
      const to = i.to;
      if (seen.has(i.label + to)) continue;
      seen.add(i.label + to);
      out.push({ to, label: i.label, group: g.label });
    }
  }
  return out;
}

/** Kartta tek satır: ilk üç sayfa ve kalan sayısı. */
export function pagesSummary(pages: ModulePage[], max = 3): string {
  if (!pages.length) return '';
  const head = pages.slice(0, max).map((p) => t(p.label)).join(', ');
  return pages.length > max ? `${head} +${pages.length - max}` : head;
}
