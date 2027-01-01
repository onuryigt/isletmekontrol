/**
 * Yapay zekâ yazma işlemleri (ai2): dış asistanın taslak yazmaları ve onay
 * bekleyen önerileri; panelde onay, ret, geri alma ve günlük.
 *
 *  - Yazma, bağlantı sahibinin GÜNCEL yetkisiyle ilgili servis üzerinden
 *    yapılır (şube kapsamı, modül ve iş kuralları orada denetlenir).
 *  - Fatura, tahsilat ve vardiya yalnız taslak olarak yazılır. Cari kart açma
 *    ve güncelleme, fatura satırı eşlemesi ve stok kartı öneridir; panelde, ilgili izni olan bir kişi onaylayınca
 *    uygulanır. Bağlantının sahibi de onaylayabilir: onay adımı yapay zekâ ile
 *    kayıt arasındaki insan denetimidir (küçük işletmede ikinci kişi şartı
 *    özelliği kullanılamaz kılar). Onaylayan ayrıca denetim kaydına geçer.
 *  - Her yazma ai_write_actions'a ve denetim kaydına düşer. Denetim kaydına
 *    tutar, ad, telefon gibi veriler yazılmaz.
 */
import { intlLocale } from '../finance/finance-i18n';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isUUID } from 'class-validator';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changed } from '../audit/changes';
import { PrismaService, Tx } from '../db/prisma.service';
import { InvoicesService } from '../finance/invoices.service';
import { coversAnyBranch, openRange } from '../finance/ledger-common';
import { LINE_MATCH_PERMS, textKeyOf } from '../finance/line-matches';
import type { LineMatchPatchDto, SaveLineMatchDto } from '../finance/line-matches.dto';
import { LineMatchesService, type LineMatchState, sameMatch } from '../finance/line-matches.service';
import { PartiesService } from '../finance/parties.service';
import { CsvColumn } from '../reports/csv';
import { accountZone, localStamp } from '../reports/local-stamp';
import { PRODUCT_TYPES, type ProductType } from '../stock/stock';
import { dayStartIn } from '../reports/period';
import { ensureUnits } from '../stock/stock-common';
import type { CreateCategoryDto, CreateProductDto } from '../stock/stock.dto';
import type { CostRecordDto, CreateRecipeDto } from '../stock/stock2.dto';
import { exportFile, ExportFile, StockProductsService } from '../stock/stock-products.service';
import { StockCostsService } from '../stock/stock-costs.service';
import { type OptionRecipeState, PosOptionRecipesService, sameOptionState } from '../pos/option-recipes.service';
import { sameLines } from '../stock/stock-recipe-data';
import { type RecipeMain, type RecipeMainPatch, StockRecipesService } from '../stock/stock-recipes.service';
import { StockSetupService } from '../stock/stock-setup.service';
import { ShiftDraftsService } from '../workforce/shift-drafts.service';
import { assertCanConnect } from './connection-scope';
import {
  assertOwnWriteTools,
  BUSINESS_LOOKUPS,
  chosenWriteTools,
  grantedWriteTools,
  INVOICE_PERMS,
  lookupKinds,
  PARTY_EDITABLE,
  PARTY_PERMS,
  fmtTl,
  parseWrite,
  SHIFT_PERMS,
  STOCK_ITEM_PERMS,
  usableWriteTools,
  withLookupKinds,
  WRITE_KIND_LABEL,
  WRITE_TOOLS,
  WriteInputError,
  WriteKind,
  WriteStatus,
  WriteToolDef,
  writeStatusLabel,
  writeToolRequired,
} from './write-tools';
import { t } from '../i18n/dictionary';
import type { Lang } from '../i18n/language';
import { trContains } from '../db/tr-search';

export interface WriteToolOutput {
  text: string;
  structured: Record<string, unknown>;
  isError: boolean;
}

export interface WriteListQuery {
  all?: string;
  status?: string;
  connectionId?: string;
  from?: string;
  to?: string;
  kind?: string;
  decidedById?: string;
  page?: number;
  pageSize?: number;
}

type ActionRow = Prisma.AiWriteActionGetPayload<object>;

const ENTITY: Record<WriteKind, string> = {
  INVOICE_DRAFT: 'INVOICE',
  COLLECTION_DRAFT: 'INVOICE',
  PARTY_CREATE: 'LEDGER_PARTY',
  PARTY_UPDATE: 'LEDGER_PARTY',
  SHIFT_DRAFT: 'SHIFT_DRAFT',
  LINE_MATCH: 'LINE_MATCH',
  STOCK_ITEM: 'STOCK_PRODUCT',
  STOCK_CATEGORY: 'STOCK_CATEGORY',
  RECIPE: 'STOCK_RECIPE',
  LINE_MATCH_UPDATE: 'LINE_MATCH',
  LINE_MATCH_REMOVE: 'LINE_MATCH',
  STOCK_COST: 'STOCK_PRODUCT',
  RECIPE_UPDATE: 'STOCK_RECIPE',
  OPTION_RECIPE: 'POS_OPTION',
};

/** Aynı anda yazılanlar sayfalar arasında yer değiştirmesin diye kimlik ikinci anahtardır. */
const NEWEST = [{ createdAt: 'desc' }, { id: 'desc' }] satisfies Prisma.AiWriteActionOrderByWithRelationInput[];
const EXPORT_BATCH = 1000;
const dayStart = (day: string, plus = 0) => dayStartIn(new Date(Date.parse(`${day}T00:00:00Z`) + plus * 86_400_000), 'Europe/Istanbul');

const MATCH_FIELDS: [string, string][] = [['businessId', 'İşletme'], ['lineText', 'Fatura satırı'], ['supplierName', 'Tedarikçi'], ['productId', 'Stok kartı'], ['unitId', 'Birim'], ['multiplier', 'Çarpan'], ['barcode', 'Barkod'], ['supplierCode', 'Tedarikçi ürün kodu']];

/** Öneride gösterilen alanlar, sırasıyla. */
const DETAIL_FIELDS: Record<string, [string, string][]> = {
  LINE_MATCH: [['businessId', 'İşletme'], ['lineText', 'Fatura satırı'], ['supplierPartyId', 'Tedarikçi'], ['productId', 'Stok kartı'], ['unitId', 'Birim'], ['multiplier', 'Çarpan'], ['barcode', 'Barkod'], ['supplierCode', 'Tedarikçi ürün kodu']],
  STOCK_ITEM: [['businessId', 'İşletme'], ['name', 'Ad'], ['type', 'Tür'], ['categoryId', 'Kategori'], ['unitId', 'Birim'], ['code', 'Stok kodu'], ['barcodes', 'Barkod'], ['brand', 'Marka'], ['criticalLevel', 'Kritik seviye'], ['notes', 'Not']],
  STOCK_CATEGORY: [['businessId', 'İşletme'], ['name', 'Ad'], ['parentId', 'Üst grup']],
  RECIPE: [['businessId', 'İşletme'], ['name', 'Ürün'], ['yieldQuantity', 'Verim'], ['lines', 'Malzemeler'], ['note', 'Not']],
  LINE_MATCH_UPDATE: MATCH_FIELDS,
  LINE_MATCH_REMOVE: MATCH_FIELDS,
  STOCK_COST: [['businessId', 'İşletme'], ['productId', 'Stok kartı'], ['currentCost', 'Şimdiki maliyet'], ['unitCost', 'Yeni maliyet'], ['effectiveDate', 'Geçerli olduğu gün'], ['historyOnly', 'Etkisi'], ['note', 'Not']],
  RECIPE_UPDATE: [['businessId', 'İşletme'], ['name', 'Ürün'], ['yieldQuantity', 'Verim'], ['lines', 'Malzemeler'], ['note', 'Not']],
  OPTION_RECIPE: [['businessId', 'İşletme'], ['option', 'Seçenek'], ['items', 'Yazılacağı ürünler'], ['lines', 'Malzemeler']],
};

