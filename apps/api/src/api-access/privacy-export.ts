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
  const webhookEndpoints = await tx.webhookEndpoint.findMany({ omit: { secretEnc: true, previousSecretEnc: true }, orderBy: { createdAt: 'asc' } });
  // Olayın içeriği zaten dökümdeki satış ve stok kaydıdır.
  const webhookDeliveries = await tx.webhookDelivery.findMany({ omit: { payload: true }, orderBy: { createdAt: 'asc' } });
  const apiWriteRequests = await tx.apiWriteRequest.findMany({ omit: { response: true }, orderBy: { createdAt: 'asc' } });
  const posExternalCodes = await tx.posExternalCode.findMany({ orderBy: { createdAt: 'asc' } });
  return { apiWriteRequests, posExternalCodes, webhookEndpoints, webhookDeliveries, apiKeys, apiUsageDaily, apiRequestLogs, salesSourceEvents, posAgents };
}
