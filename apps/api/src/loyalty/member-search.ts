/** Üye araması: ad, telefon ya da kart kodu. Üye listesi ile hareket listeleri aynı kuralı kullanır. */
import { Prisma } from '@prisma/client';

import { escapeLike, trContains, trMatch } from '../db/tr-search';
import { normalizeMemberCode, normalizeMobile, phoneRefHash } from '../sales/customer-ref';

const parts = (raw?: string) => {
  const term = raw?.trim() ?? '';
  const phone = normalizeMobile(term);
  const digits = term.replace(/\s/g, '');
  return { term, code: normalizeMemberCode(term), phoneHash: phone ? phoneRefHash(phone) : null, digits: !phone && /^\d{3,}$/.test(digits) ? digits : null };
};

/** Prisma koşulu; terim boşsa süzgeç yok. */
export function memberWhere(raw?: string): Prisma.LoyaltyMemberWhereInput | null {
  const { term, code, phoneHash, digits } = parts(raw);
  if (!term) return null;
  return { OR: [trContains('name', term), ...(code ? [{ code: { startsWith: code } }] : []), ...(phoneHash ? [{ phoneHash }] : digits ? [{ phone: { contains: digits } }] : [])] };
}

/** Aynı koşul ham SQL'de; `m` üye satırıdır. */
export function memberMatch(raw?: string): Prisma.Sql | null {
  const { term, code, phoneHash, digits } = parts(raw);
  if (!term) return null;
  return Prisma.sql`(${Prisma.join([
    trMatch(Prisma.sql`m.name`, term),
    ...(code ? [Prisma.sql`m.code LIKE ${`${escapeLike(code)}%`}`] : []),
    ...(phoneHash ? [Prisma.sql`m.phone_hash = ${phoneHash}`] : digits ? [Prisma.sql`m.phone LIKE ${`%${digits}%`}`] : []),
  ], ' OR ')})`;
}
