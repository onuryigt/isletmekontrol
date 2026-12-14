/**
 * POS-4b: geri alınabilir son işlemler (birleştirme, masa taşıma, ürün taşıma,
 * kalem silme) terminalde kalıcı tutulur. Ekran kilitlenip yeniden girilince
 * ya da satış ekranı yeniden açılınca (masa planı ↔ adisyon) "Geri al" süresi
 * dolana kadar adisyon menüsünde sunulur. Karar her zaman sunucunundur
 * (süre, bayat işlem); burada yalnız düğmeyi göstermek için iz tutulur.
 *
 * Depolama yoksa (gizli pencere, engelli site verisi) bellek içi yedekle çalışır.
 */

export type UndoEntry =
  | {
      kind: 'merge';
      /** Kapanan (birleştirilen) adisyon. */
      sourceId: string;
      sourceNumber: number;
      sourceTable?: string | null;
      /** Birleşen (hedef) adisyon. */
      targetId: string;
      targetNumber: number;
      targetTable?: string | null;
      expiresAt: number;
      eventId?: string;
    }
  | {
      kind: 'move';
      ticketId: string;
      number: number;
      /** Eski masa (hızlı satıştan aktarımda yok). */
      tableId: string | null;
      tableName: string | null;
      toName: string;
      expiresAt: number;
      eventId?: string;
    }
  | {
      kind: 'lines';
      ticketId: string;
      number: number;
      /** Ürünlerin gittiği adisyon. */
      targetId: string | null;
      count: number;
      toName: string;
      expiresAt: number;
      eventId: string;
    };

const KEY = 'ik.pos.undo';
const MAX = 20;
let memory: UndoEntry[] = [];

/** Girdinin bağlı olduğu adisyonlar (menüde hangi adisyonda gösterilir). */
export function undoTicketIds(e: UndoEntry): string[] {
  if (e.kind === 'merge') return [e.targetId, e.sourceId];
  if (e.kind === 'lines') return [e.ticketId, ...(e.targetId ? [e.targetId] : [])];
  return [e.ticketId];
}

const sameEntry = (a: UndoEntry, b: UndoEntry) => a.kind === b.kind && (a.eventId && b.eventId ? a.eventId === b.eventId : undoTicketIds(a).join() === undoTicketIds(b).join());

function read(): UndoEntry[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === null) return [];
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object' && typeof (x as UndoEntry).expiresAt === 'number') as UndoEntry[]) : [];
  } catch {
    return memory;
  }
}

function write(list: UndoEntry[]) {
  memory = list;
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* depolama yok: bellek içi kalır */
  }
}

/** Süresi dolmamış girdiler (eskiler silinir). */
export function undoEntries(now = Date.now()): UndoEntry[] {
  const all = read();
  const live = all.filter((e) => e.expiresAt > now);
  if (live.length !== all.length) write(live);
  return live;
}

export function rememberUndo(e: UndoEntry, now = Date.now()) {
  const list = undoEntries(now).filter((x) => !sameEntry(x, e));
  write([e, ...list].slice(0, MAX));
}

export function forgetUndo(e: UndoEntry) {
  write(read().filter((x) => !sameEntry(x, e)));
}

/** Adisyon için geri alınabilecek en son işlem. */
export function undoFor(ticketId: string | null | undefined, now = Date.now()): UndoEntry | null {
  if (!ticketId) return null;
  return undoEntries(now).find((e) => (e.kind === 'merge' ? e.targetId === ticketId : e.kind === 'lines' ? e.ticketId === ticketId || e.targetId === ticketId : e.ticketId === ticketId)) ?? null;
}

/** Testler için. */
export function clearUndo() {
  memory = [];
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* yok */
  }
}
