/** Gelir merkezleri: şube içinde geliri ayrı izlenen satış yerleri. docs/sozlesme/gelir-merkezi.md */
import { useQuery } from '@tanstack/react-query';

import type { CenterRules } from './pos';
import { SETTING_META } from './posFloor';
import { POS_FLOOR_INVALIDATE, POS_TERMINALS_INVALIDATE } from './posPanel';
import { useSession } from './session';

export interface RevenueCenter {
  id: string;
  name: string;
  sortOrder: number;
  /** Raporda birlikte toplanan merkezlerin grubu (eski sunucuda alan yok). */
  groupName?: string | null;
  /** Merkezde satılmayan menü kategorileri; altındakiler de kapanır (eski sunucuda alan yok). */
  hiddenCategoryIds?: string[];
  /** Merkezde alınmayan dövizler (eski sunucuda alan yok). */
  closedCurrencies?: string[];
  /** Merkezin kendi hazırlık yerleri: `from` yerine `to` (eski sunucuda alan yok). */
  stationSwaps?: { from: string; to: string }[];
  /** Merkezin kendi KDV oranları; altındaki kategoriler de alır (eski sunucuda alan yok). */
  taxRates?: { categoryId: string; rateBp: number }[];
  /** Merkezin kendi adisyon kuralları; yazılmayan kuralda kasanın ayarı geçer (eski sunucuda alan yok). */
  ticketRules?: CenterRules;
  areas: { id: string; name: string }[];
  terminals: { id: string; name: string }[];
  /** Merkezde çalışan kişiler (eski sunucuda yok). */
  members?: { id: string; name: string }[];
}
export interface CenterCategory {
  id: string;
  name: string;
  parentId: string | null;
}
/** Alt kategori üst kategorisiyle yazılır: "Yemek › Izgara". */
export function centerCategoryName(c: CenterCategory, all: CenterCategory[]): string {
  const parent = all.find((p) => p.id === c.parentId);
  return parent ? `${parent.name} › ${c.name}` : c.name;
}
/** Merkezde seçilebilen kurallar, kasa ayarındaki adıyla. Bu ekranın tanımadığı kural gösterilmez. */
export const centerRuleList = (keys: string[] | undefined) =>
  SETTING_META.flatMap((m) => (keys?.includes(m.key) ? [{ key: m.key as keyof CenterRules, label: m.label }] : []));
export const REVENUE_CENTER_NAME_MAX = 40;
/** Merkez bağı bölüm ve cihaz kaydında durur; ikisi de tazelenir. */
export const REVENUE_CENTERS_INVALIDATE = ['revenue-centers', ...POS_FLOOR_INVALIDATE, ...POS_TERMINALS_INVALIDATE];

export function useRevenueCenters(branchId: string | undefined) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['revenue-centers', accountId, branchId],
    queryFn: () => api.get<{ limit: number; centers: RevenueCenter[]; people?: { id: string; name: string }[]; groups?: string[]; categories?: CenterCategory[]; currencies?: string[]; /** Seçilebilecek KDV oranları. */ taxRates?: number[]; /** Merkezde seçilebilen adisyon kuralları. */ ticketRuleKeys?: string[]; stations?: { id: string; name: string }[] }>('/pos-admin/revenue-centers?branchId=' + branchId),
    enabled: !!accountId && !!branchId,
    retry: false,
  });
}
