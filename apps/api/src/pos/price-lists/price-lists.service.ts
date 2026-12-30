import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { visibleBranches } from '../../finance/finance-common';
import { tmsg } from '../../i18n/msg';
import { actorName } from '../../stock/stock-common';
import { PosEventsService } from '../events.service';
import { readLayer } from '../settings';
import { type PriceScope, terminalsWithout } from './price-lists';
import { type CreatePriceListDto, type FillPriceListDto, type ListPriceDto, MAX_LIST_PRICE, type PriceListLinksDto } from './price-lists.dto';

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
      return { canEdit: access.coversBusiness('POS_MANAGE', businessId), lists: rows.map((r) => ({ id: r.id, name: r.name, priceCount: r._count.prices, ...links(r.links, open), orderTypes: r.orderTypes, updatedByName: r.updatedByName, updatedAt: r.updatedAt })) };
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
    const [prices, linked] = await Promise.all([tx.posPriceListPrice.findMany({ where: { listId: id } }), tx.posPriceListLink.findMany({ where: { listId: id } })]);
    const [items, options] = await Promise.all([
      tx.posMenuItem.findMany({ where: { businessId: row.businessId, id: { in: idsOf(prices, 'item') }, archivedAt: null }, select: { id: true, name: true, price: true } }),
      tx.posOption.findMany({ where: { id: { in: idsOf(prices, 'option') }, archivedAt: null, group: { businessId: row.businessId, archivedAt: null } }, select: { id: true, name: true, priceDelta: true, group: { select: { name: true } } } }),
    ]);
    const known = new Map<string, { name: string; centerPrice: number }>([...items.map((i) => [`item:${i.id}`, { name: i.name, centerPrice: i.price }] as const), ...options.map((o) => [`option:${o.id}`, { name: `${o.group.name} · ${o.name}`, centerPrice: o.priceDelta }] as const)]);
    return {
      id, acceptsWas: true, businessId: row.businessId, name: row.name, ...links(linked, await openAreas(tx, linked)), orderTypes: row.orderTypes, updatedByName: row.updatedByName, updatedAt: row.updatedAt,
      // Arşivdeki ürünün fiyatı kayıtta kalır, listede gösterilmez.
      prices: prices.flatMap((p) => { const k = known.get(p.target); return k ? [{ target: p.target, ...k, price: p.price }] : []; }).sort((a, b) => a.name.localeCompare(b.name, 'tr')),
    };
  }

  private async write<T>(access: Access, id: string, work: (tx: Tx, list: { id: string; businessId: string; name: string }) => Promise<{ meta: Record<string, unknown>; branchIds?: string[]; result?: T }>) {
    const { view, branchIds } = await this.db.run(access, async (tx) => {
      const list = await this.load(tx, access, id);
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-fiyat-listesi:${list.businessId}`}, 0))`);
      const before = await tx.posPriceListLink.findMany({ where: { listId: id }, select: { branchId: true } });
      const done = await work(tx, list);
      await tx.posPriceList.update({ where: { id }, data: { updatedByName: await actorName(tx, access) } });
      await audit(tx, access, { action: 'pos.price_list_saved', entityType: 'PosPriceList', entityId: id, meta: { businessId: list.businessId, name: list.name, ...done.meta } });
      return { view: await this.view(tx, access, id), branchIds: [...new Set([...before.map((b) => b.branchId), ...(done.branchIds ?? [])])] };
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
      await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-fiyat-listesi:${dto.businessId}`}, 0))`);
      await this.freeName(tx, dto.businessId, dto.name);
      const source = dto.copyFromId ? await this.load(tx, access, dto.copyFromId) : null;
      if (source && source.businessId !== dto.businessId) throw new NotFoundException(tmsg('Fiyat listesi bulunamadı.'));
      const { id } = await tx.posPriceList.create({ data: { accountId: access.accountId, businessId: dto.businessId, name: dto.name, updatedByName: await actorName(tx, access) } });
      if (source) {
        const rows = await tx.posPriceListPrice.findMany({ where: { listId: source.id } });
        await tx.posPriceListPrice.createMany({ data: rows.map((r) => ({ id: randomUUID(), accountId: access.accountId, listId: id, target: r.target, price: r.price })) });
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

  setPrices(access: Access, id: string, prices: ListPriceDto[]) {
    return this.write(access, id, async (tx, { businessId }) => {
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
        const now = new Map((await tx.posPriceListPrice.findMany({ where: { listId: id, target: { in: seen.map((p) => p.target) } } })).map((p) => [p.target, p.price]));
        const stale = seen.filter((p) => p.was !== (now.get(p.target) ?? null));
        if (stale.length) throw new ConflictException({ statusCode: 409, code: 'POS_PRICE_LIST_STALE', message: tmsg('Bazı fiyatlar siz düzenlerken değişti; tabloyu yenileyin.'), prices: stale.map((p) => ({ target: p.target, price: now.get(p.target) ?? null })) });
      }
      await this.replace(tx, access.accountId, id, prices);
      return { meta: { prices: prices.length } };
    });
  }

  private async replace(tx: Tx, accountId: string, listId: string, prices: ListPriceDto[]) {
    await tx.posPriceListPrice.deleteMany({ where: { listId, target: { in: prices.map((p) => p.target) } } });
    await tx.posPriceListPrice.createMany({ data: prices.flatMap((p) => (p.price === null ? [] : [{ id: randomUUID(), accountId, listId, target: p.target, price: p.price }])) });
  }

  /** Listeyi yüzde ya da tutarla doldurur; seçenek ek ücretlerine dokunmaz. */
  fill(access: Access, id: string, dto: FillPriceListDto) {
    if (dto.percentBp === undefined && dto.amount === undefined) throw new BadRequestException(tmsg('Yüzde ya da tutar girin.'));
    return this.write(access, id, async (tx, { businessId }) => {
      // Listedeki fiyata yapılan zam yinelenirse katlanır: istek, gördüğü listenin hâlâ aynı olduğunu söyler.
      if (dto.from === 'LIST') {
        const { updatedAt } = await tx.posPriceList.findUniqueOrThrow({ where: { id }, select: { updatedAt: true } });
        if (updatedAt.getTime() !== new Date(dto.expectedUpdatedAt!).getTime()) throw new ConflictException({ statusCode: 409, code: 'POS_PRICE_LIST_CHANGED', message: tmsg('Fiyat listesi bu arada değişti. Listeyi yenileyip yeniden deneyin.') });
      }
      const items = await tx.posMenuItem.findMany({ where: { businessId, archivedAt: null, openPrice: false, ...(dto.categoryIds?.length ? { menuCategoryId: { in: dto.categoryIds } } : {}) }, select: { id: true, name: true, price: true } });
      const old = new Map(dto.from === 'LIST' ? (await tx.posPriceListPrice.findMany({ where: { listId: id } })).map((p) => [p.target, p.price]) : []);
      const step = dto.roundTo ?? 1;
      const prices = items.map((i) => {
        const target = `item:${i.id}`, base = old.get(target) ?? i.price;
        const price = Math.round(((base * (10_000 + (dto.percentBp ?? 0))) / 10_000 + (dto.amount ?? 0)) / step) * step;
        if (price < 0 || price > MAX_LIST_PRICE) throw new BadRequestException(tmsg('Fiyat sınırı aşıldı: {name}', { name: i.name }));
        return { target, price };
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
