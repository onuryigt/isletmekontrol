import { Client } from 'pg';

import { testEnv } from './helpers';

/**
 * Para kaydı olan işletmenin birimini doğrudan veritabanında değiştirir: uygulama buna izin vermez,
 * ama kilitten önce birimi değişmiş işletmelerin eski kayıtları raporlarda ayrı kalmalıdır.
 */
export async function eskiBirimDegisimi(businessId: string, currency: string) {
  const db = new Client({ connectionString: testEnv().ownerUrl });
  await db.connect();
  try {
    const { rowCount } = await db.query('UPDATE businesses SET currency = $2 WHERE id = $1', [businessId, currency]);
    if (rowCount !== 1) throw new Error('İşletme bulunamadı.');
  } finally { await db.end(); }
}
