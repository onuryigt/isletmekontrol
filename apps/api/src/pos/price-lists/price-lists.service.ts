import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { visibleBranches } from '../../finance/finance-common';
import { tmsg } from '../../i18n/msg';
import { actorName } from '../../stock/stock-common';
import { PosEventsService } from '../events.service';
import { readLayer } from '../settings';
import { foreignPrice, localPrice, lockLists, openRate, repriceLists } from './foreign-list';
import { type PriceScope, terminalsWithout } from './price-lists';
import { type CreatePriceListDto, type FillPriceListDto, type ListPricesDto, MAX_LIST_PRICE, type PriceListCurrencyDto, type PriceListLinksDto } from './price-lists.dto';

type ListRow = { id: string; businessId: string; name: string; currency: string | null; roundTo: number; orderTypes: string[] };
/** Satırın listeye yazılacak hâli; `foreignPrice` yalnız dövizli listede doludur. */
type NewPrice = { target: string; price: number | null; foreignPrice?: number | null };

const idsOf = (rows: { target: string }[], kind: 'item' | 'option') => rows.filter((r) => r.target.startsWith(`${kind}:`)).map((r) => r.target.slice(kind.length + 1));

@Injectable()
export class PriceListsService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService) {}

  private async guard(tx: Tx, access: Access, businessId: string) {
    if (!(await tx.business.findUnique({ where: { id: businessId }, select: { id: true } }))) throw new NotFoundException('İşletme bulunamadı.');
    if (!access.coversBusiness('POS_MANAGE', businessId)) throw new ForbiddenException(tmsg('Bu işletmenin fiyat listelerini yönetme yetkiniz yok.'));
  }

  list(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      if (!(await visibleBranches(tx, access, ['POS_MANAGE'], { businessId })).length) throw new ForbiddenException('Bu şube yetki alanınızda değil.');
      const rows = await tx.posPriceList.findMany({ where: { businessId }, orderBy: { name: 'asc' }, include: { links: true, _count: { select: { prices: true } } } });
      const open = await openAreas(tx, rows.flatMap((r) => r.links));
      return { canEdit: access.coversBusiness('POS_MANAGE', businessId), lists: rows.map((r) => ({ id: r.id, name: r.name, currency: r.currency, priceCount: r._count.prices, ...links(r.links, open), orderTypes: r.orderTypes, updatedByName: r.updatedByName, updatedAt: r.updatedAt })) };
    });
  }

  get(access: Access, id: string) {
    return this.db.run(access, (tx) => this.view(tx, access, id));
  }

  private async load(tx: Tx, access: Access, id: string) {
    const row = await tx.posPriceList.findUnique({ where: { id } });
    if (!row) throw new NotFoundException(tmsg('Fiyat listesi bulunamadı.'));
    await this.guard(tx, access, row.businessId);
    return row;
  }

  private async view(tx: Tx, access: Access, id: string) {
    const row = await this.load(tx, access, id);
    const [prices, linked, rates] = await Promise.all([
      tx.posPriceListPrice.findMany({ where: { listId: id } }), tx.posPriceListLink.findMany({ where: { listId: id } }),
      tx.posCurrencyRate.findMany({ where: { businessId: row.businessId, active: true }, select: { code: true, rate: true }, orderBy: { code: 'asc' } }),
    ]);
    const [items, options] = await Promise.all([
      tx.posMenuItem.findMany({ where: { businessId: row.businessId, id: { in: idsOf(prices, 'item') }, archivedAt: null }, select: { id: true, name: true, price: true } }),
      tx.posOption.findMany({ where: { id: { in: idsOf(prices, 'option') }, archivedAt: null, group: { businessId: row.businessId, archivedAt: null } }, select: { id: true, name: true, priceDelta: true, group: { select: { name: true } } } }),
    ]);
    const known = new Map<string, { name: string; centerPrice: number }>([...items.map((i) => [`item:${i.id}`, { name: i.name, centerPrice: i.price }] as const), ...options.map((o) => [`option:${o.id}`, { name: `${o.group.name} · ${o.name}`, centerPrice: o.priceDelta }] as const)]);
    return {
      id, acceptsWas: true, businessId: row.businessId, name: row.name, ...links(linked, await openAreas(tx, linked)), orderTypes: row.orderTypes, currency: row.currency, roundTo: row.roundTo,
      rate: Number(rates.find((r) => r.code === row.currency)?.rate ?? 0) || null, currencies: rates.map((r) => r.code), updatedByName: row.updatedByName, updatedAt: row.updatedAt,
      // Arşivdeki ürünün fiyatı kayıtta kalır, listede gösterilmez.
      prices: prices.flatMap((p) => { const k = known.get(p.target); return k ? [{ target: p.target, ...k, price: p.price, ...(row.currency ? { foreignPrice: p.foreignPrice } : {}) }] : []; }).sort((a, b) => a.name.localeCompare(b.name, 'tr')),
    };
  }

  private async write<T>(access: Access, id: string, work: (tx: Tx, list: ListRow) => Promise<{ meta: Record<string, unknown>; branchIds?: string[]; result?: T }>) {
    const { view, branchIds } = await this.db.run(access, async (tx) => {
      await lockLists(tx, (await this.load(tx, access, id)).businessId);
      const list = await this.load(tx, access, id);
      const before = await tx.posPriceListLink.findMany({ where: { listId: id }, select: { branchId: true } });
      const done = await work(tx, list);
      await tx.posPriceList.update({ where: { id }, data: { updatedByName: await actorName(tx, access) } });
      await audit(tx, access, { action: 'pos.price_list_saved', entityType: 'PosPriceList', entityId: id, meta: { businessId: list.businessId, name: list.name, ...done.meta } });
      // Sipariş türüne bağlı liste her şubede satılır.
      const typed = list.orderTypes.length ? await tx.branch.findMany({ where: { businessId: list.businessId }, select: { id: true } }) : [];
      return { view: await this.view(tx, access, id), branchIds: [...new Set([...typed.map((b) => b.id), ...before.map((b) => b.branchId), ...(done.branchIds ?? [])])] };
    }, { timeoutMs: 30_000 });
    if (branchIds.length) this.events.publish(branchIds, { type: 'menu' });
    return view;
  }

  private async freeName(tx: Tx, businessId: string, name: string, not?: string) {
    if (await tx.posPriceList.count({ where: { businessId, name: { equals: name, mode: 'insensitive' }, ...(not ? { id: { not } } : {}) } })) throw new ConflictException(tmsg('Bu adla bir fiyat listesi var.'));
  }

  create(access: Access, dto: CreatePriceListDto) {
    return this.db.run(access, async (tx) => {
      await this.guard(tx, access, dto.businessId);
      await lockLists(tx, dto.businessId);
      await this.freeName(tx, dto.businessId, dto.name);
      const source = dto.copyFromId ? await this.load(tx, access, dto.copyFromId) : null;
      if (source && source.businessId !== dto.businessId) throw new NotFoundException(tmsg('Fiyat listesi bulunamadı.'));
      const { id } = await tx.posPriceList.create({ data: { accountId: access.accountId, businessId: dto.businessId, name: dto.name, ...(source ? { currency: source.currency, roundTo: source.roundTo } : {}), updatedByName: await actorName(tx, access) } });
      if (source) {
        const rows = await tx.posPriceListPrice.findMany({ where: { listId: source.id } });
        await tx.posPriceListPrice.createMany({ data: rows.map((r) => ({ id: randomUUID(), accountId: access.accountId, listId: id, target: r.target, price: r.price, foreignPrice: r.foreignPrice })) });
      }
      await audit(tx, access, { action: 'pos.price_list_saved', entityType: 'PosPriceList', entityId: id, meta: { businessId: dto.businessId, name: dto.name, created: true } });
      return this.view(tx, access, id);
    });
  }

  rename(access: Access, id: string, name: string) {
    return this.write(access, id, async (tx, list) => {
      await this.freeName(tx, list.businessId, name, id);
      await tx.posPriceList.update({ where: { id }, data: { name } });
      return { meta: { from: list.name, to: name } };
    });
  }

  /** Dövizi bilmeyen eski ekran dövizli listeye lira yazmasın: istek listenin birimini söyler. */
  private sameCurrency(list: ListRow, currency?: string) {
    if (list.currency !== (currency ?? null)) throw new ConflictException({ statusCode: 409, code: 'POS_PRICE_LIST_CURRENCY', message: tmsg('Bu listenin para birimi değişti. Sayfayı yenileyip fiyatları yeniden yazın.') });
  }

  private async rateOf(tx: Tx, businessId: string, currency: string) {
    const rate = await openRate(tx, businessId, currency);
    if (!rate) throw new ConflictException({ statusCode: 409, code: 'POS_PRICE_LIST_RATE_MISSING', message: tmsg('{code} kuru girilmemiş. Önce ödeme yöntemlerindeki döviz kurlarına ekleyin.', { code: currency }) });
    return rate;
  }

  /** Listenin yazıldığı para birimi. Yazılı fiyatlar bugünkü kurla çevrilir; lira listesine dönünce son fiyatlar kalır. */
  setCurrency(access: Access, id: string, dto: PriceListCurrencyDto) {
    return this.write(access, id, async (tx, list) => {
      const roundTo = dto.roundTo ?? list.roundTo;
      if (dto.currency !== list.currency) {
        const rate = dto.currency && await this.rateOf(tx, list.businessId, dto.currency);
        const rows = await tx.posPriceListPrice.findMany({ where: { listId: id }, select: { target: true, price: true } });
        await this.replace(tx, access.accountId, id, rows.map((r) => ({ ...r, foreignPrice: rate ? foreignPrice(r.price, rate) : null })));
      }
      await tx.posPriceList.update({ where: { id }, data: { currency: dto.currency, roundTo, ...(dto.currency !== list.currency ? { recentRates: [] } : {}) } });
      await repriceLists(tx, list.businessId, { listId: id });
      return { meta: { currency: dto.currency ?? 'TRY', fromCurrency: list.currency ?? 'TRY', roundTo } };
    });
  }

  setPrices(access: Access, id: string, { prices, currency }: ListPricesDto) {
    return this.write(access, id, async (tx, list) => {
      const { businessId } = list;
      this.sameCurrency(list, currency);
      const [items, options] = [idsOf(prices, 'item'), idsOf(prices, 'option')];
      const [i, o] = await Promise.all([
        tx.posMenuItem.count({ where: { businessId, id: { in: items } } }),
        tx.posOption.findMany({ where: { id: { in: options }, group: { businessId } }, select: { id: true, name: true, group: { select: { kind: true } } } }),
      ]);
      if (i !== items.length || o.length !== options.length || prices.some((p) => p.target.startsWith('item:') && (p.price ?? 0) < 0)) throw new BadRequestException(tmsg('Listede bu işletmede olmayan ürün ya da seçenek var.'));
      // Satış ekranı ek ücreti eksi olan seçeneği satmaz; yalnız boy (porsiyon) ürünü ucuzlatabilir.
      const minus = o.find((x) => x.group.kind !== 'PORTION' && prices.some((p) => p.target === `option:${x.id}` && (p.price ?? 0) < 0));
      if (minus) throw new BadRequestException(tmsg('{name}: ek fiyat eksi olamaz.', { name: minus.name }));
      const seen = prices.filter((p) => p.was !== undefined);
      if (seen.length) {
        const now = new Map((await tx.posPriceListPrice.findMany({ where: { listId: id, target: { in: seen.map((p) => p.target) } } })).map((p) => [p.target, list.currency ? p.foreignPrice : p.price]));
        const stale = seen.filter((p) => p.was !== (now.get(p.target) ?? null));
        if (stale.length) throw new ConflictException({ statusCode: 409, code: 'POS_PRICE_LIST_STALE', message: tmsg('Bazı fiyatlar siz düzenlerken değişti; tabloyu yenileyin.'), prices: stale.map((p) => ({ target: p.target, price: now.get(p.target) ?? null })) });
      }
      const rate = list.currency && await this.rateOf(tx, businessId, list.currency);
      const rows: NewPrice[] = rate ? prices.map((p) => ({ target: p.target, foreignPrice: p.price, price: p.price === null ? null : localPrice(p.price, rate, list.roundTo) })) : prices;
      if (rows.some((r) => Math.abs(r.price ?? 0) > MAX_LIST_PRICE)) throw new BadRequestException(tmsg('Bu kurla fiyat listesindeki bazı fiyatlar sınırı aşıyor.'));
      await this.replace(tx, access.accountId, id, rows);
      return { meta: { prices: prices.length } };
    });
  }

  private async replace(tx: Tx, accountId: string, listId: string, prices: NewPrice[]) {
    await tx.posPriceListPrice.deleteMany({ where: { listId, target: { in: prices.map((p) => p.target) } } });
    await tx.posPriceListPrice.createMany({ data: prices.flatMap((p) => (p.price === null ? [] : [{ id: randomUUID(), accountId, listId, target: p.target, price: p.price, foreignPrice: p.foreignPrice ?? null }])) });
  }

  /** Listeyi yüzde ya da tutarla doldurur; seçenek ek ücretlerine dokunmaz. */
  fill(access: Access, id: string, dto: FillPriceListDto) {
    if (dto.percentBp === undefined && dto.amount === undefined) throw new BadRequestException(tmsg('Yüzde ya da tutar girin.'));
    return this.write(access, id, async (tx, list) => {
      const { businessId } = list;
      this.sameCurrency(list, dto.currency);
      const rate = list.currency && await this.rateOf(tx, businessId, list.currency);
      // Listedeki fiyata yapılan zam yinelenirse katlanır: istek, gördüğü listenin hâlâ aynı olduğunu söyler.
      if (dto.from === 'LIST') {
        const { updatedAt } = await tx.posPriceList.findUniqueOrThrow({ where: { id }, select: { updatedAt: true } });
        if (updatedAt.getTime() !== new Date(dto.expectedUpdatedAt!).getTime()) throw new ConflictException({ statusCode: 409, code: 'POS_PRICE_LIST_CHANGED', message: tmsg('Fiyat listesi bu arada değişti. Listeyi yenileyip yeniden deneyin.') });
      }
      const items = await tx.posMenuItem.findMany({ where: { businessId, archivedAt: null, openPrice: false, ...(dto.categoryIds?.length ? { menuCategoryId: { in: dto.categoryIds } } : {}) }, select: { id: true, name: true, price: true } });
      const old = new Map(dto.from === 'LIST' ? (await tx.posPriceListPrice.findMany({ where: { listId: id } })).map((p) => [p.target, rate ? p.foreignPrice ?? foreignPrice(p.price, rate) : p.price]) : []);
      const step = dto.roundTo ?? 1;
      const prices = items.map((i) => {
        const target = `item:${i.id}`, base = old.get(target) ?? (rate ? foreignPrice(i.price, rate) : i.price);
        const exact = (base * (10_000 + (dto.percentBp ?? 0))) / 10_000 + (dto.amount ?? 0);
        if (base && exact <= 0) throw new BadRequestException(tmsg('Bu indirimle fiyat sıfıra düşüyor: {name}', { name: i.name }));
        // Yuvarlama ucuz ürünü bedava yapmaz: en az bir kat.
        const written = exact > 0 ? Math.max(1, Math.round(exact / step)) * step : exact;
        const price = rate ? localPrice(written, rate, list.roundTo) : written;
        if (written < 0 || price > MAX_LIST_PRICE) throw new BadRequestException(tmsg('Fiyat sınırı aşıldı: {name}', { name: i.name }));
        return { target, price, foreignPrice: rate ? written : null };
      });
      await this.replace(tx, access.accountId, id, prices);
      return { meta: { prices: prices.length, percentBp: dto.percentBp ?? null, amount: dto.amount ?? null } };
    });
  }

  /** Tam liste. Yer başka listeye bağlıysa bu listeye geçer. */
  setLinks(access: Access, id: string, dto: PriceListLinksDto) {
    return this.write(access, id, async (tx, { businessId }) => {
      const [branches, areas] = await Promise.all([
        tx.branch.findMany({ where: { businessId, id: { in: dto.branchIds } }, select: { id: true } }),
        tx.posArea.findMany({ where: { id: { in: dto.areaIds }, archivedAt: null, branch: { businessId } }, select: { id: true, branchId: true } }),
      ]);
      if (branches.length !== dto.branchIds.length || areas.length !== dto.areaIds.length) throw new BadRequestException(tmsg('Seçilen şube ya da bölüm bu işletmede yok.'));
      // Arşivdeki bölüm yanıtta görünmez; bağı kalır ki geri alınınca fiyatı değişmesin.
      const linked = await tx.posPriceListLink.findMany({ where: { listId: id } });
      // Kasa ekranı ayrı fiyatı göstermeden yer bağlanırsa kasa bir tutar gösterir, sunucu başka tutar yazar. Var olan bağ kalır.
      const ready = async (scope: PriceScope, branchIds: string[]) => {
        const terminals = await terminalsWithout(tx, branchIds, scope);
        if (terminals.length) throw new ConflictException({ statusCode: 409, code: `POS_${scope}_PRICES_NOT_READY`, terminals, message: tmsg('Şu kasaların ekranı ayrı fiyatı göstermiyor: {kasalar}. Ekranlarını yenileyip yeniden deneyin.', { kasalar: terminals.join(', ') }) });
      };
      const newAreas = areas.filter((a) => !linked.some((l) => l.areaId === a.id));
      if (newAreas.length) await ready('AREA', newAreas.map((a) => a.branchId));
      const every = dto.orderTypes ? (await tx.branch.findMany({ where: { businessId }, select: { id: true } })).map((b) => b.id) : [];
      if (dto.orderTypes) {
        const known = readLayer((await tx.posSettings.findUnique({ where: { businessId }, select: { settings: true } }))?.settings).orderTypes ?? [];
        const lower = (n: string) => n.trim().toLocaleLowerCase('tr');
        const orderTypes = [...new Set(dto.orderTypes.map((n) => known.find((x) => lower(x) === lower(n))))];
        if (orderTypes.includes(undefined)) throw new BadRequestException({ statusCode: 400, code: 'POS_ORDER_TYPE_INVALID', message: tmsg('Bu sipariş türü listede yok; ekranı yenileyip yeniden seçin.') });
        const names = orderTypes as string[];
        const { orderTypes: before } = await tx.posPriceList.findUniqueOrThrow({ where: { id }, select: { orderTypes: true } });
        if (names.some((n) => !before.includes(n))) await ready('TYPE', every);
        for (const other of await tx.posPriceList.findMany({ where: { businessId, id: { not: id }, orderTypes: { hasSome: names } }, select: { id: true, orderTypes: true } })) {
          await tx.posPriceList.update({ where: { id: other.id }, data: { orderTypes: other.orderTypes.filter((n) => !names.includes(n)) } });
        }
        await tx.posPriceList.update({ where: { id }, data: { orderTypes: names } });
      }
      const open = await openAreas(tx, linked);
      const dropped = linked.filter((l) => !l.areaId || open.has(l.areaId)).map((l) => l.id);
      await tx.posPriceListLink.deleteMany({ where: { OR: [{ id: { in: dropped } }, { areaId: { in: dto.areaIds } }, { areaId: null, branchId: { in: dto.branchIds } }] } });
      const row = { accountId: access.accountId, listId: id };
      await tx.posPriceListLink.createMany({ data: [...branches.map((b) => ({ id: randomUUID(), ...row, branchId: b.id, areaId: null })), ...areas.map((a) => ({ id: randomUUID(), ...row, branchId: a.branchId, areaId: a.id }))] });
      return { meta: { branches: branches.length, areas: areas.length, ...(dto.orderTypes ? { orderTypes: dto.orderTypes } : {}) }, branchIds: [...every, ...branches.map((b) => b.id), ...areas.map((a) => a.branchId)] };
    });
  }

  async remove(access: Access, id: string) {
    const { businessId, branchIds } = await this.db.run(access, async (tx) => {
      const list = await this.load(tx, access, id);
      const linked = await tx.posPriceListLink.findMany({ where: { listId: id }, select: { branchId: true } });
      await tx.posPriceList.delete({ where: { id } });
      await audit(tx, access, { action: 'pos.price_list_deleted', entityType: 'PosPriceList', entityId: id, meta: { businessId: list.businessId, name: list.name } });
      return { businessId: list.businessId, branchIds: [...new Set(linked.map((l) => l.branchId))] };
    });
    if (branchIds.length) this.events.publish(branchIds, { type: 'menu' });
    return this.list(access, businessId);
  }
}

type Linked = { branchId: string; areaId: string | null };
const openAreas = async (tx: Tx, rows: Linked[]) => new Set((await tx.posArea.findMany({ where: { id: { in: rows.flatMap((r) => r.areaId ?? []) }, archivedAt: null }, select: { id: true } })).map((a) => a.id));
const links = (rows: Linked[], open: Set<string>) => ({ branchIds: rows.filter((r) => !r.areaId).map((r) => r.branchId), areaIds: rows.flatMap((r) => (r.areaId && open.has(r.areaId) ? [r.areaId] : [])) });
