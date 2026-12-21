/**
 * Alıcının dilinde bildirim. Bildirim başlığı ve gövdesi her alıcı için
 * kendi diliyle (üyelikte seçtiği dil, yoksa hesabın varsayılanı, o da yoksa
 * Türkçe) kurulur: alıcılar dile göre gruplanır, her grup için
 * `NotificationsService.notify` bir kez çağrılır. Türkçe hesapta tek grup
 * oluşur ve çağrı eskisiyle aynıdır.
 */
import { effectiveLanguage, type PanelLanguage } from '../accounts/languages';
import type { Tx } from '../db/prisma.service';
import type { NewNotification, NotificationsService } from '../notifications/notifications.service';

export type Localized = (lang: PanelLanguage) => string;

export type LocalizedNotification = Omit<NewNotification, 'title' | 'body'> & {
  title: Localized;
  body?: Localized | string | null;
};

/** Üyeliklerin dili tek sorguda: `membershipId → dil`. */
export async function membershipLanguages(tx: Tx, accountId: string, membershipIds: readonly string[]): Promise<Map<string, PanelLanguage>> {
  const out = new Map<string, PanelLanguage>();
  const account = membershipIds.length
    ? await tx.account?.findUnique?.({ where: { id: accountId }, select: { defaultLanguage: true, languages: true } })
    : null;
  if (!account) {
    for (const id of membershipIds) out.set(id, 'tr');
    return out;
  }
  const rows = await tx.membership.findMany({ where: { accountId, id: { in: [...membershipIds] } }, select: { id: true, language: true } });
  const own = new Map(rows.map((r) => [r.id, r.language]));
  for (const id of membershipIds) out.set(id, effectiveLanguage(account, own.get(id)));
  return out;
}

/** Alıcıları dile göre gruplayıp her grup için bildirim açar; açılan bildirim sayısını döndürür. */
export async function notifyLocalized(notifications: NotificationsService, tx: Tx, accountId: string, n: LocalizedNotification): Promise<number> {
  const ids = [...new Set(n.recipients.filter((r): r is string => !!r && r !== n.exclude))];
  if (ids.length === 0) return 0;
  const langs = await membershipLanguages(tx, accountId, ids);
  const groups = new Map<PanelLanguage, string[]>();
  for (const id of ids) {
    const lang = langs.get(id) ?? 'tr';
    const g = groups.get(lang);
    if (g) g.push(id);
    else groups.set(lang, [id]);
  }
  let sent = 0;
  for (const [lang, recipients] of groups) {
    const { title, body, ...rest } = n;
    sent += await notifications.notify(tx, accountId, {
      ...rest,
      recipients,
      title: title(lang),
      body: typeof body === 'function' ? body(lang) : body,
    });
  }
  return sent;
}
