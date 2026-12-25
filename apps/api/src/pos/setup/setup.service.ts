/**
 * Kurulum sihirbazı: şubenin tek kurulum kaydı, toplu masa ekleme ve toplu
 * eklemelerin geri alınması.
 *
 * Kayıt yalnız "bu adım yapıldı mı, ne seçildi" sorusunu tutar; ürün, masa,
 * kişi sayısı her okumada gerçek veriden gelir. Böylece başka sayfadan yapılan
 * değişiklik sihirbazda da görünür ve kayıt gerçekle çelişmez.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { currentLanguage, prepareLanguage } from '../../i18n/language';
import { tmsg } from '../../i18n/msg';
import { actorName } from '../../stock/stock-common';
import { adminScope } from '../delivery/settings';
import { PosEventsService } from '../events.service';
import { footprint, freeSpot, readFixtures } from '../floor-admin.service';
import { trackMenu } from '../menu-changes';
import { lockItems } from '../price-writer';
import { suggestedSector } from '../menu-samples';
import { GRID_MAX } from '../pos3.dto';
import { menuPlan, recordBatch, tablesPlan } from './batches';
import type { SetupAreaDto, SetupStepDto, SetupTablesDto, SetupUndoDto } from './dto';
import { targetHoursFromWeek } from '../../settings/working-hours';
import { stepHelp, suggestedAreas, suggestedHours } from './presets';
import { nextStep, readSteps, relevantSteps, REQUIRED_STEPS, SETUP_STEPS, type SetupStep, type StepRecord, type StepRecords, suggestedServices } from './steps';

type Scope = Awaited<ReturnType<typeof adminScope>>;
const conflict = (code: string, message: string, extra: object = {}) => new ConflictException({ statusCode: 409, code, message, ...extra });
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });
/** Ad karşılaştırması salon ekranıyla aynı: Türkçe küçük harf ve dizinin `lower()` karşılığı. */
const keysOf = (name: string) => [name.trim().toLocaleLowerCase('tr'), name.trim().toLowerCase()];

@Injectable()
export class PosSetupService {
  constructor(private readonly db: PrismaService, private readonly events: PosEventsService) {}

