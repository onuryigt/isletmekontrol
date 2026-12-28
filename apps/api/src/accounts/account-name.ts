import { audit, type AuditActor } from '../audit/audit';
import type { Tx } from '../db/prisma.service';

/**
 * Kayıtta hesap adı işletme adından kopyalanır; HQ listesi, panel ve çalışan başlığı, davet ve
 * postalar hesap adını okur. İşletme adı değiştikten sonra çağrılır: hesap adı işletmenin eski
 * adıysa yeni adı alır. Elle verilmiş grup adına ve eski adı başka bir işletmede yaşayan hesaba
 * dokunulmaz.
 */
export async function followBusinessName(tx: Tx, actor: AuditActor & { accountId: string }, from: string, to: string) {
  if (from === to || (await tx.business.count({ where: { name: from } })) > 0) return;
  const { count } = await tx.account.updateMany({ where: { id: actor.accountId, name: from }, data: { name: to } });
  if (count) await audit(tx, actor, { action: 'account.renamed', entityType: 'Account', entityId: actor.accountId, meta: { from, to } });
}
