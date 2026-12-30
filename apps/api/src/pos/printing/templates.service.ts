/**
 * POS-6: fiş şablonları (panel, POS_MANAGE işletme kapsamında).
 *
 * - Türe göre liste (adisyon, mutfak, iptal, taşıma, rapor, etiket), "Aktif"
 *   rozeti ve şube. Türün etkin şablonu yoksa yerleşik varsayılan basılır.
 * - Fabrika şablonundan ya da başka şablondan oluşturma; kopyalama.
 * - Etkinleştirme: işletme + şube + tür (mutfakta + istasyon seti) başına tek
 *   etkin şablon; şubeye özel etkin şablon işletmeninkini ezer. Kardo'da
 *   etkin şablonu seçme düğmesi yok (`KK 10:59`).
 * - Kaydetmede sürüm artar ve her hâl saklanır (`PosReceiptTemplateVersion`);
 *   istemcinin bildiği sürüm eskiyse 409 `POS_TEMPLATE_VERSION`. Eski sürüme
 *   dönülebilir; "Varsayılana dön" yeni bir sürüm olarak kaydedilir.
 * - Silme: tek etkin şablon silinemez (409 `POS_TEMPLATE_LAST_ACTIVE`;
 *   Kardo'da "Sil" pasif, `KK 10:57`). Silinen şablon arşive kalkar.
 * - Şema ve ön izleme (örnek veriyle ya da şubenin son adisyonuyla).
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { PrismaService, Tx } from '../../db/prisma.service';
import { actorName } from '../../stock/stock-common';
import { PosEventsService } from '../events.service';
import { printKitChanged } from './print-kit-changed';
import type { BillReceiptData, ReceiptBlock, ReceiptKind } from './print-types';
import { BlockError, defaultBlocks, DEFAULT_TEMPLATE_NAME, KIND_LABEL, normalizeBlocks, RECEIPT_KINDS, safeBlocks, sampleData, templateSchema } from './receipt-blocks';
import { documentToText, type ReceiptData } from './receipt-render';
import { activeTemplate, kitchenFromBill, PosReceiptsService, WIFI_HIDDEN } from './receipts.service';
import { PosPrintQueueService } from './print-queue.service';
import { TestTemplateDto, CopyTemplateDto, CreateTemplateDto, PreviewTemplateDto, UpdateTemplateDto } from './templates.dto';
import { labelText } from '../../i18n/label-text';
import { tmsg } from '../../i18n/msg';
import { labelText } from '../../i18n/label-text';

const PERM = 'POS_MANAGE';
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });
const STATION_KINDS: ReceiptKind[] = ['KITCHEN', 'VOID', 'MOVE'];

type Row = Prisma.PosReceiptTemplateGetPayload<object>;

const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

@Injectable()
export class PosTemplatesService {
  constructor(
    private readonly db: PrismaService,
    private readonly receipts: PosReceiptsService,
    private readonly queue: PosPrintQueueService,
    private readonly events: PosEventsService,
  ) {}

  private assert(access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException('Bu işletmenin fiş şablonlarını yönetme yetkiniz yok.');
  }

  private async business(tx: Tx, access: Access, businessId: string) {
    this.assert(access, businessId);
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true, archivedAt: true } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
  }

  private async branch(tx: Tx, businessId: string, branchId: string | null | undefined) {
    if (!branchId) return null;
    const br = await tx.branch.findUnique({ where: { id: branchId }, select: { id: true, businessId: true, archivedAt: true, name: true } });
    if (!br || br.businessId !== businessId || br.archivedAt) throw bad('POS_BRANCH_INVALID', tmsg('Şube bu işletmenin değil.'));
    return br;
  }

  private async stations(tx: Tx, businessId: string, kind: ReceiptKind, ids: string[] | undefined) {
    const list = [...new Set(ids ?? [])];
    if (!list.length) return [];
    if (!STATION_KINDS.includes(kind)) throw bad('POS_TEMPLATE_STATIONS', tmsg('İstasyon seçimi yalnız mutfak, iptal ve taşıma fişinde olur.'));
    const found = await tx.posStation.count({ where: { id: { in: list }, businessId, archivedAt: null } });
    if (found !== list.length) throw bad('POS_TEMPLATE_STATIONS', tmsg('Seçilen istasyonlardan biri bu işletmenin değil.'));
    return list;
  }

  private blocks(kind: ReceiptKind, raw: unknown): ReceiptBlock[] {
    try {
      return normalizeBlocks(kind, raw);
    } catch (e) {
      if (e instanceof BlockError) throw bad('POS_TEMPLATE_INVALID', e.message);
      throw e;
    }
  }

  private async load(tx: Tx, access: Access, id: string): Promise<Row> {
    const t = await tx.posReceiptTemplate.findUnique({ where: { id } });
    if (!t || t.archivedAt) throw new NotFoundException('Şablon bulunamadı.');
    this.assert(access, t.businessId);
    return t;
  }

  private async view(tx: Tx, t: Row) {
    const branchName = t.branchId ? ((await tx.branch.findUnique({ where: { id: t.branchId }, select: { name: true } }))?.name ?? null) : null;
    return viewOf(t, branchName);
  }

  /** Aynı kapsamdaki (işletme + şube + tür + mutfakta istasyon seti) öteki etkin şablonları kapatır. */
  private async deactivateSiblings(tx: Tx, t: Pick<Row, 'id' | 'businessId' | 'branchId' | 'kind' | 'stationIds'>) {
    const others = await tx.posReceiptTemplate.findMany({ where: { businessId: t.businessId, kind: t.kind, branchId: t.branchId, isActive: true, archivedAt: null, id: { not: t.id } }, select: { id: true, stationIds: true } });
    const ids = others.filter((o) => sameSet(o.stationIds, t.stationIds)).map((o) => o.id);
    if (ids.length) await tx.posReceiptTemplate.updateMany({ where: { id: { in: ids } }, data: { isActive: false } });
  }

  private async hasActive(tx: Tx, t: Pick<Row, 'businessId' | 'branchId' | 'kind' | 'stationIds'>, exceptId?: string) {
    const rows = await tx.posReceiptTemplate.findMany({ where: { businessId: t.businessId, kind: t.kind, branchId: t.branchId, isActive: true, archivedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { stationIds: true } });
    return rows.some((r) => sameSet(r.stationIds, t.stationIds));
  }

  private async saveVersion(tx: Tx, t: Row, by: string) {
    await tx.posReceiptTemplateVersion.create({ data: { accountId: t.accountId, templateId: t.id, version: t.version, name: t.name, blocks: t.blocks as Prisma.InputJsonValue, createdByName: by } });
  }

  private async log(tx: Tx, access: Access, t: Pick<Row, 'id' | 'businessId' | 'kind' | 'name'>, op: string, extra: Record<string, unknown> = {}) {
    await audit(tx, access, { action: 'pos.settings_updated', entityType: 'PosReceiptTemplate', entityId: t.id, meta: { section: 'receipt_template', op, businessId: t.businessId, kind: t.kind, name: t.name, ...extra } });
  }

  // ---- Liste ve okuma ----

  list(access: Access, businessId: string) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, businessId);
      const rows = await tx.posReceiptTemplate.findMany({ where: { businessId, archivedAt: null }, orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }] });
      const branchIds = [...new Set(rows.map((r) => r.branchId).filter((x): x is string => !!x))];
      const branches = new Map((await tx.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true } })).map((b) => [b.id, b.name]));
      return {
        kinds: RECEIPT_KINDS.map((kind) => {
          const templates = rows.filter((r) => r.kind === kind).map((r) => viewOf(r, r.branchId ? (branches.get(r.branchId) ?? null) : null, false));
          return {
            kind,
            label: labelText(KIND_LABEL[kind]),
            templates,
            /** İşletme genelinde etkin şablon yoksa yerleşik varsayılan basılır. */
            builtinActive: !templates.some((t) => t.isActive && !t.branchId && !t.stationIds.length),
          };
        }),
      };
    });
  }

  get(access: Access, id: string) {
    return this.db.run(access, async (tx) => this.view(tx, await this.load(tx, access, id)));
  }

  schema(kind: ReceiptKind) {
    // Etiketler burada çevrilir: receipt-blocks kasaya aynen kopyalanır, sunucu diline bağlanamaz.
    const schema = templateSchema(kind);
    const named = <T extends { label: string }>(list: T[]) => list.map((o) => ({ ...o, label: labelText(o.label) }));
    return { ...schema, label: labelText(schema.label), common: { ...schema.common, font: named(schema.common.font), spaceAfter: named(schema.common.spaceAfter) } };
  }

  // ---- Oluşturma, kaydetme, kopyalama ----

  async create(access: Access, dto: CreateTemplateDto) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, dto.businessId);
      await this.branch(tx, dto.businessId, dto.branchId);
      const stationIds = await this.stations(tx, dto.businessId, dto.kind, dto.stationIds);
      let blocks: ReceiptBlock[];
      if (dto.blocks) blocks = this.blocks(dto.kind, dto.blocks);
      else if (dto.fromTemplateId) {
        const src = await this.load(tx, access, dto.fromTemplateId);
        if (src.businessId !== dto.businessId || src.kind !== dto.kind) throw bad('POS_TEMPLATE_INVALID', tmsg('Kaynak şablon aynı işletmenin aynı türünden olmalı.'));
        blocks = safeBlocks(dto.kind, src.blocks);
      } else blocks = defaultBlocks(dto.kind);
      const scope = { businessId: dto.businessId, branchId: dto.branchId ?? null, kind: dto.kind, stationIds };
      // Kapsamında etkin şablon yoksa yeni şablon etkin başlar (Kardo: türün tek şablonu kendiliğinden "Aktif").
      const isActive = !(await this.hasActive(tx, scope));
      const by = await actorName(tx, access);
      const t = await tx.posReceiptTemplate.create({
        data: { accountId: access.accountId, businessId: dto.businessId, branchId: dto.branchId ?? null, kind: dto.kind, name: dto.name || DEFAULT_TEMPLATE_NAME[dto.kind], blocks: blocks as unknown as Prisma.InputJsonValue, stationIds, isActive, version: 1, updatedByName: by },
      });
      await this.saveVersion(tx, t, by);
      await this.log(tx, access, t, 'created', { isActive });
      if (isActive) await printKitChanged(tx, this.events, t);
      return this.view(tx, t);
    });
  }

  async update(access: Access, id: string, dto: UpdateTemplateDto) {
    return this.db.run(access, async (tx) => {
      const t = await this.load(tx, access, id);
      this.checkVersion(t, dto.version);
      const data: Prisma.PosReceiptTemplateUpdateInput = {};
      if (dto.name !== undefined) data.name = dto.name;
      if (dto.blocks !== undefined) data.blocks = this.blocks(t.kind as ReceiptKind, dto.blocks) as unknown as Prisma.InputJsonValue;
      if (dto.stationIds !== undefined) {
        const stationIds = await this.stations(tx, t.businessId, t.kind as ReceiptKind, dto.stationIds);
        data.stationIds = stationIds;
        if (t.isActive && !sameSet(stationIds, t.stationIds)) await this.deactivateSiblings(tx, { ...t, stationIds });
      }
      return this.bump(tx, access, t, data, 'updated');
    });
  }

  private checkVersion(t: Row, version: number) {
    if (version !== t.version) {
      throw new ConflictException({ statusCode: 409, code: 'POS_TEMPLATE_VERSION', message: 'Şablon başka bir oturumda değişti; güncel hâli yüklendi.', template: viewOf(t, null) });
    }
  }

  private async bump(tx: Tx, access: Access, t: Row, data: Prisma.PosReceiptTemplateUpdateInput, op: string, extra: Record<string, unknown> = {}) {
    const by = await actorName(tx, access);
    // Sürüm koşullu artar: aynı anda iki kayıt gelirse ikincisi 409 alır.
    const res = await tx.posReceiptTemplate.updateMany({ where: { id: t.id, version: t.version }, data: { ...(data as Prisma.PosReceiptTemplateUpdateManyMutationInput), version: { increment: 1 }, updatedByName: by } });
    if (res.count !== 1) {
      const now = await tx.posReceiptTemplate.findUniqueOrThrow({ where: { id: t.id } });
      this.checkVersion(now, t.version);
    }
    const next = await tx.posReceiptTemplate.findUniqueOrThrow({ where: { id: t.id } });
    await this.saveVersion(tx, next, by);
    await this.log(tx, access, next, op, { version: next.version, ...extra });
    // Etkin olmayan şablon basılmaz; ad fişte görünmez.
    if (next.isActive && (data.blocks !== undefined || data.stationIds !== undefined)) await printKitChanged(tx, this.events, next);
    return this.view(tx, next);
  }

  async copy(access: Access, id: string, dto: CopyTemplateDto) {
    return this.db.run(access, async (tx) => {
      const src = await this.load(tx, access, id);
      const branchId = dto.branchId === undefined ? src.branchId : dto.branchId;
      await this.branch(tx, src.businessId, branchId);
      const by = await actorName(tx, access);
      const t = await tx.posReceiptTemplate.create({
        data: {
          accountId: access.accountId,
          businessId: src.businessId,
          branchId,
          kind: src.kind,
          name: dto.name ?? `${src.name} (kopya)`.slice(0, 60),
          blocks: safeBlocks(src.kind as ReceiptKind, src.blocks) as unknown as Prisma.InputJsonValue,
          stationIds: src.stationIds,
          isActive: false,
          version: 1,
          updatedByName: by,
        },
      });
      await this.saveVersion(tx, t, by);
      await this.log(tx, access, t, 'copied', { from: src.id });
      return this.view(tx, t);
    });
  }

  async activate(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const t = await this.load(tx, access, id);
      if (!t.isActive) {
        await this.deactivateSiblings(tx, t);
        await tx.posReceiptTemplate.update({ where: { id }, data: { isActive: true } });
        await this.log(tx, access, t, 'activated');
        await printKitChanged(tx, this.events, t);
      }
      return this.view(tx, await tx.posReceiptTemplate.findUniqueOrThrow({ where: { id } }));
    });
  }

  async remove(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const t = await this.load(tx, access, id);
      if (t.isActive) {
        const others = await tx.posReceiptTemplate.count({ where: { businessId: t.businessId, kind: t.kind, isActive: true, archivedAt: null, id: { not: t.id } } });
        if (!others) {
          throw new ConflictException({ statusCode: 409, code: 'POS_TEMPLATE_LAST_ACTIVE', message: 'Bu türün tek etkin şablonu silinemez. Önce başka bir şablonu etkin yapın.' });
        }
      }
      await tx.posReceiptTemplate.update({ where: { id }, data: { archivedAt: new Date(), isActive: false } });
      await this.log(tx, access, t, 'deleted', { wasActive: t.isActive });
      if (t.isActive) await printKitChanged(tx, this.events, t);
      return { ok: true };
    });
  }

  async reset(access: Access, id: string, version: number) {
    return this.db.run(access, async (tx) => {
      const t = await this.load(tx, access, id);
      this.checkVersion(t, version);
      return this.bump(tx, access, t, { blocks: defaultBlocks(t.kind as ReceiptKind) as unknown as Prisma.InputJsonValue }, 'reset');
    });
  }

  versions(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const t = await this.load(tx, access, id);
      const rows = await tx.posReceiptTemplateVersion.findMany({ where: { templateId: t.id }, orderBy: { version: 'desc' }, take: 100 });
      return { current: t.version, versions: rows.map((v) => ({ version: v.version, name: v.name, blocks: safeBlocks(t.kind as ReceiptKind, v.blocks), createdByName: v.createdByName, createdAt: v.createdAt })) };
    });
  }

  async restore(access: Access, id: string, target: number, version: number) {
    return this.db.run(access, async (tx) => {
      const t = await this.load(tx, access, id);
      this.checkVersion(t, version);
      const v = await tx.posReceiptTemplateVersion.findUnique({ where: { templateId_version: { templateId: id, version: target } } });
      if (!v) throw new NotFoundException('Sürüm bulunamadı.');
      return this.bump(tx, access, t, { name: v.name, blocks: safeBlocks(t.kind as ReceiptKind, v.blocks) as unknown as Prisma.InputJsonValue }, 'restored', { from: target });
    });
  }

  // ---- Ön izleme ----

  async test(access: Access, dto: TestTemplateDto) {
    const preview = await this.preview(access, dto);
    return this.db.run(access, async tx => {
      const printer = await tx.posPrinter.findFirst({ where: { id: dto.printerId, businessId: dto.businessId, branchId: dto.branchId, archivedAt: null, kind: 'PRINTER' } });
      if (!printer || !dto.branchId || printer.columns !== preview.columns) throw bad('POS_PRINTER_INVALID', tmsg('Şubeyi ve ön izlemeyle aynı genişlikte bir yazıcıyı seçin.'));
      return this.queue.enqueue(tx, {
        accountId: access.accountId, branchId: dto.branchId, printerId: printer.id,
        kind: 'TEST', document: preview.document, content: preview.text, copies: 1, dedupeKey: 'preview:' + dto.branchId + ':' + dto.clientRequestId,
      });
    });
  }

  async preview(access: Access, dto: PreviewTemplateDto) {
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, dto.businessId);
      const kind = dto.kind;
      const columns = dto.columns ?? 42;
      let blocks: ReceiptBlock[];
      let templateId: string | null = null;
      if (dto.blocks) blocks = this.blocks(kind, dto.blocks);
      else if (dto.templateId) {
        const t = await this.load(tx, access, dto.templateId);
        if (t.businessId !== dto.businessId || t.kind !== kind) throw bad('POS_TEMPLATE_INVALID', tmsg('Şablon türü tutmuyor.'));
        blocks = safeBlocks(kind, t.blocks);
        templateId = t.id;
      } else {
        const t = await activeTemplate(tx, { businessId: dto.businessId, branchId: dto.branchId ?? null }, kind);
        blocks = t ? safeBlocks(kind, t.blocks) : defaultBlocks(kind);
        templateId = t?.id ?? null;
      }
      let data: ReceiptData = sampleData(kind);
      let source: 'SAMPLE' | 'LAST_TICKET' = 'SAMPLE';
      let ticketId: string | null = null;
      let fallback: string | null = null;
      if (dto.source === 'LAST_TICKET') {
        const branch = await this.branch(tx, dto.businessId, dto.branchId);
        if (!branch && dto.branchId) fallback = 'Şube bulunamadı.';
        if (kind === 'REPORT' || kind === 'LABEL') fallback = 'Bu tür adisyondan basılmaz; örnek veri gösteriliyor.';
        else {
          const last = await tx.posTicket.findFirst({
            where: { businessId: dto.businessId, ...(branch ? { branchId: branch.id } : {}), lines: { some: { removedAt: null } } },
            orderBy: { openedAt: 'desc' },
            select: { id: true, branchId: true, status: true },
          });
          if (!last) fallback = 'Bu şubede henüz adisyon yok; örnek veri gösteriliyor.';
          else {
            const bill: BillReceiptData = await this.receipts.billData(tx, { accountId: access.accountId, businessId: dto.businessId, branchId: last.branchId }, last.id, last.status === 'PAID' ? 'RECEIPT' : 'BILL');
            // Şifreyi yalnız Wi-Fi izni olan görür; ağ adı ve satır düzeni kalır.
            if (!access.coversBranch('POS_WIFI', { id: last.branchId, businessId: dto.businessId })) bill.wifi = bill.wifi.map((w) => ({ ...w, password: w.password && WIFI_HIDDEN }));
            data = kind === 'BILL' ? bill : kitchenFromBill(bill, kind === 'VOID' ? 'VOID' : kind === 'MOVE' ? 'MOVE' : 'ORDER');
            source = 'LAST_TICKET';
            ticketId = last.id;
          }
        }
      }
      const { values } = await this.receipts.printSettings(tx, dto.businessId);
      const rendered = await this.receipts.render(tx, { accountId: access.accountId, businessId: dto.businessId },
        [kind, blocks, data, columns, values], true);
      return { kind, columns, source, ticketId, fallback, templateId, blocks, ...rendered, text: documentToText(rendered.document) };
    });
  }
}

function viewOf(t: Row, branchName: string | null, withBlocks = true) {
  return {
    id: t.id,
    businessId: t.businessId,
    branchId: t.branchId,
    branchName,
    kind: t.kind,
    kindLabel: labelText(KIND_LABEL[t.kind as ReceiptKind]) ?? t.kind,
    name: t.name,
    ...(withBlocks ? { blocks: safeBlocks(t.kind as ReceiptKind, t.blocks) } : {}),
    stationIds: t.stationIds,
    isActive: t.isActive,
    version: t.version,
    updatedByName: t.updatedByName,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}
