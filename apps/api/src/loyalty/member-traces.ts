/**
 * Üyenin satışlarda ve adisyonlarda bıraktığı kimlikler (KVKK silmesi).
 *
 * Kayıtta üye kimliği değil telefonun özeti ya da kart kodu durur. Telefon değişince eski kayıtlar
 * eski özetle kalır; onları üyeye bağlayan şey `loyalty_member_phones` kaydıdır. Numara sonradan
 * başkasına geçebilir, bu yüzden her telefon yalnız üyede durduğu süre için geçerlidir.
 */
import { Prisma, type LoyaltyMember } from '@prisma/client';

import type { Tx } from '../db/prisma.service';

/** Kimlik ve üyede durduğu süre; boş uç sınırsızdır. */
export interface Trace {
  ref: string;
  since: Date | null;
  until: Date | null;
}

type Owner = Pick<LoyaltyMember, 'id' | 'accountId' | 'businessId' | 'code' | 'phoneHash'>;

/** Telefon değişmeden önce çağrılır; üye satırı kilitlidir. */
export const keepOldPhone = (tx: Tx, m: Owner) =>
  m.phoneHash ? tx.loyaltyMemberPhone.create({ data: { accountId: m.accountId, businessId: m.businessId, memberId: m.id, phoneHash: m.phoneHash, until: new Date() } }) : null;

export async function memberTraces(tx: Tx, m: Owner): Promise<Trace[]> {
  const old = await tx.loyaltyMemberPhone.findMany({ where: { memberId: m.id } });
  // Telefonu bu kayıt tutulmadan önce değişmiş üye: puanını kazandığı ya da harcadığı fişin telefonu, o fişin gününe dek onundur.
  const proven = await tx.$queryRaw<{ hash: string; until: Date }[]>(Prisma.sql`
    SELECT substr(r.ref, 3) AS hash, max(r.at) AS until FROM (
      SELECT s.customer_ref AS ref, x.created_at AS at FROM loyalty_transactions x JOIN sales s ON s.id = x.sale_id
        WHERE x.member_id = ${m.id}::uuid AND x.reversed_at IS NULL AND s.status = 'COMPLETED'
      UNION ALL
      SELECT t.customer_ref, x.created_at FROM loyalty_transactions x JOIN pos_ticket_payments p ON p.loyalty_tx_id = x.id JOIN pos_tickets t ON t.id = p.ticket_id
        WHERE x.member_id = ${m.id}::uuid AND p.loyalty_member_id = ${m.id}::uuid AND p.status = 'SUCCESS'
    ) r WHERE r.ref LIKE 'p:%' GROUP BY 1`);
  const phones = [
    ...(m.phoneHash ? [{ hash: m.phoneHash, until: null }] : []),
    ...old.map((o) => ({ hash: o.phoneHash, until: o.until })),
    ...proven.filter((p) => p.hash !== m.phoneHash && !old.some((o) => o.phoneHash === p.hash)),
  ];
  // Numara daha önce başka üyedeyse o günlerin kayıtları onundur.
  const others = phones.length ? await tx.loyaltyMemberPhone.findMany({ where: { businessId: m.businessId, phoneHash: { in: phones.map((p) => p.hash) }, memberId: { not: m.id } }, orderBy: { until: 'asc' } }) : [];
  return [{ ref: 'c:' + m.code, since: null, until: null }, ...phones.map(({ hash, until }) => ({
    ref: 'p:' + hash, until, since: others.filter((o) => o.phoneHash === hash && (!until || o.until < until)).at(-1)?.until ?? null,
  }))];
}

/** Kimlikler tablo gibi bağlanır: `FROM ${traceList(traces)} JOIN pos_tickets t ON t.customer_ref = w.ref AND ${inTrace(Prisma.sql`t.opened_at`)}`. */
export const traceList = (traces: Trace[]) =>
  Prisma.sql`jsonb_to_recordset(${JSON.stringify(traces)}::jsonb) AS w(ref text, since timestamp, until timestamp)`;
export const inTrace = (at: Prisma.Sql) => Prisma.sql`(w.since IS NULL OR ${at} > w.since) AND (w.until IS NULL OR ${at} <= w.until)`;
