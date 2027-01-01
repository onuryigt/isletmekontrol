import { ApiError } from '../../api/client';
import type { ComponentPick, OptionPick, SaleItem, SaleOptionGroup, TicketChildLine, TicketCommand, TicketLine } from '../../lib/pos';
import { closedItem } from './saleHours';
import { lineChoices } from './sentLineExtra';

export interface Round {
  commands: Extract<TicketCommand, { type: 'ADD_ITEM' }>[];
  /** `commands` ile aynı sırada ürün adları. */
  names: string[];
  /** Düğmede yazan özet: "2 Bira, 1 Kola". */
  text: string;
  /** Bu turda olup şimdi eklenemeyen ürünler. */
  skipped: string[];
}

const tally = (rows: [string, number][]) => {
  const sum = new Map<string, number>();
  for (const [key, n] of rows) sum.set(key, (sum.get(key) ?? 0) + n);
  return [...sum].sort(([a], [b]) => (a < b ? -1 : 1)).join(';');
};
const isOption = (c: TicketChildLine) => c.kind === 'OPTION' || c.kind === 'PORTION';
/** Eski satırdaki her seçim yeni komutta da var mı? Menüden kalkan ya da silinen seçenek ürünü değiştirirdi. */
function keepsAll(line: TicketLine, choices: { options?: OptionPick[]; components?: ComponentPick[] }) {
  const old = line.children.flatMap((c): [string, number][] => {
    const n = c.unitQuantity || 1;
    if (isOption(c)) return [['/' + c.optionId, n]];
    return c.kind === 'COMPONENT' ? [[c.menuItemId + '/', n], ...c.children.filter(isOption).map((o): [string, number] => [c.menuItemId + '/' + o.optionId, n * (o.unitQuantity || 1)])] : [];
  });
  const now: [string, number][] = [
    ...(choices.options ?? []).map((o): [string, number] => ['/' + o.optionId, o.quantity ?? 1]),
    ...(choices.components ?? []).flatMap((c): [string, number][] => [[c.menuItemId + '/', c.quantity ?? 1], ...(c.options ?? []).map((o): [string, number] => [c.menuItemId + '/' + o.optionId, (c.quantity ?? 1) * (o.quantity ?? 1)])]),
  ];
  return tally(old) === tally(now);
}

/**
 * Mutfağa en son giden sipariş, aynı seçim ve notlarla yeniden eklenmek üzere. Fiyat bugünkü fiyattır; ikram ve indirim taşınmaz.
 * Gönderilmemiş ürün varken null döner: tur daha bitmemiştir ve ikinci dokunuş ürünleri katlardı.
 */
export function lastRound(lines: readonly (TicketLine & { pending?: boolean; incomplete?: boolean })[], items: ReadonlyMap<string, SaleItem>,
  catalog: ReadonlyMap<string, SaleOptionGroup>, zone: string | null | undefined, now = new Date(), hidden?: ReadonlySet<string>): Round | null {
  if (!lines.length || lines.some(l => !l.sentAt || l.sent === false || l.pending)) return null;
  const last = lines.reduce((at, l) => (l.sentAt! > at ? l.sentAt! : at), '');
  return roundOf(lines.filter(l => l.sentAt === last), items, catalog, zone, now, hidden);
}

/** Eski satırların bugünkü menüyle yeniden eklenecek hâli; eklenebilecek ürün yoksa null. */
export function roundOf(lines: readonly TicketLine[], items: ReadonlyMap<string, SaleItem>, catalog: ReadonlyMap<string, SaleOptionGroup>,
  zone: string | null | undefined, now = new Date(), hidden?: ReadonlySet<string>): Round | null {
  const round: Round = { commands: [], names: [], text: '', skipped: [] };
  const texts: string[] = [];
  for (const line of lines) {
    const item = line.menuItemId ? items.get(line.menuItemId) : undefined;
    const choices = item && lineChoices(line, item, catalog);
    if (!item || !choices || !keepsAll(line, choices) || item.saleUnit === 'KG' || item.soldOut || item.centerClosed || item.isPackage || (item.categoryId && hidden?.has(item.categoryId))) {
      round.skipped.push(line.name);
      continue;
    }
    const cmd: Round['commands'][number] = { type: 'ADD_ITEM', menuItemId: item.id, quantity: line.quantity, ...choices,
      ...(line.note ? { note: line.note } : {}), ...(item.openPrice ? { unitPrice: line.unitPrice } : {}) };
    if (closedItem(cmd, items, catalog, undefined, zone ?? undefined, now)) round.skipped.push(line.name);
    else { round.commands.push(cmd); round.names.push(line.name); texts.push(`${line.quantity} ${line.name}`); }
  }
  round.text = texts.join(', ');
  return round.commands.length ? round : null;
}

/**
 * Turu sırayla ekler. Reddedilen ürün atlanır, kalanlar denenir. Sonucu bilinmeyen ya da adisyonu ilgilendiren
 * hatada (`itemError` false) durur ve hatayı fırlatır; `onStop` durulan ürünün sırasını
 * ve bağlantı kopup eklenip eklenmediği bilinmiyorsa `unknown: true` ve o ana kadar
 * reddedilenlerin sıralarını alır.
 */
export async function addRound(round: Round, send: (cmd: TicketCommand) => Promise<unknown>, itemError: (err: ApiError) => boolean, onStop?: (from: number, unknown: boolean, rejected: number[]) => void) {
  const missing = [...round.skipped], rejected: number[] = [];
  let reason: ApiError | undefined;
  for (const [i, cmd] of round.commands.entries()) {
    try {
      await send(cmd);
    } catch (err) {
      if (!(err instanceof ApiError) || !itemError(err)) {
        onStop?.(i, !(err instanceof ApiError && err.status >= 400 && err.status < 500), rejected);
        throw err;
      }
      missing.push(round.names[i]);
      rejected.push(i);
      reason ??= err;
    }
  }
  return { missing, reason };
}
