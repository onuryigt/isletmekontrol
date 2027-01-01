/**
 * Hazır not önerisi: kasada ürüne elle sık yazılan notlar ve bir süredir hiç kullanılmayan hazır notlar.
 * Öneri kapsamsızdır: kapsamlı hazır not, kapsam dışı üründe yazılan aynı notu siler (`scopeLineNote`).
 */
import { Prisma } from '@prisma/client';

import { addDays, localClock } from '../common/clock';
import type { Tx } from '../db/prisma.service';

export const NOTE_DAYS = 60;
/** Bu kadar kez ve bu kadar ayrı günde yazılan not tek seferlik değildir. */
const MIN_USES = 5, MIN_DAYS = 3, MOST = 10, ITEMS = 3;
/** Hazır not en çok 60 karakterdir. */
const SHORTEST = 3, LONGEST = 60;
/** Az not yazılan işletmede kullanılmayan hazır not aranmaz. */
const MIN_NOTES = 20;
const PHONE = /(?:\d[\s().\/-]*){7,}/;
/** QR menü ve kiosk misafirin adını her satırın notunun başına yazar (`withGuestName`). */
const GUEST = /^\s*Ad: [^·]*(?:·|$)/;

/** Bir günde bir üründe aynı metinle yazılan notlar. */
export interface NoteDay { note: string; day: string; item: string; uses: number }
interface Preset { id: string; text: string; archived: boolean; /** Metni ya da yeri en son bu gün değişti. */ changedDay: string }
export interface NoteSuggestions { suggestions: { text: string; uses: number; days: number; items: string[] }[]; unused: { id: string; text: string }[] }

const clean = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/[.,;!]+$/, '').trim();
/** Yazımı düzeltilen hazır not ("az pismis", "Az pişmiş") ayrı not sayılmaz. */
const fold = (s: string) => clean(s).toLocaleLowerCase('tr-TR').replace(/ı/g, 'i').normalize('NFD').replace(/\p{M}/gu, '').replace(/\s/g, '');
const top = (n: Map<string, number>) => [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'tr')).map(([k]) => k);

/** Saf hesap. Not yalnız satış ekranının ayracıyla (`·`) bölünür: virgülden bölmek "soğan, domates olmasın" notunu tersine çevirir. `others`: masaya yazılan notlar; hazır notun kullanıldığını gösterir. */
export function noteSuggestions(rows: NoteDay[], presets: Preset[], today: string, others: string[] = []): NoteSuggestions {
  const known = new Set(presets.map((p) => fold(p.text)));
  const found = new Map<string, { uses: number; days: Set<string>; texts: Map<string, number>; items: Map<string, number> }>();
  const count = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n);
  for (const r of rows) {
    const parts = r.note.replace(GUEST, '').split('·');
    for (const [key, text] of new Map(parts.map((p) => [fold(p), clean(p)]))) {
      if (known.has(key) || text.length < SHORTEST || text.length > LONGEST || PHONE.test(text)) continue;
      const g = found.get(key) ?? { uses: 0, days: new Set<string>(), texts: new Map<string, number>(), items: new Map<string, number>() };
      found.set(key, g);
      g.uses += r.uses; g.days.add(r.day);
      count(g.texts, text, r.uses); count(g.items, r.item, r.uses);
    }
  }
  const suggestions = [...found.values()].filter((g) => g.uses >= MIN_USES && g.days.size >= MIN_DAYS)
    .map((g) => ({ text: top(g.texts)[0], uses: g.uses, days: g.days.size, items: top(g.items).slice(0, ITEMS) }))
    .sort((a, b) => b.uses - a.uses || a.text.localeCompare(b.text, 'tr')).slice(0, MOST);
  const notes = [...new Set([...rows.map((r) => r.note), ...others].map(fold))], since = addDays(today, -NOTE_DAYS);
  const unused = rows.reduce((n, r) => n + r.uses, 0) < MIN_NOTES ? [] : presets
    .filter((p) => !p.archived && p.changedDay <= since && !notes.some((n) => n.includes(fold(p.text)))).map(({ id, text }) => ({ id, text }));
  return { suggestions, unused };
}

export async function readNoteSuggestions(tx: Tx, s: { accountId: string; businessId: string; timezone: string }, now = new Date()): Promise<NoteSuggestions> {
  const today = localClock(now, s.timezone).day, from = new Date(+now - NOTE_DAYS * 86_400_000);
  // Eşleştirme burada yapılır: iki tablonun birleşimini veritabanı, istatistikleri eskiyken satır satır tarıyordu.
  const since = Prisma.sql`(${from.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
  const lines = await tx.$queryRaw<{ ticketId: string; note: string; item: string; day: string }[]>(Prisma.sql`
    SELECT ticket_id AS "ticketId", note, name AS item, ((created_at AT TIME ZONE 'UTC') AT TIME ZONE ${s.timezone})::date::text AS day FROM pos_ticket_lines
    WHERE account_id = ${s.accountId}::uuid AND note IS NOT NULL AND note <> '' AND parent_line_id IS NULL AND removed_at IS NULL AND created_at >= ${since}`);
  const tickets = lines.length ? await tx.$queryRaw<{ id: string; note: string | null }[]>(Prisma.sql`
    SELECT id, ticket_note AS note FROM pos_tickets WHERE account_id = ${s.accountId}::uuid AND business_id = ${s.businessId}::uuid AND (closed_at IS NULL OR closed_at >= ${since})`) : [];
  const own = new Set(tickets.map((t) => t.id));
  const grouped = new Map<string, NoteDay>();
  for (const { ticketId, ...l } of lines) {
    if (!own.has(ticketId)) continue;
    const key = [l.day, l.item, l.note].join('\n'), g = grouped.get(key);
    if (g) g.uses++; else grouped.set(key, { ...l, uses: 1 });
  }
  const presets = await tx.posNotePreset.findMany({ where: { businessId: s.businessId }, orderBy: { sortOrder: 'asc' }, select: { id: true, text: true, archivedAt: true, updatedAt: true } });
  return noteSuggestions([...grouped.values()],
    presets.map((p) => ({ id: p.id, text: p.text, archived: !!p.archivedAt, changedDay: localClock(p.updatedAt, s.timezone).day })), today, tickets.flatMap((t) => t.note || []));
}