/** Panelde nereye gidilir. */
export function entityPath(kind: string, id: string | null): string | null {
  if (!id) return null;
  if (kind === 'INVOICE_DRAFT' || kind === 'COLLECTION_DRAFT') return `/panel/finans/faturalar/${id}/duzenle`;
  if (kind === 'PARTY_CREATE' || kind === 'PARTY_UPDATE') return `/panel/finans/cariler/${id}`;
  if (kind === 'SHIFT_DRAFT') return '/panel/vardiya';
  if (kind.startsWith('LINE_MATCH')) return '/panel/finans/fatura-eslesmeleri';
  if (kind === 'STOCK_ITEM' || kind === 'STOCK_COST') return `/panel/stok/urunler/${id}`;
  if (kind === 'STOCK_CATEGORY') return '/panel/stok/tanimlar';
  if (kind === 'RECIPE' || kind === 'RECIPE_UPDATE') return `/panel/stok/receteler/${id}`;
  return null;
}

const errText = (e: unknown): string => {
  if (e instanceof WriteInputError) return e.message;
  const r = (e as { getResponse?: () => unknown })?.getResponse?.();
  if (r && typeof r === 'object') {
    const m = (r as { message?: unknown }).message;
    if (typeof m === 'string') return m;
    if (Array.isArray(m) && typeof m[0] === 'string') return m.slice(0, 3).join(' ');
  }
  if (typeof r === 'string') return r;
  return 'İşlem yapılamadı.';
};

const LINE_SELECT = { productId: true, quantity: true, unitId: true, wastePercent: true, product: { select: { name: true } }, unit: { select: { abbreviation: true } } } as const;
const lineView = (l: { productId: string; quantity: unknown; unitId: string; wastePercent: unknown; product: { name: string }; unit: { abbreviation: string } }) => ({ urunId: l.productId, ad: l.product.name, miktar: Number(l.quantity), birimId: l.unitId, birim: l.unit.abbreviation, fireYuzde: Number(l.wastePercent) });
const lineLine = (l: ReturnType<typeof lineView>) => `${l.ad} ${l.miktar} ${l.birim}${l.fireYuzde ? ` (fire %${l.fireYuzde})` : ''} [urunId: ${l.urunId}, birimId: ${l.birimId}]`;

const matchName = (m: LineMatchState) => m.lineText ?? m.barcode ?? m.supplierCode ?? '';
const costBody = (p: Record<string, unknown>) => ({ unitId: p.unitId, unitCost: p.unitCost, effectiveDate: p.effectiveDate, note: p.note }) as CostRecordDto;

/** Verim yalnız yarı mamulde anlamlıdır; menü ürününde hep 1'dir. */
const sameMain = (a: RecipeMain, b: RecipeMain) => a.yieldQuantity === b.yieldQuantity && (a.note ?? '') === (b.note ?? '') && sameLines(a.lines, b.lines);
const mainPatch = (r: RecipeMain) => ({ lines: r.lines, yieldQuantity: r.yieldQuantity, note: r.note });
const RECIPE_STALE = 'Reçete öneriden sonra değiştirilmiş. Öneriyi reddedip yenisini isteyin.';
const locked = (message: string) => new ConflictException({ statusCode: 409, code: 'AI_WRITE_LOCKED', message });

const isHttp = (e: unknown) => typeof (e as { getStatus?: unknown })?.getStatus === 'function' || e instanceof WriteInputError;

const stale = (message: string) => new ConflictException({ statusCode: 409, code: 'AI_WRITE_STALE', message });
/** Kural öneri anındaki hâlinde değilse yazılmaz; karşılaştırma yazmayla aynı kilit altındadır. */
const unchangedRule = (seen: unknown) => (now: LineMatchState | null) => {
  if (!now || !sameMatch(now, seen as LineMatchState)) throw stale('Eşleşme öneriden sonra değiştirilmiş. Öneriyi reddedip yenisini isteyin.');
};

