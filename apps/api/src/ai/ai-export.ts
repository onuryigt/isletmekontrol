import type { Tx } from '../db/prisma.service';

/**
 * Hesap verisi dışa aktarımına (gizlilik) giren yapay zekâ ve planlama
 * kayıtları (56. aşama).
 *
 * Konuşma içerikleri yalnızca soran kişiye aittir: hesap dökümünde
 * konuşmaların kendisi (başlık, kim, ne zaman, kaç kredi) yer alır, mesaj
 * metinleri yer almaz; kişi kendi konuşmalarını kişisel dökümünde bütünüyle
 * alır. Bağlantı anahtarlarının özeti (hash) hiçbir dökümde yer almaz.
 */
export async function aiExport(tx: Tx) {
  return {
    settings: await tx.aiSettings.findMany(),
    creditEntries: await tx.aiCreditEntry.findMany({ orderBy: { createdAt: 'asc' } }),
    conversations: await tx.aiConversation.findMany({ orderBy: { createdAt: 'asc' } }),
    assistantRuns: await tx.aiRun.findMany({ omit: { requestHash: true, requestId: true, fileHash: true }, orderBy: { createdAt: 'asc' } }),
    connections: await tx.aiConnection.findMany({ omit: { tokenHash: true }, orderBy: { createdAt: 'asc' } }),
    connectionCalls: await tx.aiConnectionCall.findMany({ orderBy: { createdAt: 'asc' }, take: 20_000 }),
    planningLimits: await tx.planningLimit.findMany({ orderBy: { createdAt: 'asc' } }),
    shiftSuggestionRuns: await tx.shiftSuggestionRun.findMany({ orderBy: { createdAt: 'asc' } }),
  };
}

/** Kişinin kendi asistan konuşmaları (mesajlarıyla) ve kendi bağlantıları. */
export async function ownAiExport(tx: Tx, membershipId: string) {
  const conversations = await tx.aiConversation.findMany({ where: { membershipId }, orderBy: { createdAt: 'asc' } });
  const messages = conversations.length
    ? await tx.aiMessage.findMany({
        where: { conversationId: { in: conversations.map((c) => c.id) } },
        select: { conversationId: true, role: true, content: true, sources: true, data: true, intent: true, model: true, credits: true, provider: true, inputTokens: true, outputTokens: true, effort: true, durationMs: true, attachmentName: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      })
    : [];
  const byConv = new Map<string, typeof messages>();
  for (const m of messages) byConv.set(m.conversationId, [...(byConv.get(m.conversationId) ?? []), m]);
  return {
    assistantConversations: conversations.map((c) => ({
      title: c.title,
      model: c.model,
      creditsUsed: c.creditsUsed,
      createdAt: c.createdAt,
      lastMessageAt: c.lastMessageAt,
      messages: (byConv.get(c.id) ?? []).map(({ conversationId: _c, ...m }) => m),
    })),
    assistantConnections: await tx.aiConnection.findMany({
      where: { membershipId },
      select: { name: true, prefix: true, categories: true, allCategories: true, writeEnabled: true, writeTools: true, expiresAt: true, lastUsedAt: true, callCount: true, revokedAt: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    }),
    planningLimits: await tx.planningLimit.findFirst({
      where: { membershipId },
      select: { workMode: true, weeklyTargetMinutes: true, weeklyMaxMinutes: true, dailyMaxMinutes: true, minRestHours: true, maxConsecutiveDays: true, workDays: true, stationIds: true, note: true, updatedAt: true },
    }),
  };
}
