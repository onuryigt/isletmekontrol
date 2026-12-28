/**
 * Ürün etiketleri: işletme bir kez tanımlar, ürün birden çoğunu taşır. Misafir
 * menüsü etiket listesini çevirileriyle, ürünün bağlarını kimlikle döner. QR
 * menü ayarındaki serbest `tag` metni ayrıdır; bu etiketler onu değiştirmez.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type PosItemTag } from '@prisma/client';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { fieldChanges } from '../../audit/changes';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { lockItems } from '../price-writer';
import type { ReorderDto } from '../pos.dto';
import type { CreateItemTagDto, TagItemsDto, UpdateItemTagDto } from './item-tags.dto';
import { presetGroupNames, presetNames, TAG_LANGS, TAG_PRESETS, tagKey, type TagNames } from './tag-presets';

/** Misafir menüsünde en çok bu kadar hızlı süzgeç düğmesi. */
export const QUICK_TAG_LIMIT = 3;
export const TAG_LIMIT = 100;
export const ITEM_TAG_LIMIT = 10;
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

function namesInput(v: unknown): TagNames | null {
  const out: TagNames = {};
  for (const [lang, raw] of Object.entries((v ?? {}) as Record<string, unknown>)) {
    if (!(TAG_LANGS as readonly string[]).includes(lang)) throw new BadRequestException(tmsg('Desteklenmeyen dil: {lang}', { lang }));
    const text = typeof raw === 'string' ? raw.trim() : raw;
    if (text === null || text === '') continue;
    if (typeof text !== 'string') throw new BadRequestException(tmsg('Ad metin olmalı.'));
    if (text.length > 40) throw new BadRequestException(tmsg('Ad en çok {max} karakter olabilir.', { max: 40 }));
    out[lang as keyof TagNames] = text;
  }
  return Object.keys(out).length ? out : null;
}
const jsonNames = (v: TagNames | null) => v ?? Prisma.DbNull;
const saved = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as TagNames) : {});
/** Hazır çeviri yalnız işletmenin yazmadığı dili doldurur. */
const namesOf = (t: Pick<PosItemTag, 'name' | 'nameI18n'>): TagNames => ({ ...presetNames(t.name), ...saved(t.nameI18n) });
const groupNamesOf = (t: Pick<PosItemTag, 'groupName' | 'groupI18n'>): TagNames => ({ ...presetGroupNames(t.groupName), ...saved(t.groupI18n) });
const order: Prisma.PosItemTagOrderByWithRelationInput[] = [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }];

const tagView = (t: PosItemTag) => ({
  id: t.id, name: t.name, nameI18n: namesOf(t), group: t.groupName, groupI18n: groupNamesOf(t), quick: t.quick, sortOrder: t.sortOrder, archived: !!t.archivedAt,
});

/** Ürün → açık etiketleri (etiket sırasıyla). */
export async function loadItemTags(tx: Tx, businessId: string, itemIds?: string[]) {
  const tags = await tx.posItemTag.findMany({ where: { businessId, archivedAt: null }, orderBy: order });
  const rank = new Map(tags.map((t, i) => [t.id, i]));
  const links = new Map<string, string[]>();
  if (tags.length) {
    for (const l of await tx.posMenuItemTag.findMany({ where: { businessId, ...(itemIds ? { itemId: { in: itemIds } } : {}) }, select: { itemId: true, tagId: true } })) {
      if (rank.has(l.tagId)) links.set(l.itemId, [...(links.get(l.itemId) ?? []), l.tagId]);
    }
  }
  for (const ids of links.values()) ids.sort((a, b) => rank.get(a)! - rank.get(b)!);
  return { tags, links };
}

/** Misafir menüsüne giden liste: yalnız menüdeki ürünlerde kullanılan etiketler. */
export function guestTags(tags: PosItemTag[], used: ReadonlySet<string>) {
  return tags.filter((t) => used.has(t.id)).map((t) => ({
    id: t.id, name: t.name, names: namesOf(t), quick: t.quick, ...(t.groupName ? { group: t.groupName, groupNames: groupNamesOf(t) } : {}),
  }));
}

