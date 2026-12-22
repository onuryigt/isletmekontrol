/**
 * Kesinti neti testlerinin beklenen tutarı: sunucunun kendi para, fiyat ve kampanya
 * dosyalarıyla (`apps/api/src/pos`) hesaplanır, ekrandaki kopyayla değil. Buradaki
 * tek ek, komutların sunucudaki satırlara etkisidir (`tickets.service.ts`):
 * notsuz yalın ürün mutfağa gitmemiş kalemle birleşir ve o kalemin saatini taşır; seçimi olan ürünün
 * kesintideki her eklemesi ayrı kalemdir, seçim alt satır olur; kampanya her komutun kendi anıyla
 * hesaplanır, geriye gitmez, ilk ödemede donar (docs/pos-cevrimdisi.md §25).
 * Eşitleme anı `Date`tir: sahte saat ileri alınınca aynı kuyruk geç eşitlenmiş olur.
 * Gerçek sunucuyla karşılığı: `apps/api/test/pos-kesinti-ekran-tutari.e2e-spec.ts`. Yalnız testlerde kullanılır.
 */
import { allocate, lineTotal, vatOf } from '../../../../../../api/src/pos/money';
import { clientTime, offlineCloseAt } from '../../../../../../api/src/pos/offline-time';
import { type PriceLine, priceTicket, type Pricing } from '../../../../../../api/src/pos/pricing';
import { applyPromotions, type PromotionDef, type PromoResult } from '../../../../../../api/src/pos/promotions';
import type { SaleItem, SaleOptionGroup, Ticket, TicketCommand } from '../../../../lib/pos';
import type { TerminalOps } from '../../../../lib/posTicketOps';
import type { PriceRules } from '../../automaticPricing';
import { applyOptimistic, type TicketView } from '../../ticketModel';
import type { OutboxEntry } from '../outbox';
import { fromHubTicket, hubView, type HubLocalTicket } from './adapt';
import { type AutoPromo, NO_SERVICE } from './fiyatOrnekleri';
import type { HubTicket } from './protocol';
import type { HubTicketView } from './server';

export interface Discount { type: 'PERCENT' | 'AMOUNT'; value: number; maxAmount?: number | null }
export interface Child { kind: 'OPTION' | 'COMPONENT'; name: string; unit: number; qty: number; tax: number }
export interface Row {
  id: string; item: string; unit: number; qty: number; tax: number; at: string;
  discount?: Discount; treat?: boolean; note?: string; sent?: boolean; children?: Child[];
}
export interface Terms {
  orderType?: string; customer?: string; guests?: number | null; discount?: Discount; paid?: number;
  service?: { type: 'FIXED' | 'PERCENT' | 'PER_GUEST'; value: number } | null;
  /** Sunucunun son kampanya değerlendirmesi; verilmezse son kalemin anı. */
  promotionsAt?: string | null;
  /** Adisyonun açılışı (kesintide açıldıysa cihazdaki); verilmezse ilk kalem ya da işlem. */
  openedAt?: string;
}
export interface Op { cmd: TicketCommand; at: string }

export const opId = (k: number) => `00000000-0000-4000-8000-${String(k + 1).padStart(12, '0')}`;
export const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const saleItem = (id: string, price: number, over: Partial<SaleItem> = {}): SaleItem =>
  ({ id, categoryId: null, name: id, code: null, barcode: null, price, taxRateBp: 1000, color: null, sortOrder: 0, kind: 'ITEM', groupIds: [], slots: [], ...over }) as SaleItem;

export const items = new Map<string, SaleItem>([
  saleItem('tost', 10_000, { categoryId: 'yemek' }),
  saleItem('cay', 2_000, { categoryId: 'icecek' }),
  saleItem('simit', 333, { categoryId: 'yemek' }),
  saleItem('sarap', 1_999, { categoryId: 'icecek', taxRateBp: 2000 }),
  saleItem('peynir', 29_990, { categoryId: 'sarkuteri', taxRateBp: 100, saleUnit: 'KG' }),
  saleItem('durum', 7_777, { categoryId: 'yemek', groupIds: ['ek'] }),
].map((i) => [i.id, i]));
export const groups = new Map<string, SaleOptionGroup>([
  ['ek', { id: 'ek', name: 'Ek', prompt: null, kind: 'OPTION', minSelect: 0, maxSelect: null, allowRepeat: true, options: [{ id: 'kasar', name: 'Kaşar', priceDelta: 555, isDefault: false }, { id: 'aci', name: 'Acı', priceDelta: 0, isDefault: false }] }],
]);

const rule = (d?: Discount) => ({ discountType: d?.type, discountValue: d?.value, discountMaxAmount: d?.maxAmount });
const kids = (r: Row) => r.children ?? [];
const gross = (r: Row) => lineTotal(r.unit, r.qty) + kids(r).reduce((a, c) => a + lineTotal(c.unit, c.qty * r.qty), 0);

