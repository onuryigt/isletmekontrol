/**
 * Ek paket mağazası: kullanım verisine göre önerilen paket (üstünlük turu,
 * kabuk 70). Yapay zekâ kredisinde olduğu gibi öneri hesabın son 30 günlük
 * gerçek kullanımından çıkar; her önerinin gerekçesi sayıyla yazılır. Açık
 * olan, satışta olmayan ya da sinyali eşiğin altında kalan paket önerilmez.
 * Öneri yalnız bilgi verir; satın alma her zaman kişinin kendi işidir.
 */
import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { getModule, ModuleKey } from './modules';

const DAY = 86_400_000;
export const RECOMMEND_WINDOW_DAYS = 30;

export interface UsageSignals {
  /** Etkin üye sayısı. */
  activeMembers: number;
  /** Son 30 günde dosyayla yapılan satış yüklemesi (geri alınmamış). */
  salesFileImports: number;
  /** Son 30 günde gelen e-fatura. */
  incomingEInvoices: number;
  /** Son 30 günde açılan adisyon. */
  posTickets: number;
}

export interface Recommendation {
  key: ModuleKey;
  label: string;
  /** Kullanım sayısıyla gerekçe. */
  reason: string;
  /** Sıralama puanı (büyük önce). */
  score: number;
}

/** Eşikler: altında kalan sinyal öneri üretmez (ör. bir kez yüklenmiş dosya). */
export const THRESHOLDS = { salesFileImports: 3, incomingEInvoices: 5, activeMembers: 5, posTickets: 200 } as const;

/** Saf kural: hangi sinyal hangi paketi önerir. */
export function recommendModules(s: UsageSignals, isOff: (key: ModuleKey) => boolean, onSale: (key: ModuleKey) => boolean): Recommendation[] {
  const out: Omit<Recommendation, 'label'>[] = [];
  const add = (key: ModuleKey, count: number, threshold: number, reason: string) => {
    if (count >= threshold && isOff(key) && onSale(key)) out.push({ key, reason, score: count / threshold });
  };
  add('POS_HUB', s.salesFileImports, THRESHOLDS.salesFileImports,
    `Son ${RECOMMEND_WINDOW_DAYS} günde satışları ${s.salesFileImports} kez dosyayla yüklediniz. Kasa bağlantısı satışları kendiliğinden getirir.`);
  add('STOCK', s.incomingEInvoices, THRESHOLDS.incomingEInvoices,
    `Son ${RECOMMEND_WINDOW_DAYS} günde ${s.incomingEInvoices} e-fatura geldi. Stok paketi kalemleri stoğa işler ve ürün maliyetini günceller.`);
  add('BONUS', s.activeMembers, THRESHOLDS.activeMembers,
    `Ekibinizde ${s.activeMembers} kişi var. Prim ve hedef paketi satış hedefini kişilere böler ve primi kendiliğinden hesaplar.`);
  add('LOYALTY', s.posTickets, THRESHOLDS.posTickets,
    `Son ${RECOMMEND_WINDOW_DAYS} günde ${s.posTickets} adisyon açıldı. Sadakat paketi geri gelen müşteriyi tanır ve ölçer.`);
  return out
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key))
    .map((r) => ({ ...r, label: getModule(r.key)?.label ?? r.key }));
}

/** Hesabın son 30 günlük kullanımını okur (RLS içinde). */
export async function usageSignals(tx: Tx, now: Date = new Date()): Promise<UsageSignals> {
  const since = new Date(now.getTime() - RECOMMEND_WINDOW_DAYS * DAY);
  const [activeMembers, salesFileImports, incomingEInvoices, posTickets] = await Promise.all([
    tx.membership.count({ where: { status: 'ACTIVE' } }),
    tx.salesImport.count({ where: { createdAt: { gte: since }, undoneAt: null } }),
    tx.incomingEInvoice.count({ where: { issueDate: { gte: since } } }),
    tx.posTicket.count({ where: { openedAt: { gte: since } } }),
  ]);
  return { activeMembers, salesFileImports, incomingEInvoices, posTickets };
}

export async function marketRecommendations(tx: Tx, access: Access, onSale: (key: ModuleKey) => boolean, now?: Date) {
  const signals = await usageSignals(tx, now);
  return { windowDays: RECOMMEND_WINDOW_DAYS, items: recommendModules(signals, (k) => !access.moduleEnabled(k), onSale) };
}
