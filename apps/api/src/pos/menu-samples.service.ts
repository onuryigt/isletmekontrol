/**
 * Örnek menüyü önizler ve taslak ürün olarak ekler. Denetim ve yazma Excel ile
 * içe aktarmanın kendisidir (`planImport`): var olan ürün ve kategori değişmez,
 * aynı ada ikinci ürün açılmaz. Taslak, satışa kapalı üründür (`active=false`);
 * kasada, QR menüde ve kioskta görünmez.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { t } from '../i18n/dictionary';
import { requestLanguage } from '../i18n/language';
import { productKeyOf } from '../sales/normalized';
import { planImport, PosCatalogImportService, type ProductImportStatus } from './catalog-import.service';
import { SAMPLE_SECTORS, type SampleItem, sampleCategoryI18n, sampleItems, sampleName, suggestedSector } from './menu-samples';
import { MenuSampleImportDto } from './menu-samples.dto';

const PERM = 'POS_MANAGE';

@Injectable()
export class PosMenuSamplesService {
  constructor(private readonly db: PrismaService, private readonly importer: PosCatalogImportService) {}

  async list(access: Access, businessId: string) {
    const lang = await requestLanguage();
    return this.db.run(access, async (tx) => {
      const business = await this.business(tx, access, businessId);
      return {
        suggested: suggestedSector(business.sector),
        sectors: SAMPLE_SECTORS.map((key) => {
          const items = sampleItems(key);
          return { key, name: t(lang, sampleName(key)), items: items.length, categories: [...new Set(items.map((i) => i.category))] };
        }),
      };
    });
  }

  async import(access: Access, dto: MenuSampleImportDto) {
    const lang = await requestLanguage();
    const all = sampleItems(dto.sector);
    const picked = dto.items && new Map(dto.items.map((i) => [i.key, i.price ?? null]));
    if (picked && [...picked.keys()].some((key) => !all.some((i) => i.key === key))) throw new BadRequestException('Seçilen ürün bu örnek menüde yok.');
    const samples = picked ? all.filter((i) => picked.has(i.key)) : all;
    return this.db.run(access, async (tx) => {
      await this.business(tx, access, dto.businessId);
      if (!dto.dryRun) await this.importer.lock(tx, dto.businessId);
      const before = dto.dryRun ? null : await this.added(tx, dto);
      const batchId = before ? undefined : dto.clientRequestId;
      const rows = samples.map((s, i) => ({ row: i + 1, name: s.name, nameI18n: s.nameI18n as Record<string, string>, category: s.category, price: (picked?.get(s.key) ?? 0) / 100 }));
      const catalog = await this.importer.context(tx, dto.businessId);
      const plan = planImport(rows, catalog, lang);
      const archived = new Set(catalog.items.filter((i) => i.archived).map((i) => i.productKey));
      const note = (status: ProductImportStatus, { name, category }: SampleItem) => {
        if (status === 'create') return null;
        if (status === 'exists') return t(lang, '"{name}" zaten katalogda; dokunulmaz.', { name });
        if (archived.has(productKeyOf(name, null))) return t(lang, '"{name}" arşivde duruyor. Yeni ürün açmak yerine arşivden geri alın (satış geçmişi korunur).', { name });
        return t(lang, '"{category}" adında birden çok alt kategori var; bu ürünü elle ekleyin.', { category });
      };
      const ids = dto.dryRun ? [] : await this.importer.apply(tx, access, dto.businessId, plan, { active: false, categoryI18n: sampleCategoryI18n, source: 'SAMPLE', batchId });
      const idOf = new Map(plan.items.map((i, n) => [i.row, ids[n]]));
      if (before instanceof Map) {
        // Yinelenen istek: ilk istekte eklenenler yeniden "eklendi" görünür, sonradan başkasının açtığı ürün görünmez.
        for (const r of plan.rows) {
          const id = r.status === 'exists' ? before.get(productKeyOf(samples[r.row - 1].name, null)) : undefined;
          if (!id) continue;
          idOf.set(r.row, id);
          r.status = 'create';
          plan.summary.create++;
          plan.summary.exists--;
        }
      }
      if (ids.length) {
        await audit(tx, access, {
          action: 'pos.sample_menu_added', entityType: 'Business', entityId: dto.businessId,
          meta: { sector: dto.sector, created: ids.length, categoriesCreated: plan.newCategories.length, exists: plan.summary.exists },
        });
      }
      return {
        sector: dto.sector,
        summary: plan.summary,
        created: [...idOf.values()].filter(Boolean).length,
        duplicate: before instanceof Map,
        categoriesCreated: dto.dryRun ? 0 : plan.newCategories.length,
        rows: plan.rows.map((r, i) => ({
          key: samples[i].key, name: samples[i].name, nameI18n: samples[i].nameI18n, category: r.category ?? samples[i].category, newCategory: r.newCategory,
          status: r.status, message: note(r.status, samples[i]),
          price: picked?.get(samples[i].key) ?? null, itemId: idOf.get(r.row) ?? null,
        })),
      };
    }, { timeoutMs: 30_000 });
  }

  /** Aynı kimlikle daha önce eklenmiş ürünler (ürün anahtarı → kimlik). */
  private async added(tx: Tx, dto: MenuSampleImportDto): Promise<Map<string, string> | 'UNDONE' | null> {
    if (!dto.clientRequestId) return null;
    const batch = await tx.posSetupBatch.findFirst({ where: { id: dto.clientRequestId, businessId: dto.businessId, source: 'SAMPLE' }, select: { itemIds: true, undoneAt: true } });
    if (!batch) return null;
    if (batch.undoneAt) return 'UNDONE';
    const items = await tx.posMenuItem.findMany({ where: { businessId: dto.businessId, id: { in: batch.itemIds }, archivedAt: null }, select: { id: true, productKey: true } });
    return new Map(items.map((i) => [i.productKey, i.id]));
  }

  private async business(tx: Tx, access: Access, businessId: string) {
    if (!access.coversBusiness(PERM, businessId)) throw new ForbiddenException('Bu işletmenin satış kataloğunu düzenleme yetkiniz yok.');
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { sector: true, archivedAt: true } });
    if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
    return b;
  }
}