/** Sunucunun kampanya tanımı (`promoDefOf`): tarihler `Date`. */
export const serverDef = (p: AutoPromo): PromotionDef => ({ ...p, startsAt: p.startsAt ? new Date(p.startsAt) : null, endsAt: p.endsAt ? new Date(p.endsAt) : null });

const latest = (xs: string[]) => xs.reduce<string | null>((m, x) => (m === null || Date.parse(x) > Date.parse(m) ? x : m), null);
const earliest = (xs: string[]) => xs.reduce<string | null>((m, x) => (m === null || Date.parse(x) < Date.parse(m) ? x : m), null);

/** Sunucunun komut için kabul ettiği an (`offlineCommandAt`): sınırların dışındaysa eşitleme anı. */
function commandAt(at: string, openedAt: string | null): string {
  const now = new Date();
  return offlineCloseAt(clientTime(at, now.getTime()), now, { openedAt: new Date(openedAt ?? now) }).toISOString();
}

/** Komutların sunucudaki satırlara etkisi; `at` kalemin eklendiği an. */
export function applyRows(rows: Row[], ops: Op[]): Row[] {
  return ops.reduce<Row[]>((out, { cmd: c, at }, k) => {
    if (c.type === 'ADD_ITEM') {
      const item = items.get(c.menuItemId!)!;
      if (c.units?.length) {
        // Adet adet seçim: aynı komuttaki aynı seçimler tek kalemdir.
        const same = new Map<string, number>();
        for (const u of c.units) same.set(JSON.stringify(u), (same.get(JSON.stringify(u)) ?? 0) + 1);
        return [...same].reduce<Row[]>((rs, [u, quantity], n) => {
          const next = applyRows(rs, [{ at, cmd: { type: 'ADD_ITEM', menuItemId: item.id, quantity, ...JSON.parse(u) } }]);
          return next.map((r) => (r.id === `tmp-${opId(0)}` ? { ...r, id: `tmp-${opId(k)}-${n}` } : r));
        }, out);
      }
      const qty = c.quantity ?? 1;
      const children = (c.options ?? []).map((o): Child => {
        const opt = item.groupIds.flatMap((g) => groups.get(g)!.options).find((x) => x.id === o.optionId)!;
        return { kind: 'OPTION', name: opt.name, unit: opt.priceDelta, qty: o.quantity ?? 1, tax: item.taxRateBp };
      });
      // Kasa seçim sorabiliyorsa (`choosable`) sunucu ikinci eklemeyi seçim boş olsa da birleştirmez.
      const same = item.saleUnit === 'KG' || item.kind === 'SET' || item.groupIds.length || item.slots.length ? undefined
        : out.find((r) => r.item === item.id && !kids(r).length && !r.note && !c.note && !r.treat && !r.discount && !r.sent);
      if (same) return out.map((r) => (r === same ? { ...r, qty: r.qty + qty } : r));
      return [...out, { id: `tmp-${opId(k)}`, item: item.id, unit: item.price, qty, tax: item.taxRateBp, at, ...(c.note ? { note: c.note } : {}), ...(children.length ? { children } : {}) }];
    }
    if (c.type === 'SEND') return out.map((r) => (!c.lineIds?.length || c.lineIds.includes(r.id) ? { ...r, sent: true } : r));
    if (c.type === 'REMOVE_LINE') return out.filter((r) => r.id !== c.lineId);
    if (c.type === 'SET_QUANTITY') return c.quantity <= 0 ? out.filter((r) => r.id !== c.lineId) : out.map((r) => (r.id === c.lineId ? { ...r, qty: c.quantity } : r));
    return out;
  }, rows);
}

const guestsAfter = (t: Terms, ops: Op[]): number | null | undefined =>
  ops.reduce((g, { cmd }) => (cmd.type === 'SET_INFO' && cmd.guestCount !== undefined ? cmd.guestCount : g), t.guests);

const customerAfter = (t: Terms, ops: Op[]): string | null | undefined =>
  ops.reduce<string | null | undefined>((v, { cmd }) => (cmd.type === 'SET_CUSTOMER' ? cmd.customer?.trim() || null : v), t.customer);

export interface Priced { price: Pricing; promo: PromoResult; rows: Row[]; guests: number | null | undefined; promotionsAt: string | null }

