import { useEffect, useState } from 'react';

import type { SaleItem, SaleOptionGroup, TicketChildLine, TicketLine } from '../../lib/pos';
import type { PosApi } from './posApi';
import { type Round, roundOf } from './repeatRound';

export interface UsualItem { menuItemId: string; name: string; kind: string; unitPrice: number; configKey: string | null; quantity: number; times: number; children: TicketChildLine[] }
export interface Usual { visits: number; items: UsualItem[] }

const NONE: UsualItem[] = [];

/** Müşterinin her zamankileri. Yardımcı bilgidir: okunamazsa (eski sunucu, kopuk ağ) sessizce çıkmaz. */
export function useUsual(api: PosApi, ticket: { id: string; customerLabel: string | null } | null): UsualItem[] {
  const key = ticket ? `${ticket.id}|${ticket.customerLabel}` : null;
  const [found, setFound] = useState<{ key: string; items: UsualItem[] } | null>(null);
  const id = ticket?.id;
  useEffect(() => {
    if (!key || !id) return;
    let live = true;
    api.usual(id).then((r) => { if (live) setFound({ key, items: r.items ?? NONE }); }, () => undefined);
    return () => { live = false; };
  }, [api, key, id]);
  return found && found.key === key ? found.items : NONE;
}

const choices = (l: TicketChildLine): string[] => l.children?.length || l.kind === 'COMPONENT' ? [l.name, ...(l.children ?? []).flatMap(choices)] : [l.name];

/** Bugün satılabilen ve sepette olmayan her zamankiler; düğmede adet, ad ve seçimler yazar. */
export function usualRounds(usual: readonly UsualItem[], inTicket: readonly Pick<TicketLine, 'menuItemId' | 'configKey'>[], items: ReadonlyMap<string, SaleItem>,
  catalog: ReadonlyMap<string, SaleOptionGroup>, zone: string | null | undefined, now = new Date(), hidden?: ReadonlySet<string>): Round[] {
  return usual.flatMap((u) => {
    if (inTicket.some((l) => l.menuItemId === u.menuItemId && (l.configKey ?? null) === (u.configKey ?? null))) return [];
    const item = items.get(u.menuItemId);
    // Fiyatı kasada yazılan üründe eski fiyat bugünkü sayılmaz.
    if (!item || item.openPrice) return [];
    const round = roundOf([{ ...u, name: item.name, note: null } as unknown as TicketLine], items, catalog, zone, now, hidden);
    const picked = u.children.flatMap(choices);
    return round ? [{ ...round, text: round.text + (picked.length ? ` (${picked.join(', ')})` : '') }] : [];
  });
}
