/** Gelir merkezinin kendi adisyon kuralları: "bahçede kişi sayısı zorunlu" (docs/sozlesme/gelir-merkezi.md). */
import type { Prisma } from '@prisma/client';

import type { Tx } from '../../db/prisma.service';
import { perPlace } from './center-menu';

/** Merkezde değiştirilebilen kasa ayarları ve kayıtlarda geçen adları. */
export const CENTER_RULES = {
  askGuestCount: 'Masa açılışında kişi sayısı sor',
  guestCountRequired: 'Kişi sayısı zorunlu',
  askCustomerName: 'Masa açılışında müşteri adı sor',
  orderTypeRequired: 'Ödemeden önce sipariş türü zorunlu',
  closeTableOnPay: 'Ödeme bitince masa boşalsın',
} as const;
export type CenterRule = keyof typeof CENTER_RULES;
export type CenterRules = Partial<Record<CenterRule, boolean>>;
export const CENTER_RULE_KEYS = Object.keys(CENTER_RULES) as CenterRule[];

/** Kayıtlı ya da gönderilen kurallar; seçilmeyen kural yazılmaz, orada kasanın ayarı geçer. */
export function rulesOf(value: Prisma.JsonValue | object | undefined): CenterRules {
  const row = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  return Object.fromEntries(CENTER_RULE_KEYS.flatMap((k) => (typeof row[k] === 'boolean' ? [[k, row[k]]] : [])));
}

/** Merkezin kuralları; merkez yoksa ya da arşivdeyse boş. */
export async function rulesOfCenter(tx: Tx, centerId: string | null | undefined): Promise<CenterRules> {
  if (!centerId) return {};
  return rulesOf((await tx.posRevenueCenter.findFirst({ where: { id: centerId, archivedAt: null }, select: { ticketRules: true } }))?.ticketRules);
}

/** Kasanın ayarı, adisyonun merkezindeki kurallarla. */
export async function withCenterRules<T extends Record<CenterRule, boolean>>(tx: Tx, centerId: string | null | undefined, settings: T): Promise<T> {
  return centerId ? { ...settings, ...(await rulesOfCenter(tx, centerId)) } : settings;
}

/** Açılacak adisyonun merkezi: masanın bölümününki, yoksa cihazınki (veritabanı da böyle yazar). */
export async function openingCenter(tx: Tx, areaCenterId: string | null, terminalId: string | null): Promise<string | null> {
  if (areaCenterId || !terminalId) return areaCenterId;
  return (await tx.posTerminal.findUnique({ where: { id: terminalId }, select: { revenueCenterId: true } }))?.revenueCenterId ?? null;
}

/** Kasanın menü paketindeki karşılığı, satılmayan kategorilerle aynı düzende. Şubede kural seçilmemişse alan gelmez. */
export async function centerRules(tx: Tx, at: { branchId: string; terminalId: string }) {
  const lists = await perPlace<CenterRules>(tx, at, {}, (c) => rulesOf(c.ticketRules), (c) => Object.keys(rulesOf(c.ticketRules)).length > 0);
  return lists && { terminal: lists.terminal, areas: lists.areas.map((a) => ({ areaId: a.areaId, rules: a.list })) };
}
