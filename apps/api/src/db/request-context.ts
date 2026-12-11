import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Bir veritabanı işleminin kimin adına ve hangi hesapta yapıldığı.
 *
 * `accountId` boşsa yalnızca kişinin kendi üyeliklerini ve üyesi olduğu
 * hesapları okumaya izin verilir (hesap seçme ekranı). Diğer her şey
 * hesap ister.
 */
export interface DbContext {
  userId?: string;
  accountId?: string;
}

export const dbContextStorage = new AsyncLocalStorage<DbContext>();

export function currentDbContext(): DbContext | undefined {
  return dbContextStorage.getStore();
}
