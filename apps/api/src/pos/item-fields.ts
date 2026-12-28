/**
 * Ürünün işletmece tanımlanan ek alanları (docs/sozlesme/urun-ek-alanlari.md):
 * tedarikçi kodu, raf ömrü gibi. Yalnız panelde görünür; kasaya, fişe ve misafir
 * menüsüne gitmez.
 */
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import type { PosItemField } from '@prisma/client';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsString, IsUUID, Length, ValidateIf } from 'class-validator';

import type { Access } from '../access/access';
import { audit } from '../audit/audit';
import { fieldChanges } from '../audit/changes';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { PrismaService, type Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { MenuQueryDto, ReorderDto } from './pos.dto';
import { tagKey } from './qr/tag-presets';

export const FIELD_KINDS = ['TEXT', 'NUMBER', 'DATE', 'CHOICE'] as const;
export const FIELD_LIMIT = 30;
export const VALUE_MAX = 500;
const PERM = 'POS_MANAGE';
const order = [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }, { id: 'asc' as const }];
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

const one = (v: string) => v.replace(/\s+/g, ' ').trim();
const clean = ({ value }: { value: unknown }) => (typeof value === 'string' ? one(value) : value);
const cleanAll = ({ value }: { value: unknown }) => (Array.isArray(value) ? value.map((v) => (typeof v === 'string' ? one(v) : v)) : value);
const sent = (_: object, v: unknown) => v !== undefined;

export class CreateItemFieldDto {
  @IsUUID() businessId!: string;
  @Transform(clean) @IsString() @Length(1, 40) name!: string;
  @IsIn(FIELD_KINDS) kind!: (typeof FIELD_KINDS)[number];
  /** Yalnız `CHOICE`: seçilebilecek değerler. */
  @ValidateIf(sent) @Transform(cleanAll) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @IsString({ each: true }) @Length(1, 60, { each: true }) options?: string[];
}
export class UpdateItemFieldDto {
  @ValidateIf(sent) @Transform(clean) @IsString() @Length(1, 40) name?: string;
  @ValidateIf(sent) @Transform(cleanAll) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @IsString({ each: true }) @Length(1, 60, { each: true }) options?: string[];
  @ValidateIf(sent) @IsBoolean() archived?: boolean;
}

const view = (f: PosItemField) => ({ id: f.id, name: f.name, kind: f.kind, options: f.options, sortOrder: f.sortOrder, archived: !!f.archivedAt });

function optionsOf(kind: string, raw: string[] | undefined): string[] {
  if (kind !== 'CHOICE') {
    if (raw) throw bad('POS_FIELD_INVALID', tmsg('Seçenek yalnız seçmeli alana yazılır.'));
    return [];
  }
  if (!raw?.length) throw bad('POS_FIELD_INVALID', tmsg('Seçmeli alana en az bir seçenek yazın.'));
  if (new Set(raw.map(tagKey)).size !== raw.length) throw bad('POS_FIELD_INVALID', tmsg('Aynı seçenek iki kez yazılmış.'));
  return raw;
}

