/** Sebep listesi önerisi: kasada "Diğer" seçilip elle sık yazılan açıklamalar ve uzun süredir hiç seçilmeyen sebepler. */
import { Prisma } from '@prisma/client';

import { localClock } from '../common/clock';
import type { Tx } from '../db/prisma.service';
import { foldTr } from '../db/tr-search';
import { DEFAULT_REASONS, type ReasonKind } from './ops-policy';

export const REASON_DAYS = 90;
const MIN_USES = 5, MIN_DAYS = 3, MOST = 5;
/** Az işlem yapılan türde seçilmeyen sebep aranmaz; adisyon bir kez sayılır. */
const MIN_PICKS = 30;
/** Sebebin adı en çok 80 karakterdir. */
const LONGEST = 80;
const PHONE = /(?:\d[\s().\/-]*){7,}/;
/** İşlemin kendi adından başka bir şey anlatmayan açıklamalar. */
const EMPTY_WORDS = new Set(['diger', 'iptal', 'iade', 'ikram', 'indirim', 'zayi', 'fiyat', 'odenmez', 'yok', 'sebep yok', 'test', 'deneme', 'bilmiyorum', 'bilinmiyor', 'musteri', 'personel', 'other', 'void', 'none']);
const CATCH_ALL = /^(diger|other)\b|^baska( (bir )?(sebep|neden)\w*)?$|^aciklama( (yaz|gir)\w*)?$|^sebe(p|bi) yaz\w*$/;
/** Ayar açıklama isterken sunucu adisyonun notunu yazar (`takeReason`). */
const TICKET_NOTE = /^Adisyon notu:/;

/** Ödenmez ve ödeme düzeltme olayında açıklama yoktur; onlarda yalnız seçilen sebep sayılır. */
const KIND_OF: Record<string, ReasonKind> = {
  REMOVE_LINE: 'VOID', VOID_LINE: 'VOID', WASTE_LINE: 'WASTE', TREAT: 'TREAT', CANCEL_TICKET: 'CANCEL', DISCOUNT: 'DISCOUNT', SERVICE_CHARGE: 'DISCOUNT', PRICE_OVERRIDE: 'PRICE',
  PAY: 'UNPAID', REFUND: 'REFUND', PAYMENT_RETURN: 'REFUND', PAYMENT_VOID: 'PAYMENT_VOID', PAYMENT_EDIT: 'PAYMENT_VOID', REOPEN: 'REOPEN',
};

export interface ReasonUse {
  kind: ReasonKind; reason: string; note: string | null; day: string; ticketId: string;
  /** Kasadan komutla yapıldı. Panelin, uygulamanın ve paket iptalinin açıklamasını sistem yazar. */
  till: boolean;
}
interface ReasonRow { id: string; kind: string; name: string; needsNote: boolean; archived: boolean; changedAt: Date }
export interface ReasonSuggestions { suggestions: { kind: ReasonKind; text: string; uses: number; days: number }[]; unused: { id: string; kind: string; name: string }[] }

const clean = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/[.,;:!]+$/, '').trim();
const fold = (s: string) => foldTr(clean(s));