  get(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => this.view(tx, await adminScope(tx, access, branchId), access));
  }

  saveStep(access: Access, branchId: string, step: SetupStep, dto: SetupStepDto) {
    if (dto.services && step !== 'BUSINESS') throw bad('SETUP_ANSWER_INVALID', tmsg('Hizmetler yalnız işletme adımında seçilir.'));
    if (dto.method && step !== 'MENU') throw bad('SETUP_ANSWER_INVALID', tmsg('Menü yöntemi yalnız menü adımında seçilir.'));
    if (step === 'BUSINESS' && !dto.services?.length) throw bad('SETUP_ANSWER_INVALID', tmsg('En az bir hizmet seçin.'));
    const answer = { ...(dto.services && { services: dto.services }), ...(dto.method && { method: dto.method }) };
    return this.write(access, branchId, dto.version, step, { status: 'DONE', answer });
  }

  skipStep(access: Access, branchId: string, step: SetupStep, version: number) {
    if (REQUIRED_STEPS.includes(step)) throw bad('SETUP_STEP_REQUIRED', tmsg('Bu adım atlanamaz; kasa bu bilgi olmadan satış yapamaz.'));
    return this.write(access, branchId, version, step, { status: 'SKIPPED', answer: {} });
  }

  private write(access: Access, branchId: string, version: number, step: SetupStep, data: Pick<StepRecord, 'status' | 'answer'>) {
    return this.db.run(access, async (tx) => {
      const s = await adminScope(tx, access, branchId);
      const row = await this.claim(tx, s, version);
      const by = await actorName(tx, access);
      const steps: StepRecords = { ...readSteps(row.steps), [step]: { ...data, at: new Date().toISOString(), by } };
      await tx.posSetup.update({
        where: { branchId: s.branchId },
        data: { steps: steps as unknown as Prisma.InputJsonValue, currentStep: nextStep(steps, step) ?? step, version: { increment: 1 }, updatedByName: by },
      });
      await audit(tx, access, { action: 'pos.setup_step', entityType: 'Branch', entityId: s.branchId, meta: { step, status: data.status, ...data.answer } });
      return this.view(tx, s, access);
    });
  }

  /** Bitiş: zorunlu adımlar gerçekten tamam mı diye veriye bakar. Bitmiş kurulum da sonradan düzenlenir. */
  finish(access: Access, branchId: string, version: number, finished: boolean) {
    return this.db.run(access, async (tx) => {
      const s = await adminScope(tx, access, branchId);
      const row = await this.claim(tx, s, version);
      if (finished) {
        const { steps } = await this.view(tx, s, access);
        const missing = steps.filter((x) => x.required && !x.ready).map((x) => x.key);
        if (missing.length) throw conflict('SETUP_INCOMPLETE', tmsg('Kurulum bitmedi: eksik adımlar var.'), { missing });
      }
      if (!!row.finishedAt !== finished) {
        await tx.posSetup.update({ where: { branchId: s.branchId }, data: { finishedAt: finished ? new Date() : null, version: { increment: 1 }, updatedByName: await actorName(tx, access) } });
        await audit(tx, access, { action: finished ? 'pos.setup_finished' : 'pos.setup_reopened', entityType: 'Branch', entityId: s.branchId, meta: {} });
      }
      return this.view(tx, s, access);
    });
  }

  /** Kaydı kilitler ve ekranın gördüğü sürümle karşılaştırır. Kayıt yoksa sürüm 0'dır. */
  private async claim(tx: Tx, s: Scope, version: number) {
    await this.lock(tx, s.branchId);
    const row = await tx.posSetup.findUnique({ where: { branchId: s.branchId } });
    if ((row?.version ?? 0) !== version) {
      throw conflict('SETUP_CHANGED', tmsg('Kurulum başka bir ekranda değişti. Güncel hâli yükleyip yeniden deneyin.'), { version: row?.version ?? 0 });
    }
    return row ?? tx.posSetup.create({ data: { accountId: s.accountId, branchId: s.branchId, version: 0 } });
  }

  private async lock(tx: Tx, branchId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-setup:' + branchId}, 0))`;
  }

  private async view(tx: Tx, s: Scope, access: Access) {
    const { accountId, branchId, businessId } = s;
    const at = { accountId, branchId };
    const catalog = { accountId, businessId, archivedAt: null };
    const row = await tx.posSetup.findUnique({ where: { branchId } });
    const branch = await tx.branch.findUniqueOrThrow({
      where: { id: branchId },
      select: { name: true, dayCutoffHour: true, business: { select: { name: true, sector: true } }, salesTarget: { select: { openHour: true, closeHour: true } } },
    });
    const [active, drafts, free, areas, tables, cash, methods, members, pins, terminals, printers, sales, batches] = [
      await tx.posMenuItem.count({ where: { ...catalog, active: true } }),
      await tx.posMenuItem.count({ where: { ...catalog, active: false } }),
      await tx.posMenuItem.count({ where: { ...catalog, active: true, openPrice: false, price: 0 } }),
      await tx.posArea.count({ where: { ...at, archivedAt: null } }),
      await tx.posTable.count({ where: { ...at, archivedAt: null, area: { archivedAt: null } } }),
      await tx.posPaymentMethod.count({ where: { ...catalog, kind: 'CASH' } }),
      await tx.posPaymentMethod.count({ where: catalog }),
      await tx.membership.count({ where: { accountId, status: 'ACTIVE' } }),
      await tx.posStaffPin.count({ where: { accountId } }),
      await tx.posTerminal.count({ where: { ...at, pairedAt: { not: null }, revokedAt: null } }),
      await tx.posPrinter.count({ where: { ...at, archivedAt: null, kind: 'PRINTER' } }),
      await tx.posTicket.count({ where: { ...at, status: 'PAID' } }),
      await tx.posSetupBatch.findMany({ where: { accountId, businessId, OR: [{ branchId }, { branchId: null }] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 20 }),
    ];
    const saved = readSteps(row?.steps);
    // Hazır yöntemler (nakit dahil) ilk satışta ya da ödeme sayfasında açılır; hiç açılmamışsa eksik değildir.
    const cashReady = cash > 0 || (methods === 0 && !(await tx.posPaymentMethod.count({ where: { businessId } })));
    const relevant = new Set(relevantSteps(saved));
    // Saatler ciro hedefinde ya da şubenin çalışma saatlerinde girilmiş olabilir.
    const hours = branch.salesTarget ?? targetHoursFromWeek(await tx.branchWorkingHours.findMany({ where: { branchId }, orderBy: { weekday: 'asc' } }));
    const openHour = hours?.openHour ?? null, closeHour = hours?.closeHour ?? null;
    const sample = suggestedSector(branch.business.sector);
    await prepareLanguage(tx);
    const lang = currentLanguage();
    const facts: Record<SetupStep, { ready: boolean; summary: object }> = {
      BUSINESS: { ready: !!saved.BUSINESS, summary: { business: branch.business.name, branch: branch.name, sector: branch.business.sector, suggestedServices: suggestedServices(sample) } },
      HOURS: { ready: openHour !== null && closeHour !== null, summary: { openHour, closeHour, dayCutoffHour: branch.dayCutoffHour, suggested: suggestedHours(sample) } },
      MENU: { ready: active > 0 && free < active, summary: { active, drafts, zeroPrice: free, sampleSector: sample } },
      TABLES: { ready: tables > 0, summary: { areas, tables, suggested: suggestedAreas(sample, lang) } },
      PAYMENT: { ready: cashReady, summary: { methods, cash: cashReady } },
      TEAM: { ready: pins > 0, summary: { members, pins } },
      DEVICES: { ready: terminals > 0, summary: { terminals, printers } },
      TRIAL: { ready: sales > 0, summary: { closedTickets: sales } },
    };
    return {
      version: row?.version ?? 0,
      branchId, businessId,
      finishedAt: row?.finishedAt ?? null,
      currentStep: row?.currentStep ?? 'BUSINESS',
      next: nextStep(saved),
      updatedByName: row?.updatedByName ?? null,
      steps: SETUP_STEPS.map((key) => ({
        key, relevant: relevant.has(key), required: REQUIRED_STEPS.includes(key),
        status: saved[key]?.status ?? 'OPEN', answer: saved[key]?.answer ?? {}, savedAt: saved[key]?.at ?? null, savedByName: saved[key]?.by ?? null,
        ready: facts[key].ready, help: stepHelp(key, facts[key].ready, lang), summary: facts[key].summary,
      })),
      batches: batches.map((b) => ({
        id: b.id, kind: b.kind, source: b.source, count: b.itemIds.length, createdAt: b.createdAt, createdByName: b.createdByName,
        undoneAt: b.undoneAt, undoneByName: b.undoneByName, canUndo: !b.undoneAt && (b.kind === 'TABLES' || access.coversBusiness('POS_MANAGE', businessId)),
      })),
    };
  }

  /**
   * Bölümleri istenen masa sayısına tamamlar; eksik olanı ekler, fazlasına
   * dokunmaz. Aynı isteği yinelemek ikinci kez eklemez.
   */
  async tables(access: Access, branchId: string, dto: SetupTablesDto) {
    const names = new Set<string>();
    for (const a of dto.areas) {
      if (keysOf(a.name).some((k) => names.has(k))) throw bad('SETUP_AREA_REPEATED', tmsg('"{name}" bölümü listede iki kez var.', { name: a.name }));
      keysOf(a.name).forEach((k) => names.add(k));
    }
    const out = await this.db.run(access, async (tx) => {
      const s = await adminScope(tx, access, branchId);
      if (!dto.dryRun) {
        await this.lock(tx, s.branchId);
        await tx.$queryRaw`SELECT id FROM pos_areas WHERE account_id = ${s.accountId}::uuid AND branch_id = ${s.branchId}::uuid ORDER BY id FOR UPDATE`;
      }
      const areas = await tx.posArea.findMany({ where: { branchId: s.branchId, archivedAt: null }, include: { tables: { where: { archivedAt: null } } }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
      // Ad şubede tektir: arşivdeki bölümde kalan masanın adı da doludur.
      const names = await tx.posTable.findMany({ where: { branchId: s.branchId, archivedAt: null }, select: { name: true } });
      const taken = new Set(names.flatMap((t) => keysOf(t.name)));
      const by = await actorName(tx, access);
      const newTables: string[] = [], newAreas: string[] = [];
      let order = Math.max(-1, ...areas.map((a) => a.sortOrder)) + 1;
      const rows = [];
      for (const want of dto.areas) {
        const old = areas.find((a) => keysOf(a.name).some((k) => keysOf(want.name).includes(k)));
        const add = Math.max(0, want.count - (old?.tables.length ?? 0));
        const { grid, spots } = place(want, old, add);
        const tables = add ? nameTables(want.prefix ?? 'Masa', add, taken) : [];
        rows.push({ name: old?.name ?? want.name, areaId: old?.id ?? null, newArea: !old, existing: old?.tables.length ?? 0, added: tables });
        if (dto.dryRun || !add) continue;
        const areaId = old?.id ?? randomUUID();
        const size = { gridCols: grid.cols, gridRows: grid.rows, updatedByName: by };
        if (old) await tx.posArea.update({ where: { id: areaId }, data: { ...size, layoutVersion: { increment: 1 } } });
        else {
          await tx.posArea.create({ data: { id: areaId, accountId: s.accountId, branchId: s.branchId, name: want.name, sortOrder: order++, ...size } });
          newAreas.push(areaId);
        }
        rows[rows.length - 1].areaId = areaId;
        const base = Math.max(-1, ...(old?.tables ?? []).map((t) => t.sortOrder)) + 1;
        const data = tables.map((name, n) => ({ id: randomUUID() as string, accountId: s.accountId, branchId: s.branchId, areaId, name, ...spots[n], seats: want.seats ?? 4, sortOrder: base + n }));
        await tx.posTable.createMany({ data });
        newTables.push(...data.map((t) => t.id));
      }
      const batchId = dto.dryRun ? null : await recordBatch(tx, access, { businessId: s.businessId, branchId: s.branchId, source: 'TABLES', itemIds: newTables, groupIds: newAreas });
      if (batchId) await audit(tx, access, { action: 'pos.setup_tables', entityType: 'Branch', entityId: s.branchId, meta: { tables: newTables.length, areas: newAreas.length } });
      return { dryRun: dto.dryRun, batchId, created: newTables.length, areas: rows };
    }, { timeoutMs: 30_000 });
    if (out.created) this.events.publish(branchId, { type: 'floor' });
    return out;
  }

  /** Toplu eklemeyi geri alır. `dryRun` neyin kalkacağını ve neyin neden kalacağını yazar. */
  async undo(access: Access, branchId: string, id: string, dto: SetupUndoDto) {
    const { out, floor, menu } = await this.db.run(access, async (tx) => {
      const s = await adminScope(tx, access, branchId);
      const found = await tx.posSetupBatch.findFirst({ where: { id, businessId: s.businessId, OR: [{ branchId: s.branchId }, { branchId: null }] } });
      if (!found) throw new NotFoundException('Toplu ekleme kaydı bulunamadı.');
      const isMenu = found.kind === 'MENU';
      if (isMenu && !access.coversBusiness('POS_MANAGE', s.businessId)) throw new ForbiddenException('Menü tüm işletmeye aittir. İşletme düzeyinde katalog yetkisi gerekli.');
      if (!dto.dryRun) {
        await this.lock(tx, s.branchId);
        if (isMenu) {
          // Yüklemelerle sıraya girer; ürün satırları kilitlenir ki bu arada yapılan fiyat ya da ad değişikliği görülsün.
          // İşletme satırı kilitlenmez: geri alma sürerken adisyon açılabilir. Ürün silinmediği için araya giren satış onu yine bulur.
          for (const k of ['pos-product-import:', 'pos-onboarding:', 'pos-price-versions:']) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${k + s.businessId}, 0))`;
          await lockItems(tx, s.accountId, found.itemIds);
          if (found.groupIds.length) await tx.$queryRaw`SELECT id FROM pos_menu_categories WHERE business_id = ${s.businessId}::uuid AND id = ANY(${found.groupIds}::uuid[]) ORDER BY id FOR UPDATE`;
        } else {
          await tx.$queryRaw`SELECT id FROM pos_areas WHERE account_id = ${s.accountId}::uuid AND branch_id = ${s.branchId}::uuid ORDER BY id FOR UPDATE`;
          // Adisyon açılışıyla aynı sıra ve kilit: denetimden sonra masaya adisyon açılamasın.
          for (const t of [...found.itemIds].sort()) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-table:' + t}, 0))`;
        }
      }
      const b = await tx.posSetupBatch.findUniqueOrThrow({ where: { id } });
      if (b.undoneAt) throw conflict('SETUP_BATCH_UNDONE', tmsg('Bu toplu ekleme zaten geri alındı.'));
      const plan = isMenu ? await menuPlan(tx, b, !!dto.includeEdited) : await tablesPlan(tx, b, !!dto.includeEdited);
      const out = { dryRun: dto.dryRun, kind: b.kind, removed: plan.remove, kept: plan.kept, groups: plan.groups };
      if (dto.dryRun) return { out, floor: false, menu: [] as string[] };
      const ids = plan.remove.map((r) => r.id), groups = plan.groups.map((g) => g.id), now = new Date(), by = await actorName(tx, access);
      if (isMenu) {
        await trackMenu(tx, s, { id: access.membershipId, name: by }, ids, async () => {
          await tx.posMenuItem.updateMany({ where: { businessId: s.businessId, id: { in: ids } }, data: { archivedAt: now, updatedByName: by } });
          await tx.posMenuCategory.deleteMany({ where: { businessId: s.businessId, id: { in: groups } } });
        });
      } else {
        const touched = await tx.posTable.findMany({ where: { id: { in: ids } }, select: { areaId: true }, distinct: ['areaId'] });
        await tx.posTable.updateMany({ where: { id: { in: ids } }, data: { archivedAt: now } });
        await tx.posArea.updateMany({ where: { id: { in: touched.map((t) => t.areaId) } }, data: { layoutVersion: { increment: 1 }, updatedByName: by } });
        await tx.posArea.updateMany({ where: { id: { in: groups } }, data: { archivedAt: now } });
      }
      await tx.posSetupBatch.update({ where: { id }, data: { undoneAt: now, undoneByName: by } });
      await audit(tx, access, { action: 'pos.setup_undone', entityType: 'Branch', entityId: s.branchId, meta: { kind: b.kind, removed: ids.length, kept: plan.kept.length, groups: groups.length } });
      const branches = isMenu ? await tx.branch.findMany({ where: { businessId: s.businessId, archivedAt: null }, select: { id: true } }) : [];
      return { out, floor: !isMenu, menu: ids.length ? branches.map((x) => x.id) : [] };
    }, { timeoutMs: 60_000 });
    if (floor) this.events.publish(branchId, { type: 'floor' });
    if (menu.length) this.events.publish(menu, { type: 'menu' });
    return out;
  }
}