/** Değerin saklanan hâli; boş değer `null`. Sayı noktayla, tarih YYYY-AA-GG yazılır. */
export function fieldValue(f: Pick<PosItemField, 'name' | 'kind' | 'options'>, raw: unknown): string | null {
  if (raw === null || raw === '') return null;
  const wrong = () => bad('POS_FIELD_INVALID', tmsg('{name} alanının değeri geçersiz.', { name: f.name }));
  if (typeof raw !== 'string' && !(f.kind === 'NUMBER' && typeof raw === 'number')) throw wrong();
  const text = String(raw).trim();
  if (!text) return null;
  if (text.length > VALUE_MAX) throw wrong();
  if (f.kind === 'NUMBER') {
    const n = text.replace(',', '.');
    if (!/^-?\d{1,12}(\.\d{1,6})?$/.test(n)) throw wrong();
    return n;
  }
  if (f.kind === 'DATE') {
    const d = new Date(`${text}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== text) throw wrong();
    return text;
  }
  if (f.kind === 'CHOICE' && !f.options.includes(text)) throw wrong();
  return text;
}

/** İşletmenin açık alanları ve ürünlerin değerleri. */
export async function loadItemFields(tx: Tx, businessId: string) {
  const fields = await tx.posItemField.findMany({ where: { businessId, archivedAt: null }, orderBy: order });
  const values = new Map<string, Record<string, string>>();
  if (fields.length) {
    for (const v of await tx.posMenuItemFieldValue.findMany({ where: { fieldId: { in: fields.map((f) => f.id) } }, select: { itemId: true, fieldId: true, value: true } })) {
      values.set(v.itemId, { ...values.get(v.itemId), [v.fieldId]: v.value });
    }
  }
  return { fields: fields.map(view), values };
}

/** Gönderilen alanları yazar, gönderilmeyene dokunmaz; denetim izi için eski ve yeni değerleri alan adıyla döner. Ürün satırı çağıranın işleminde kilitli olmalı. */
export async function writeItemFields(tx: Tx, item: { id: string; accountId: string; businessId: string }, raw: Record<string, unknown>) {
  const ids = Object.keys(raw);
  const fields = await tx.posItemField.findMany({ where: { businessId: item.businessId, archivedAt: null }, orderBy: order });
  if (ids.some((id) => !fields.some((f) => f.id === id))) throw bad('POS_FIELD_INVALID', tmsg('Alanları bu işletmenin açık alanlarından seçin.'));
  const old = new Map((await tx.posMenuItemFieldValue.findMany({ where: { itemId: item.id, fieldId: { in: ids } } })).map((v) => [v.fieldId, v.value]));
  const next = fields.filter((f) => ids.includes(f.id)).map((f) => ({ f, value: fieldValue(f, raw[f.id]) })).filter(({ f, value }) => (old.get(f.id) ?? null) !== value);
  await tx.posMenuItemFieldValue.deleteMany({ where: { itemId: item.id, fieldId: { in: next.map((n) => n.f.id) } } });
  await tx.posMenuItemFieldValue.createMany({ data: next.flatMap(({ f, value }) => (value === null ? [] : [{ accountId: item.accountId, itemId: item.id, fieldId: f.id, value }])) });
  const line = (value: (f: PosItemField, v: string | null) => string | null) => next.flatMap(({ f, value: v }) => { const x = value(f, v); return x === null ? [] : [`${f.name}: ${x}`]; });
  return { before: line((f) => old.get(f.id) ?? null), after: line((_, v) => v) };
}

@Injectable()
export class ItemFieldsService {
  constructor(private readonly db: PrismaService) {}

  private async business(tx: Tx, access: Access, businessId: string, write: boolean) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { archivedAt: true, branches: { where: { archivedAt: null }, select: { id: true, businessId: true } } } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    const all = access.coversBusiness(PERM, businessId);
    if (!all && (write || !b.branches.some((x) => access.coversBranch(PERM, x)))) throw new ForbiddenException('Bu işletmenin satış kataloğunu düzenleme yetkiniz yok.');
    if (write) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-item-fields:' + businessId}, 0))`;
    return all;
  }

  /** Kilit altında: ad tekil, sayı sınırı aşılmaz. */
  private async check(tx: Tx, businessId: string, nameKey: string, selfId?: string) {
    const others = await tx.posItemField.findMany({ where: { businessId, archivedAt: null, ...(selfId ? { id: { not: selfId } } : {}) }, select: { nameKey: true } });
    if (others.some((o) => o.nameKey === nameKey)) throw new ConflictException({ statusCode: 409, code: 'POS_FIELD_EXISTS', message: 'Bu adda bir alan var.' });
    if (others.length >= FIELD_LIMIT) throw bad('POS_FIELD_LIMIT', tmsg('En çok {n} alan açılabilir.', { n: FIELD_LIMIT }));
  }

  list(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      const canEdit = await this.business(tx, access, businessId, false);
      const fields = await tx.posItemField.findMany({ where: { businessId }, orderBy: order, include: { _count: { select: { values: { where: { item: { archivedAt: null } } } } } } });
      return { canEdit, limit: FIELD_LIMIT, kinds: FIELD_KINDS, fields: fields.map((f) => ({ ...view(f), itemCount: f._count.values })) };
    });
  }

  create(access: Access, dto: CreateItemFieldDto) {
    return this.db.run(access, async (tx) => {
      const { businessId, name, kind } = dto;
      await this.business(tx, access, businessId, true);
      const options = optionsOf(kind, dto.options);
      await this.check(tx, businessId, tagKey(name));
      const max = await tx.posItemField.aggregate({ where: { businessId }, _max: { sortOrder: true } });
      const f = await tx.posItemField.create({ data: { accountId: access.accountId, businessId, name, nameKey: tagKey(name), kind, options, sortOrder: (max._max.sortOrder ?? -1) + 1 } });
      await audit(tx, access, { action: 'pos.item_field_created', entityType: 'PosItemField', entityId: f.id, meta: { name, kind } });
      return view(f);
    });
  }

  /** Türü değişmez. Seçenek listesinden çıkan değer, onu taşıyan üründe kalır; yeni seçimde kullanılamaz. */
  update(access: Access, id: string, dto: UpdateItemFieldDto) {
    return this.db.run(access, async (tx) => {
      const found = await tx.posItemField.findUnique({ where: { id }, select: { businessId: true } });
      if (!found) throw new NotFoundException('Alan bulunamadı.');
      await this.business(tx, access, found.businessId, true);
      const f = await tx.posItemField.findUniqueOrThrow({ where: { id } });
      const name = dto.name ?? f.name;
      const archived = dto.archived ?? !!f.archivedAt;
      if (!archived) await this.check(tx, f.businessId, tagKey(name), id);
      const row = await tx.posItemField.update({ where: { id }, data: {
        name, nameKey: tagKey(name), ...(dto.options ? { options: optionsOf(f.kind, dto.options) } : {}), archivedAt: archived ? (f.archivedAt ?? new Date()) : null,
      } });
      const changes = fieldChanges(view(f), view(row), ['name', 'options']);
      await audit(tx, access, { action: archived && !f.archivedAt ? 'pos.item_field_archived' : 'pos.item_field_updated', entityType: 'PosItemField', entityId: id, meta: { name, ...(Object.keys(changes).length ? { changes } : {}) } });
      return view(row);
    });
  }

  reorder(access: Access, dto: ReorderDto) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, dto.businessId, true);
      const ids = [...new Set(dto.ids)];
      if ((await tx.posItemField.count({ where: { businessId: dto.businessId, id: { in: ids } } })) !== ids.length) throw new BadRequestException('Sıralamada bu işletmeye ait olmayan alan var.');
      for (const [sortOrder, id] of ids.entries()) await tx.posItemField.update({ where: { id }, data: { sortOrder } });
      return { ok: true };
    });
  }
}

@Controller('pos/item-fields')
@RequirePermission('POS_MANAGE')
export class ItemFieldsController {
  constructor(private readonly fields: ItemFieldsService) {}
  @Get()
  list(@CurrentAccess() a: Access, @Query() q: MenuQueryDto) { return this.fields.list(a, q.businessId); }
  @Post()
  create(@CurrentAccess() a: Access, @Body() dto: CreateItemFieldDto) { return this.fields.create(a, dto); }
  @Put('order')
  reorder(@CurrentAccess() a: Access, @Body() dto: ReorderDto) { return this.fields.reorder(a, dto); }
  @Patch(':id')
  update(@CurrentAccess() a: Access, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateItemFieldDto) { return this.fields.update(a, id, dto); }
}