@Injectable()
export class AiWriteActionsService {
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly invoices: InvoicesService,
    private readonly parties: PartiesService,
    private readonly shiftDrafts: ShiftDraftsService,
    private readonly lineMatches: LineMatchesService,
    private readonly products: StockProductsService,
    private readonly stockSetup: StockSetupService,
    private readonly recipes: StockRecipesService,
    private readonly costs: StockCostsService,
    private readonly optionRecipes: PosOptionRecipesService,
  ) {}

  /** Bağlantıda görünecek yazma araçları (yazma açıksa): izin verilen ve kişinin yetkisi yetenler. */
  toolsFor(access: Access, granted: readonly string[]): WriteToolDef[] {
    const usable = usableWriteTools(access, granted);
    if (!usable.length) return [];
    const kinds = lookupKinds(usable.map((t) => t.name));
    return WRITE_TOOLS.flatMap((t) => (t.kind === null ? [withLookupKinds(t, kinds)] : usable.includes(t) ? [t] : []));
  }

  // -------------------------------------------------------------------------
  // MCP: araç çağrısı
  // -------------------------------------------------------------------------

  async runTool(access: Access, conn: { id: string; name: string; writeTools: readonly string[] }, name: string, args: unknown): Promise<WriteToolOutput> {
    const t = this.toolsFor(access, conn.writeTools).find((x) => x.name === name);
    if (!t) return { text: 'Bu aracı kullanma yetkiniz yok.', structured: { tool: name, error: 'FORBIDDEN' }, isError: true };
    if (t.kind === null) {
      try {
        return await this.lookup(access, args, conn.writeTools);
      } catch (e) {
        if (!isHttp(e)) throw e;
        return { text: errText(e), structured: { tool: name, error: 'INVALID_INPUT' }, isError: true };
      }
    }
    let parsed: Awaited<ReturnType<typeof parseWrite>>;
    try {
      parsed = await parseWrite(t, args);
    } catch (e) {
      if (!isHttp(e)) throw e;
      return { text: errText(e), structured: { tool: name, error: 'INVALID_INPUT' }, isError: true };
    }

    if (t.needsApproval) {
      let before: Record<string, unknown> | null = null;
      if (parsed.kind === 'PARTY_UPDATE') {
        try {
          before = await this.partySnapshot(access, parsed.targetId!);
        } catch (e) {
          if (!isHttp(e)) throw e;
          return { text: errText(e), structured: { tool: name, error: 'NOT_FOUND' }, isError: true };
        }
      }
      // Uygulanamayacak öneri kişinin önüne gelmez: aynı kurallar yazmadan önce de sınanır.
      try {
        if (parsed.kind === 'LINE_MATCH') {
          const { productName } = await this.lineMatches.check(access, parsed.payload as unknown as SaveLineMatchDto);
          parsed = { ...parsed, summary: `${parsed.summary} -> ${productName}` };
        }
        if (parsed.kind === 'STOCK_ITEM') await this.products.checkCreate(access, parsed.payload as unknown as CreateProductDto);
        if (parsed.kind === 'STOCK_CATEGORY') await this.stockSetup.checkCreateCategory(access, parsed.payload as unknown as CreateCategoryDto);
        if (parsed.kind === 'RECIPE') {
          const { name: product } = await this.recipes.checkCreate(access, parsed.payload as unknown as CreateRecipeDto);
          parsed = { ...parsed, payload: { ...parsed.payload, name: product }, summary: `Reçete önerisi: "${product}", ${(parsed.payload.lines as unknown[]).length} malzeme` };
        }
        if (parsed.kind === 'LINE_MATCH_UPDATE') {
          const r = await this.lineMatches.checkUpdate(access, parsed.targetId!, parsed.payload as unknown as LineMatchPatchDto);
          before = { ...r.before };
          parsed = { ...parsed, payload: { ...r.after }, summary: `${parsed.summary}: "${matchName(r.before)}"` };
        }
        if (parsed.kind === 'LINE_MATCH_REMOVE') {
          const rule = await this.lineMatches.snapshot(access, parsed.targetId!);
          before = { ...rule };
          parsed = { ...parsed, payload: { ...rule }, summary: `${parsed.summary}: "${matchName(rule)}"` };
        }
        if (parsed.kind === 'RECIPE_UPDATE') {
          const r = await this.recipes.checkMain(access, parsed.targetId!, parsed.payload as unknown as RecipeMainPatch);
          if (sameMain(r.before, r.after)) throw new WriteInputError('Önerilen reçete şimdikiyle aynı.');
          before = { ...r.before };
          // Yazılmayan fire oranı kayıtlı değeriyle gelir: kişi neyi onayladığını tam görür.
          parsed = { ...parsed, payload: { ...r.after }, summary: `${parsed.summary}: "${r.before.name}"` };
        }
        if (parsed.kind === 'OPTION_RECIPE') {
          const r = await this.optionRecipes.check(access, parsed.targetId!, (parsed.payload as { lines: RecipeMainPatch['lines'] }).lines);
          if (sameOptionState(r.before, r.after)) throw new WriteInputError('Seçeneğin malzemeleri zaten böyle.');
          before = { state: r.before };
          parsed = { ...parsed, payload: { ...parsed.payload, businessId: r.businessId, option: r.option, items: r.before.map((i) => i.name) }, summary: `${parsed.summary}: "${r.option}"` };
        }
        if (parsed.kind === 'STOCK_COST') {
          const c = await this.costs.checkCost(access, parsed.targetId!, costBody(parsed.payload));
          before = { lastCost: c.lastCost, lastCostAt: c.lastCostAt, unitId: c.baseUnitId };
          // Gün öneride belli olur: onay ertesi gün gelse de kişinin gördüğü gün yazılır.
          parsed = { ...parsed, payload: { ...parsed.payload, businessId: c.businessId, effectiveDate: c.day, ...(c.applies ? {} : { historyOnly: true }) }, summary: `${parsed.summary}: "${c.name}", ${fmtTl(parsed.payload.unitCost as number)}` };
        }
      } catch (e) {
        if (!isHttp(e)) throw e;
        return { text: `Öneri kaydedilmedi: ${errText(e)}`, structured: { tool: name, error: 'INVALID_INPUT' }, isError: true };
      }
      const row = await this.db.run(access, async (tx) => {
        const r = await tx.aiWriteAction.create({
          data: {
            accountId: access.accountId,
            connectionId: conn.id,
            membershipId: access.membershipId,
            source: 'MCP',
            tool: name,
            kind: parsed.kind,
            status: 'PENDING',
            summary: parsed.summary,
            payload: parsed.payload as Prisma.InputJsonValue,
            before: before ? (before as Prisma.InputJsonValue) : Prisma.JsonNull,
            entityType: ENTITY[parsed.kind],
            entityId: parsed.targetId ?? null,
            createdAt: this.now(),
          },
        });
        await audit(tx, access, { action: 'ai.write_proposed', entityType: 'AI_WRITE_ACTION', entityId: r.id, meta: { connection: conn.name, tool: name, kind: parsed.kind } });
        return r;
      });
      return {
        text: `${WRITE_KIND_LABEL[parsed.kind]} önerisi kaydedildi; panelde onaylanınca uygulanacak. Öneri no: ${row.id}`,
        structured: { tool: name, actionId: row.id, status: 'PENDING' },
        isError: false,
      };
    }

    try {
      const { entityId, warnings } = await this.apply(access, parsed.kind, parsed.payload, parsed.targetId);
      const row = await this.record(access, conn, name, parsed.kind, parsed.summary, parsed.payload, 'APPLIED', entityId, null);
      const warn = warnings.length ? ` Uyarılar: ${warnings.join(' ')}` : '';
      return {
        text: `${WRITE_KIND_LABEL[parsed.kind]} yazıldı (kesinleşmedi; panelden kontrol edilip onaylanmalı).${warn} Kayıt no: ${entityId}`,
        structured: { tool: name, actionId: row.id, status: 'APPLIED', entityId, warnings, path: entityPath(parsed.kind, entityId) },
        isError: false,
      };
    } catch (e) {
      if (!isHttp(e)) throw e;
      const message = errText(e);
      await this.record(access, conn, name, parsed.kind, parsed.summary, parsed.payload, 'FAILED', null, message);
      return { text: `Yazılamadı: ${message}`, structured: { tool: name, status: 'FAILED', error: message }, isError: true };
    }
  }

  /**
   * s-ai: asistanın kendi yazdığı taslak (ör. sohbete yüklenen faturadan).
   * Dış asistanla aynı yol: ilgili servisle taslak yazılır, günlüğe
   * "ASSISTANT" kaynağıyla düşer, panelden geri alınabilir.
   */
  async writeAssistantDraft(access: Access, tool: string, kind: WriteKind, payload: Record<string, unknown>, summary: string) {
    try {
      const { entityId, warnings } = await this.apply(access, kind, payload);
      const row = await this.record(access, null, tool, kind, summary, payload, 'APPLIED', entityId, null);
      return { ok: true as const, actionId: row.id, entityId, warnings, path: entityPath(kind, entityId) };
    } catch (e) {
      if (!isHttp(e)) throw e;
      const message = errText(e);
      const row = await this.record(access, null, tool, kind, summary, payload, 'FAILED', null, message);
      return { ok: false as const, actionId: row.id, error: message };
    }
  }

  private async record(access: Access, conn: { id: string; name: string } | null, tool: string, kind: WriteKind, summary: string, payload: Record<string, unknown>, status: WriteStatus, entityId: string | null, error: string | null) {
    return this.db.run(access, async (tx) => {
      const r = await tx.aiWriteAction.create({
        data: {
          accountId: access.accountId,
          connectionId: conn?.id ?? null,
          membershipId: access.membershipId,
          source: conn ? 'MCP' : 'ASSISTANT',
          tool,
          kind,
          status,
          summary,
          payload: payload as Prisma.InputJsonValue,
          entityType: ENTITY[kind],
          entityId,
          error: error?.slice(0, 300) ?? null,
          createdAt: this.now(),
        },
      });
      if (status === 'APPLIED') {
        await audit(tx, access, { action: 'ai.write_applied', entityType: 'AI_WRITE_ACTION', entityId: r.id, meta: { connection: conn?.name ?? null, tool, kind, target: entityId } });
      }
      return r;
    });
  }

  /** Taslağı ilgili servisle yazar; o servisin yetki ve kurallarıyla. */
  private async apply(access: Access, kind: WriteKind, payload: Record<string, unknown>, targetId?: string | null, seen?: Record<string, unknown> | null): Promise<{ entityId: string; warnings: string[]; before?: Record<string, unknown> }> {
    switch (kind) {
      case 'INVOICE_DRAFT':
      case 'COLLECTION_DRAFT': {
        const r = (await this.invoices.create(access, payload as never)) as unknown as { id: string };
        return { entityId: r.id, warnings: [] };
      }
      case 'SHIFT_DRAFT': {
        const r = (await this.shiftDrafts.create(access, payload as never)) as unknown as { id: string; warnings?: unknown[] };
        const warnings = (r.warnings ?? []).map((w) => (typeof w === 'string' ? w : typeof (w as { message?: unknown })?.message === 'string' ? (w as { message: string }).message : '')).filter(Boolean);
        return { entityId: r.id, warnings };
      }
      case 'PARTY_CREATE': {
        const r = (await this.parties.create(access, payload as never)) as unknown as { id: string };
        return { entityId: r.id, warnings: [] };
      }
      case 'PARTY_UPDATE': {
        await this.parties.update(access, targetId!, payload as never);
        return { entityId: targetId!, warnings: [] };
      }
      case 'LINE_MATCH': {
        const r = await this.lineMatches.create(access, payload as unknown as SaveLineMatchDto);
        return { entityId: r.id, warnings: [] };
      }
      case 'STOCK_ITEM': {
        const r = await this.products.create(access, payload as unknown as CreateProductDto);
        return { entityId: r.id, warnings: [] };
      }
      case 'STOCK_CATEGORY': {
        const r = await this.stockSetup.createCategory(access, payload as unknown as CreateCategoryDto);
        return { entityId: r.id, warnings: [] };
      }
      case 'RECIPE': {
        const r = await this.recipes.create(access, payload as unknown as CreateRecipeDto);
        return { entityId: r.id, warnings: [] };
      }
      case 'LINE_MATCH_UPDATE': {
        await this.lineMatches.update(access, targetId!, payload as unknown as LineMatchState, unchangedRule(seen));
        return { entityId: targetId!, warnings: [] };
      }
      case 'LINE_MATCH_REMOVE': {
        await this.lineMatches.setArchived(access, targetId!, true, unchangedRule(seen));
        return { entityId: targetId!, warnings: [] };
      }
      case 'STOCK_COST': {
        const { recordId } = await this.costs.addCost(access, targetId!, costBody(payload), (now) => {
          // Aynı tutar başka günle de girilmiş olabilir.
          if (now.lastCost !== seen?.lastCost || now.lastCostAt !== seen?.lastCostAt) throw stale('Ürünün maliyeti öneriden sonra değiştirilmiş. Öneriyi reddedip yenisini isteyin.');
        });
        // Geri alma bu kaydı iptal eder.
        return { entityId: targetId!, warnings: [], before: { recordId } };
      }
      case 'RECIPE_UPDATE': {
        await this.recipes.updateMain(access, targetId!, mainPatch(payload as unknown as RecipeMain), (now) => {
          if (!sameMain(now, seen as unknown as RecipeMain)) throw stale(RECIPE_STALE);
        });
        return { entityId: targetId!, warnings: [] };
      }
      case 'OPTION_RECIPE': {
        const { after } = await this.optionRecipes.set(access, targetId!, (payload as { lines: RecipeMainPatch['lines'] }).lines, (now) => {
          if (!sameOptionState(now, (seen as { state: OptionRecipeState }).state)) throw stale(RECIPE_STALE);
        });
        return { entityId: targetId!, warnings: [], before: { after } };
      }
    }
  }

  private async partySnapshot(access: Access, id: string): Promise<Record<string, unknown>> {
    const d = (await this.parties.detail(access, id)) as unknown as Record<string, unknown>;
    const src = (d.party && typeof d.party === 'object' ? d.party : d) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of PARTY_EDITABLE) if (k in src) out[k] = src[k] ?? null;
    return out;
  }

  // -------------------------------------------------------------------------
  // Kimlik arama (salt okunur)
  // -------------------------------------------------------------------------

  private async lookup(access: Access, raw: unknown, granted: readonly string[]): Promise<WriteToolOutput> {
    const a = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
    const extra = Object.keys(a).filter((k) => k !== 'tur' && k !== 'ara' && k !== 'isletmeId');
    if (extra.length) throw new WriteInputError(`Tanınmayan alan: ${extra.join(', ')}.`);
    const tur = a.tur;
    const kinds = lookupKinds(usableWriteTools(access, granted).map((t) => t.name));
    if (typeof tur !== 'string' || !kinds.includes(tur)) throw new WriteInputError(`"tur" şunlardan biri olmalı: ${kinds.join(', ')}.`);
    const ara = typeof a.ara === 'string' ? a.ara.trim().slice(0, 60) : '';
    const writePerms = [...INVOICE_PERMS, ...PARTY_PERMS, ...SHIFT_PERMS, ...STOCK_ITEM_PERMS];
    if (BUSINESS_LOOKUPS.includes(tur)) return this.businessLookup(access, tur, a.isletmeId, ara);
    return this.db.run(access, async (tx) => {
      if (tur === 'sube') {
        const rows = await tx.branch.findMany({
          where: { archivedAt: null, ...(ara ? trContains('name', ara) : {}) },
          select: { id: true, name: true, businessId: true, business: { select: { name: true } } },
          orderBy: { name: 'asc' },
          take: 200,
        });
        const items = rows.filter((b) => writePerms.some((p) => access.coversBranch(p, { id: b.id, businessId: b.businessId }))).slice(0, 20);
        const lines = items.map((b) => `${b.name} (işletme: ${b.business.name}) — subeId: ${b.id}, isletmeId: ${b.businessId}`);
        return { text: lines.length ? lines.join('\n') : 'Yetkinizde şube bulunamadı.', structured: { tur, items: items.map((b) => ({ subeId: b.id, sube: b.name, isletmeId: b.businessId, isletme: b.business.name })) }, isError: false };
      }
      if (tur === 'cari') {
        if (!PARTY_PERMS.some((p) => access.has(p)) && !access.has('INVOICE_CREATE')) throw new WriteInputError('Cari kartları arama yetkiniz yok.');
        const scopes = PARTY_PERMS.map((p) => access.visibleBusinessIds(p));
        const all = scopes.includes('ALL');
        const ids = [...new Set(scopes.flatMap((s) => (Array.isArray(s) ? s : [])))];
        const rows = await tx.ledgerParty.findMany({
          where: {
            archivedAt: null,
            ...(all ? {} : { businessId: { in: ids } }),
            ...(ara ? { OR: [trContains('name', ara), { taxId: ara }] } : {}),
          },
          select: { id: true, name: true, businessId: true, isSupplier: true, isCustomer: true, taxId: true },
          orderBy: { name: 'asc' },
          take: 20,
        });
        const role = (r: { isSupplier: boolean; isCustomer: boolean }) => [r.isSupplier ? 'tedarikçi' : null, r.isCustomer ? 'müşteri' : null].filter(Boolean).join(', ');
        const mask = (t: string | null) => (t ? `…${t.slice(-4)}` : '');
        return {
          text: rows.length ? rows.map((r) => `${r.name} (${role(r)}${r.taxId ? `, VKN ${mask(r.taxId)}` : ''}) — cariId: ${r.id}`).join('\n') : 'Eşleşen cari kart yok.',
          structured: { tur, items: rows.map((r) => ({ cariId: r.id, ad: r.name, isletmeId: r.businessId, rol: role(r), vkn: mask(r.taxId) })) },
          isError: false,
        };
      }
      if (!access.has('SHIFT_MANAGE')) throw new WriteInputError('Personel arama yetkiniz yok.');
      const rows = await tx.membership.findMany({
        where: { status: 'ACTIVE', ...(ara ? { user: trContains('fullName', ara) } : {}) },
        select: { id: true, user: { select: { fullName: true } } },
        orderBy: { user: { fullName: 'asc' } },
        take: 20,
      });
      return {
        text: rows.length ? rows.map((r) => `${r.user.fullName} — personelId: ${r.id}`).join('\n') : 'Eşleşen personel yok.',
        structured: { tur, items: rows.map((r) => ({ personelId: r.id, ad: r.user.fullName })) },
        isError: false,
      };
    });
  }

  /** Stok önerilerinin kimlikleri; yalnız kişinin fatura girdiği ya da stoğunu yönettiği işletmede. */
  private async businessLookup(access: Access, tur: string, isletmeId: unknown, ara: string): Promise<WriteToolOutput> {
    if (!isUUID(isletmeId)) throw new WriteInputError('Bu arama için "isletmeId" gerekli (tur: sube ile bulun).');
    const businessId = isletmeId as string;
    const reply = <T extends object>(items: T[], line: (i: T) => string, none: string): WriteToolOutput => ({ text: items.length ? items.map(line).join('\n') : none, structured: { tur, items }, isError: false });
    if (tur === 'eslenmemis_satir') {
      const { items } = await this.lineMatches.unmatched(access, { businessId, q: ara || undefined, limit: 20 });
      const taxIds = items.map((i) => i.supplierTaxId).filter((x): x is string => !!x);
      const cards = taxIds.length ? await this.db.run(access, (tx) => tx.ledgerParty.findMany({ where: { businessId, isSupplier: true, archivedAt: null, taxId: { in: taxIds } }, select: { id: true, taxId: true } })) : [];
      const cardOf = new Map(cards.map((c) => [c.taxId, c.id]));
      return reply(
        items.map((i) => ({ satirAdi: i.name, tedarikci: i.supplierName, cariId: i.supplierPartyId ?? cardOf.get(i.supplierTaxId) ?? null, barkod: i.barcode, tedarikciKodu: i.code, adet: i.count, oneriUrunId: i.suggestion?.productId ?? null, oneriUrun: i.suggestion?.productName ?? null })),
        (i) => `${i.satirAdi} (${i.tedarikci ?? 'tedarikçi yok'}, ${i.adet} kez) — cariId: ${i.cariId ?? 'yok'}${i.oneriUrun ? `; aday: ${i.oneriUrun} (${i.oneriUrunId})` : ''}`,
        'Eşlenmemiş fatura satırı yok.',
      );
    }
    if (tur === 'esleme') {
      const { items } = await this.lineMatches.list(access, { businessId, q: ara || undefined, limit: 20 });
      return reply(
        items.map((i) => ({ eslesmeId: i.id, satirAdi: i.lineText ?? i.barcode ?? i.supplierCode ?? '', tedarikci: i.supplierName, urun: i.productName, urunId: i.productId, birim: i.unitName, birimId: i.unitId, carpan: i.multiplier })),
        (i) => `${i.satirAdi} (${i.tedarikci ?? 'bütün tedarikçiler'}) -> ${i.urun}, ${i.carpan} ${i.birim} — eslesmeId: ${i.eslesmeId}`,
        'Eşleşen fatura satırı eşlemesi yok.',
      );
    }
    if (tur === 'recete') {
      if (!access.coversBusiness('STOCK_MANAGE', businessId)) throw new WriteInputError('Bu işletmenin stoğunu yönetme yetkiniz yok.');
      const rows = await this.db.run(access, (tx) => tx.stockRecipe.findMany({
        where: { businessId, archivedAt: null, lines: { some: {} }, ...(ara ? trContains('name', ara) : {}) },
        select: { id: true, name: true, kind: true, yieldQuantity: true, lines: { where: { optionId: null }, orderBy: { sortOrder: 'asc' }, select: LINE_SELECT } },
        orderBy: { name: 'asc' },
        take: 20,
      }));
      return reply(
        rows.map((r) => ({ receteId: r.id, ad: r.name, tur: r.kind === 'SEMI' ? 'yari_mamul' : 'satis_urunu', verim: Number(r.yieldQuantity), malzemeler: r.lines.map(lineView) })),
        (i) => `${i.ad} — receteId: ${i.receteId}; ${i.malzemeler.map(lineLine).join('; ') || 'ana malzemesi yok'}`,
        'Eşleşen reçete yok.',
      );
    }
    if (tur === 'secenek') {
      if (!access.coversBusiness('POS_MANAGE', businessId)) throw new WriteInputError('Bu işletmenin satış kataloğunu yönetme yetkiniz yok.');
      return this.db.run(access, async (tx) => {
        const rows = await tx.posOption.findMany({
          where: { archivedAt: null, group: { businessId, archivedAt: null, items: { some: {} } }, ...(ara ? { OR: [trContains('name', ara), { group: trContains('name', ara) }] } : {}) },
          select: { id: true, name: true, saleKey: true, group: { select: { name: true } } },
          orderBy: [{ group: { name: 'asc' } }, { sortOrder: 'asc' }],
          take: 20,
        });
        const written = await tx.stockRecipeOption.findMany({ where: { saleKey: { in: rows.map((r) => r.saleKey) }, recipe: { businessId, archivedAt: null } }, orderBy: { recipeId: 'asc' }, select: { saleKey: true, recipe: { select: { name: true } }, lines: { orderBy: { sortOrder: 'asc' }, select: LINE_SELECT } } });
        return reply(
          rows.map((r) => ({ secenekId: r.id, ad: r.name, grup: r.group.name, malzemeler: written.filter((w) => w.saleKey === r.saleKey && w.lines.length).slice(0, 5).map((w) => ({ urun: w.recipe.name, malzemeler: w.lines.map(lineView) })) })),
          (i) => `${i.grup} / ${i.ad} — secenekId: ${i.secenekId}${i.malzemeler.length ? `; ${i.malzemeler.map((m) => `${m.urun}: ${m.malzemeler.map(lineLine).join('; ')}`).join(' | ')}` : ' (malzemesi yok)'}`,
          'Eşleşen seçenek yok.',
        );
      });
    }
    if (tur === 'satis_urunu') {
      const { items } = await this.recipes.saleProductList(access, { businessId, ...(ara ? { q: ara } : {}) });
      const shown = items.slice(0, 20);
      const done = new Set((await this.db.run(access, (tx) => tx.stockRecipe.findMany({ where: { businessId, productKey: { in: shown.map((i) => i.key) }, lines: { some: {} } }, select: { productKey: true } }))).map((r) => r.productKey));
      return reply(
        shown.map((i) => ({ urunAnahtari: i.key, ad: i.name, kategori: i.category, receteVar: done.has(i.key) })),
        (i) => `${i.ad} — urunAnahtari: ${i.urunAnahtari}${i.receteVar ? ' (reçetesi var)' : ''}`,
        'Eşleşen satış ürünü yok.',
      );
    }
    return this.db.run(access, async (tx) => {
      const known = await tx.business.count({ where: { id: businessId } });
      if (!known || !(await coversAnyBranch(tx, access, businessId, [...LINE_MATCH_PERMS, ...STOCK_ITEM_PERMS]))) throw new WriteInputError('Bu işletme yetki alanınızda değil.');
      if (tur === 'stok') {
        const rows = await tx.stockProduct.findMany({
          where: { businessId, archivedAt: null, ...(ara ? { OR: [trContains('name', ara), trContains('code', ara), { barcodes: { some: { barcode: ara } } }] } : {}) },
          select: { id: true, name: true, code: true, unitId: true },
          orderBy: { name: 'asc' },
          take: 20,
        });
        return reply(rows.map((r) => ({ urunId: r.id, ad: r.name, kod: r.code, birimId: r.unitId })), (r) => `${r.ad} (${r.kod}) — urunId: ${r.urunId}, birimId: ${r.birimId}`, 'Eşleşen stok kartı yok.');
      }
      if (tur === 'stok_kategorisi') {
        const rows = await tx.stockCategory.findMany({ where: { businessId, archivedAt: null, ...(ara ? trContains('name', ara) : {}) }, select: { id: true, name: true }, orderBy: { name: 'asc' }, take: 20 });
        return reply(rows.map((r) => ({ kategoriId: r.id, ad: r.name })), (r) => `${r.ad} — kategoriId: ${r.kategoriId}`, 'Eşleşen stok kategorisi yok.');
      }
      await ensureUnits(tx, access.accountId);
      const rows = await tx.stockUnit.findMany({ where: { archivedAt: null, ...(ara ? { OR: [trContains('name', ara), { abbreviation: { equals: ara, mode: 'insensitive' as const } }] } : {}) }, select: { id: true, name: true, abbreviation: true }, orderBy: { sortOrder: 'asc' }, take: 20 });
      return reply(rows.map((r) => ({ birimId: r.id, ad: r.name, kisaltma: r.abbreviation })), (r) => `${r.ad} (${r.kisaltma}) — birimId: ${r.birimId}`, 'Eşleşen birim yok.');
    });
  }

  // -------------------------------------------------------------------------
  // Panel
  // -------------------------------------------------------------------------

  /** Stok önerilerinde kimliklerin yerine adlar: kişi neyi onayladığını görür. Öteki türlerde null. */
  private async details(tx: Tx, rows: ActionRow[], lang: Lang) {
    const stock = rows.filter((r) => DETAIL_FIELDS[r.kind]);
    type Line = { productId: string; quantity: number; unitId: string; wastePercent?: number; wasteQuantity?: number };
    const linesIn = (x: unknown) => (x as { lines?: Line[] } | null)?.lines ?? [];
    const stateIn = (r: ActionRow) => (r.before as { state?: { lines: Line[] }[] } | null)?.state ?? [];
    /** Adları gereken bütün satırlar: yeni, eski ve seçeneğin ürünlerdeki eski malzemeleri. */
    const lines = (r: ActionRow) => [...linesIn(r.payload), ...linesIn(r.before), ...stateIn(r).flatMap((s) => s.lines)];
    const units = new Map<string, string>();
    const names = new Map<string, string>();
    if (stock.length) {
      const ids = (field: string) => [...new Set(stock.flatMap((r) => [r.payload, r.before].map((x) => (x as Record<string, unknown> | null)?.[field])).filter((x): x is string => typeof x === 'string'))];
      const select = { id: true, name: true };
      const found = [
        await tx.business.findMany({ where: { id: { in: ids('businessId') } }, select }),
        await tx.stockProduct.findMany({ where: { id: { in: [...new Set([...ids('productId'), ...stock.flatMap((r) => lines(r).map((l) => l.productId))])] } }, select }),
        await tx.stockUnit.findMany({ where: { id: { in: ids('unitId') } }, select }),
        await tx.stockCategory.findMany({ where: { id: { in: [...ids('categoryId'), ...ids('parentId')] } }, select }),
        await tx.ledgerParty.findMany({ where: { id: { in: ids('supplierPartyId') } }, select }),
      ].flat();
      for (const f of found) names.set(f.id, f.name);
      const costUnits = ids('unitId');
      if (costUnits.length) for (const u of await tx.stockUnit.findMany({ where: { id: { in: costUnits } }, select: { id: true, abbreviation: true } })) units.set(u.id, u.abbreviation);
      const lineUnits = [...new Set(stock.flatMap((r) => lines(r).map((l) => l.unitId)))];
      if (lineUnits.length) for (const u of await tx.stockUnit.findMany({ where: { id: { in: lineUnits } }, select: { id: true, abbreviation: true } })) units.set(u.id, u.abbreviation);
    }
    return (r: ActionRow) => {
      const fields = DETAIL_FIELDS[r.kind];
      if (!fields) return null;
      const p = r.payload as Record<string, unknown>;
      const before = r.before as Record<string, unknown> | null;
      const shown = (field: string, v: unknown) => (field.endsWith('Id') ? (names.get(v as string) ?? '') : typeof v === 'number' ? v.toLocaleString(intlLocale(lang), { maximumFractionDigits: 6 }) : String(v ?? '—'));
      const price = (kurus: number, unitId: unknown) => `${fmtTl(kurus)} / ${units.get(unitId as string) ?? ''}`;
      return fields.flatMap(([field, label]) => {
        const v = p[field];
        if (field === 'currentCost') return typeof before?.lastCost === 'number' ? [{ field, label: t(lang, label), value: price(before.lastCost, before.unitId) }] : [];
        if (field === 'unitCost') return [{ field, label: t(lang, label), value: price(v as number, p.unitId) }];
        if (field === 'effectiveDate') return [{ field, label: t(lang, label), value: String(v).split('-').reverse().join('.') }];
        if (r.kind === 'RECIPE_UPDATE' && field === 'yieldQuantity' && before?.yieldQuantity === v) return [];
        if (field === 'historyOnly') return v ? [{ field, label: t(lang, label), value: t(lang, 'Yalnız geçmişe yazılır; kartta daha yeni maliyet var') }] : [];
        if ((r.kind === 'LINE_MATCH_UPDATE' || (r.kind === 'RECIPE_UPDATE' && field !== 'lines')) && before && before[field] !== v) return [{ field, label: t(lang, label), value: `${shown(field, before[field])} → ${shown(field, v)}` }];
        if ((field === 'supplierPartyId' || field === 'supplierName') && !v) return [{ field, label: t(lang, label), value: t(lang, 'Bütün tedarikçiler') }];
        if (v === undefined || v === null || v === '') return [];
        if (field === 'lines') {
          const n = (x: number) => x.toLocaleString(intlLocale(lang), { maximumFractionDigits: 4 });
          const list = (x: Line[]) => x.map((l) => `${names.get(l.productId) ?? ''} ${n(l.quantity)} ${units.get(l.unitId) ?? ''}${l.wastePercent ? ` (${t(lang, 'fire %{yuzde}', { yuzde: n(l.wastePercent) })})` : l.wasteQuantity ? ` (${t(lang, 'fire {miktar}', { miktar: `${n(l.wasteQuantity)} ${units.get(l.unitId) ?? ''}` })})` : ''}`).join(', ') || t(lang, 'Malzeme yok');
          const next = list(linesIn(r.payload));
          const state = stateIn(r);
          const olds = r.kind === 'OPTION_RECIPE' ? [...new Set(state.map((s) => list(s.lines)))] : r.kind === 'RECIPE_UPDATE' ? [list(linesIn(before))] : [];
          const old = olds.length > 1 ? t(lang, 'Ürünlere göre farklı') : olds[0];
          return [{ field, label: t(lang, label), value: old !== undefined && old !== next ? `${old} → ${next}` : next }];
        }
        const value = field.endsWith('Id') ? (names.get(v as string) ?? '') : field === 'type' ? t(lang, PRODUCT_TYPES[v as ProductType] ?? String(v)) : Array.isArray(v) ? v.join(', ') : String(v);
        return [{ field, label: t(lang, label), value }];
      });
    };
  }

  private scopeWhere(access: Access, all: boolean): Prisma.AiWriteActionWhereInput {
    if (all) {
      if (!access.has('AI_MANAGE')) throw new ForbiddenException('Hesaptaki bütün yazma işlemlerini görmek için yapay zekâ yönetimi yetkisi gerekir.');
      return {};
    }
    return { membershipId: access.membershipId };
  }

  /** Kaydın yazıldığı yer: "İşletme · Şube" ya da yalnız işletme. Bulunamıyorsa ve yazılamayan (yetkisiz olabilecek) kayıtta null. */
  private async targets(tx: Tx, all: ActionRow[]) {
    const rows = all.filter((r) => r.status !== 'FAILED');
    const idIn = (r: ActionRow, key: string) => {
      const v = (r.payload as Record<string, unknown> | null)?.[key];
      return typeof v === 'string' && isUUID(v) ? v : null;
    };
    const unique = (list: (string | null | undefined)[]) => [...new Set(list.filter((x): x is string => !!x))];
    const branchIds = unique(rows.map((r) => idIn(r, 'branchId')));
    const partyIds = unique(rows.map((r) => (r.kind === 'PARTY_UPDATE' ? r.entityId : null)));
    const branches = new Map((branchIds.length ? await tx.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true, businessId: true } }) : []).map((b) => [b.id, b]));
    const parties = new Map((partyIds.length ? await tx.ledgerParty.findMany({ where: { id: { in: partyIds } }, select: { id: true, businessId: true } }) : []).map((p) => [p.id, p.businessId]));
    const place = (r: ActionRow) => {
      const branch = branches.get(idIn(r, 'branchId') ?? '');
      return { branch, businessId: branch?.businessId ?? idIn(r, 'businessId') ?? (r.entityId ? parties.get(r.entityId) : null) ?? null };
    };
    const businessIds = unique(rows.map((r) => place(r).businessId));
    const names = new Map((businessIds.length ? await tx.business.findMany({ where: { id: { in: businessIds } }, select: { id: true, name: true } }) : []).map((b) => [b.id, b.name]));
    return (r: ActionRow) => {
      if (r.status === 'FAILED') return null;
      const { branch, businessId } = place(r);
      return [businessId && names.get(businessId), branch?.name].filter(Boolean).join(' · ') || null;
    };
  }

  private async view(tx: Tx, rows: ActionRow[], lang: Lang) {
    const details = await this.details(tx, rows, lang);
    const target = await this.targets(tx, rows);
    const connIds = [...new Set(rows.map((r) => r.connectionId).filter((x): x is string => !!x))];
    const memberIds = [...new Set(rows.flatMap((r) => [r.membershipId, r.decidedById, r.undoneById]).filter((x): x is string => !!x))];
    const conns = connIds.length ? await tx.aiConnection.findMany({ where: { id: { in: connIds } }, select: { id: true, name: true } }) : [];
    const people = memberIds.length ? await tx.membership.findMany({ where: { id: { in: memberIds } }, select: { id: true, user: { select: { fullName: true } } } }) : [];
    const cn = new Map(conns.map((c) => [c.id, c.name]));
    const pn = new Map(people.map((p) => [p.id, p.user.fullName]));
    return rows.map((r) => ({
      id: r.id,
      source: r.source,
      connectionId: r.connectionId,
      connectionName: r.connectionId ? (cn.get(r.connectionId) ?? '') : 'Panel asistanı',
      personName: pn.get(r.membershipId) ?? 'Ayrılan kişi',
      membershipId: r.membershipId,
      tool: r.tool,
      kind: r.kind,
      kindLabel: t(lang, WRITE_KIND_LABEL[r.kind as WriteKind] ?? r.kind),
      status: r.status,
      statusLabel: t(lang, writeStatusLabel(r.status as WriteStatus, r.kind) ?? r.status),
      summary: r.summary,
      target: target(r),
      /** Satır eşlemesi ve stok kartı önerisinde alanların okunur hâli. */
      details: details(r),
      payload: r.payload,
      before: r.before,
      entityId: r.entityId,
      path: r.status === 'APPLIED' ? entityPath(r.kind, r.entityId) : null,
      error: r.error,
      decidedBy: r.decidedById ? (pn.get(r.decidedById) ?? '') : null,
      decidedAt: r.decidedAt,
      undoneBy: r.undoneById ? (pn.get(r.undoneById) ?? '') : null,
      undoneAt: r.undoneAt,
      createdAt: r.createdAt,
    }));
  }

  /** Liste ve dosya aynı koşulu kullanır. */
  private where(access: Access, q: WriteListQuery): Prisma.AiWriteActionWhereInput {
    const { from, to } = openRange(q.from, q.to);
    return {
      ...this.scopeWhere(access, q.all === 'true'),
      ...(q.status ? { status: q.status } : {}),
      ...(q.connectionId ? { connectionId: q.connectionId } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.decidedById ? { decidedById: q.decidedById } : {}),
      ...(from || to ? { createdAt: { ...(from ? { gte: dayStart(from) } : {}), ...(to ? { lt: dayStart(to, 1) } : {}) } } : {}),
    };
  }

  /** Karar veren süzgecinin seçenekleri: kişinin görebildiği kayıtlarda karar vermiş olanlar. */
  private async deciders(tx: Tx, access: Access, all: boolean) {
    const rows = await tx.aiWriteAction.groupBy({ by: ['decidedById'], where: { ...this.scopeWhere(access, all), decidedById: { not: null } } });
    const people = await tx.membership.findMany({ where: { id: { in: rows.map((r) => r.decidedById!) } }, select: { id: true, user: { select: { fullName: true } } } });
    return people.map((p) => ({ id: p.id, name: p.user.fullName })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }

  async list(access: Access, q: WriteListQuery, lang: Lang = 'tr') {
    const page = Math.max(1, q.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, q.pageSize ?? 20));
    return this.db.run(access, async (tx) => {
      const where = this.where(access, q);
      const [rows, total, pending] = await Promise.all([
        tx.aiWriteAction.findMany({ where, orderBy: NEWEST, skip: (page - 1) * pageSize, take: pageSize }),
        tx.aiWriteAction.count({ where }),
        tx.aiWriteAction.count({ where: { ...this.scopeWhere(access, q.all === 'true'), status: 'PENDING' } }),
      ]);
      return {
        items: await this.view(tx, rows, lang),
        total,
        page,
        pageSize,
        pending,
        canManage: access.has('AI_MANAGE'),
        /** Süzgeç seçenekleri. */
        kinds: Object.entries(WRITE_KIND_LABEL).map(([key, label]) => ({ key, label: t(lang, label) })),
        deciders: await this.deciders(tx, access, q.all === 'true'),
      };
    });
  }

  async export(access: Access, q: WriteListQuery & { format?: 'csv' | 'xlsx' }, lang: Lang = 'tr'): Promise<ExportFile> {
    // Parça parça okunur: dosya listedeki toplamla aynı satırları taşır, uzun kayıt tek işlemi tutmaz.
    const where = this.where(access, q);
    const read = (after?: string) =>
      this.db.run(access, async (tx) => this.view(tx, await tx.aiWriteAction.findMany({ where, orderBy: NEWEST, take: EXPORT_BATCH, ...(after ? { cursor: { id: after }, skip: 1 } : {}) }), lang));
    const items = await read();
    for (let n = items.length; n === EXPORT_BATCH; ) {
      const next = await read(items[items.length - 1].id);
      items.push(...next);
      n = next.length;
    }
    const zone = await this.db.run(access, (tx) => accountZone(tx));
    type V = (typeof items)[number];
    const columns: CsvColumn<V>[] = [
      { header: t(lang, 'Tarih'), value: (r) => localStamp(r.createdAt, zone, true) },
      { header: t(lang, 'Kaynak'), value: (r) => r.connectionName },
      { header: t(lang, 'Kişi'), value: (r) => r.personName },
      { header: t(lang, 'İşlem'), value: (r) => r.kindLabel },
      { header: t(lang, 'Durum'), value: (r) => r.statusLabel },
      { header: t(lang, 'İşletme ve şube'), value: (r) => r.target ?? '' },
      { header: t(lang, 'Özet'), value: (r) => r.summary },
      { header: t(lang, 'Karar veren'), value: (r) => r.decidedBy ?? r.undoneBy ?? '' },
      { header: t(lang, 'Hata'), value: (r) => r.error ?? '' },
    ];
    return exportFile('yapay-zeka-yazma-islemleri', t(lang, 'Yazma işlemleri'), q.format, columns, items);
  }

  private async load(access: Access, id: string): Promise<ActionRow> {
    const r = await this.db.run(access, (tx) => tx.aiWriteAction.findUnique({ where: { id } }));
    if (!r) throw new NotFoundException('Yazma işlemi bulunamadı.');
    if (r.membershipId !== access.membershipId && !access.has('AI_MANAGE')) throw new NotFoundException('Yazma işlemi bulunamadı.');
    return r;
  }

  /** Durumu yalnız beklenen durumdaysa değiştirir (yarış koşuluna karşı). */
  private async transition(access: Access, id: string, from: WriteStatus, data: Prisma.AiWriteActionUncheckedUpdateManyInput) {
    const { count } = await this.db.run(access, (tx) => tx.aiWriteAction.updateMany({ where: { id, status: from }, data }));
    if (!count) throw new ConflictException({ statusCode: 409, code: 'AI_WRITE_STATE', message: 'İşlemin durumu bu arada değişti; listeyi yenileyin.' });
  }

  async approve(access: Access, id: string) {
    const r = await this.load(access, id);
    if (r.status !== 'PENDING') throw new ConflictException({ statusCode: 409, code: 'AI_WRITE_STATE', message: 'Yalnız onay bekleyen öneri onaylanabilir.' });
    const now = this.now();
    // Önce sahiplenilir: aynı öneri iki kez uygulanmaz.
    await this.transition(access, id, 'PENDING', { status: 'APPLIED', decidedById: access.membershipId, decidedAt: now });
    let entityId: string;
    let before = r.before as Record<string, unknown> | null;
    try {
      if (r.kind === 'PARTY_UPDATE' && r.entityId) before = await this.partySnapshot(access, r.entityId);
      const applied = await this.apply(access, r.kind as WriteKind, r.payload as Record<string, unknown>, r.entityId, r.before as Record<string, unknown> | null);
      entityId = applied.entityId;
      if (applied.before) before = { ...before, ...applied.before };
    } catch (e) {
      await this.db.run(access, (tx) => tx.aiWriteAction.update({ where: { id }, data: { status: 'PENDING', decidedById: null, decidedAt: null } }));
      throw e;
    }
    await this.db.run(access, async (tx) => {
      await tx.aiWriteAction.update({ where: { id }, data: { entityId, before: before ? (before as Prisma.InputJsonValue) : Prisma.JsonNull } });
      await audit(tx, access, { action: 'ai.write_approved', entityType: 'AI_WRITE_ACTION', entityId: id, meta: { kind: r.kind, target: entityId, proposer: r.membershipId, ownProposal: r.membershipId === access.membershipId } });
    });
    return { ok: true, entityId, path: entityPath(r.kind, entityId) };
  }

  async reject(access: Access, id: string, reason?: string) {
    const r = await this.load(access, id);
    if (r.status !== 'PENDING') throw new ConflictException({ statusCode: 409, code: 'AI_WRITE_STATE', message: 'Yalnız onay bekleyen öneri reddedilebilir.' });
    await this.transition(access, id, 'PENDING', { status: 'REJECTED', decidedById: access.membershipId, decidedAt: this.now(), error: reason?.slice(0, 300) || null });
    await this.db.run(access, (tx) => audit(tx, access, { action: 'ai.write_rejected', entityType: 'AI_WRITE_ACTION', entityId: id, meta: { kind: r.kind } }));
    return { ok: true };
  }

  async undo(access: Access, id: string) {
    const r = await this.load(access, id);
    if (r.status !== 'APPLIED' || !r.entityId) throw new ConflictException({ statusCode: 409, code: 'AI_WRITE_STATE', message: 'Yalnız yazılmış bir işlem geri alınabilir.' });
    const kind = r.kind as WriteKind;
    const target = r.entityId;
    if (kind === 'INVOICE_DRAFT' || kind === 'COLLECTION_DRAFT') {
      const inv = await this.db.run(access, (tx) => tx.ledgerInvoice.findUnique({ where: { id: target }, select: { status: true, deletedAt: true } }));
      if (!inv || inv.deletedAt) throw new ConflictException({ statusCode: 409, code: 'AI_WRITE_GONE', message: 'Belge zaten silinmiş.' });
      if (inv.status !== 'DRAFT') throw new ConflictException({ statusCode: 409, code: 'AI_WRITE_LOCKED', message: 'Belge artık taslak değil (onaya gönderilmiş ya da onaylanmış). Geri almak için belgeyi kendi ekranından yönetin.' });
      await this.invoices.remove(access, target);
    } else if (kind === 'SHIFT_DRAFT') {
      const d = await this.db.run(access, (tx) => tx.shiftDraft.findUnique({ where: { id: target }, select: { id: true } }));
      if (!d) throw new ConflictException({ statusCode: 409, code: 'AI_WRITE_LOCKED', message: 'Vardiya taslağı artık yok: plan onaylanmış ya da taslak silinmiş.' });
      await this.shiftDrafts.remove(access, target);
    } else if (kind === 'PARTY_CREATE') {
      await this.parties.setArchived(access, target, true);
    } else if (kind === 'PARTY_UPDATE') {
      const before = r.before as Record<string, unknown> | null;
      if (!before || !Object.keys(before).length) throw new ConflictException({ statusCode: 409, code: 'AI_WRITE_LOCKED', message: 'Önceki değerler kayıtlı değil; geri alınamaz.' });
      const changed = Object.keys(r.payload as Record<string, unknown>);
      const restore: Record<string, unknown> = {};
      for (const k of changed) if (k in before) restore[k] = before[k];
      await this.parties.update(access, target, restore as never);
    } else if (kind === 'LINE_MATCH') {
      const rule = await this.db.run(access, (tx) => tx.invoiceLineMatch.findUnique({ where: { id: target } }));
      const p = r.payload as { lineText?: string; productId?: string; unitId?: string; multiplier?: number };
      if (!rule) throw new ConflictException({ statusCode: 409, code: 'AI_WRITE_GONE', message: 'Eşleşme artık yok.' });
      // Onaydan sonra elle düzeltilen kural kişinindir; geri alma onu silmez.
      if (rule.productId !== p.productId || rule.unitId !== p.unitId || Number(rule.multiplier) !== (p.multiplier ?? 1) || rule.textKey !== textKeyOf(p.lineText)) {
        throw new ConflictException({ statusCode: 409, code: 'AI_WRITE_LOCKED', message: 'Eşleşme onaydan sonra değiştirilmiş. Fatura eşleşmeleri ekranından yönetin.' });
      }
      if (!rule.archivedAt) await this.lineMatches.setArchived(access, target, true);
    } else if (kind === 'STOCK_ITEM') {
      const card = await this.db.run(access, (tx) => tx.stockProduct.findUnique({ where: { id: target }, select: { archivedAt: true } }));
      if (!card) throw new ConflictException({ statusCode: 409, code: 'AI_WRITE_GONE', message: 'Stok kartı artık yok.' });
      if (!card.archivedAt) await this.products.setArchived(access, target, true);
    } else if (kind === 'STOCK_CATEGORY') {
      const group = await this.db.run(access, (tx) => tx.stockCategory.findUnique({ where: { id: target }, select: { archivedAt: true } }));
      if (!group) throw new ConflictException({ statusCode: 409, code: 'AI_WRITE_GONE', message: 'Stok kategorisi artık yok.' });
      if (!group.archivedAt) await this.stockSetup.setCategoryArchived(access, target, true);
    } else if (kind === 'RECIPE') {
      const recipe = await this.db.run(access, (tx) => tx.stockRecipe.findUnique({ where: { id: target }, select: { archivedAt: true, yieldQuantity: true, lines: { select: { productId: true, quantity: true, unitId: true, wastePercent: true, optionId: true } } } }));
      if (!recipe) throw new ConflictException({ statusCode: 409, code: 'AI_WRITE_GONE', message: 'Reçete artık yok.' });
      const p = r.payload as unknown as CreateRecipeDto;
      const key = (l: { productId: string; quantity: unknown; unitId: string; wastePercent?: unknown }) => [l.productId, Number(l.quantity), l.unitId, Number(l.wastePercent ?? 0)].join('|');
      const same = Number(recipe.yieldQuantity) === (p.yieldQuantity ?? 1) && !recipe.lines.some((l) => l.optionId) && recipe.lines.map(key).sort().join() === p.lines.map(key).sort().join();
      // Onaydan sonra elle düzeltilen reçete kişinindir; geri alma onu arşive taşımaz.
      if (!same) throw new ConflictException({ statusCode: 409, code: 'AI_WRITE_LOCKED', message: 'Reçete onaydan sonra değiştirilmiş. Reçeteler ekranından yönetin.' });
      if (!recipe.archivedAt) await this.recipes.setArchived(access, target, true);
    } else if (kind === 'LINE_MATCH_UPDATE') {
      await this.lineMatches.update(access, target, r.before as unknown as LineMatchState, (now) => {
        if (!now || !sameMatch(now, r.payload as unknown as LineMatchState)) throw new ConflictException({ statusCode: 409, code: 'AI_WRITE_LOCKED', message: 'Eşleşme onaydan sonra değiştirilmiş. Fatura eşleşmeleri ekranından yönetin.' });
      });
    } else if (kind === 'LINE_MATCH_REMOVE') {
      const rule = await this.db.run(access, (tx) => tx.invoiceLineMatch.findUnique({ where: { id: target }, select: { archivedAt: true } }));
      if (!rule) throw new ConflictException({ statusCode: 409, code: 'AI_WRITE_GONE', message: 'Eşleşme artık yok.' });
      if (rule.archivedAt) await this.lineMatches.setArchived(access, target, false);
    } else if (kind === 'RECIPE_UPDATE') {
      await this.recipes.updateMain(access, target, mainPatch(r.before as unknown as RecipeMain), (now) => {
        if (!sameMain(now, r.payload as unknown as RecipeMain)) throw locked('Reçete onaydan sonra değiştirilmiş. Reçeteler ekranından yönetin.');
      });
    } else if (kind === 'OPTION_RECIPE') {
      const { state, after } = r.before as unknown as { state: OptionRecipeState; after: OptionRecipeState };
      await this.optionRecipes.restore(access, target, state, (now) => {
        if (!sameOptionState(now, after)) throw locked('Seçeneğin malzemeleri onaydan sonra değiştirilmiş. Seçim grubu ekranından yönetin.');
      });
    } else if (kind === 'STOCK_COST') {
      const { recordId } = r.before as { recordId: string };
      const c = await this.costs.cancelCost(access, recordId, { reason: 'Dış asistan önerisi geri alındı' });
      if (c.alreadyCancelled) throw new ConflictException({ statusCode: 409, code: 'AI_WRITE_GONE', message: 'Maliyet kaydı zaten iptal edilmiş.' });
    }
    await this.transition(access, id, 'APPLIED', { status: 'UNDONE', undoneById: access.membershipId, undoneAt: this.now() });
    await this.db.run(access, (tx) => audit(tx, access, { action: 'ai.write_undone', entityType: 'AI_WRITE_ACTION', entityId: id, meta: { kind, target } }));
    return { ok: true };
  }

  /**
   * Bağlantıda yazma iznini açar/kapatır ve izinli araçları değiştirir (sahibi ya da
   * yapay zekâ yöneticisi). Araç listesi verilmezse seçim olduğu gibi kalır.
   */
  async setWrite(access: Access, connectionId: string, enabled: boolean, tools?: string[]) {
    if (enabled) assertCanConnect(access);
    if (enabled && tools && !tools.length) throw writeToolRequired();
    return this.db.run(access, async (tx) => {
      const c = await tx.aiConnection.findUnique({ where: { id: connectionId } });
      if (!c || (c.membershipId !== access.membershipId && !access.has('AI_MANAGE'))) throw new NotFoundException('Bağlantı bulunamadı.');
      if (enabled && (c.revokedAt || c.expiresAt <= this.now())) throw new ConflictException({ statusCode: 409, code: 'AI_CONNECTION_INACTIVE', message: 'Etkin olmayan bağlantıda yazma açılamaz.' });
      const before = grantedWriteTools(c.writeTools);
      const after = tools?.length ? chosenWriteTools(tools) : before;
      // Başkasının bağlantısında araç, sahibinin yetkisiyle sınırlıdır; o her çağrıda denetlenir.
      if (enabled && tools && c.membershipId === access.membershipId) assertOwnWriteTools(access, after);
      const next = { writeEnabled: enabled, writeTools: after };
      const changes = changed({ writeEnabled: c.writeEnabled, tools: before }, { writeEnabled: enabled, tools: after });
      if (!('changes' in changes)) return { ok: true, ...next };
      await tx.aiConnection.update({ where: { id: connectionId }, data: { writeEnabled: enabled, ...(tools?.length ? { writeTools: after } : {}) } });
      await audit(tx, access, { action: 'ai.connection_write_toggled', entityType: 'AI_CONNECTION', entityId: connectionId, meta: { name: c.name, enabled, byManager: c.membershipId !== access.membershipId, ...changes } });
      return { ok: true, ...next };
    });
  }
}
