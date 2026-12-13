/**
 * Satış yazımının ardından çalışan eklentiler (50. aşama: stoktan düşüm).
 *
 * Satış modülü başka modüllere bağımlı olmasın diye kayıt defteri burada
 * durur: ilgilenen servis uygulama açılırken kaydolur, kapanırken çıkar.
 * Eklentiler satışı yazan işlemin içinde çalışır; hata verirse satış da
 * yazılmaz, bu yüzden eklenti kendi beklenen durumlarını hatasız karşılar.
 */
import type { Tx } from '../db/prisma.service';

export interface SalesHook {
  /** Fişler eklendi ya da değişti (iptal dahil). */
  afterWrite(tx: Tx, accountId: string, saleIds: string[]): Promise<void>;
  /** Fişler silinmek üzere (içe aktarmanın geri alınması). */
  beforeDelete(tx: Tx, accountId: string, saleIds: string[]): Promise<void>;
}

const hooks = new Set<SalesHook>();

export function registerSalesHook(hook: SalesHook): () => void {
  hooks.add(hook);
  return () => hooks.delete(hook);
}

export const hasSalesHooks = () => hooks.size > 0;

export async function runSalesAfterWrite(tx: Tx, accountId: string, saleIds: string[]) {
  if (!saleIds.length) return;
  for (const h of hooks) await h.afterWrite(tx, accountId, saleIds);
}

export async function runSalesBeforeDelete(tx: Tx, accountId: string, saleIds: string[]) {
  if (!saleIds.length) return;
  for (const h of hooks) await h.beforeDelete(tx, accountId, saleIds);
}
