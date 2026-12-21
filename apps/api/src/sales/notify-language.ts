import type { Tx } from '../db/prisma.service';
import { recipientLanguage, type Lang } from '../i18n/language';

/**
 * Bildirim alıcılarını (üyelik kimlikleri) dillerine göre gruplar; her grup
 * kendi dilindeki metinle tek `notify` çağrısı alır. Sıra korunur: alıcıların
 * hepsi aynı dildeyse tek grup, eskisiyle aynı alıcı dizisi.
 */
export async function recipientsByLanguage(tx: Tx, accountId: string, membershipIds: readonly (string | null | undefined)[]): Promise<Map<Lang, string[]>> {
  const out = new Map<Lang, string[]>();
  const seen = new Set<string>();
  for (const id of membershipIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const lang = await recipientLanguage(tx, { accountId, membershipId: id });
    const list = out.get(lang) ?? [];
    list.push(id);
    out.set(lang, list);
  }
  return out;
}
