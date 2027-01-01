/** Adlı fiyat listelerinin satış tarafı (docs/sozlesme/fiyat-listeleri.md). */
import { ConflictException } from '@nestjs/common';

import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { canSell, isRole } from '../settings';
import { localPrice, rateAt } from './foreign-list';

type Price = { target: string; price: number };
type Priced = { currency: string | null; prices: (Price & { foreignPrice: number | null })[] };
const PRICES = { select: { target: true, price: true, foreignPrice: true }, orderBy: { target: 'asc' } } as const;
/** Dövizli listede kasa yazılan döviz fiyatını da gösterir (`foreign`). */
const pack = ({ currency, prices }: Priced) => ({ ...(currency ? { currency } : {}), prices: prices.map(({ foreignPrice, ...p }) => (currency && foreignPrice !== null ? { ...p, foreign: foreignPrice } : p)) });

/** Kasa ekranının ayrıca göstermesi gereken fiyatlar: bölümün ve sipariş türünün listesi. */
export type PriceScope = 'AREA' | 'TYPE';
export type PricePlace = {
  /** Masadaki adisyonun masası. */
  tableId?: string | null;
  /** Adisyonun kendi türü (`settings.orderTypes`). */
  typeName?: string | null;
  /** Kalemi giren kasa: gösteremediği fiyatla satamaz. Kesintideki satışta ve müşterinin siparişinde verilmez. */
  terminalId?: string | null;
  /** Kesintide girilen kalemin fiyatının gösterildiği an: dövizli liste o anki kurla hesaplanır. */
  pricedAt?: Date | null;
};

/** Şubeye, (masadaki adisyonda) masanın bölümüne ve adisyonun türüne bağlı listelerin fiyatları. */
export async function listPrices(tx: Tx, branchId: string, place: PricePlace = {}): Promise<{ branch: Price[]; area: Price[]; type: Price[] }> {
  const { tableId, typeName, terminalId, pricedAt } = place;
  const [links, typed] = await Promise.all([
    tx.posPriceListLink.findMany({ where: { branchId }, select: { listId: true, areaId: true } }),
    typeName ? tx.branch.findUniqueOrThrow({ where: { id: branchId }, select: { businessId: true } }).then(({ businessId }) => tx.posPriceList.findFirst({ where: { businessId, orderTypes: { has: typeName } }, select: { id: true } })) : null,
  ]);
  const areaId = tableId && links.some((l) => l.areaId) ? (await tx.posTable.findFirst({ where: { id: tableId, branchId }, select: { areaId: true } }))?.areaId : null;
  const branch = links.find((l) => !l.areaId)?.listId, area = areaId ? links.find((l) => l.areaId === areaId)?.listId : undefined;
  const ids = [branch, area, typed?.id].filter((x): x is string => !!x);
  const rows = ids.length ? await tx.posPriceListPrice.findMany({ where: { listId: { in: ids } }, select: { listId: true, target: true, price: true, foreignPrice: true } }) : [];
  if (pricedAt && rows.some((r) => r.foreignPrice !== null)) {
    const lists = new Map((await tx.posPriceList.findMany({ where: { id: { in: ids } }, select: { id: true, roundTo: true, recentRates: true } })).map((l) => [l.id, { step: l.roundTo, rate: rateAt(l.recentRates, pricedAt) }]));
    for (const r of rows) {
      const { rate, step } = lists.get(r.listId)!;
      if (rate && r.foreignPrice !== null) r.price = localPrice(r.foreignPrice, rate, step);
    }
  }
  const of = (id?: string) => (id ? rows.filter((r) => r.listId === id) : []);
  const out = { branch: of(branch), area: of(area), type: of(typed?.id) };
  if (terminalId && (out.area.length || out.type.length)) {
    const { priceScopes } = await tx.posTerminal.findUniqueOrThrow({ where: { id: terminalId }, select: { priceScopes: true } });
    if ((out.area.length && !priceScopes.includes('AREA')) || (out.type.length && !priceScopes.includes('TYPE'))) throw new ConflictException({ statusCode: 409, code: 'POS_SCREEN_OUTDATED', message: tmsg('Bu kasanın ekranı eski, ayrı fiyatı gösteremiyor. Ekranı yenileyip yeniden deneyin.') });
  }
  return out;
}

/** Şubelerde son 7 günde açılmış, bu fiyatı gösterebildiğini bildirmemiş satış ekranlarının adları. */
export async function terminalsWithout(tx: Tx, branchIds: string[], scope: PriceScope): Promise<string[]> {
  const rows = await tx.posTerminal.findMany({
    where: { branchId: { in: branchIds }, revokedAt: null, pairedAt: { not: null }, lastSeenAt: { gte: new Date(Date.now() - 7 * 86_400_000) }, NOT: { priceScopes: { has: scope } } },
    select: { name: true, profile: { select: { role: true, archivedAt: true } } }, orderBy: { name: 'asc' },
  });
  return rows.filter(({ profile: p }) => !p || p.archivedAt || !isRole(p.role) || canSell(p.role)).map((r) => r.name);
}

/** Şubeye bağlı listede fiyatı olan ürünler: etiket, terazi, basılı menü ve tanıtım ekranı kasayla aynı fiyatı yazar. */
export async function branchListPrices(tx: Tx, branchId: string | null): Promise<Map<string, number>> {
  const { branch } = branchId ? await listPrices(tx, branchId) : { branch: [] };
  return new Map(branch.flatMap((r) => (r.target.startsWith('item:') ? [[r.target.slice(5), r.price] as const] : [])));
}

/** Satış paketi: bölümlere bağlı listeler ve yalnız ayrı fiyatlı hedefleri. */
export async function areaPrices(tx: Tx, branchId: string) {
  const links = await tx.posPriceListLink.findMany({ where: { branchId, areaId: { not: null } }, select: { listId: true, areaId: true }, orderBy: { areaId: 'asc' } });
  if (!links.length) return [];
  const lists = await tx.posPriceList.findMany({ where: { id: { in: links.map((l) => l.listId) } }, select: { id: true, name: true, currency: true, prices: PRICES }, orderBy: { id: 'asc' } });
  return lists.map((l) => ({ name: l.name, areaIds: links.filter((k) => k.listId === l.id).map((k) => k.areaId!), ...pack(l) }));
}

/** Satış paketi: sipariş türlerine bağlı listeler. */
export async function typePrices(tx: Tx, businessId: string) {
  const lists = await tx.posPriceList.findMany({ where: { businessId, orderTypes: { isEmpty: false } }, select: { name: true, orderTypes: true, currency: true, prices: PRICES }, orderBy: { id: 'asc' } });
  return lists.filter((l) => l.prices.length).map((l) => ({ name: l.name, orderTypes: l.orderTypes, ...pack(l) }));
}

/** Şubeye bağlı dövizli listede yazılan fiyat; ürün başka fiyatla satılıyorsa (kanal fiyatı) verilmez. */
export async function branchForeign(tx: Tx, branchId: string): Promise<(itemId: string, price: number) => { code: string; amount: number } | undefined> {
  const list = await tx.posPriceList.findFirst({ where: { currency: { not: null }, links: { some: { branchId, areaId: null } } }, select: { currency: true, prices: PRICES } });
  const rows = new Map(list?.prices.map((p) => [p.target, p]));
  return (itemId, price) => { const row = rows.get(`item:${itemId}`); return row?.foreignPrice != null && row.price === price ? { code: list!.currency!, amount: row.foreignPrice } : undefined; };
}