/** Sunucunun `commit` sırası: kampanyalar (ilk ödemeye kadar), sonra fiyat. */
export function serverPrice(rows0: Row[], t: Terms, defs: AutoPromo[], ops0: Op[] = [], timezone = 'Europe/Istanbul'): Priced {
  const openedAt = t.openedAt ?? earliest([...rows0, ...ops0].map((x) => x.at));
  const ops = ops0.map((o) => ({ ...o, at: commandAt(o.at, openedAt) }));
  const known = t.promotionsAt !== undefined ? t.promotionsAt : latest(rows0.map((r) => r.at));
  const evaluate = (upTo: Op[]) => {
    const rows = applyRows(rows0, upTo);
    const promotionsAt = latest([...(known ? [known] : []), ...upTo.filter((o) => o.cmd.type !== 'PAY').map((o) => o.at)]);
    const promo = applyPromotions(t.paid ? [] : defs.map(serverDef), rows.map((r) => {
      const g = gross(r);
      return { id: r.id, menuItemId: r.item, categoryId: items.get(r.item)?.categoryId ?? null, quantity: r.qty, unitGross: Math.round(g / r.qty), gross: g, at: new Date(r.at), excluded: !!r.treat || !!r.discount };
    }), {
      now: promotionsAt ? new Date(promotionsAt) : new Date(), timezone, orderType: t.orderType ?? 'DINE_IN', branchId: 'sube', hasCustomer: !!customerAfter(t, upTo),
      usage: new Map(defs.flatMap((d) => (d.used == null ? [] : [[d.id, d.used] as [string, number]]))),
    });
    return { promo, promotionsAt };
  };
  // Ödeme hesap yapmaz: ilk ödemedeki sonuç, sonraki komutlarda da kalır.
  const paid = ops.findIndex((o) => o.cmd.type === 'PAY');
  const { promo, promotionsAt } = evaluate(paid < 0 ? ops : ops.slice(0, paid));
  const rows = applyRows(rows0, ops);
  const guests = guestsAfter(t, ops);
  const lines: PriceLine[] = rows.flatMap((r) => [
    { id: r.id, parentLineId: null, unitPrice: r.unit, quantity: r.qty, taxRateBp: r.tax, treat: r.treat, promoAmount: promo.lines.get(r.id)?.amount, ...rule(r.discount) },
    ...kids(r).map((c, k) => ({ id: `${r.id}/${k}`, parentLineId: r.id, unitPrice: c.unit, quantity: c.qty * r.qty, taxRateBp: c.tax })),
  ]);
  const price = priceTicket(lines, { ...rule(t.discount), promoAmount: promo.ticket.amount, guestCount: guests, serviceChargeType: t.service?.type, serviceChargeValue: t.service?.value });
  return { price, promo, rows, guests, promotionsAt };
}

/** Ekranda ve yayında karşılaştırılan tutarlar. */
export const amounts = ({ price: p }: Priced) => ({
  total: p.total, subtotal: p.subtotal, discountTotal: p.discountTotal, promoTotal: p.promoTotal, treatTotal: p.treatTotal, serviceChargeTotal: p.serviceCharge, taxTotal: p.taxTotal,
});

/** Sunucunun fişteki KDV tablosu (`receipts.service.ts` `billData`): her satır kendi oranında, servis bedeli oranlara net ağırlığıyla. */
export function serverTaxes({ price: p, rows }: Priced) {
  const byRate = new Map<number, { gross: number; tax: number }>();
  const put = (id: string, rate: number) => {
    const l = p.lines.get(id)!;
    const cur = byRate.get(rate) ?? { gross: 0, tax: 0 };
    byRate.set(rate, { gross: cur.gross + l.net, tax: cur.tax + l.tax });
  };
  for (const r of rows) {
    put(r.id, r.tax);
    kids(r).forEach((c, k) => put(`${r.id}/${k}`, c.tax));
  }
  const rates = [...byRate.keys()];
  const parts = p.serviceCharge > 0 ? allocate(p.serviceCharge, rates.map((r) => byRate.get(r)!.gross)) : rates.map(() => 0);
  return rates.map((rateBp, i) => {
    const { gross: g, tax } = byRate.get(rateBp)!;
    return { rateBp, gross: g + parts[i], tax: tax + vatOf(parts[i], rateBp) };
  }).filter((x) => x.gross !== 0).sort((a, b) => a.rateBp - b.rateBp).map((x) => ({ rateBp: x.rateBp, base: x.gross - x.tax, tax: x.tax }));
}

