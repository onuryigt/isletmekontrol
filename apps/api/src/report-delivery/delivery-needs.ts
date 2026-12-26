/**
 * Gönderilen dosyanın içeriğini görmek için gereken yetkiler. Dosya
 * üretilirken saklanır; indirirken kişinin o anki yetkisi buna göre yeniden
 * aranır. Böylece izni daralan alıcı eski dosyayı, aboneliği yöneten ama
 * daha dar yetkili kişi de başkasının dosyasını indiremez.
 */
import type { Access, BranchRef } from '../access/access';
import { EXTRA_PERMISSION } from '../sales/network-reports';
import { costReport } from '../sales/sales-depth.service';
import { seesCost } from '../stock/cost-access';
import { SALES_SECTIONS, type SectionKey } from './digest';

/** `COST`: reçete maliyetini görme (stok değerini gören ya da stoku yöneten). */
const BRANCH_NEEDS = ['SALES_VIEW', 'REPORT_VIEW', 'PERSONNEL_VIEW', 'STOCK_VIEW', 'FINANCE_VIEW', 'COST'] as const;
type BranchNeed = (typeof BRANCH_NEEDS)[number];

export interface DeliveryNeeds {
  branches: Partial<Record<BranchNeed, BranchRef[]>>;
  /** Müşteri uygulaması bölümü işletmenin tamamını okur. */
  loyaltyBusinessIds: string[];
}

export interface NeedInput {
  /** E-postaya gerçekten yazılan bölümler. */
  sections: SectionKey[];
  report: { slug: string; params: Record<string, string> } | null;
  /** Aboneliğin kapsadığı şubeler. */
  branches: BranchRef[];
}

export function needsOf(access: Access, input: NeedInput): DeliveryNeeds {
  const { sections, report } = input;
  const refs = input.branches.map(({ id, businessId }) => ({ id, businessId }));
  const covered = (permission: string) => refs.filter((b) => access.coversBranch(permission, b));
  const out: DeliveryNeeds = { branches: {}, loyaltyBusinessIds: [] };
  const need = (key: BranchNeed, list: BranchRef[]) => {
    if (list.length) out.branches[key] = list;
  };
  if (report || sections.some((s) => SALES_SECTIONS.has(s))) need('SALES_VIEW', refs);
  if (sections.includes('alerts')) need('REPORT_VIEW', covered('REPORT_VIEW'));
  const extra = report && EXTRA_PERMISSION[report.slug];
  if (extra) need(extra, covered(extra));
  if (sections.includes('stockCritical') || sections.includes('stockOnHand')) need('STOCK_VIEW', covered('STOCK_VIEW'));
  if (report && costReport(report.slug, report.params.cost) && seesCost(access, refs)) need('COST', refs);
  if (sections.includes('mobile')) out.loyaltyBusinessIds = [...new Set(refs.map((b) => b.businessId))].filter((id) => access.coversBusiness('LOYALTY_MANAGE', id));
  return out;
}

/** Kişi dosyadaki her bilgiyi bugün de görebiliyor mu? Okunamayan kayıt yalnız hesap sahibine açılır. */
export function meetsNeeds(access: Access, raw: unknown): boolean {
  if (access.isOwner) return true;
  const needs = raw as DeliveryNeeds | null;
  if (!needs?.branches || !Array.isArray(needs.loyaltyBusinessIds)) return false;
  return (
    needs.loyaltyBusinessIds.every((id) => access.coversBusiness('LOYALTY_MANAGE', id)) &&
    Object.entries(needs.branches).every(([key, list]) => (key === 'COST' ? seesCost(access, list) : list.every((b) => access.coversBranch(key, b))))
  );
}
