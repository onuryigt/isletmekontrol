/**
 * Üyenin satışlarda ve adisyonlarda bıraktığı kimlikler (KVKK silmesi).
 *
 * Kayıtta üye kimliği değil telefonun özeti ya da kart kodu durur. Telefon değişince eski kayıtlar
 * eski özetle kalır; onları üyeye bağlayan şey `loyalty_member_phones` kaydıdır. Numara sonradan
 * başkasına geçebilir, bu yüzden her telefon yalnız üyede durduğu süre için geçerlidir. Ölçü, kimliğin kayda YAZILDIĞI andır:
 * adisyon numara değişmeden önce açılmış, müşterisi sonra seçilmiş olabilir. Yazıldığı an bilinemiyorsa kayıt üyenin sayılmaz.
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

/** Telefon değişmeden önce, üye satırı `lockedForErase` ile kilitliyken çağrılır: eski üyeyi okumuş adisyon işlemleri bitmiştir, `until` hepsinden sonradır. */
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

/** Kimlikler tablo gibi bağlanır: `FROM ${traceList(traces)} JOIN pos_tickets t ON t.customer_ref = w.ref AND ${inTrace(at)}`. */
export const traceList = (traces: Trace[]) =>
  Prisma.sql`jsonb_to_recordset(${JSON.stringify(traces)}::jsonb) AS w(ref text, since timestamp, until timestamp)`;
/** `latest`: anı kesin bilinmeyen kaydın en geç yazılmış olabileceği an; ikisi de sürenin içinde kalmalıdır. */
export const inTrace = (at: Prisma.Sql, latest = at) => Prisma.sql`(w.since IS NULL OR ${at} > w.since) AND (w.until IS NULL OR ${latest} <= w.until)`;
/** Kayıttaki an bu sürede mi. Anı bilinmeyen (null) yalnız süresi sınırsız kimlikte onundur. */
export const heldAt = ({ since, until }: Trace, at: Date | null) => (at ? (!since || at > since) && (!until || at <= until) : !since && !until);

/** Adisyonun (`t`) müşterisinin yazıldığı an, `written(sure, latest)`. Süresiz kimlikte olaylara hiç bakılmaz. */
export const ticketWrites = Prisma.sql`LATERAL (
  SELECT coalesce(e.sure, t.opened_at) AS sure, greatest(coalesce(e.sure, t.opened_at), e.maybe) AS latest FROM (
    SELECT max(e.created_at) FILTER (WHERE e.type = 'SET_CUSTOMER' OR e.payload->>'customer' = 'true') AS sure,
      -- Eski sürümün oturtma olayı, müşteriyi yazıp yazmadığını söylemez.
      max(e.created_at) FILTER (WHERE e.type = 'RESERVATION' AND NOT e.payload ? 'customer') AS maybe
    FROM pos_ticket_events e WHERE (w.since IS NOT NULL OR w.until IS NOT NULL) AND e.ticket_id = t.id
      AND ((e.type = 'SET_CUSTOMER' AND e.payload->>'label' IS NOT NULL) OR e.type = 'RESERVATION')) e) written`;

/**
 * Kaydın puanı kime yazılmış, `points(mine, other)`: geri alınmamış kazanım ve sadakat ödemesi. Telefon kimliğinde puan,
 * yazılma anından güçlü kanıttır; başka (silinmemiş) üyenin puanı duran kayda dokunulmaz.
 */
export const pointsOn = (memberId: string | undefined, sales: Prisma.Sql) => Prisma.sql`LATERAL (
  SELECT coalesce(bool_or(o.id = ${memberId ?? null}::uuid), false) AS mine, coalesce(bool_or(o.id <> ${memberId ?? null}::uuid), false) AS other FROM (
    SELECT x.member_id AS id FROM loyalty_transactions x WHERE x.sale_id IN (${sales}) AND x.kind = 'EARN' AND x.reversed_at IS NULL
    UNION ALL SELECT p.loyalty_member_id FROM pos_ticket_payments p WHERE p.ticket_id = t.id AND p.kind = 'LOYALTY' AND p.status = 'SUCCESS') o JOIN loyalty_members h ON h.id = o.id AND h.deleted_at IS NULL
  WHERE ${memberId ?? null}::uuid IS NOT NULL AND w.ref LIKE 'p:%') points`;
