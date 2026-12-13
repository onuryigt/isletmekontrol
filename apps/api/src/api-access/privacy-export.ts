import type { Tx } from '../db/prisma.service';

/**
 * Hesap verisi dökümü (52. aşama): veri API'si anahtarları (özet hariç),
 * günlük kullanım, istek kaydı, kasa olay günlüğü ve yerel ajanlar.
 * İstek ve olay satırları en çok 90 gün tutulduğu için döküm sınırlıdır.
 */
export async function apiAccessExport(tx: Tx) {
  const apiKeys = await tx.apiKey.findMany({ omit: { keyHash: true }, orderBy: { createdAt: 'asc' } });
  const apiUsageDaily = await tx.apiUsageDaily.findMany({ orderBy: [{ keyId: 'asc' }, { day: 'asc' }] });
  const apiRequestLogs = await tx.apiRequestLog.findMany({ orderBy: { createdAt: 'asc' } });
  const salesSourceEvents = await tx.salesSourceEvent.findMany({ orderBy: { createdAt: 'asc' } });
  const posAgents = await tx.posAgent.findMany({ orderBy: { createdAt: 'asc' } });
  return { apiKeys, apiUsageDaily, apiRequestLogs, salesSourceEvents, posAgents };
}