/** Kesintiden önce sunucunun yolladığı adisyon (`ticketView`). */
export function serverTicket(rows0: Row[], t: Terms = {}, defs: AutoPromo[] = [], timezone?: string): Ticket {
  const { price: p, promo, rows, promotionsAt } = serverPrice(rows0, t, defs, [], timezone);
  const view = (d: Discount | undefined, amount: number) => (d ? { ...d, name: 'İndirim', reason: null, byName: null, amount } : null);
  return wire({
    id: 'a', number: 7, version: 3, status: 'OPEN', ...(t.openedAt ? { openedAt: t.openedAt } : {}), orderType: t.orderType ?? 'DINE_IN', payments: [], customerLabel: t.customer ?? null,
    tableId: (t.orderType ?? 'DINE_IN') === 'DINE_IN' ? 'm1' : null, tableName: (t.orderType ?? 'DINE_IN') === 'DINE_IN' ? 'Masa 1' : null,
    total: p.total, subtotal: p.subtotal, taxTotal: p.taxTotal, discountTotal: p.discountTotal, treatTotal: p.treatTotal, promoTotal: p.promoTotal, serviceChargeTotal: p.serviceCharge,
    selectedPromotionIds: [], promotions: promo.notes, promotionsAt, guestCount: t.guests ?? null,
    discount: view(t.discount, p.ticketDiscount),
    serviceCharge: t.service ? { ...t.service, amount: p.serviceCharge, guestCountMissing: p.guestCountMissing } : null,
    paidTotal: t.paid ?? 0, pendingTotal: 0, remaining: p.total - (t.paid ?? 0),
    lines: rows.map((r) => {
      const top = p.tops.get(r.id)!;
      const won = promo.lines.get(r.id);
      const g = gross(r);
      return {
        id: r.id, menuItemId: r.item, kind: kids(r).some((c) => c.kind === 'COMPONENT') ? 'SET' : 'ITEM', name: r.item, code: null, categoryName: null, unitPrice: r.unit, quantity: r.qty, total: lineTotal(r.unit, r.qty),
        displayUnitPrice: Math.round(g / r.qty), displayTotal: g, netTotal: r.treat ? 0 : g - top.lineDiscount - (won?.amount ?? 0), taxRateBp: r.tax,
        addedByName: '', note: r.note ?? null, configKey: kids(r).length ? 'x' : null, createdAt: r.at, orderedAt: r.at, sent: !!r.sent,
        promo: won ? { name: won.name, amount: won.amount } : null, treat: r.treat ? { reason: null, note: null, byName: null } : null, discount: view(r.discount, top.lineDiscount),
        children: kids(r).map((c, k) => ({
          id: `${r.id}/${k}`, kind: c.kind, name: c.name, groupName: null, slotName: null, optionId: null, menuItemId: null, unitPrice: c.unit, priceDelta: c.unit,
          quantity: c.qty * r.qty, unitQuantity: c.qty, total: lineTotal(c.unit, c.qty * r.qty), taxRateBp: c.tax, children: [],
        })),
      };
    }),
  }) as unknown as Ticket;
}

/** Kasanın `GET /pos/terminal/ops`ten bildiği kurallar. */
export const rulesOf = (defs: AutoPromo[], policy: TerminalOps['policy'] = NO_SERVICE, timezone = 'Europe/Istanbul'): PriceRules => wire({ policy, autoPromotions: { timezone, items: defs } });

export const queue = (ops: Op[]) => ops.map(({ cmd, at }, k) => ({ opId: opId(k), kind: 'COMMAND', cmd, createdAt: at }) as unknown as OutboxEntry);
export const pending = (ops: Op[]) => ops.map(({ cmd, at }, k) => ({ opId: opId(k), cmd, createdAt: at, queued: true, outbox: true }));

export interface Tills {
  /** Tek kasa: işlemi yapan kasanın kendi ekranı. */
  own: TicketView;
  /** Ana kasanın yayını. */
  hub: HubTicketView;
  /** İkinci kasa: yalnız yayını görür. */
  second: HubLocalTicket;
  /** İşlemi kendisi yapmış ikinci kasa: yayın + kendi kuyruğu. */
  secondOwn: TicketView;
}

/** Aynı adisyon ve kuyruk her kasada nasıl görünür. `by`: işlemi yapan ikinci kasa mı; verilmezse hepsi onundur. */
export function tills(base: Ticket, ops: Op[], pricing: PriceRules | null, by: (k: number) => boolean = () => true): Tills {
  const own = applyOptimistic(base, pending(ops), items, groups, pricing)!;
  const hub = hubView(base, queue(ops), () => undefined, { items, groups, pricing });
  const sent = wire<HubTicket>(hub.ticket);
  const mine = new Set(ops.flatMap((_, k) => (by(k) ? [opId(k)] : [])));
  return { own, hub, second: fromHubTicket(sent), secondOwn: applyOptimistic(fromHubTicket(sent, mine), pending(ops).filter((p) => mine.has(p.opId)), items, groups, pricing)! };
}
export const seen = (t: Ticket | TicketView) => ({
  total: t.total, subtotal: t.subtotal, discountTotal: t.discountTotal, promoTotal: t.promoTotal, treatTotal: t.treatTotal, serviceChargeTotal: t.serviceChargeTotal ?? 0, taxTotal: t.taxTotal,
});