/** Ürünün etiketlerini tam liste olarak yazar; denetim izi için adları döner. Ürün satırı çağıranın işleminde kilitli olmalı. */
export async function writeItemTags(tx: Tx, item: { id: string; accountId: string; businessId: string }, raw: string[]) {
  const ids = [...new Set(raw.map((id) => id.toLowerCase()))];
  const before = (await loadItemTags(tx, item.businessId, [item.id])).links.get(item.id) ?? [];
  const rows = await tx.posItemTag.findMany({ where: { accountId: item.accountId, businessId: item.businessId, id: { in: [...ids, ...before] } }, orderBy: order, select: { id: true, name: true, archivedAt: true } });
  const open = new Set(rows.filter((r) => !r.archivedAt).map((r) => r.id));
  if (ids.some((id) => !open.has(id))) throw bad('POS_TAG_INVALID', 'Etiketleri bu işletmenin açık etiketlerinden seçin.');
  // Arşivdeki etiketin bağı kalır: etiket geri alınınca ürünler de geri gelir.
  await tx.posMenuItemTag.deleteMany({ where: { itemId: item.id, tagId: { in: before.filter((id) => !ids.includes(id)) } } });
  await tx.posMenuItemTag.createMany({ data: ids.map((tagId) => ({ accountId: item.accountId, businessId: item.businessId, itemId: item.id, tagId })), skipDuplicates: true });
  const names = (of: string[]) => rows.filter((r) => of.includes(r.id)).map((r) => r.name);
  return { before: names(before), after: names(ids) };
}

@Injectable()
export class ItemTagsService {
  constructor(private readonly db: PrismaService) {}