/** Saf hesap. `since`: bundan sonra eklenen ya da değişen sebebin kullanılmadığı söylenmez. */
export function reasonSuggestions(uses: ReasonUse[], reasons: ReasonRow[], since: Date): ReasonSuggestions {
  const known = new Set(reasons.map((r) => `${r.kind}\n${fold(r.name)}`));
  const listed = new Set(reasons.filter((r) => !r.archived).map((r) => r.kind));
  for (const [kind, names] of Object.entries(DEFAULT_REASONS)) if (!listed.has(kind)) for (const name of names) known.add(`${kind}\n${fold(name)}`);
  const picks = new Map<string, Set<string>>(), picked = new Set<string>();
  const found = new Map<string, { kind: ReasonKind; tickets: Set<string>; days: Set<string>; texts: Map<string, number> }>();
  for (const u of uses) {
    const name = fold(u.reason);
    picks.set(u.kind, (picks.get(u.kind) ?? new Set<string>()).add(u.ticketId));
    picked.add(`${u.kind}\n${name}`);
    if (!u.note || !u.till || !CATCH_ALL.test(name) || TICKET_NOTE.test(u.note)) continue;
    const text = clean(u.note), key = `${u.kind}\n${fold(text)}`;
    if (known.has(key) || EMPTY_WORDS.has(fold(text)) || text.length > LONGEST || PHONE.test(text) || (text.match(/\p{L}/gu)?.length ?? 0) < 3) continue;
    const g = found.get(key) ?? { kind: u.kind, tickets: new Set<string>(), days: new Set<string>(), texts: new Map<string, number>() };
    found.set(key, g);
    // Toplu işlem her kaleme aynı açıklamayı yazar; adisyon bir kez sayılır.
    if (g.tickets.has(u.ticketId)) continue;
    g.tickets.add(u.ticketId); g.days.add(u.day);
    g.texts.set(text, (g.texts.get(text) ?? 0) + 1);
  }
  const perKind = new Map<string, number>();
  const suggestions = [...found.values()].filter((g) => g.tickets.size >= MIN_USES && g.days.size >= MIN_DAYS)
    .map((g) => ({ kind: g.kind, text: [...g.texts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'tr'))[0][0], uses: g.tickets.size, days: g.days.size }))
    .sort((a, b) => b.uses - a.uses || a.text.localeCompare(b.text, 'tr'))
    .filter((s) => { const n = (perKind.get(s.kind) ?? 0) + 1; perKind.set(s.kind, n); return n <= MOST; });
  // Zayi sebepleri stok kayıtlarında da kullanılır; kasada seçilmemesi kullanılmadığını göstermez.
  const idle = (r: ReasonRow) => !picked.has(`${r.kind}\n${fold(r.name)}`);
  const open = reasons.filter((r) => !r.archived && r.kind !== 'WASTE' && (picks.get(r.kind)?.size ?? 0) >= MIN_PICKS);
  const unused = open.filter((r) => idle(r) && r.changedAt <= since && !r.needsNote && !CATCH_ALL.test(fold(r.name)) && open.some((x) => x.kind === r.kind && !idle(x)))
    .map(({ id, kind, name }) => ({ id, kind, name }));
  return { suggestions, unused };
}

export async function readReasonSuggestions(tx: Tx, s: { accountId: string; businessId: string; timezone: string }, now = new Date()): Promise<ReasonSuggestions> {
  const since = new Date(+now - REASON_DAYS * 86_400_000);
  const from = Prisma.sql`(${since.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
  // Paket iptali kasada listeden seçilir ama "Diğer" ve açıklama diye yazılır; kasa komutu olmadığı için işlem kimliği boştur.
  const events = await tx.$queryRaw<{ ticketId: string; type: string; reason: string; note: string | null; till: boolean; at: Date }[]>(Prisma.sql`
    SELECT ticket_id AS "ticketId", type, payload->>'reason' AS reason, payload->>'note' AS note, terminal_id IS NOT NULL AND client_op_id IS NOT NULL AS till, created_at AS at FROM pos_ticket_events
    WHERE account_id = ${s.accountId}::uuid AND type IN (${Prisma.join(Object.keys(KIND_OF))}) AND payload->>'reason' IS NOT NULL AND created_at >= ${from}`);
  // İki tablonun birleşimi yerine burada eşleştirilir: veritabanı, istatistikleri eskiyken satır satır tarıyordu.
  const others = await tx.business.count({ where: { id: { not: s.businessId } } });
  const own = events.length && others ? new Set((await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT id FROM pos_tickets WHERE account_id = ${s.accountId}::uuid AND business_id = ${s.businessId}::uuid AND updated_at >= ${from}`)).map((t) => t.id)) : null;
  const [reasons, wastes] = await Promise.all([
    tx.posReason.findMany({ where: { businessId: s.businessId, kind: { not: 'WASTE' } } }),
    tx.stockWasteReason.findMany({ where: { businessId: s.businessId } }),
  ]);
  const row = (kind: string, r: { id: string; name: string; needsNote?: boolean; archivedAt: Date | null; updatedAt: Date }) => ({ id: r.id, kind, name: r.name, needsNote: !!r.needsNote, archived: !!r.archivedAt, changedAt: r.updatedAt });
  return reasonSuggestions(
    events.filter((e) => !own || own.has(e.ticketId)).map((e) => ({ kind: KIND_OF[e.type], reason: e.reason, note: e.note, day: localClock(e.at, s.timezone).day, ticketId: e.ticketId, till: e.till })),
    [...reasons.map((r) => row(r.kind, r)), ...wastes.map((r) => row('WASTE', r))], since);
}
