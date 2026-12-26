/**
 * Veri API'sinde katalog (docs/sozlesme/dis-programdan-urun-yazma.md): dış
 * program ürün, seçim grubu ve fiyatı kendi koduyla yazar.
 *
 * Ürün ve seçenek işletmenin bütün şubelerinde ortaktır; bu yüzden onları ve
 * varsayılan fiyatı yalnız işletmenin bütün açık şubelerini kapsayan anahtar
 * yazar. Şubeye verilmiş anahtar yalnız o şubenin fiyatını ve satış durumunu
 * değiştirir. İstek tek işlemdir; `Idempotency-Key` ile yinelenirse ilk yanıt
 * döner.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';

import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { translateText } from '../i18n/dictionary';
import { requestLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import { branchBlocks } from '../modules/branch-policy';
import { moduleDisabled } from '../modules/errors';
import { isModuleEnabled } from '../modules/module-state';
import { validateBody, wantsDryRun } from '../pos-hub/source-events';
import { PosEventsService } from '../pos/events.service';
import { type ExternalActor, loadCodes, type WriteResult, writePrices } from '../pos/external-catalog';
import { writeItems } from '../pos/external-items';
import { writeGroups } from '../pos/external-options';
import { categoryPath } from '../pos/menu-tree';
import { ApiKeyContext, assertBranchInScope } from './api-key.guard';
import { CatalogReadQueryDto, WriteGroupsDto, WriteItemsDto, WritePricesDto } from './catalog-write.dto';
import { decodeCursor, page, tl, V1_DEFAULT_LIMIT } from './v1.service';

export const WRITE_REQUEST_RETENTION_DAYS = 30;
const WRITE_TIMEOUT_MS = 60_000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const NEEDS = ['API_ACCESS', 'POS'] as const;

export interface WriteQuery {
  businessId?: string;
  branchId?: string;
  dryRun?: string;
}

interface Target {
  businessId: string;
  /** Doluysa yalnız bu şube yazılır. */
  branchId: string | null;
  /** Kasası yenilenecek şubeler. */
  branches: string[];
}

/** Denemede her şey çalışır, sonunda işlem geri alınır. */
class DryRun extends Error {
  constructor(readonly result: WriteResult) {
    super('dry-run');
  }
}

const bad = (message: string) => new BadRequestException({ statusCode: 400, code: 'VALIDATION', message });
const outOfScope = (message: string) => new ForbiddenException({ statusCode: 403, code: 'BRANCH_SCOPE', message });

function uuidParam(name: string, v: unknown): string | null {
  if (v === undefined) return null;
  if (typeof v !== 'string' || !UUID.test(v)) throw bad(tmsg('{alan} geçerli bir kimlik olmalı.', { alan: name }));
  return v.toLowerCase();
}