  private async business(tx: Tx, access: Access, businessId: string, write: boolean) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { archivedAt: true, branches: { where: { archivedAt: null }, select: { id: true, businessId: true } } } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    const all = access.coversBusiness('POS_MANAGE', businessId);
    if (!all && (write || !b.branches.some((x) => access.coversBranch('POS_MANAGE', x)))) throw new ForbiddenException('Bu işletmenin satış kataloğunu düzenleme yetkiniz yok.');
    return all;
  }
  private async lock(tx: Tx, businessId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-item-tags:' + businessId}, 0))`;
  }
  private async one(tx: Tx, access: Access, id: string) {
    const t = await tx.posItemTag.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Etiket bulunamadı.');
    await this.business(tx, access, t.businessId, true);
    await this.lock(tx, t.businessId);
    return tx.posItemTag.findUniqueOrThrow({ where: { id } });
  }
  /** Kilit altında: ad tekil, sayı ve hızlı düğme sınırı aşılmaz. */
  private async check(tx: Tx, businessId: string, selfId: string | null, next: { nameKey: string; quick: boolean }) {
    const others = await tx.posItemTag.findMany({ where: { businessId, archivedAt: null, ...(selfId ? { id: { not: selfId } } : {}) }, select: { nameKey: true, quick: true } });
    if (others.some((o) => o.nameKey === next.nameKey)) throw new ConflictException({ statusCode: 409, code: 'POS_TAG_EXISTS', message: 'Bu adda bir etiket var.' });
    if (others.length >= TAG_LIMIT) throw bad('POS_TAG_LIMIT', tmsg('En çok {n} etiket açılabilir.', { n: TAG_LIMIT }));
    if (next.quick && others.filter((o) => o.quick).length >= QUICK_TAG_LIMIT) throw bad('POS_TAG_QUICK_LIMIT', tmsg('En çok {n} etiket hızlı süzgeç olabilir. Önce birini kapatın.', { n: QUICK_TAG_LIMIT }));
  }

  list(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      const canEdit = await this.business(tx, access, businessId, false);
      const tags = await tx.posItemTag.findMany({ where: { businessId }, orderBy: order, include: { _count: { select: { items: { where: { item: { archivedAt: null } } } } } } });
      const used = new Set(tags.filter((t) => !t.archivedAt).map((t) => t.nameKey));
      return {
        canEdit, languages: TAG_LANGS, limits: { tags: TAG_LIMIT, perItem: ITEM_TAG_LIMIT, quick: QUICK_TAG_LIMIT },
        tags: tags.map((t) => ({ ...tagView(t), itemCount: t._count.items })),
        /** Henüz açılmamış hazır etiketler. */
        presets: TAG_PRESETS.filter((p) => !used.has(tagKey(p.name))).map((p) => ({ name: p.name, nameI18n: p.names, group: p.group, groupI18n: p.groupNames })),
      };
    });
  }

  create(access: Access, dto: CreateItemTagDto) {
    return this.db.run(access, async (tx) => {
      const { businessId } = dto;
      await this.business(tx, access, businessId, true);
      await this.lock(tx, businessId);
      const nameKey = tagKey(dto.name);
      await this.check(tx, businessId, null, { nameKey, quick: !!dto.quick });
      const max = await tx.posItemTag.aggregate({ where: { businessId }, _max: { sortOrder: true } });
      const t = await tx.posItemTag.create({ data: {
        accountId: access.accountId, businessId, name: dto.name, nameKey, nameI18n: jsonNames(namesInput(dto.nameI18n)),
        groupName: dto.group || null, groupI18n: jsonNames(dto.group ? namesInput(dto.groupI18n) : null), quick: dto.quick ?? false, sortOrder: (max._max.sortOrder ?? -1) + 1,
      } });
      await audit(tx, access, { action: 'pos.item_tag_created', entityType: 'PosItemTag', entityId: t.id, meta: { name: t.name, quick: t.quick } });
      return tagView(t);
    });
  }

  update(access: Access, id: string, dto: UpdateItemTagDto) {
    return this.db.run(access, async (tx) => {
      const t = await this.one(tx, access, id);
      const archived = dto.archived ?? !!t.archivedAt;
      const next = { nameKey: tagKey(dto.name ?? t.name), quick: dto.quick ?? t.quick };
      if (!archived) await this.check(tx, t.businessId, id, next);
      const group = dto.group === undefined ? t.groupName : dto.group || null;
      const row = await tx.posItemTag.update({ where: { id }, data: {
        name: dto.name, nameKey: next.nameKey, quick: dto.quick, groupName: group,
        // Yeni adın altında eski anlamın çevirisi kalmasın: alerjen etiketinde misafiri yanıltır.
        ...(dto.nameI18n !== undefined || next.nameKey !== t.nameKey ? { nameI18n: jsonNames(namesInput(dto.nameI18n)) } : {}),
        ...(!group ? { groupI18n: Prisma.DbNull } : dto.groupI18n !== undefined || tagKey(group) !== tagKey(t.groupName ?? '') ? { groupI18n: jsonNames(namesInput(dto.groupI18n)) } : {}),
        ...(dto.archived !== undefined ? { archivedAt: dto.archived ? t.archivedAt ?? new Date() : null } : {}),
      } });
      // Arşivdeyken yerine başka etiket takılmış üründe sınır aşılmasın: orada bağ geri gelmez.
      if (t.archivedAt && !archived) {
        await tx.$executeRaw`
          DELETE FROM pos_menu_item_tags l WHERE l.account_id = ${t.accountId}::uuid AND l.tag_id = ${id}::uuid AND ${ITEM_TAG_LIMIT} <= (
            SELECT count(*) FROM pos_menu_item_tags o JOIN pos_item_tags x ON x.id = o.tag_id AND x.archived_at IS NULL
            WHERE o.item_id = l.item_id AND o.tag_id <> l.tag_id)`;
      }
      const changes = fieldChanges(tagView(t), tagView(row), ['name', 'nameI18n', 'group', 'quick']);
      await audit(tx, access, { action: archived && !t.archivedAt ? 'pos.item_tag_archived' : 'pos.item_tag_updated', entityType: 'PosItemTag', entityId: id, meta: { name: row.name, ...(Object.keys(changes).length ? { changes } : {}) } });
      return tagView(row);
    });
  }

  reorder(access: Access, dto: ReorderDto) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, dto.businessId, true);
      await this.lock(tx, dto.businessId);
      const ids = [...new Set(dto.ids)];
      if (await tx.posItemTag.count({ where: { businessId: dto.businessId, id: { in: ids } } }) !== ids.length) throw new BadRequestException('Sıralamada bu işletmeye ait olmayan etiket var.');
      for (const [sortOrder, id] of ids.entries()) await tx.posItemTag.update({ where: { id }, data: { sortOrder } });
      return { ok: true };
    });
  }

  /** Etiketi seçilen ürünlere ekler ya da onlardan kaldırır; ürünlerin öbür etiketleri değişmez. */
  setItems(access: Access, id: string, dto: TagItemsDto) {
    return this.db.run(access, async (tx) => {
      const t = await this.one(tx, access, id);
      if (t.archivedAt) throw bad('POS_TAG_INVALID', 'Etiketleri bu işletmenin açık etiketlerinden seçin.');
      const add = [...new Set(dto.add ?? [])], remove = (dto.remove ?? []).filter((x) => !add.includes(x));
      const ids = [...add, ...remove];
      const known = await tx.posMenuItem.count({ where: { businessId: t.businessId, archivedAt: null, id: { in: ids } } });
      if (known !== ids.length) throw new BadRequestException('Ürün bulunamadı.');
      if (ids.length) await lockItems(tx, access.accountId, ids);
      const { links } = await loadItemTags(tx, t.businessId, add);
      if (add.some((x) => !links.get(x)?.includes(id) && (links.get(x)?.length ?? 0) >= ITEM_TAG_LIMIT)) throw bad('POS_TAG_LIMIT', tmsg('Bir ürüne en çok {n} etiket verilir.', { n: ITEM_TAG_LIMIT }));
      const removed = await tx.posMenuItemTag.deleteMany({ where: { tagId: id, itemId: { in: remove } } });
      const added = await tx.posMenuItemTag.createMany({ data: add.map((itemId) => ({ accountId: t.accountId, businessId: t.businessId, itemId, tagId: id })), skipDuplicates: true });
      if (added.count || removed.count) await audit(tx, access, { action: 'pos.item_tag_items', entityType: 'PosItemTag', entityId: id, meta: { name: t.name, added: added.count, removed: removed.count } });
      return { added: added.count, removed: removed.count };
    }, { timeoutMs: 30_000 });
  }
}