/** Yeni masaların yeri; ızgara dolarsa aşağı doğru, sonra sağa büyür. */
function place(want: SetupAreaDto, old: { gridCols: number; gridRows: number; fixtures: unknown; tables: { x: number; y: number; w: number; h: number; rotation: number }[] } | undefined, add: number) {
  const grid = { cols: old?.gridCols ?? 10, rows: old?.gridRows ?? 5 };
  const taken = [...(old?.tables ?? []), ...readFixtures(old?.fixtures)].map(footprint);
  const spots: { x: number; y: number; w: number; h: number }[] = [];
  while (spots.length < add) {
    const spot = freeSpot(grid, taken);
    if (spot) {
      spots.push(spot);
      taken.push(spot);
    } else if (grid.rows < GRID_MAX) grid.rows++;
    else if (grid.cols < GRID_MAX) grid.cols++;
    else throw bad('POS_LAYOUT_FULL', tmsg('"{name}" bölümünde bu kadar masaya yer yok. Masaları iki bölüme ayırın.', { name: want.name }));
  }
  return { grid, spots };
}

/** Önek ve sıradaki boş numara; şubede kullanılan ad atlanır. */
function nameTables(prefix: string, count: number, taken: Set<string>) {
  const names: string[] = [];
  for (let n = 1; names.length < count; n++) {
    const name = `${prefix} ${n}`;
    if (keysOf(name).some((k) => taken.has(k))) continue;
    keysOf(name).forEach((k) => taken.add(k));
    names.push(name);
  }
  return names;
}