@Injectable()
export class CatalogWriteService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService) {}

  async items(key: ApiKeyContext, q: WriteQuery, body: unknown, requestId?: string) {
    const dto = await validateBody(WriteItemsDto, body);
    return this.write(key, 'items', q, body, requestId, (tx, a, t) => writeItems(tx, a, t.businessId, dto.items, dto.reason || null));
  }

  async optionGroups(key: ApiKeyContext, q: WriteQuery, body: unknown, requestId?: string) {
    const dto = await validateBody(WriteGroupsDto, body);
    return this.write(key, 'option-groups', q, body, requestId, (tx, a, t) => writeGroups(tx, a, t.businessId, dto.groups));
  }

  async prices(key: ApiKeyContext, q: WriteQuery, body: unknown, requestId?: string) {
    const dto = await validateBody(WritePricesDto, body);
    return this.write(key, 'prices', q, body, requestId, (tx, a, t) => writePrices(tx, a, t, dto.prices, dto.reason || null));
  }

  private async write(key: ApiKeyContext, route: 'items' | 'option-groups' | 'prices', q: WriteQuery, body: unknown, requestId: string | undefined, fn: (tx: Tx, a: ExternalActor, t: Target) => Promise<WriteResult>) {
    const businessId = uuidParam('businessId', q.businessId);
    const branchId = uuidParam('branchId', q.branchId);
    if (route === 'prices' ? !businessId === !branchId : !businessId || branchId) {
      throw bad(route === 'prices' ? 'businessId ya da branchId sorgu parametrelerinden biri gerekli.' : 'businessId sorgu parametresi gerekli; branchId yalnız fiyatta kullanılır.');
    }
    if (requestId !== undefined && !/^[\x21-\x7e]{1,200}$/.test(requestId)) throw bad('Idempotency-Key en çok 200 karakter, boşluksuz ASCII olmalı.');
    const dryRun = wantsDryRun(q.dryRun);
    const hash = createHash('sha256').update(JSON.stringify([route, businessId, branchId, body])).digest('hex');
    const lang = await requestLanguage();
    let touched: string[] = [];
    try {
      const out = await this.db.run(
        { accountId: key.accountId },
        async (tx) => {
          const t = await this.target(tx, key, businessId, branchId);
          if (requestId && !dryRun) {
            // Aynı istek aynı anda iki kez gelirse ikincisi ilkinin yanıtını bekler.
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`api-write:${key.keyId}:${requestId}`}, 0))`;
            const old = await tx.apiWriteRequest.findUnique({ where: { accountId_keyId_requestId: { accountId: key.accountId, keyId: key.keyId, requestId } } });
            if (old && old.bodyHash !== hash) throw new ConflictException({ statusCode: 409, code: 'IDEMPOTENCY_CONFLICT', message: 'Bu Idempotency-Key başka bir istekte kullanıldı; yeni istek için yeni değer gönderin.' });
            if (old) return { ...(old.response as unknown as WriteResult), replayed: true };
          }
          const row = await tx.apiKey.findUniqueOrThrow({ where: { id: key.keyId }, select: { name: true } });
          const a: ExternalActor = { accountId: key.accountId, userId: null, membershipId: null, name: `API · ${row.name}`, keyPrefix: key.prefix };
          const result = await fn(tx, a, t);
          if (dryRun) throw new DryRun(result);
          if (requestId) await tx.apiWriteRequest.create({ data: { accountId: key.accountId, keyId: key.keyId, requestId, bodyHash: hash, response: result as unknown as Prisma.InputJsonObject } });
          if (result.created + result.updated > 0) {
            await audit(tx, a, {
              action: 'api.catalog_written', entityType: 'API_KEY', entityId: key.keyId,
              meta: { via: 'API', keyPrefix: key.prefix, route, businessId: t.businessId, branchId: t.branchId, received: result.received, created: result.created, updated: result.updated, drafted: result.drafted, failed: result.failed },
            });
            touched = t.branches;
          }
          return { ...result, replayed: false };
        },
        { timeoutMs: WRITE_TIMEOUT_MS },
      );
      if (touched.length) this.events.publish(touched, { type: 'menu' });
      return this.view(out, lang);
    } catch (e) {
      if (e instanceof DryRun) return { ...this.view({ ...e.result, replayed: false }, lang), dryRun: true };
      throw e;
    }
  }

  private view<T extends WriteResult>(r: T, lang: Parameters<typeof translateText>[0]) {
    return { ...r, errors: r.errors.map((e) => ({ ...e, message: translateText(lang, e.message) })) };
  }

  /** Yazılacak yer anahtarın kapsamında mı, modüller açık mı. */
  private async target(tx: Tx, key: ApiKeyContext, businessId: string | null, branchId: string | null): Promise<Target> {
    if (branchId) {
      assertBranchInScope(key, branchId);
      await this.modules(tx, key, [branchId]);
      const b = await tx.branch.findFirst({ where: { id: branchId, archivedAt: null, business: { archivedAt: null } }, select: { businessId: true } });
      if (!b) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'Şube bulunamadı.' });
      return { businessId: b.businessId, branchId, branches: [branchId] };
    }
    const open = await this.openBranches(tx, businessId!);
    if (key.branchIds.length && !(open.length && open.every((id) => key.branchIds.includes(id)))) {
      throw outOfScope('Ürün, seçenek ve varsayılan fiyat işletmenin bütün şubelerini etkiler; bütün açık şubeleri kapsayan anahtar gerekir. Tek şubenin fiyatı için branchId kullanın.');
    }
    await this.modules(tx, key, open);
    return { businessId: businessId!, branchId: null, branches: open };
  }

  private async openBranches(tx: Tx, businessId: string) {
    const b = await tx.business.findFirst({ where: { id: businessId, archivedAt: null }, select: { branches: { where: { archivedAt: null }, select: { id: true } } } });
    if (!b) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'İşletme bulunamadı.' });
    return b.branches.map((x) => x.id);
  }

  /** Etkilenecek şubelerden birinde API ya da satış ekranı kapalıysa oraya dışarıdan yazılmaz. */
  private async modules(tx: Tx, key: ApiKeyContext, branchIds: string[]) {
    const off = (await branchBlocks(tx, key.accountId)).filter((b) => branchIds.includes(b.branchId)).flatMap((b) => b.blocked);
    for (const m of NEEDS) if (off.includes(m) || !(await isModuleEnabled(tx, m))) throw moduleDisabled(m);
  }

  // ---- Okuma ----

  readItems(key: ApiKeyContext, q: CatalogReadQueryDto) {
    return this.read(key, q, async (tx, businessId, branchId, cursor, limit) => {
      const rows = await tx.posMenuItem.findMany({
        where: { businessId, ...cursor }, orderBy: { id: 'asc' }, take: limit + 1,
        select: { id: true, name: true, code: true, barcode: true, menuCategoryId: true, price: true, taxRateBp: true, saleUnit: true, kind: true, active: true, archivedAt: true, updatedAt: true },
      });
      const p = page(rows, limit);
      const ids = p.items.map((i) => i.id);
      const [codes, categories, own, links] = [
        await tx.posExternalCode.findMany({ where: { itemId: { in: ids } }, select: { itemId: true, externalId: true } }),
        await tx.posMenuCategory.findMany({ where: { businessId }, select: { id: true, name: true, parentId: true } }),
        branchId ? await tx.posMenuItemPrice.findMany({ where: { branchId, itemId: { in: ids } }, select: { itemId: true, price: true, available: true } }) : [],
        await tx.posMenuItemOptionGroup.findMany({ where: { itemId: { in: ids } }, orderBy: { sortOrder: 'asc' }, select: { itemId: true, groupId: true } }),
      ];
      const codeOf = new Map(codes.map((c) => [c.itemId, c.externalId]));
      const ownOf = new Map(own.map((o) => [o.itemId, o]));
      return {
        items: p.items.map(({ taxRateBp, archivedAt, menuCategoryId, price, ...i }) => ({
          ...i, externalId: codeOf.get(i.id) ?? null, category: menuCategoryId ? categoryPath(categories, menuCategoryId, ' > ') : null, price: tl(price), taxRate: taxRateBp / 100, archived: !!archivedAt,
          optionGroupIds: links.filter((l) => l.itemId === i.id).map((l) => l.groupId),
          ...(branchId ? { branchPrice: tl(ownOf.get(i.id)?.price), available: ownOf.get(i.id)?.available ?? true } : {}),
        })),
        nextCursor: p.nextCursor,
      };
    });
  }

  readOptionGroups(key: ApiKeyContext, q: CatalogReadQueryDto) {
    return this.read(key, q, async (tx, businessId, branchId, cursor, limit) => {
      const rows = await tx.posOptionGroup.findMany({
        where: { businessId, ...cursor }, orderBy: { id: 'asc' }, take: limit + 1,
        select: {
          id: true, name: true, prompt: true, kind: true, minSelect: true, maxSelect: true, allowRepeat: true, archivedAt: true, updatedAt: true,
          options: { where: { archivedAt: null }, orderBy: { sortOrder: 'asc' }, select: { id: true, name: true, priceDelta: true, isDefault: true, active: true, taxRateBp: true, multiplierMilli: true } },
        },
      });
      const p = page(rows, limit);
      const ids = p.items.map((g) => g.id);
      const codeOf = new Map([...(await loadCodes(tx, 'GROUP', [businessId])), ...(await loadCodes(tx, 'OPTION', ids))].map((c) => [c.target, c.externalId]));
      const own = branchId ? await tx.posOptionPrice.findMany({ where: { branchId, option: { groupId: { in: ids } } }, select: { optionId: true, priceDelta: true } }) : [];
      const ownOf = new Map(own.map((o) => [o.optionId, o.priceDelta]));
      const limits = await tx.posMenuItemOptionGroup.findMany({
        where: { groupId: { in: ids }, OR: [{ minSelect: { not: null } }, { maxSelect: { not: null } }] },
        orderBy: { itemId: 'asc' }, select: { groupId: true, itemId: true, minSelect: true, maxSelect: true },
      });
      return {
        items: p.items.map(({ archivedAt, options, ...g }) => ({
          ...g, externalId: codeOf.get(g.id) ?? null, archived: !!archivedAt,
          itemLimits: limits.filter((l) => l.groupId === g.id).map(({ groupId: _, ...l }) => l),
          options: options.map(({ priceDelta, taxRateBp, multiplierMilli, ...o }) => ({
            ...o, externalId: codeOf.get(o.id) ?? null, price: tl(priceDelta),
            taxRate: taxRateBp === null ? null : taxRateBp / 100, multiplier: multiplierMilli === null ? null : multiplierMilli / 1000,
            ...(branchId ? { branchPrice: tl(ownOf.get(o.id)) } : {}),
          })),
        })),
        nextCursor: p.nextCursor,
      };
    });
  }

  private read<T>(key: ApiKeyContext, q: CatalogReadQueryDto, fn: (tx: Tx, businessId: string, branchId: string | null, cursor: { id?: { gt: string } }, limit: number) => Promise<T>) {
    const cursor = decodeCursor(q.cursor);
    if (cursor?.at) throw bad('Geçersiz sayfa imleci.');
    const businessId = q.businessId.toLowerCase();
    const branchId = q.branchId?.toLowerCase() ?? null;
    if (branchId) assertBranchInScope(key, branchId);
    return this.db.run({ accountId: key.accountId }, async (tx) => {
      const open = await this.openBranches(tx, businessId);
      if (key.branchIds.length && !open.some((id) => key.branchIds.includes(id))) throw outOfScope('Bu anahtar bu şubenin verisine erişemez.');
      if (branchId && !open.includes(branchId)) throw new NotFoundException({ statusCode: 404, code: 'NOT_FOUND', message: 'Şube bulunamadı.' });
      // Katalog ortaktır: anahtarın gördüğü şubelerden biri açık olsun yeter.
      const mine = branchId ? [branchId] : open.filter((id) => !key.branchIds.length || key.branchIds.includes(id));
      const blocks = await branchBlocks(tx, key.accountId);
      for (const m of NEEDS) {
        const usable = mine.filter((id) => !blocks.some((b) => b.branchId === id && b.blocked.includes(m)));
        if (!(await isModuleEnabled(tx, m)) || (mine.length && !usable.length)) throw moduleDisabled(m);
      }
      return fn(tx, businessId, branchId, cursor ? { id: { gt: cursor.id } } : {}, q.limit ?? V1_DEFAULT_LIMIT);
    });
  }
}
